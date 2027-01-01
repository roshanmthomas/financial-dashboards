"""Backup, restore, JSON export and validated JSON import.

Safety rules:
* Every destructive action (replace-import, restore) first writes a safety
  backup of the current database file.
* Replace-import and restore require an explicit confirmation string.
* Merge-import only inserts rows whose primary key is not already present; it
  never updates or deletes existing rows.
"""
from __future__ import annotations

import json
import sqlite3
from datetime import date, datetime
from pathlib import Path

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m
from .crud import READ_ONLY, build_schemas, to_dict
from .database import DB_PATH, backup_dir, engine

SCHEMA_VERSION = 29
TABLES = {model.__tablename__: model for model in m.EXPORT_ORDER}


def export_all(db: Session) -> dict:
    return {
        "app": "MyFinance",
        "schema_version": SCHEMA_VERSION,
        "exported_at": datetime.now().isoformat(timespec="seconds"),
        "tables": {
            name: [to_dict(o) for o in db.scalars(select(model))] for name, model in TABLES.items()
        },
    }


def counts(db: Session) -> dict:
    return {name: db.query(model).count() for name, model in TABLES.items()}


# ---------------------------------------------------------------------------
# Backups
# ---------------------------------------------------------------------------
def make_backup(label: str = "manual") -> Path:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    safe_label = "".join(ch for ch in label if ch.isalnum() or ch in "-_")[:30] or "backup"
    target = backup_dir() / f"finance-{stamp}-{safe_label}.db"
    src = engine.raw_connection()
    try:
        dst = sqlite3.connect(target)
        with dst:
            src.driver_connection.backup(dst)
        dst.close()
    finally:
        src.close()
    return target


def list_backups() -> list[dict]:
    files = sorted(backup_dir().glob("finance-*.db"), reverse=True)
    return [
        {
            "name": f.name,
            "size_bytes": f.stat().st_size,
            "modified": datetime.fromtimestamp(f.stat().st_mtime).isoformat(timespec="seconds"),
        }
        for f in files
    ]


def _resolve_backup(name: str) -> Path:
    if "/" in name or "\\" in name or not name.startswith("finance-") or not name.endswith(".db"):
        raise HTTPException(400, "Invalid backup name")
    path = backup_dir() / name
    if not path.exists():
        raise HTTPException(404, "Backup not found")
    return path


def _check_sqlite(path: Path) -> None:
    try:
        con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        ok = con.execute("PRAGMA integrity_check").fetchone()[0]
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        con.close()
    except sqlite3.DatabaseError as exc:
        raise HTTPException(400, f"Not a valid SQLite database: {exc}") from exc
    if ok != "ok":
        raise HTTPException(400, f"Backup failed integrity check: {ok}")
    if "transactions" not in tables or "accounts" not in tables:
        raise HTTPException(400, "Backup does not look like a MyFinance database")


def restore_backup(db: Session, name: str, confirm: str) -> dict:
    if confirm != "RESTORE":
        raise HTTPException(400, "Type RESTORE to confirm")
    path = _resolve_backup(name)
    _check_sqlite(path)
    safety = make_backup("pre-restore")
    db.close()
    engine.dispose()
    src = sqlite3.connect(path)
    dst = engine.raw_connection()
    try:
        src.backup(dst.driver_connection)
    finally:
        dst.close()
        src.close()
    engine.dispose()
    return {"restored": name, "safety_backup": safety.name}


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------
def _pk_name(model) -> str:
    return sa_inspect(model).primary_key[0].name


def validate_payload(payload: dict) -> tuple[dict[str, list[dict]], list[str]]:
    errors: list[str] = []
    if not isinstance(payload, dict) or payload.get("app") != "MyFinance":
        raise HTTPException(400, "File is not a MyFinance export (missing app=MyFinance)")
    version = payload.get("schema_version")
    if not isinstance(version, int) or version > SCHEMA_VERSION:
        raise HTTPException(400, f"Unsupported schema_version: {version}")
    tables = payload.get("tables")
    if not isinstance(tables, dict):
        raise HTTPException(400, "Missing 'tables' object")
    clean: dict[str, list[dict]] = {}
    for name, rows in tables.items():
        if name not in TABLES:
            errors.append(f"Unknown table '{name}' ignored")
            continue
        if not isinstance(rows, list):
            errors.append(f"Table '{name}' is not a list")
            continue
        model = TABLES[name]
        create_schema, _ = build_schemas(model)
        pk = _pk_name(model)
        cols = {c.name for c in sa_inspect(model).columns}
        out = []
        for i, row in enumerate(rows):
            if not isinstance(row, dict):
                errors.append(f"{name}[{i}] is not an object")
                continue
            unknown = set(row) - cols
            if unknown:
                errors.append(f"{name}[{i}] has unknown fields {sorted(unknown)}")
                continue
            # Set by the app, not typed: checked here rather than by the form schema.
            body = {k: v for k, v in row.items() if k not in READ_ONLY}
            try:
                parsed = create_schema(**body).model_dump(exclude_none=True)
            except ValidationError as exc:
                errors.append(f"{name}[{i}]: {exc.errors()[0]['loc']} {exc.errors()[0]['msg']}")
                continue
            if pk == "id":
                if not isinstance(row.get("id"), int):
                    errors.append(f"{name}[{i}] is missing an integer id")
                    continue
                parsed["id"] = row["id"]
            if row.get("ledger_json"):  # what this row moved, so it can still be undone exactly
                try:
                    eff = json.loads(row["ledger_json"])
                    ok = isinstance(eff, dict) and all(
                        k[:2] in ("a:", "c:") and k[2:].isdigit() and isinstance(v, (int, float)) for k, v in eff.items())
                except (TypeError, ValueError):
                    ok = False
                if not ok:
                    errors.append(f"{name}[{i}] has an unreadable balance record (ledger_json)")
                    continue
                parsed["ledger_json"] = row["ledger_json"]
            for ts in ("created_at", "updated_at"):
                if ts in cols and row.get(ts):
                    try:
                        parsed[ts] = datetime.fromisoformat(row[ts])
                    except (TypeError, ValueError):
                        pass
            out.append(parsed)
        clean[name] = out
    return clean, errors


