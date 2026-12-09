"""Generic, validated CRUD routers built from the SQLAlchemy models."""

from datetime import date, datetime
from typing import Any, Callable, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import ConfigDict, create_model
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .database import get_db

READ_ONLY = {"id", "created_at", "updated_at", "ledger_json"}
_PY_TYPES = {
    "Integer": int,
    "Float": float,
    "String": str,
    "Text": str,
    "Boolean": bool,
    "Date": date,
    "DateTime": datetime,
}


def _columns(model):
    return list(sa_inspect(model).columns)


def _py_type(col):
    return _PY_TYPES.get(type(col.type).__name__, str)


def build_schemas(model):
    create_fields: dict[str, Any] = {}
    update_fields: dict[str, Any] = {}
    for col in _columns(model):
        if col.name in READ_ONLY:
            continue
        t = _py_type(col)
        required = not col.nullable and col.default is None and not col.primary_key
        create_fields[col.name] = (t, ...) if required else (Optional[t], None)
        update_fields[col.name] = (Optional[t], None)
    cfg = ConfigDict(extra="forbid")
    create = create_model(f"{model.__name__}Create", __config__=cfg, **create_fields)
    update = create_model(f"{model.__name__}Update", __config__=cfg, **update_fields)
    return create, update


def to_dict(obj) -> dict:
    out = {}
    for col in _columns(type(obj)):
        v = getattr(obj, col.name)
        out[col.name] = v.isoformat() if isinstance(v, (date, datetime)) else v
    return out


Validator = Callable[[dict, Session, Optional[Any]], None]


def make_router(
    model,
    path: str,
    *,
    order_by=None,
    validator: Validator | None = None,
    after_write: Callable[[Session, Any], None] | None = None,
    read_only: bool = False,
    before_update: Callable[[Session, Any, dict], None] | None = None,
    before_commit: Callable[[Session, Any, bool], None] | None = None,
    before_delete: Callable[[Session, Any], None] | None = None,
) -> APIRouter:
    """``before_update`` sees the row before a PATCH changes it (and may adjust
    the incoming data); ``before_commit`` runs after the change, inside the same
    commit; ``before_delete`` runs before a DELETE. Together they keep linked
    figures (balances, schedules) in the same transaction as the edit."""
    create_schema, update_schema = build_schemas(model)
    router = APIRouter(prefix=f"/api/{path}", tags=[path])
    order = order_by if order_by is not None else model.id

    @router.get("")
    def list_items(
        db: Session = Depends(get_db),
        include_archived: bool = Query(True),
        limit: int | None = Query(None, ge=1, le=5000),
    ):
        stmt = select(model).order_by(*(order if isinstance(order, tuple) else (order,)))
        if limit:
            stmt = stmt.limit(limit)  # v29.20: e.g. Overview's recent rows, not the whole history
        if not include_archived and hasattr(model, "archived"):
            stmt = stmt.where(model.archived.is_(False))
        return [to_dict(o) for o in db.scalars(stmt)]

    @router.get("/{item_id}")
    def get_item(item_id: int, db: Session = Depends(get_db)):
        obj = db.get(model, item_id)
        if not obj:
            raise HTTPException(404, f"{model.__name__} {item_id} not found")
        return to_dict(obj)

    if read_only:
        return router

    @router.post("", status_code=201)
    def create_item(payload: create_schema, db: Session = Depends(get_db)):  # type: ignore[valid-type]
        data = {k: v for k, v in payload.model_dump().items() if v is not None}
        if validator:
            validator(data, db, None)
        obj = model(**data)
        db.add(obj)
        if before_commit:
            db.flush()
            before_commit(db, obj, True)
        _commit(db)
        if after_write:
            after_write(db, obj)
        db.refresh(obj)
        return to_dict(obj)

    @router.patch("/{item_id}")
    def update_item(item_id: int, payload: update_schema, db: Session = Depends(get_db)):  # type: ignore[valid-type]
        obj = db.get(model, item_id)
        if not obj:
            raise HTTPException(404, f"{model.__name__} {item_id} not found")
        data = payload.model_dump(exclude_unset=True)
        if validator:
            merged = {**to_dict(obj), **data}
            for k, v in list(merged.items()):
                col = sa_inspect(model).columns.get(k)
                if col is not None and isinstance(v, str) and _py_type(col) is date:
                    merged[k] = date.fromisoformat(v)
            validator(merged, db, obj)
        if before_update:
            before_update(db, obj, data)
        for k, v in data.items():
            setattr(obj, k, v)
        if before_commit:
            db.flush()
            before_commit(db, obj, False)
        _commit(db)
        if after_write:
            after_write(db, obj)
        db.refresh(obj)
        return to_dict(obj)

    @router.delete("/{item_id}")
    def delete_item(item_id: int, db: Session = Depends(get_db)):
        obj = db.get(model, item_id)
        if not obj:
            raise HTTPException(404, f"{model.__name__} {item_id} not found")
        if before_delete:
            before_delete(db, obj)
        db.delete(obj)
        _commit(db)
        return {"deleted": item_id}

    return router


def _commit(db: Session):
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, f"Integrity error: {exc.orig}") from exc


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------
def require(cond: bool, msg: str):
    if not cond:
        raise HTTPException(422, msg)


def one_of(value, options, field):
    if value is not None:
        require(value in options, f"{field} must be one of: {', '.join(options)}")


def non_negative(data: dict, *fields):
    for f in fields:
        v = data.get(f)
        if v is not None:
            require(v >= 0, f"{f} cannot be negative")


def day_of_month(data: dict, *fields):
    for f in fields:
        v = data.get(f)
        if v is not None:
            require(1 <= v <= 31, f"{f} must be between 1 and 31")
