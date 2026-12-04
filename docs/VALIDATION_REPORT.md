# Validation report · v29.1.0 (Kosh)

## 29.1 additions, run 2026-12-04

| Check | Result |
|---|---|
| pytest (now 26 tests, adds login, session token and automatic-backup tests) | **26 passed** |
| TypeScript `tsc --noEmit` and `next build` static export | Pass |
| Page × width sweep (16 pages × 1920/1440/1366/1024/768/390) served by FastAPI | 96 of 96 clean: no horizontal overflow, clipping or page errors |
| Browser interaction checks (Playwright), including phone bottom nav, "More" drawer, Quick add saving a ₹345 expense with `source=quick_add`, phone card layout, `/?add=1` shortcut | **19 of 19 passed** |
| Docker image build (both stages) | Pass (in this sandbox a local CA had to be added to a test copy of the Dockerfile; the committed Dockerfile is unchanged) |
| Container without `MYFINANCE_PASSWORD` | Refuses to start, as intended |
| Container with a password: wrong password → 401; API without login → 401; login → 200 | Pass |
| Data persistence: added a transaction, restarted the container, transaction still present; login cookie still valid; automatic backup written to `/data/backups` | Pass |
| Phone login flow (iPhone 13 emulation): protected page redirects to `/login/`, then back to the page after sign-in | Pass |

Not tested here: a real Render deploy (needs your Render account) and a real phone. Both use the same image and pages verified above.

# Validation report · v29.0.0

Run on 2026-12-04 in a Linux build environment (Python 3.13, Node 22, Chromium via Playwright). Every result below comes from a test that was actually executed. Run `scripts\validate_windows.bat` to repeat the backend, database and build checks on your own Windows machine.

## Backend

| Check | Result |
|---|---|
| Python syntax (`compileall app tests`) | Pass |
| pytest: 21 tests (calculations, endpoints, data I/O) against a temporary database | **21 passed** |
| Restart safety: started the API twice on the same database and compared a SHA-256 of the full JSON export | Identical (182 rows), so startup does not alter data |
| `scripts/check_db.py` integrity and foreign-key check (read-only) on a demo database | `ok` / `ok` |

Calculation rules covered by tests (`backend/tests/test_calculations.py`):

* Empty database shows no comparisons, sparklines or history.
* Net worth = assets − liabilities; bank balances excluded from investments.
* Term, LIC and ULIP sum assured excluded; only the ULIP fund value counted.
* Two cards on one bank: limit counted once; utilisation 25% on ₹50,000 / ₹2,00,000.
* Gain and return %; return blank when invested is 0.
* Cash flow excludes transfers, reversed rows and EPF deducted at source; savings and savings rate.
* Transfer without destination rejected.
* Receivables reduced by settlements; offsets net to zero; no double counting.
* EMI mark-paid lowers outstanding by the principal component; a duplicate for the same due date is refused; reversal restores principal and reverses the transaction; payments cannot be deleted directly.
* Snapshot history: no duplicate per date without overwrite; gaps are not filled.
* Previous-month comparison only when an earlier snapshot exists.
* Obligations generated for SIP, LIC and card payments; card amount flagged as estimated; mark paid works.

Data safety (`backend/tests/test_data_io.py`): export/import round trip; merge only adds new IDs and never changes existing rows; invalid files rejected with no changes; replace requires `REPLACE`; restore requires `RESTORE`, rejects path traversal, and writes a safety backup.

## Frontend

| Check | Result |
|---|---|
| TypeScript (`tsc --noEmit`, strict) | Pass |
| Next.js 15.5 production build | Pass, 16 pages plus not-found, all static |
| Page rendering: 16 pages × 6 widths (1920, 1440, 1366, 1024, 768, 390) | 96 of 96 with no horizontal page overflow, no clipped KPI values, no console errors |
| Browser interaction tests (Playwright, 15 checks) | **15 passed** |

Interaction checks: sidebar navigation to all 16 pages with correct active state; sidebar collapse remembered after reload; form blocks empty required fields; add, search, edit and delete (with confirmation) of a transaction; API validation message shown for a transfer without destination; EMI mark-paid lowers outstanding and reversal restores it; 5 cash-flow charts render; obligations calendar renders; backup created from the UI; restore button disabled until `RESTORE` is typed; mobile drawer opens and closes on navigation; no uncaught page errors.

Responsive fixes made during testing: donut legend could be squeezed in narrow cards (now wraps under the chart); goal cards and three-column grids now stack to one column on phones; sparklines hidden on phones to keep KPI notes readable.

## Financial data preservation

There was no v28 code or database in the repository, so there were no existing holdings, mutual funds, ULIPs, insurance, card limits, receivables, loans, SIP schedules or expenses to compare. The equivalent safeguards were tested instead: startup never changes data (export hash identical across restarts), imports in merge mode never change existing rows, and every destructive action writes a safety backup first. **Before using v29 with real data, follow `docs/INSTALL_AND_UPGRADE.md` and work on a copy of your database.**

## Known limitations

* `npm audit` reports a PostCSS advisory in Next.js's bundled build tooling. It affects build-time CSS parsing of untrusted input, not this local app's runtime.
* The chart palette's navy and teal are brand colours below the colour-validator's chroma floor. Every chart therefore also has a legend and tooltips.
* Account balances are maintained manually (or by snapshot), not derived from transactions. This avoids silently changing balances you have reconciled with your bank.
* The Windows validation script was written for PowerShell 5+/7 but could not be executed in this Linux environment. The same steps were run directly here.
