"""Showcase (demo) mode.

Showcase mode runs Kosh against a separate, illustrative database built only by
``scripts/demo_data.py``. It is switched on with ``KOSH_DEMO=1`` and is never
allowed to point at a real ``finance.db``. In this mode:

* ``/api/health`` reports ``demo: true`` so every page shows the
  "Illustrative Demo Data" ribbon;
* the Gmail import scheduler does not start;
* ``POST /api/demo/reset`` copies the pristine seed file (``KOSH_DEMO_SEED``)
  back over the demo database. Outside showcase mode that route does not exist.
"""
from __future__ import annotations

import os
import sqlite3
from pathlib import Path

from .database import DB_PATH, engine


def enabled() -> bool:
    return os.environ.get("KOSH_DEMO") == "1"


def seed_path() -> Path | None:
    raw = os.environ.get("KOSH_DEMO_SEED")
    return Path(raw).expanduser().resolve() if raw else None


def check_safe() -> None:
    """Refuse to start showcase mode on anything that looks like real data."""
    if not enabled():
        return
    if DB_PATH.name.lower() == "finance.db":
        raise RuntimeError("KOSH_DEMO=1 cannot run on a file named finance.db. Use scripts/start_demo.py.")
    seed = seed_path()
    if seed is not None and seed == DB_PATH:
        raise RuntimeError("KOSH_DEMO_SEED must be a different file from the demo database.")


def reset() -> None:
    """Restore the demo database from its seed copy (showcase mode only)."""
    if not enabled():
        raise PermissionError("Not in showcase mode")
    check_safe()
    seed = seed_path()
    if seed is None or not seed.exists():
        raise FileNotFoundError("No demo seed file. Start showcase mode with scripts/start_demo.py.")
    engine.dispose()
    src = sqlite3.connect(str(seed))
    dst = sqlite3.connect(str(DB_PATH))
    try:
        src.backup(dst)
    finally:
        src.close()
        dst.close()
    engine.dispose()
