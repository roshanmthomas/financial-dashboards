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
