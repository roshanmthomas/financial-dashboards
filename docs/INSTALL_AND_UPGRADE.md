# Installing v29 safely alongside an older version

v29 is installed as a **separate folder**. Your existing project and its `finance.db` are never modified by these steps.

## 1. Back up first

1. Stop the old backend (close its terminal or press Ctrl+C).
2. Copy your existing `finance.db` to a safe place, e.g. `D:\Backups\finance-before-v29.db`.
3. If your old version kept anything in the browser (localStorage), it is tied to the address `http://localhost:3000`. v29 keeps only a sidebar preference there, so nothing is overwritten. To keep a copy anyway: open the old app, press F12 → Application → Local Storage → `http://localhost:3000`, and export or note the keys.

## 2. Unzip v29 to a new folder

Extract `MyFinance_v29_Premium_Dashboard.zip` to e.g. `C:\MyFinance_v29`. Do **not** extract it over the old project.

## 3. Start with an empty database (recommended first run)

Run `start_backend.bat` and `start_frontend.bat`, open <http://localhost:3000>, and check the app works. A new empty `backend\finance.db` is created in the v29 folder.

## 4. Bringing existing data across

v29 was built fresh from the v29 specification because the v28 source was not available, so its table layout may differ from your v28 database. Choose one:

* **Re-enter or import as JSON (safest).** Use *Data, Import & Settings → Export & import*. The import validates every row, shows a dry-run preview, and in *Merge* mode only adds rows with new IDs. See the JSON format by exporting from v29 once.
* **Point v29 at a copy of the old database** (only if your v28 tables match). Never use the original:
  ```powershell
  copy D:\Backups\finance-before-v29.db C:\MyFinance_v29\backend\finance-from-v28.db
  set MYFINANCE_DB=C:\MyFinance_v29\backend\finance-from-v28.db
  start_backend.bat
  ```
  v29 adds any missing tables but does not alter existing tables or rows. If existing tables have different columns the API will report errors; in that case use the JSON route instead.

## 5. Switching back

Your old folder and original `finance.db` are untouched. Stop v29 and start the old version as before.

## Ports

Both versions use ports 3000 and 8000, so run only one at a time, or start v29 on other ports:
```powershell
uvicorn app.main:app --port 8010
# frontend\.env.local: NEXT_PUBLIC_API_URL=http://127.0.0.1:8010, then rebuild
set MYFINANCE_CORS=http://localhost:3010
npm run build && npx next start -p 3010
```