def import_payload(db: Session, payload: dict, mode: str, confirm: str | None, filename: str | None, dry_run: bool) -> dict:
    if mode not in ("merge", "replace"):
        raise HTTPException(400, "mode must be merge or replace")
    clean, errors = validate_payload(payload)
    if any(not e.endswith("ignored") for e in errors):
        return {"ok": False, "errors": errors[:50], "error_count": len(errors), "applied": False}

    plan: dict[str, dict] = {}
    for name, rows in clean.items():
        model = TABLES[name]
        pk = _pk_name(model)
        existing = {getattr(o, pk) for o in db.scalars(select(model))}
        new = [r for r in rows if r[pk] not in existing]
        plan[name] = {"in_file": len(rows), "new": len(new), "existing_skipped": len(rows) - len(new)}
    if dry_run:
        return {"ok": True, "dry_run": True, "mode": mode, "plan": plan, "warnings": errors}

    safety = None
    if mode == "replace":
        if confirm != "REPLACE":
            raise HTTPException(400, "Type REPLACE to confirm replacing all data")
    safety = make_backup(f"pre-import-{mode}").name
    try:
        if mode == "replace":
            for model in reversed(m.EXPORT_ORDER):
                db.query(model).delete()
            db.flush()
        for model in m.EXPORT_ORDER:
            rows = clean.get(model.__tablename__, [])
            pk = _pk_name(model)
            existing = set() if mode == "replace" else {getattr(o, pk) for o in db.scalars(select(model))}
            for r in rows:
                if r[pk] in existing:
                    continue
                db.add(model(**r))
            db.flush()
        db.add(
            m.ImportHistory(
                action=f"import_{mode}",
                filename=filename,
                status="success",
                summary_json=json.dumps(plan),
                safety_backup=safety,
            )
        )
        db.commit()
    except Exception as exc:  # roll back everything on any failure
        db.rollback()
        db.add(m.ImportHistory(action=f"import_{mode}", filename=filename, status="failed",
                               summary_json=json.dumps({"error": str(exc)[:500]}), safety_backup=safety))
        db.commit()
        raise HTTPException(400, f"Import failed and was rolled back: {exc}") from exc
    return {"ok": True, "applied": True, "mode": mode, "plan": plan, "safety_backup": safety, "warnings": errors}


def json_default(o):
    if isinstance(o, (date, datetime)):
        return o.isoformat()
    raise TypeError(str(type(o)))


# ---------------------------------------------------------------------------
# Automatic backups
# ---------------------------------------------------------------------------
def maybe_auto_backup(hours: float = 24.0, keep: int = 30) -> str | None:
    """Back up when the newest auto backup is older than `hours`. Keeps `keep` auto backups."""
    if not DB_PATH.exists():
        return None
    autos = sorted(backup_dir().glob("finance-*-auto.db"))
    newest = autos[-1].stat().st_mtime if autos else 0
    made = None
    if datetime.now().timestamp() - newest >= hours * 3600:
        made = make_backup("auto").name
        autos = sorted(backup_dir().glob("finance-*-auto.db"))
    for old in autos[:-keep] if len(autos) > keep else []:
        old.unlink(missing_ok=True)
    return made


def start_auto_backup_thread() -> None:
    import os
    import threading

    hours = float(os.environ.get("MYFINANCE_AUTO_BACKUP_HOURS", "24"))
    if hours <= 0:
        return
    keep = int(os.environ.get("MYFINANCE_AUTO_BACKUP_KEEP", "30"))

    def loop():
        stop = threading.Event()
        while not stop.wait(1.0 if loop.first else 3600):
            loop.first = False
            try:
                maybe_auto_backup(hours, keep)
            except Exception as exc:  # never crash the app because of a backup
                print(f"[myfinance] auto backup failed: {exc}")

    loop.first = True  # type: ignore[attr-defined]
    threading.Thread(target=loop, name="myfinance-auto-backup", daemon=True).start()
