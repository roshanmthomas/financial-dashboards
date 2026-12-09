# Transactions from Gmail, three times a day (v29.19)

Kosh reads the alert emails your banks, cards, CRED and Groww send, at **8 AM, 1 PM and 8 PM India time**, and turns them into transactions. It runs inside Kosh on the laptop, so there is nothing else to schedule: while Kosh is running it checks every minute whether a run time has passed. If the laptop was off at 8 AM, that check runs as soon as Kosh starts again.

## One-time setup (about 5 minutes)

1. Make sure **2-Step Verification** is on for your Google account (myaccount.google.com → Security). App passwords need it.
2. Open **https://myaccount.google.com/apppasswords**, type the name `Kosh`, press **Create**, and copy the 16-letter password.
3. On the laptop, double-click **`scripts\windows\setup_gmail.bat`**. Enter your Gmail address and paste the app password. It checks that Gmail accepts it, saves it in `kosh.env` and restarts Kosh.
4. Open **Kosh → Email Inbox**. The first check looks at the last 7 days.

To stop it, remove the two `KOSH_GMAIL_…` lines from `kosh.env` (or add `KOSH_MAIL_SYNC=off`) and restart Kosh. To revoke access completely, delete the app password at myaccount.google.com/apppasswords.

## What Kosh does with each email

| Email | What happens |
|---|---|
| A transaction already in Kosh (same amount within 2 days on the same account or card, e.g. added by Quick add or Mark paid) | Marked **Already in Kosh**. Nothing is added twice. |
| A SIP, RD, loan EMI, premium, bill or repayment due around that date for that amount (2% or ₹1) | **Marked paid** through the same code as the Mark paid button, so next due dates, loan balance and Upcoming obligations all move. |
| Groww "SIP: Units allocated" | Marks that SIP instalment paid, from the account set on the SIP. The bank's own debit for it is then a duplicate. |
| A debit from one of your accounts and a credit of the same amount into another (same day, same UPI reference when both show one) | One **transfer**. Never income or spending. |
| A bank debit to CRED / a card bill, plus the card's "payment received" or CRED's "payment was successful" email | One **card bill payment** (a transfer): card outstanding and the bank go down, and the card's bill is marked paid. The bank debit waits up to 3 days for the card's email so Kosh knows which card. |
| A card spend or merchant payment whose category Kosh knows (Swiggy, Amazon, fuel, your own rules...) | Booked as a **spend** on that card or account. |
| Everything else | Goes to **Needs you** with a suggestion. |

**Needs you** gets: money from or to people (a repayment, your share of a cost, or a loan?), salary-like credits, cards or accounts Kosh doesn't know (add their last 4 digits), uncategorised spends, ATM cash, and emails Kosh couldn't fully read. Press **Book it** and choose Spend, Money in, Person, Transfer, Card bill or Investment. For a spend, tick "Next time, book … as this category" and Kosh adds a category rule, so the same shop is booked by itself from then on.

Every booked email has **Undo**, which takes back exactly what was written (the transaction, the mark, the loan payment or the People entry) and leaves the email waiting for you.

Amounts and dates always come from the email. Kosh never estimates a missing amount.

## Banks it reads today

Formats taken from the alerts in your mailbox in December 2026:

- HDFC Bank InstaAlerts: UPI debits and credits, NEFT deposits, credit card spends, ATM withdrawals
- Axis Bank: account debits and credits, credit card spends
- ICICI Bank credit cards: spends and payments received
- CRED: "your credit card bill payment was successful"
- Jupiter (Federal Bank savings): money credited
- Groww: mutual fund and stock SIP confirmations

Kotak, SBI Card, BOBCARD and Scapia emails that read like a transaction still arrive in **Needs you** ("Kosh couldn't read every detail"), so nothing is missed. Send a sample to add a proper reader for them. If a bank emails from an address not on the list, add it in `kosh.env`: `KOSH_MAIL_EXTRA_SENDERS=alerts@bank.example`.

## Privacy

- Gmail is opened **read-only** over IMAP and each email is fetched with `BODY.PEEK`, so nothing is marked read, moved, labelled or sent.
- Only emails from the bank and card senders listed above are fetched; offers and promotions are skipped.
- The app password lives only in `kosh.env` on the laptop. It is never in the database, backups or the browser.
- Kosh keeps the amount, date, last 4 digits, payee and a short line of each alert; not the whole email.

## Settings (kosh.env)

| Setting | Default | Meaning |
|---|---|---|
| `KOSH_GMAIL_ADDRESS` | — | Your Gmail address |
| `KOSH_GMAIL_APP_PASSWORD` | — | The 16-letter app password |
| `KOSH_MAIL_TIMES` | `08:00,13:00,20:00` | Run times, India time |
| `KOSH_MAIL_FIRST_DAYS` | `7` | How far back the very first check looks |
| `KOSH_MAIL_EXTRA_SENDERS` | — | More alert senders, comma separated |
| `KOSH_MAIL_SYNC` | on | `off` stops the schedule |

Each run reads from 2 days before the last successful run, so a late email is never missed; emails seen before are skipped by their Message-ID.
