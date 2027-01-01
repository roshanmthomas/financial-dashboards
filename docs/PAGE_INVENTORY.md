# Page inventory (v29.29)

| Section (left) | Tabs (top) | Figures are for |
| --- | --- | --- |
| Home | `/` Today, `/?tab=trends` Month by month | today |
| My Month | `/month` `/expenses` `/money-flow` `/transactions` `/bills` `/budgets` `/close` | the month in the month bar |
| What I Have | `/accounts` `/investments` `/deposits` `/insurance` `/allocation` `/portfolio-review` | today |
| What I Owe | `/obligations` `/autopay` `/loans` `/credit-cards` `/people` | today |
| Plan Ahead | `/goals` `/plan` `/forecast` `/tax` `/leaks` | today |
| Ask Kosh | `/ask` | asked month |
| More | `/inbox` `/reports` `/data` | reports have their own month picker |

The rule: a page follows the month bar completely or not at all. Sections live in `frontend/src/lib/nav.ts`. A tab opens with one sentence, up to four figures and one main chart; the rest goes in `<More>`.

## Pages as of v29.22

Every page uses the new page hero, theme tokens and the anime universe listed (when art is on). "Month" means the page follows the header month picker.

| Group | Page | Route | Universe | Month | v29.22 changes |
| --- | --- | --- | --- | --- | --- |
| Overview | Overview | `/` | Shinobi Dawn | | Financial Story, Savings Rate, Wealth Timeline, Achievements |
| Overview | Ask Kosh | `/ask` | Shadow Gate | | companion art in the empty state |
| Money | Where Money Went | `/money-flow` | Cursed Night | ✓ | header month picker |
| Money | Email Inbox | `/inbox` | Cursed Night | | views: Needs you, Pending, Booked, Already in Kosh, Ignored |
| Money | Month-end Close | `/close` | Cursed Night | ✓ | salary card moved to Settings → Financial too |
| Money | Expenses | `/expenses` | Cursed Night | ✓ | tabs This month / Every expense / Next month budget; filters + CSV |
| Money | Transactions & Cash Flow | `/transactions` | Cursed Night | ✓ | hero, tokens |
| Money | Accounts & Net Worth | `/accounts` | Shinobi Dawn | | Wealth Timeline, Achievements |
| Money | Goals & Budgets | `/budgets` | Sky Warrior | ✓ | goal status, remaining, linked account, close / reopen |
| Money | Leaks & True Cost | `/leaks` | Cursed Night | ✓ | header month picker |
| Money | Tax | `/tax` | Shinobi Dawn | | hero, tokens |
| Wealth | Investments | `/investments` | Grand Voyage | | Realised gain tile, Portfolio Explorer |
| Wealth | Investment Allocation | `/allocation` | Grand Voyage | | hero, tokens |
| Wealth | Portfolio Review | `/portfolio-review` | Grand Voyage | | hero, tokens |
| Wealth | Post Office RDs | `/deposits` | Grand Voyage | | hero, tokens |
| Wealth | Insurance | `/insurance` | Moonlit Blade | | redesigned with the rest; every field and calculation kept; hover breakdowns now on |
| Liabilities | Loans & EMIs | `/loans` | Cursed Night | | hero, tokens |
| Liabilities | Credit Cards | `/credit-cards` | Neon Grid | | hero, tokens |
| Liabilities | People & Settlements | `/people` | Grand Voyage | | hero, tokens |
| Liabilities | Upcoming Obligations | `/obligations` | Shinobi Dawn | | hero, tokens |
| Planning | Plan | `/plan` | Sky Warrior | | hero, tokens |
| Planning | Forecast | `/forecast` | Shadow Gate | | scenario switch 6/8/11%, What-if Simulator |
| System | Reports & Audit | `/reports` | Moonlit Blade | ✓ | Financial Story; Income, Liability and Reconciliation reports; CSV/JSON export |
| System | Data, Import & Settings | `/data` | Moonlit Blade | | tabs Data, Backup, Import, Security, Integrations, Preferences, Financial, Notifications, Categories |
| — | Sign in | `/login` | Shinobi Dawn | | two-pane layout, show-password, vague errors |

Quick Add (header button and phone sheet) keeps its five modes: Expense, Income, Invest, Transfer and Owe / lend (I owe, They owe me, I paid back, They paid me).
