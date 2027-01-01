# Financial calculations

All figures are computed in `backend/app/analytics.py` from recorded data. Nothing is estimated to fill gaps. Money is in INR, summed in full precision and rounded to 2 decimals for display.

## Net worth

```
Net worth = Total assets − Total liabilities
```

**Total assets**
* Accounts that are not archived and have *Include in net worth* ticked: savings, current, cash, wallet, FD, RD, EPF, PPF, NPS and other assets. A negative balance (overdraft) is moved to liabilities.
* Holdings at current value (see Portfolio).
* ULIP fund value of **active ULIP policies only**, when a fund value is recorded.
* Receivables: the positive net balance of each person (see People).

**Total liabilities**
* Outstanding principal of active loans.
* Credit card outstanding (sum of cards; limits play no part).
* Payables: the negative net balance of each person.
* Overdrafts.

**Never counted:** insurance sum assured or life cover, health cover, traditional/LIC maturity values, archived accounts and holdings.

**Total investments** = holdings + ULIP fund values + EPF + PPF + NPS + fixed and recurring deposits. Bank, cash and wallet balances are not investments.

**Asset allocation** shows tracked assets (everything above except receivables) grouped into stocks, mutual funds, ETFs, ULIPs, EPF, PPF, NPS, deposits, bank & cash, gold, bonds and other. Each holding appears in exactly one group, so nothing is counted twice.

## Balance sync (29.6)

Account balances and card outstanding are stored figures. A transaction entered in the app applies its effect to them once (`ledger.py`), and records what it applied so an edit, delete or reversal undoes exactly that. Imported and older rows, and rows dated before the account's `balance_as_of`, do not move balances. Card EMIs marked paid do not raise the card outstanding again (the bank already billed them). All pages read these stored figures through `analytics.position`, so net worth, Accounts, Credit cards and the Overview always agree.

## Portfolio

```
Current value      = units × current price        (when both recorded)
                   = current value (manual)       (otherwise, when recorded)
                   = invested amount              (otherwise; flagged "valued at cost")
Unrealised gain    = Current value − Invested amount
Return %           = Gain ÷ Invested amount × 100  (blank when invested ≤ 0)
```

Portfolio performance over time is drawn only from month-end snapshots, which store the portfolio's invested amount and market value at capture time. Without two snapshots the chart shows the current position by asset class instead.

## Cash flow

Each transaction has a type: income, expense, investment, loan payment or transfer. (The personal / shared split was removed in 29.16: every expense is your spending, except spends paid for someone else, which are money lent.)

```
Left (cash_left) = Income − Expenses − Investment contributions − Loan payments
Saved            = Investments + Loan principal repaid + Kept in the bank
Kept in the bank = max(0, Left − money that left the bank with no record)
Savings rate     = Saved ÷ Income × 100   (blank when income is 0)
```

"Saved" is one figure on every page (Overview, Transactions, Reports, Where Money Went, Plan, Forecast). Money that the Month-end close shows leaving a bank account with no record is never counted as saved. Loan interest is a cost; principal is a saving. For an EMI recorded by hand, the split is estimated from the loan with that EMI (outstanding principal × monthly rate).

Excluded from every cash-flow figure:
* **Transfers** between your own accounts (including paying a credit-card bill from a bank account). The API rejects a transfer without a destination.
* **Reversed** transactions.
* Rows flagged **Already deducted at source**, e.g. EPF deducted from salary when you record *net* salary as income. This prevents EPF being deducted twice.

Monthly income/expense KPIs on the Overview are month-to-date. Expenses are compared with the same days of last month (1–8 Dec against 1–8 Nov), only when last month has transactions.

### What a month's salary pays (29.29, replaces the 29.28 "left")

`left = money in − card bills due in the month − bank, UPI and cash spends − SIPs and savings paid − bank EMIs paid − paid back to people − still to pay from the bank − own share of chits + people's shares`

- Card bill of a month: what was paid, else the statement amount typed, else worked out from the card balance once the statement is out, else the recorded spends, EMIs and premiums of that billing cycle.
- An instalment (SIP, EMI, premium) counts in the month it is due, even if it was paid a few days early.
- `spent` is a different question and is unchanged: every spend on the day it was made.

### Free to spend (29.29)

