"""Database setup for MyFinance.

The SQLite file location is taken from the MYFINANCE_DB environment variable.
When unset it defaults to ``backend/finance.db``. The schema is created with
``create_all`` which only ever *adds* missing tables; it never drops, resets or
rewrites existing tables or rows.
"""
from __future__ import annotations

import os
from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker

BACKEND_DIR = Path(__file__).resolve().parent.parent


def db_path() -> Path:
    raw = os.environ.get("MYFINANCE_DB")
    return Path(raw).expanduser().resolve() if raw else BACKEND_DIR / "finance.db"


def backup_dir() -> Path:
    raw = os.environ.get("MYFINANCE_BACKUP_DIR")
    path = Path(raw).expanduser().resolve() if raw else db_path().parent / "backups"
    path.mkdir(parents=True, exist_ok=True)
    return path


DB_PATH = db_path()
engine = create_engine(
    f"sqlite:///{DB_PATH}",
    connect_args={"check_same_thread": False},
    future=True,
    # v29.29: one connection for each request the server can run at once (40 worker
    # threads) plus the background jobs, so a page that asks for many figures never waits for one.
    pool_size=20,
    max_overflow=30,
)


@event.listens_for(engine, "connect")
def _sqlite_pragmas(dbapi_conn, _record):  # pragma: no cover - trivial
    cur = dbapi_conn.cursor()
    cur.execute("PRAGMA foreign_keys=ON")
    cur.execute("PRAGMA journal_mode=WAL")
    cur.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def missing_columns() -> list[tuple[str, object]]:
    """Columns defined on the models that an existing table does not have yet."""
    import sqlalchemy as sa

    insp = sa.inspect(engine)
    existing_tables = set(insp.get_table_names())
    out = []
    for table in Base.metadata.sorted_tables:
        if table.name not in existing_tables:
            continue  # create_all makes the whole table
        have = {c["name"] for c in insp.get_columns(table.name)}
        out.extend((table.name, col) for col in table.columns if col.name not in have)
    return out


def add_missing_columns() -> list[str]:
    """Add new nullable columns to existing tables (ALTER TABLE ... ADD COLUMN).

    Additive only: no table is dropped or rebuilt and no existing value changes.
    New columns start empty (NULL). Returns "table.column" for each one added.
    """
    added = []
    cols = missing_columns()
    if not cols:
        return added
    with engine.begin() as conn:
        for table, col in cols:
            if not col.nullable or col.primary_key:
                raise RuntimeError(f"Cannot add required column {table}.{col.name} automatically")
            ddl = f'ALTER TABLE "{table}" ADD COLUMN "{col.name}" {col.type.compile(dialect=engine.dialect)}'
            for fk in col.foreign_keys:
                ref = fk.column
                ddl += f' REFERENCES "{ref.table.name}"("{ref.name}")'
                if fk.ondelete:
                    ddl += f" ON DELETE {fk.ondelete}"
            conn.exec_driver_sql(ddl)
            added.append(f"{table}.{col.name}")
    return added
