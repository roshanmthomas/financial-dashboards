# Changelog

## 29.6.0 · 2026-12-07 · One change updates every page

### Money moves balances
* Transactions entered in the app now move the stored figures every page reads: income raises the account balance; expenses, investments and EMIs lower it (or raise the card outstanding when charged to a card); a transfer moves both accounts, or lowers the card outstanding when it pays a card. Editing, deleting or reversing a transaction undoes exactly what it applied (`backend/app/ledger.py`).
* Safety: imported, restored and older rows never move balances, and a row dated before an account's "balance as of" date is treated as already included. Typing a new balance sets its as-of date to today.

### One action, every linked figure (`backend/app/sync.py`)
* **Card bill paid**: the dialog asks for the amount and the account it was paid from. Card outstanding, bank balance, net worth, the obligation and (as before) linked EMIs and friends' repayments all update together. Undo reverses all of it.
* **Loan EMI**: can be marked paid straight from Upcoming obligations (same path as the Loans page); the paying account's balance now goes down too. Each EMI row names its month. The Loans page now offers the oldest unpaid EMI first, warns about missed months and can mark earlier missed EMIs paid in one go, so a paid month no longer leaves last month showing as overdue.
* **Insurance premium**: paying (from Obligations or "Record premium") adds a premium payment, an expense in cash flow, lowers the paying account and moves the policy's next due date on. Deleting the payment puts everything back.
* **Recurring bills** become expenses; **repayments** you make become settlements in People; **SIP and RD instalments** count as investments; **monthly netting** rows settle through the People netting.
* Every row on Upcoming obligations has a "Mark paid" button.

### Screens stay fresh
* Other open tabs refetch after a change, and a tab refetches when you come back to it (e.g. after a change made on the phone).
* Tests in `backend/tests/test_sync.py` make one change and check every page's figures moved together and back on undo.


## 29.4.0 · 2026-12-07 · Olive & teal theme, visual summaries

### Look
* New **olive & teal** palette across the app: forest-teal sidebar and hero, olive-brass accents, sage-ivory background. Chart colours were re-picked and checked with a colour-vision-deficiency validator (every adjacent pair stays distinguishable); every chart keeps a legend and a table view.

### Pages that were lists now lead with a visual summary (the full table is still one tap away)
* **Insurance:** KPI tiles (active share ring, annual premium, life cover marked "not an asset", health cover, ULIP fund value with active/inactive split), a 12-month premium outflow chart scheduled from each active policy's next due date and frequency, protection by type, ULIP fund values (inactive plans striped), a renewals agenda and policy cards with a Cards/Table switch.
* **Loans & EMIs:** outstanding with a repaid ring, repaid vs outstanding bar per loan, EMI split donut, debt-free timeline (EMIs left), principal vs interest from recorded payments, and progress rings on each loan.
* **Credit Cards:** utilisation per bank with 30% and 50% markers (shared limits counted once), outstanding by card, upcoming card bills, a utilisation ring per bank and card-style tiles (Cards/Table switch).
* **People & Settlements:** "who owes whom" diverging bars and friend EMI cards with instalments-received rings.
* **Upcoming Obligations:** cash needed by month, stacked by type, and the mix by type.

### Motion
* Rings draw, bars grow from zero, tiles and agenda rows rise in a short stagger, card tiles lift with a light sheen on hover. All of it is switched off by the reduced-motion setting.

### Demo data
* `scripts/demo_data.py` adds a fictional inactive ULIP and a fictional friend's card EMI so these visuals can be previewed.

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