`free = bank, cash and wallet balances (no emergency fund) − unpaid card bills due before the next salary − swipes already on later bills − SIPs, EMIs, premiums and dues leaving the bank before the next salary`

What people should pay back is shown but never added before it arrives. EMIs on next month's card bills wait for next month's salary.

### Autopay and people (29.29)

- Autopay books an item on its due date through the same code as "Mark paid". Nothing due before the month it was switched on is booked. An email or statement row for the same card or bank within 5 days and 2% confirms it.
- Keep ready: for each bank account, all debits within 7 days of the next one.
- Person, now = ledger balance − EMIs and card bills due after this month ± this month's set amounts if not set off yet.

### Month summary (29.28)

`GET /api/money/month` adds no new figure. Income − fixed bills − personal spending − invested − EMIs − repaid to people − still to pay − own share of chits + what people pay for their EMIs = left, the same `left` as `month_plan`. Fixed bills are spends that pay a set commitment or sit in a fixed category (rent, premiums, fees); all other spends are personal. Their sum is the one monthly expense.

Ideas to spend less use the chosen month (the month before it until the 15th of the current one). "Usual" is the average of up to three earlier months with records. A category is offered once, so the ideas can be added up.

## Credit cards

Each bank has one **shared limit** (`card_groups`). Cards belong to a bank.

```
Bank utilisation  = Σ outstanding of the bank's cards ÷ bank's shared limit × 100
Total limit       = Σ shared limit per bank   (once per bank, never per card)
Overall utilisation = Σ outstanding ÷ Total limit × 100
```

Levels: under 30% healthy, 30–50% elevated, 50% and over high.

## People and settlements

Per person:
```
Receivable side = lent − settlements received − offsets
Payable side    = borrowed − settlements paid − offsets
Net             = Receivable side − Payable side
```
A positive net is a receivable (asset); a negative net is a payable (liability). Each settlement is one entry and reduces the balance once. Offsets cancel equal amounts on both sides and leave the net unchanged. A data-quality check flags settlements larger than the amount lent or borrowed.

## Loans

* Repayment progress = (principal − outstanding principal) ÷ principal.
* **Mark EMI paid** stores a payment with principal and interest components (they must add up to the amount), lowers outstanding principal by the principal component, and optionally records a loan-payment transaction. The same due date cannot be marked paid twice.
* **Reverse** marks the payment reversed, adds the principal component back, and marks its transaction reversed. Records are kept for audit.

## Snapshots and comparisons

* *Capture snapshot* stores total assets, liabilities, net worth, total investments, portfolio invested and market value, plus every account's balance, under a date. An existing snapshot for the same date is only replaced after explicit confirmation.
* The Net Worth Trend uses the latest snapshot in each month. Months without a snapshot are left out, never interpolated.
* Overview comparisons for net worth, investments, assets and liabilities use the most recent snapshot dated before the current month. With no such snapshot, no comparison is shown.

## Obligations

Generated from schedules, never stored: SIP debit days, loan EMI days, insurance next-due dates stepped by premium frequency, card due days (statement amount, or current outstanding labelled *estimated*), repayment plans where you pay, and custom recurring obligations. Status is paid, overdue, due today, due soon (7 days) or upcoming. This month's past SIP dates stay listed until marked paid or skipped.

A transaction recorded by hand, from a statement or from Gmail pays an instalment when it is the same type (SIP/RD → investment, EMI → loan payment, premium/bill → expense), the amount is within 2% (or ₹1), and it is dated in the due month or within 7 days of the due date. Each row pays one instalment, nearest date first; rows already linked by Mark paid are left out. Matched instalments count as paid on every page. "Not this payment" stores a `not_matched` mark so that instalment is never auto-matched. On the Loans page a matched EMI offers **Link**, which records the loan payment against that row (outstanding principal goes down; no second transaction).

## Budgets, goals, plan and forecast

* Budget actual = expenses in that category for the month (scope-filtered).
* Goal progress uses the linked account's balance when linked, otherwise the recorded saved amount. Needed per month = remaining ÷ months to target date.
* Plan capacity = average of (savings + investment contributions) over the last up to three complete months with transactions.
* Forecast is labelled as a projection: investments compound monthly at the assumed annual return and receive the monthly addition; other assets and liabilities are held flat.
