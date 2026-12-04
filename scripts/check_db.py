"""Read-only integrity check of a MyFinance SQLite database. Never writes."""
import sqlite3
import sys

path = sys.argv[1] if len(sys.argv) > 1 else "backend/finance.db"
con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
result = con.execute("PRAGMA integrity_check").fetchone()[0]
fk = con.execute("PRAGMA foreign_key_check").fetchall()
print(f"integrity_check: {result}")
print(f"foreign_key_check: {'ok' if not fk else f'{len(fk)} problem(s)'}")
for (table,) in con.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"):
    count = con.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
    print(f"  {table}: {count} rows")
con.close()
sys.exit(0 if result == "ok" and not fk else 1)
