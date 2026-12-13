"""Start Kosh in showcase (demo) mode on an isolated, illustrative database.

    python scripts/start_demo.py [folder] [--port 8100] [--fresh]

* Builds ``demo-seed.db`` in the folder (default ``~/.kosh-demo``) with
  ``scripts/demo_data.py`` the first time, or again with ``--fresh``.
* Copies it to ``demo.db`` and serves Kosh on that copy with ``KOSH_DEMO=1``.
  Every page shows an "Illustrative Demo Data" ribbon with a Reset button
  that restores ``demo.db`` from the seed.
* Never reads or writes your real ``finance.db``, never starts Gmail import,
  never runs automatic backups, and does not ask for a password.

Use a different port from your real Kosh (8000) so both can run side by side.
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder", nargs="?", default=str(Path.home() / ".kosh-demo"))
    ap.add_argument("--port", type=int, default=8100)
    ap.add_argument("--fresh", action="store_true", help="rebuild the demo data (dates move to today)")
    args = ap.parse_args()

    folder = Path(args.folder).expanduser().resolve()
    folder.mkdir(parents=True, exist_ok=True)
    if (folder / "finance.db").exists():
        print(f"Refusing to use {folder}: it contains a finance.db. Pick an empty folder.")
        return 1
    seed, live = folder / "demo-seed.db", folder / "demo.db"
    if args.fresh and seed.exists():
        seed.unlink()
    if not seed.exists():
        env = {**os.environ, "MYFINANCE_DISABLE_AUTO_BACKUP": "1", "KOSH_MAIL_SYNC": "off"}
        env.pop("MYFINANCE_PASSWORD", None)
        rc = subprocess.call([sys.executable, str(ROOT / "scripts" / "demo_data.py"), str(seed)], env=env)
        if rc:
            return rc
    for suffix in ("", "-wal", "-shm"):
        p = Path(str(live) + suffix)
        if p.exists():
            p.unlink()
    # Fold any write-ahead log into the seed file first, or the copy can be empty.
    import sqlite3

    with sqlite3.connect(seed) as con:
        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    con.close()
    shutil.copyfile(seed, live)

    env = {**os.environ,
           "KOSH_DEMO": "1", "KOSH_DEMO_SEED": str(seed), "MYFINANCE_DB": str(live),
           "MYFINANCE_BACKUP_DIR": str(folder / "demo-backups"),
           "MYFINANCE_DISABLE_AUTO_BACKUP": "1", "KOSH_MAIL_SYNC": "off"}
    for key in ("MYFINANCE_PASSWORD", "MYFINANCE_REQUIRE_PASSWORD", "ANTHROPIC_API_KEY"):
        env.pop(key, None)
    print(f"Kosh showcase mode on http://localhost:{args.port}  (data: {live})")
    return subprocess.call([sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
                            "--port", str(args.port)], cwd=ROOT / "backend", env=env)


if __name__ == "__main__":
    raise SystemExit(main())
