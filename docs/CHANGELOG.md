# Changelog

## 29.1.0 · 2026-12-04 · Kosh: phone, cloud and premium refresh

### Name
* New name **Kosh · Private Wealth** (Hindi/Sanskrit for treasury) with a new app icon. Internal names, the database and storage keys are unchanged, so existing data keeps working.

### Phone first
* Bottom navigation (Home, Activity, **+**, Bills, More) under 860px, respecting the iPhone safe area.
* **Quick add** sheet: expense, income, investment or transfer in a few taps, with a large amount pad, category chips sorted by your own usage, remembered last account, "Save & add another".
* Transactions, recent activity and obligations show as cards on phones; filters fold away behind a button.
* Installable web app (manifest, icons, Android shortcut to Quick add). The service worker caches only the app shell, never `/api/` data.

### Look
* Overview hero: net worth on a deep navy-to-teal gradient with gold accents, debt-to-assets bar, assets, liabilities and investments.
* Coloured accent bars on the monthly KPIs, softer background glow, card hover lift.

### Deployment and data safety
* FastAPI now serves the built web app, so phone and desktop use one address. `start.bat` replaces the two start scripts.
* Optional password login (`MYFINANCE_PASSWORD`): signed HttpOnly session cookie, 30-day sessions, login rate limiting. The Docker image refuses to start without a password.
* Automatic backup every 24 hours, keeping 30.
* `Dockerfile`, `.dockerignore` and `render.yaml` (persistent disk at `/data`). Guide in `docs/DEPLOY.md`.
* `/api/health` no longer reveals the database path.
* Laptop mode: `scripts/windows/setup_laptop.bat` (password in `kosh.env`, hidden auto-start at Windows sign-in, optional no-sleep, Tailscale HTTPS for the phone) and `stop_kosh.bat`. `start.bat` gains `setup` and `rebuild`. Guide: `docs/LAPTOP_SETUP.md`.

## 29.0.0 · 2026-12-04

First release of the v29 premium dashboard, built fresh to the v29 specification (the repository did not contain v28 source code).

### Interface
* New design system: warm off-white background, navy sidebar, teal and muted-gold accents, Source Serif 4 headings with Inter UI text and tabular numerals.
* Grouped, collapsible navy sidebar with active-page marker; mobile drawer under 860px.
* Sticky header with page title and description, current date, global search, upcoming-obligations bell and settings link.
* Responsive grids checked at 1920, 1440, 1366, 1024, 768 and 390px with no horizontal page overflow.

### Overview
* Six primary KPI cards (net worth, investments, assets, liabilities, monthly income, monthly expenses) with comparisons and sparklines shown only when history exists.
* Six secondary KPIs: monthly savings, savings rate, SIP commitments, receivables, outstanding loans, emergency fund (only when an account is flagged).
* Net Worth Trend, Asset Allocation donut, Income vs Expenses grouped bars, Portfolio Performance, Upcoming Obligations, Recent Transactions.

### Modules
Transactions & Cash Flow, Accounts & Net Worth, Investments, Investment Allocation, Portfolio Review, Insurance, Loans & EMIs, Credit Cards, People & Settlements, Upcoming Obligations (list and calendar), Goals & Budgets, Plan, Forecast, Reports & Audit, Data, Import & Settings. Every record type has add, edit and delete with confirmation.

### Data and calculations
* Shared credit limits stored per bank and counted once.
* Insurance cover never counted as an asset; only ULIP fund values.
* Transfers, reversed rows and amounts deducted at source excluded from cash flow.
* Loan EMI mark-paid and reversal adjust outstanding principal and keep an audit trail.
* Net-worth history only from explicitly captured snapshots; no synthetic history.
* Data-quality checks: uncategorised and duplicate transactions, transfers without destination, stale balances, holdings at cost, ULIPs without fund value, overdue premiums, over-limit cards, settlements exceeding amounts lent, snapshot gaps.
* Backup/restore with integrity check and automatic safety backups; validated JSON import with dry run, merge and confirmed replace.
