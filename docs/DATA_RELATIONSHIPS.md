# How Kosh's records link

Written from `backend/app/relations.py` (v29.26). Kosh shows the same map, with live counts, under **Data, Import & Settings → Links & duplicates**.

## Rules that keep figures right

1. **One payment is one transaction.** A paid due date, EMI, premium or People entry points to that row; it never adds a second one.
2. **A card spend is spending on the day it is made.** Paying the card bill is a transfer from bank to card.
3. **Money between your own accounts is a transfer**, never a spend plus income.
4. **Money lent, borrowed or repaid lives in People.** Its bank side is a linked transfer.
5. **A loan taken for someone links to that person once.** Their EMI share is then owed and netted automatically; no extra commitment or 'lent' entry.
6. **A premium is scheduled by its policy, an EMI by its loan, an instalment by its SIP or RD.** Don't also add it as a recurring bill.
7. **Cards of one bank share one limit**, held on the bank.
8. **Only a ULIP's fund value is an asset**, never the cover.

## Every link

| From | Field | To | What it means |
|---|---|---|---|
| Accounts & Net Worth (`account_snapshots`) | `account_id` | Accounts & Net Worth (`accounts`) | The account this month-end balance belongs to |
| Transactions & Cash Flow (`transactions`) | `account_id` | Accounts & Net Worth (`accounts`) | The bank account or wallet the money left (or, for income, reached) |
| Transactions & Cash Flow (`transactions`) | `to_account_id` | Accounts & Net Worth (`accounts`) | Transfers only: the account the money arrived in |
| Transactions & Cash Flow (`transactions`) | `card_id` | Credit Cards (`credit_cards`) | The card charged, or for a bill payment the card that was paid |
| Transactions & Cash Flow (`transactions`) | `person_id` | People & Settlements (`people`) | The person it was paid for, lent to or received from |
| Transactions & Cash Flow (`transactions`) | `funded_by_person_id` | People & Settlements (`people`) | Someone else paid for this spend, so you owe them |
| Investments (`sips`) | `holding_id` | Investments (`holdings`) | The fund or ETF this SIP buys |
| Investments (`sips`) | `account_id` | Accounts & Net Worth (`accounts`) | The bank account the SIP is debited from |
| Loans & EMIs (`loans`) | `account_id` | Accounts & Net Worth (`accounts`) | The bank account the EMI is debited from |
| Loans & EMIs (`loans`) | `card_id` | Credit Cards (`credit_cards`) | The card an EMI is billed to |
| Loans & EMIs (`loans`) | `for_person_id` | People & Settlements (`people`) | The person the loan was taken for, who repays you |
| Loans & EMIs (`loan_payments`) | `loan_id` | Loans & EMIs (`loans`) | The loan this EMI reduces |
| Loans & EMIs (`loan_payments`) | `transaction_id` | Transactions & Cash Flow (`transactions`) | The money movement for this EMI |
| People & Settlements (`person_entries`) | `person_id` | People & Settlements (`people`) | Who owes or is owed |
| People & Settlements (`person_entries`) | `loan_id` | Loans & EMIs (`loans`) | Their repayment of one EMI of a loan taken for them |
| People & Settlements (`person_entries`) | `account_id` | Accounts & Net Worth (`accounts`) | The bank account the money moved through |
| People & Settlements (`person_entries`) | `transaction_id` | Transactions & Cash Flow (`transactions`) | The bank side of this entry (a transfer, never spending) |
| People & Settlements (`person_entries`) | `funded_txn_id` | Transactions & Cash Flow (`transactions`) | The spend this person paid for you |
| People & Settlements (`repayment_plans`) | `person_id` | People & Settlements (`people`) | Who the instalments are with |
| People & Settlements (`person_commitments`) | `person_id` | People & Settlements (`people`) | Who the monthly amount is with |
| People & Settlements (`netting_settlements`) | `person_id` | People & Settlements (`people`) | Whose month was settled |
| Post Office RDs (`recurring_deposits`) | `paid_via_person_id` | People & Settlements (`people`) | The person who deposits it for you |
| Credit Cards (`credit_cards`) | `group_id` | Credit Cards (`card_groups`) | The bank whose single credit limit this card shares |
| Insurance (`insurance_policies`) | `pay_card_id` | Credit Cards (`credit_cards`) | The card the premium is charged to |
| Insurance (`insurance_policies`) | `pay_account_id` | Accounts (`accounts`) | The bank the premium is paid from |
| Insurance (`premium_payments`) | `policy_id` | Insurance (`insurance_policies`) | The policy this premium paid |
| Insurance (`premium_payments`) | `account_id` | Accounts & Net Worth (`accounts`) | The bank account the premium was paid from |
| Insurance (`premium_payments`) | `card_id` | Credit Cards (`credit_cards`) | The card the premium was charged to |
| Insurance (`premium_payments`) | `transaction_id` | Transactions & Cash Flow (`transactions`) | The expense recorded for this premium |
| Goals & Budgets (`goals`) | `linked_account_id` | Accounts & Net Worth (`accounts`) | The account holding this goal's savings |
| Upcoming Obligations (`recurring_obligations`) | `pay_card_id` | Credit Cards (`credit_cards`) | The card this bill is charged to |
| Upcoming Obligations (`recurring_obligations`) | `pay_account_id` | Accounts (`accounts`) | The bank this bill is paid from |
| Upcoming Obligations (`obligation_marks`) | `transaction_id` | Transactions & Cash Flow (`transactions`) | The payment that settled this due date |
| Upcoming Obligations (`obligation_marks`) | `person_entry_id` | People & Settlements (`person_entries`) | The repayment that settled this due date |
| Upcoming Obligations (`obligation_marks`) | `premium_payment_id` | Insurance (`premium_payments`) | The premium that settled this due date |
| Email Inbox (`inbox_items`) | `transaction_id` | Transactions & Cash Flow (`transactions`) | The transaction this email became or matched |

## Links kept by name or number

These have no database key, so only this check guards them.

| From | Field | To | How |
|---|---|---|---|
| Transactions & Cash Flow (`transactions`) | `category` | categories | Matched by name and type |
| Goals & Budgets (`budgets`) | `category` | categories | Matched by name |
| Settings · Categories (`category_rules`) | `category` | categories | Matched by name |
| Upcoming Obligations (`obligation_marks`) | `source + source_id` | the scheduled item | The SIP, loan, policy, card, bill, repayment plan, RD or person the due date belongs to |
| People & Settlements (`netting_settlements`) | `entry_ids` | person entries | The ledger rows a settled month wrote |
| Email Inbox (`inbox_items`) | `account_last4` | accounts | Matched by last 4 digits |
| Email Inbox (`inbox_items`) | `card_last4` | credit cards | Matched by last 4 digits, including a card's other digits |

## What the check does

- **Certain**: proven by a bank reference, policy number, card digits, or a link to a deleted record. Starts ticked.
- **Likely / Please check**: a suggestion. Nothing happens unless you tick it.
- **Preview** runs the fixes, measures the totals that move, and undoes them. **Apply** makes a backup named `pre-relations` first and does everything or nothing. To go back, restore that backup.
- A balance you typed in after the payment's date is treated as the true figure and is not moved.
- 'These are different' hides a finding; 'Show … you marked as fine' brings them back.
