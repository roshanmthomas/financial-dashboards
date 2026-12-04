# Kosh · Private Wealth (MyFinance v29)

A private personal-finance and wealth dashboard that works on your phone and
your computer. *Kosh* (कोश) means treasury.

* **Frontend:** Next.js 15 (App Router) · React 19 · TypeScript · Recharts 3 · lucide icons
* **Backend:** FastAPI · SQLAlchemy 2 · SQLite (`backend/finance.db`)
* **One app:** FastAPI serves the built web app and the API from one address, so phone and desktop share the same data.
* **Run it:** in the cloud (Render, with a password and a persistent disk) or on your own PC. See [docs/DEPLOY.md](docs/DEPLOY.md).
* **Privacy:** your data lives only in your own SQLite file (on your PC or your private Render disk). No third-party database, no analytics trackers. Fonts are bundled at build time.
* **Phone:** installable as a home-screen app with a bottom bar and a **+** button that records an expense in a few taps.

> **About this version.** v29 was built fresh to the v29 design and data-integrity specification. The repository did not contain the v28 source, so there was no earlier code to migrate. If you have an existing v28 `finance.db`, read [docs/INSTALL_AND_UPGRADE.md](docs/INSTALL_AND_UPGRADE.md) before pointing v29 at it.

## Modules

| Area | Pages |
|---|---|
| Overview | Six primary KPIs with month-on-month comparison and sparklines (only when history exists), six secondary KPIs, Net Worth Trend, Asset Allocation, In## Requirements

* Python 3.11 or newer
* Node.js 20 or newer (22 LTS recommended)

## Run it

### Windows laptop + phone anywhere (recommended)

Follow [docs/LAPTOP_SETUP.md](docs/LAPTOP_SETUP.md): run `scripts\windows\setup_laptop.bat` once. Kosh then starts with Windows, and your phone reaches it over mobile data through Tailscale.

### Windows: double-click `start.bat`

The first run installs everything and builds the web app, then serves Kosh at
<http://127.0.0.1:8000>. Your data is `backend\finance.db`. 

### macOS / Linux

```bash
cd frontend && npm ci && npm run build && cd ..
cd backend && python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000>.

### Cloud (phone anywhere)

Deploy the included `render.yaml` blueprint on Render. Full steps, the phone
home-screen install and Tailscale option are in [docs/DEPLOY.md](docs/DEPLOY.md).

### Development (hot reload)

Run uvicorn as above, then `cd frontend && copy .env.local.example .env.local && npm run dev` and open <http://localhost:3000>.

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `MYFINANCE_DB` | `backend/finance.db` | Path to the SQLite database |
| `MYFINANCE_BACKUP_DIR` | `<db folder>/backups` | Where backups are written |
| `MYFINANCE_PASSWORD` | not set | Turns on the login screen (required in the cloud) |
| `MYFINANCE_SECRET` | derived from password | Signs login sessions |
| `MYFINANCE_AUTO_BACKUP_HOURS` / `_KEEP` | `24` / `30` | Automatic backup interval and how many to keep |
| `MYFINANCE_CORS` | `http://localhost:3000,http://127.0.0.1:3000` | Extra origins for `npm run dev` |
| `NEXT_PUBLIC_API_URL` | empty (same address) | Only for `npm run dev` |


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
