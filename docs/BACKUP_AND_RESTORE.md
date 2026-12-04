# Backup and restore

All data is in one SQLite file: `backend/finance.db` (or the path in `MYFINANCE_DB`).

## In the app

*Data, Import & Settings → Backup & restore*

* **Back up now** writes a consistent copy using SQLite's online backup API to `backend/backups/finance-YYYYMMDD-HHMMSS-…-manual.db`. Safe while the app is running.
* **Restore** requires typing `RESTORE`. The backup is integrity-checked first, and a `pre-restore` safety backup of the current database is always written before anything is replaced.
* **Export** downloads every table as JSON, with original IDs, dates and relationships.
* **Import** validates the file (app name, schema version, known tables and fields, types, required fields) and shows a dry-run first.
  * *Merge* adds only rows whose IDs are new; existing rows are never changed.
  * *Replace* deletes everything and loads the file; requires typing `REPLACE`; writes a safety backup first; the whole import is rolled back on any error.

Every backup, import and restore is listed under *Storage & history*.

## Manually

1. Stop the backend.
2. Copy `backend\finance.db` (and `finance.db-wal` / `finance.db-shm` if present) somewhere safe.
3. To restore, stop the backend and copy the file back.

## Recommendations

* Back up before imports, restores and upgrades.
* Copy the `backups` folder or a JSON export to an external drive or encrypted storage regularly.
* The database contains personal financial data. Don't commit it to git (the repository's `.gitignore` excludes `*.db`) or upload it to shared locations.
