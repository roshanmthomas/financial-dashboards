# Changelog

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
