# MyFinance v29 · Premium Personal Wealth Dashboard

A local-only personal finance and wealth-management dashboard.

* **Frontend:** Next.js 15 (App Router) · React 19 · TypeScript · Recharts 3 · lucide icons
* **Backend:** FastAPI · SQLAlchemy 2 · SQLite (`backend/finance.db`)
* **Privacy:** everything runs on your computer. No cloud hosting, no external database, no sync, no analytics trackers. Fonts are downloaded once at build time and served locally.

> **About this version.** v29 was built fresh to the v29 design and data-integrity specification. The repository did not contain the v28 source, so there was no earlier code to migrate. If you have an existing v28 `finance.db`, read [docs/INSTALL_AND_UPGRADE.md](docs/INSTALL_AND_UPGRADE.md) before pointing v29 at it.

## Modules

| Area | Pages |
|---|---|
| Overview | Six primary KPIs with month-on-month comparison and sparklines (only when history exists), six secondary KPIs, Net Worth Trend, Asset Allocation, Income vs Expenses, Portfolio Performance, Upcoming Obligations, Recent Transactions |
| Money | Transactions & Cash Flow · Accounts & Net Worth · Goals & Budgets |
| Wealth | Investments · Investment Allocation · Portfolio Review · Insurance |
| Liabilities | Loans & EMIs · Credit Cards · People & Settlements · Upcoming Obligations |
| Planning | Plan · Forecast |
| System | Reports & Audit · Data, Import & Settings |

## Requirements

* Python 3.11 or newer
* Node.js 20 or newer (22 LTS recommended)

## Setup

### Windows (PowerShell)

```powershell
# Backend
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000

# Frontend (second terminal)
cd frontend
copy .env.local.example .env.local
npm ci
npm run build
npm run start      # http://localhost:3000
```

Or double-click `start_backend.bat` then `start_frontend.bat` from the project root.

### macOS / Linux

```bash
cd backend && python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000
# second terminal
cd frontend && cp .env.local.example .env.local && npm ci && npm run build && npm run start
```

Open <http://localhost:3000>.

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `MYFINANCE_DB` | `backend/finance.db` | Path to the SQLite database |
| `MYFINANCE_BACKUP_DIR` | `<db folder>/backups` | Where backups are written |
| `MYFINANCE_CORS` | `http://localhost:3000,http://127.0.0.1:3000` | Allowed frontend origins |
| `NEXT_PUBLIC_API_URL` | `http://127.0.0.1:8000` | Backend URL used by the frontend (set at build time) |

On first start the backend creates any missing tables and a default set of transaction categories. It never drops, resets or rewrites existing tables or rows.

## Getting started with your data

1. **Accounts & Net Worth:** add bank accounts, deposits, EPF, PPF, NPS. Flag your emergency-fund account.
2. **Investments:** add holdings (units + price/NAV, or a statement value) and SIPs.
3. **Loans, Credit Cards, Insurance, People:** add what applies. Add each bank's shared card limit once, then its cards.
4. **Transactions:** record income, expenses, investments, loan payments and transfers.
5. At each month end, **Capture snapshot**. The Net Worth Trend and month-on-month comparisons come only from these snapshots.

To preview the interface without your own data, create a separate demo database:

```bash
python scripts/demo_data.py demo.db           # refuses to touch finance.db or any existing file
MYFINANCE_DB=demo.db uvicorn app.main:app      # run from backend/
```

## Tests and validation

```bash
cd backend && pip install -r requirements-dev.txt && pytest -q
cd frontend && npm run typecheck && npm run build
```

On Windows, run `scripts\validate_windows.bat` (it calls `validate_windows.ps1`). It checks Python syntax, runs the backend tests against a temporary database, checks `finance.db` integrity read-only, then runs the TypeScript check and production build.

## Documentation

* [docs/CHANGELOG.md](docs/CHANGELOG.md)
* [docs/CALCULATIONS.md](docs/CALCULATIONS.md): every financial formula and rule
* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): structure, API, tables, localStorage keys, components
* [docs/INSTALL_AND_UPGRADE.md](docs/INSTALL_AND_UPGRADE.md): installing alongside an older version without touching its data
* [docs/BACKUP_AND_RESTORE.md](docs/BACKUP_AND_RESTORE.md)
* [docs/VALIDATION_REPORT.md](docs/VALIDATION_REPORT.md)
