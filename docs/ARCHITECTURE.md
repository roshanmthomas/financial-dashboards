# Architecture and baseline record

## Folder structure

```
backend/
  app/
    main.py         FastAPI app, validators, analytics/obligation/data endpoints
    models.py       SQLAlchemy models (22 tables)
    crud.py         Generic validated CRUD routers built from the models
    analytics.py    All financial calculations
    obligations.py  Upcoming-obligation generation
    quality.py      Data-quality and reconciliation checks
    data_io.py      Backup, restore, JSON export and validated import
    database.py     Engine/session; MYFINANCE_DB and MYFINANCE_BACKUP_DIR
  tests/            pytest suite (temporary database)
  requirements.txt
frontend/
  src/app/          One folder per page (App Router), layout.tsx, globals.css
  src/components/   AppShell, ui.tsx, DataTable, forms, charts, domain widgets
  src/lib/          api client, formatting, navigation, form field definitions, types
scripts/            demo_data.py, validate_windows.ps1/.bat
docs/
```

## SQLite tables

| Table | Purpose |
|---|---|
| accounts | Bank, cash, wallet, FD, RD, EPF, PPF, NPS and other asset balances |
| account_snapshots | Per-account balance at each snapshot date |
| networth_snapshots | Month-end totals; the only source for history charts |
| categories | Transaction categories per type |
| transactions | Income, expenses, investments, loan payments, transfers |
| holdings | Stocks, ETFs, mutual funds, gold, bonds, other |
| sips | SIP schedules |
| allocation_targets | Target % per allocation bucket |
| loans, loan_payments | Loans and EMI payments (paid/reversed) |
| people, person_entries, repayment_plans | Receivables, payables, settlements, offsets, plans |
| card_groups, credit_cards | Bank-level shared limits and cards |
| insurance_policies, premium_payments | Policies and premium history |
| goals, budgets | Goals and monthly category budgets |
| recurring_obligations, obligation_marks | Custom bills and paid status of generated instances |
| import_history | Backups, imports and restores |
| settings | Key/value settings (reserved) |

The schema is created with `create_all`, which only adds missing tables. There is no automatic reset or destructive migration.

## API

* `GET/POST /api/{resource}`, `GET/PATCH/DELETE /api/{resource}/{id}` for: accounts, account-snapshots, networth-snapshots, categories, transactions, holdings, sips, allocation-targets, loans, people, person-entries, repayment-plans, card-groups, credit-cards, insurance-policies, premium-payments, goals, budgets, recurring-obligations. `loan-payments` is read-only (use pay/reverse).
* Analytics: `/api/analytics/{overview,position,networth-history,cashflow,month-summary,investment-contributions,portfolio,sips,credit,loans,people,budgets,allocation-review,forecast,expense-report,quality}`
* `/api/obligations/upcoming`, `POST /api/obligations/mark`
* `POST /api/loans/{id}/pay`, `POST /api/loan-payments/{id}/reverse`
* `POST /api/snapshots/capture`, `GET /api/accounts/{id}/history`
* Data: `GET /api/data/export`, `POST /api/data/import`, `GET/POST /api/data/backups`, `POST /api/data/restore`, `GET /api/data/history`, `GET /api/data/info`, `GET /api/health`

Interactive API docs: <http://127.0.0.1:8000/docs>.

## Serving, login and backups (29.1)

* When `frontend/out/index.html` exists (or `MYFINANCE_WEB_DIR` points at a build), FastAPI mounts it at `/` after all `/api` routes. The frontend calls the API on the same origin.
* `app/auth.py`: when `MYFINANCE_PASSWORD` is set, a middleware returns 401 for every `/api` route except health and the auth endpoints unless the `myfinance_session` cookie carries a valid HMAC-signed, unexpired token. The web app sends 401s to `/login/`.
* `data_io.start_auto_backup_thread()`: a daemon thread that writes `finance-<time>-auto.db` when the newest automatic backup is older than `MYFINANCE_AUTO_BACKUP_HOURS`, and prunes automatic backups beyond `MYFINANCE_AUTO_BACKUP_KEEP`. Manual and safety backups are never pruned.
* PWA: `public/manifest.webmanifest`, `public/sw.js` (network-first app shell, bypasses `/api/`).

## Browser localStorage keys

| Key | Purpose |
|---|---|
| `myfinance.v29.sidebarCollapsed` | `"1"` when the sidebar is collapsed |
| `myfinance.v29.quickAddAccount` | Account id last used in Quick add |

No financial data is kept in the browser. Every read and write is wrapped so the app works when storage is unavailable.

## Navigation

Grouped sidebar (Overview · Money · Wealth · Liabilities · Planning · System), collapsible on desktop, a slide-in drawer below 860px. The header shows page title, description, date, a global search (pages and transactions), an upcoming-obligations bell (next 7 days) and a settings link.

## Reusable components

| Component | File |
|---|---|
| AppShell, AppSidebar, AppHeader | `components/AppShell.tsx` |
| PageHeader, SectionTitle, KPICard, MiniKPI, TrendIndicator, Sparkline, ChartCard, CurrencyDisplay, StatusBadge, EmptyState, LoadingState, ErrorState, Alert, ProgressIndicator, SearchInput, DateRangePicker, FilterBar, Tabs, Segmented, StatLine | `components/ui.tsx` |
| DataTable (sorting, pagination, horizontal scroll) | `components/DataTable.tsx` |
| Modal, ConfirmationDialog (optional typed confirmation), FormSection, ResourceForm, useResourceEditor | `components/forms.tsx` |
| NetWorthChart, DonutChart (asset & SIP allocation), CashFlowChart, PortfolioPerformanceChart, SavingsRateChart, HBarChart, StackedBarChart, WaterfallChart, SimpleLineChart, ChartTooltip, Legend | `components/charts/index.tsx` |
| ObligationList, ObligationTable, RecentTransactions, LoanProgressList | `components/domain.tsx` |

## Design tokens

Defined as CSS variables in `frontend/src/app/globals.css`: background `#F5F4F0`, surface `#FFFFFF`, text `#24313A`, navy `#172B3A`/`#243F50`, teal `#287C75`, gold `#B18B50`, positive `#27836C`, negative `#C15D54`, muted `#7D898E`, border `#E8E7E1`. Headings and headline figures use Source Serif 4; interface text uses Inter with tabular numerals.

Chart series colours follow a fixed order checked with a colour-vision-deficiency validator (adjacent pairs ΔE ≥ 8). The brand navy and teal sit below that validator's chroma floor, so every chart also has a legend and tooltips and identity never relies on colour alone.
