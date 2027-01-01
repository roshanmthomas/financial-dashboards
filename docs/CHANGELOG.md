# Changelog

## 29.30.1 · 2027-01-01 · No blank page after an update

- After an update the old Kosh program could keep running and serve the new screens, which then stopped with "Application error". `start.bat` now stops a running Kosh before it rebuilds and starts.
- The screens check the program's version. If they differ, Kosh says what to do instead of failing.
- A fault in one page shows a message on that page, and the menu keeps working.
- Pages are checked with the laptop on each visit, so an old saved page is not mixed with new files.

**Upgrade**: `scripts\windows\stop_kosh.bat`, `git pull`, `start.bat`.

## 29.30.0 · 2027-01-01 · Glass look

- **Glass** (dark) and **Glass Light**: cards, tabs, sidebar, top bar and dialogs are see-through frosted panes over one soft emerald, blue and violet backdrop. Layouts and figures are unchanged. The sun/moon button switches between the two.
- Each setup moves to Glass once, keeping dark or light and any artwork. The earlier themes are still in Settings, under Preferences, and a later choice is kept.
- With artwork on, the picture stays sharp in the page header and becomes soft coloured light behind the glass elsewhere.
- Solid panes are used when the device asks for less transparency or more contrast.

**Upgrade**: `scripts\windows\stop_kosh.bat`, `git pull`, `start.bat`.

## 29.29.0 · 2027-01-01 · Card due dates, autopay, free to spend, people

- **Each month's salary pays the card bills due in that month.** January's "left" takes off the bills due in January (mostly December's swipes), not the cards swiped in January. A swipe after the statement day is on the next bill. "What you spent" is still counted on the day, as before.
- **Autopay** (What I Owe → Autopay): say once which card or bank pays each SIP, premium, subscription, bill and bank EMI. On its date Kosh marks it "Auto paid" and it lands on that card's bill or leaves that bank. The email or statement row for the same payment confirms it and is not added again. "Not paid" takes it back.
- **Add a subscription** with a name, amount, day and card or bank. Statement day, due day and this month's bill for every card are on the same page.
- **Keep this much in your bank**: how much each account needs and by which date, on Home, Upcoming bills and as a phone alert 3 days before, and the day before when the account is short.
- **Free to spend**: bank money minus every unpaid card bill, every swipe already on a later bill, and everything else due before the next salary. Shown step by step on Home and Bank & net worth, and in the sidebar.
- **People**: one line per person, "Owes you now" or "You owe now", with future EMIs apart. Money is marked only here: it closes the oldest EMI first. Card EMIs are marked with the card bill. Monthly dues on both sides are set off by themselves for people you settle with.
- **Tabs are coloured buttons** with the open one filled, and the sidebar lists the pages of the open section.
- **Much faster, and no lasting "Request failed (502)"**: several figures asked for together slowed each other down badly. They are now worked out one after another, and the heaviest calculations do far less work. If the laptop does not answer, pages try again by themselves. Saving is never repeated by itself.
- A card paid more than its balance can be edited again. Correcting a card's due day keeps the bills and EMIs already marked.
- New columns (added at start-up after the usual backup): autopay and bank fields on SIPs, policies, bills and loans; `people.auto_net`; `netting_settlements.cash_paid`; `obligation_marks.auto`, `.confirmed`. New endpoints: `/api/autopay`, `/api/autopay/keep-ready`, `/api/people-now`, `/api/people/{id}/money`.

**Upgrade**: `scripts\windows\stop_kosh.bat`, `git pull`, `start.bat`.

## 29.28.0 · 2027-01-01 · My Month, and calmer tabs

- **My Month**: a new section where every figure is for the one month you pick. Tabs: Summary, Spending, Where it went, Transactions, Bills, Budgets, Month-end check. The month picker sits under the tabs and stays when you reload.
- **Month summary** reads like a statement: money in, fixed bills, personal spending, EMIs, investments, bills still to pay, and what is left. Every line opens its details and the last line equals "left" on every other page.
- **Spend less next month**: fees paid, categories above your own usual, repeat charges, and 20% trims marked as examples. Tick the ones you will do, see what you would keep and how far that takes your first goal, and set a budget limit in one tap.
- **Fixed, months that did not change**: the Transactions story and list, card spends, settling with people, and the "every rupee" row on the Overview ignored the chosen month or had their own.
- **Seven sections on the left** (Home, My Month, What I Have, What I Owe, Plan Ahead, Ask Kosh, More) instead of 24 links; pages of a section are tabs across the top. All old links still work.
- **Home** shows only where you stand today, plus a Month by month tab. The month picker moved from here to My Month.
- **Calmer tabs**: at most four figures, one main chart, and the rest under "Show". A few boxes that repeated a figure shown elsewhere on the same tab were dropped. Goals and Bills got their own tabs, and card spends moved from Credit cards to My Month, Bills.
- Month-end check: a finished month no longer stays open because of bills that fell due later.
- New endpoints: `GET /api/money/month`, `GET /api/money/month-rows`. No database change; no existing calculation changed.

**Upgrade**: `scripts\windows\stop_kosh.bat`, `git pull`, `start.bat`.

## 29.27.0 · 2027-01-01 · Midnight Emerald, dark and light

- **Two new themes on every tab**: Midnight Emerald (dark) and Emerald Light. Same layouts and figures; new colours, sans-serif figures, emerald hero, buttons and card faces.
- **Sun/moon button** in the header, on phones too, switches between the two. The choice is saved for every device, like any theme.
- A one-time card offers the new design. Your current theme stays until you pick one.
- Fixed in all dark themes: small grey text on Month-end Close and Leaks, and the axis labels of the Plan retirement chart, were almost invisible.

**Upgrade**: `scripts\windows\stop_kosh.bat`, `git pull`, `start.bat`.

## 29.26.0 · 2027-01-01 · Links between tabs, and duplicates

- **Data → Links & duplicates**: finds payments, people, cards, accounts and policies recorded twice, commitments counted in two tabs, and missing or broken links. Every fix is previewed with the totals it moves, backed up first, and applied all or nothing.
- **Email import no longer books a payment twice** when it was already marked paid without naming the bank; the email fills in the bank instead.
- **Statement import** recognises a row already in Kosh up to 2 days off the posting date, and no longer skips a second equal spend on the same day.
- **Cards can hold their other numbers** ("Other numbers of this card"), so alerts for a second number reach the same card.
- Deleting a SIP, loan, policy, bill, card, RD, plan or person also removes its paid ticks, so a new record can't inherit them.
- `docs/DATA_RELATIONSHIPS.md` lists every link. One new empty column (`credit_cards.also_last4`) is added at start-up after the usual backup.

**Upgrade**: `scripts\windows\stop_kosh.bat`, `git pull`, `start.bat`.

Checks added from a month of real use:
- **Last month's bill paid again.** A card bill ticked paid without an amount used to leave its statement figure on the card, so the next month offered the same amount. Ticking a bill now settles its statement, and the check moves a payment already recorded this way to the bill it belongs to.
- **Loan balance one EMI too low.** Found by comparing the outstanding with the EMIs left.
- **Old debts that moved a bank.** Entering what someone already owed could take that amount out of a bank that day. The debt stays; the bank movement goes.
- **An EMI both netted and received in a bank**, and **RDs paid through someone** that are also a monthly commitment.
- Fewer false alarms: relatives with similar names, commitments that have ended, and categories Kosh writes itself.

Also fixed:
- A JSON export that contained payments could not be imported again. It now restores fully, including what each payment moved.
- Typing a new bank or card balance now dates it today even when the form sends the old date back.

## 29.25.0 · 2026-12-14 · Retirement, life goals and a month picker on Overview

- **Plan page rebuilt as a planner** (`/api/planner`, `backend/app/planner.py`): retirement corpus needed vs projected (age, retire age, life expectancy, expense, inflation, returns, SIP step-up, EPF are all planning inputs), a corpus-by-age chart, and the extra SIP needed.
- **Goals know what they are**: home (price range, loan share, rate, tenure, stamp duty → down payment, EMI and EMI share of take-home), bike/car, marriage, travel (trips a year × cost per trip), education, emergency. A target of 0 means "amount not set yet": Plan lists every missing input instead of guessing.
- **Pause / Resume goals** (`POST /api/goals/{id}/pause|resume`) next to Close / Reopen, on Plan and Goals & Budgets. Paused goals stay out of what goals need each month.
- **Insurance adequacy**: life cover (active term/ULIP/LIC/endowment sums) vs 10× yearly income + loans + planned home loan; health cover vs the cover you want.
- **"As soon as I can afford it" goals**: Plan suggests the earliest date from what you put away, after dated goals, one goal after another in priority order.
- **Interest-only loans renewed yearly (gold loans)**: no EMI; the year's interest falls due on the renewal date in Upcoming obligations and the month plan; "Pay interest & renew" on Loans, and anything paid above the interest closes part of the loan.
- **Overview and Ask Kosh follow the header month.** A past month shows that month's income, spends, plan and its month-end snapshot. Ask answers month questions for the picked month and has a new goals & retirement tool.

## 29.23.0 · 2026-12-13 · Kosh on your iPhone, with alerts

- **Kosh as an iPhone app.** Add it to the Home Screen from Safari and it opens full screen with its own icon. The header now stays clear of the notch and Dynamic Island, and a one-time card in Safari shows how to add it.
- **Phone alerts (push notifications)**, sent by Kosh on your laptop while it's on: card bills and loan EMIs due in 3 days and on the day, friends' repayments due or a day late, big spends from bank emails (₹5,000 or more), budgets at 80% and 100%, SIP debits, and optionally premiums and other bills. Each is sent once; tapping one opens the right page. More than four at once arrive as one summary.
- **Settings → Notifications** has Turn on alerts, a test button, a switch for each alert, the days-before, big-spend amount and budget level, a "Due now" list and the last alerts sent.
- Needs iOS 16.4+, the https Tailscale address and the new `pywebpush` package (start.bat installs it). Signing keys are generated in `kosh-push-keys.json` next to kosh.env and never committed.
- No figure changed: every `/api/analytics`, `/api/money`, `/api/obligations`, `/api/tax` and `/api/showcase` GET response on the demo data is identical to 29.22.1. One new table (`push_subscriptions`) is added at start-up.
- `scripts/start_demo.py` now folds the seed database's write-ahead log in before copying it, so the demo can't start empty.

**Upgrade**: `scripts\windows\stop_kosh.bat`, `git pull`, `start.bat`. Then on the iPhone follow docs/LAPTOP_SETUP.md step 4b.

## 29.22.1 · 2026-12-10 · Updates show up by themselves

- **start.bat now rebuilds the web app whenever the code has changed** (it remembers which git commit it last built). Before, a `git pull` followed by a plain `start.bat` (or a laptop restart) kept serving the old pages until you ran `start.bat rebuild`, so the 29.22 redesign could stay invisible.
- **A one-time "Kosh has a new look" card** on the first page you open lists the four themes, including Anime Universe, so you can switch in one tap (phones too, where the header has no theme button). Close it with ×; Settings → Preferences keeps every option.

## 29.22.0 · 2026-12-09 · The whole app, redesigned

Every page, form, chart and setting has a new look: a private bank's client portal with modern fintech clarity, plus an optional anime layer. **No calculation changed**: every figure from `/api/analytics`, `/api/money`, `/api/obligations` and `/api/tax` was compared with 29.21 on the demo data after each step and is identical.

- **Four themes**: Private Wealth (default), Midnight Luxury, Anime Universe and Minimal. Pick one in Settings → Preferences or with the palette button; it follows you to the phone.
- **Original anime artwork**: seven universes (Shinobi Dawn, Grand Voyage, Cursed Night, Moonlit Blade, Sky Warrior, Shadow Gate, Neon Grid), each page with its own scene. The art is drawn for Kosh and inspired by the genre; it does not use any series' characters, logos or names, which Kosh has no licence for (docs/ANIME_ASSETS.md). Intensity, characters, motion and parallax are adjustable.
- **New shell**: sidebar groups that fold, a header with the page, date, month picker, search (Ctrl+K or /), Quick add, Ask Kosh, reminders, theme, settings and a profile menu. Every page opens with a hero.
- **New sign-in page**: show-password toggle; errors never hint whether the password was close.
- **Settings** gains Preferences, Notifications, Security, Integrations and Financial tabs.
- **Charts**: every chart has a "View as table" with the same numbers, and colours that follow the theme.
- **Expenses**: an "Every expense" tab with search, card/account/person, category and date filters and CSV export.
- **Email Inbox**: views for Needs you, Pending, Booked, Already in Kosh and Ignored.
- **Reports**: Income, Liabilities and Reconciliation reports; CSV and JSON export.
- **Goals**: status (Reached, Date passed, In progress), amount remaining, linked account, close and reopen.
- **Investments**: realised gain tile and a Portfolio Explorer treemap. **Forecast**: scenario switch and a What-if Simulator (labelled as a projection).
- **Overview and Accounts**: Financial Story (the month in plain words), Wealth Timeline (recorded snapshots only, no filled-in months) and Achievements (proven by your records).
- **Insurance** joins the redesign with every field and calculation unchanged; its figures now have hover breakdowns too.
- **Showcase mode**: `python scripts/start_demo.py` runs Kosh on fictional demo data with an "Illustrative Demo Data" ribbon and a Reset button. It refuses to run on a finance.db (docs/SHOWCASE_MODE.md).
- No database schema change. Display preferences are stored in the existing settings table.

**Upgrade**: `scripts\windows\stop_kosh.bat`, `git pull`, `start.bat` (it rebuilds the frontend). **Roll back**: `git checkout 4cdbc8e` (the 29.21 merge), then `start.bat`; `git checkout main` returns to 29.22. Your data is untouched either way, since the database is not changed.

**Known limitations**: goals can be closed and reopened but not paused; Overview and Ask Kosh always show the current month; a few cards keep their own month switch (kept in step with the header). Anime art is original SVG; licensed art can replace it file for file.

## 29.20.1 · 2026-12-09 · Email import books more by itself

- **The first check reads the whole month so far** (from the 1st, and at least 7 days back), so December's spends are picked up as soon as Gmail is set up. Anything already in Kosh is skipped. `KOSH_MAIL_START=2026-11-01` in kosh.env reads from another date.
- **Fewer questions**: spends at shops Kosh has no category for are now booked with the category left empty (they show as Uncategorised; add a category on Transactions any time). Salary credits within 10% of your usual salary (Month-end Close → Salary) are booked as Salary. ATM cash goes to your cash wallet if you have one, otherwise it counts as spent.
- HDFC UPI payments are told apart by the UPI id: shop ids are booked, personal ids (like name@okaxis or a phone number) still ask, because only you know if that money was lent, repaid or spent.
- `KOSH_MAIL_ASK_CATEGORY=on` in kosh.env brings back asking about every uncategorised spend.

## 29.19.0 · 2026-12-09 · Transactions from Gmail, three times a day

- **Kosh reads your alert emails at 8 AM, 1 PM and 8 PM** (India time) while it runs on the laptop, and catches up on a missed run when the laptop comes back on. Set up once with `scripts\windows\setup_gmail.bat` and a Google app password; see docs/EMAIL_IMPORT.md.
- **Marked, not just added**: a SIP, RD, loan EMI, premium, bill or repayment due around that date for that amount is marked paid through the same path as the Mark paid button. Groww SIP confirmations mark the SIP instalment paid.
- **Pairs the two halves of one payment**: a debit from one of your accounts and the credit into another becomes one transfer; a bank debit to CRED plus the card's "payment received" email becomes one card bill payment that also marks the bill paid. Transfers stay out of income and spending.
- **Nothing twice**: an email for a transaction already in Kosh (Quick add, Mark paid, an import) is marked "Already in Kosh".
- **New page: Email Inbox** (Money → Email Inbox). Anything Kosh isn't sure about (money from or to people, salary, unknown cards or accounts, uncategorised spends, ATM cash, emails it couldn't fully read) waits under **Needs you** with a suggestion. **Book it** as a spend, money in, a People entry, a transfer, a card bill or an investment; tick "Next time…" to teach Kosh the category. Every booked email has **Undo**.
- Reads HDFC, Axis, ICICI credit card, CRED, Jupiter (Federal) and Groww alerts. Other banks' transaction emails still land in Needs you.
- Gmail is opened read-only; the app password stays in kosh.env on the laptop.

## 29.18.0 · 2026-12-08 · See how every number is made

- **Hover any figure to see how it adds up.** On every page except Insurance, the tiles, totals and the Overview hero open a breakdown card: each amount that makes up the figure, with a bar for its share, the operation (+, −, ÷) and the total. Calculated figures (utilisation, return, savings rate, tax) show their formula.
- **Phones: tap to open**, tap again or tap elsewhere to close. Keyboard: Tab to a figure, then Enter. Escape closes it.
- Figures with a breakdown carry a small "i" next to their label. The card opens with a soft pop, its lines arrive one by one and the bars grow to their share; all of this is off when the device asks for reduced motion.
- Pages covered: Overview, Expenses, Safe to spend, Transactions, Money flow, Month-end close, Budgets, Credit cards, Loans, Investments, Upcoming obligations, People, Post Office RDs, Plan, Forecast, Tax, Leaks, Allocation and Reports. Every breakdown uses the same data as the figure itself; nothing new is estimated.
- The Insurance page looks and behaves exactly as before.

## 29.17.0 · 2026-12-08 · Ask Kosh, a private AI assistant

- **Ask Kosh** (sparkle button at the top, or Overview → Ask Kosh): ask about your money in plain words, such as "How much have I spent this month?" or "Can I afford ₹40,000 in January?". Works on the laptop and the phone.
- **Private by default**: the AI model runs on the laptop through Ollama (`qwen3:8b`), so questions and figures never leave it. Set up once with `scripts\windows\setup_ai.bat`; see docs/AI_ASSISTANT.md.
- **No invented numbers**: the model can only call read-only tools that return Kosh's own figures (Expenses, Safe to spend, month plan, Upcoming obligations, cards, loans, people, investments, leaks, history) and a calculator. "Can I afford" is a fixed calculation from your commitments and usual spending. Each answer links the pages it used.
- **Claude later, if wanted**: Assistant settings can switch to Claude (online, paid) once `ANTHROPIC_API_KEY` is in kosh.env, or turn the assistant off.

## 29.16.0 · 2026-12-08 · Numbers agree on every page

- **Payments you already recorded count as paid everywhere.** An EMI, SIP, RD, premium or bill added by hand, from a statement or from Gmail is matched to its instalment (same type, amount within 2%, in the due month or within a week). Upcoming obligations shows it as **Matched** with a "Not this payment" button; Overview, Leaks, Safe to spend and Loans no longer call it overdue.
- **Loans → Link**: an EMI that was recorded but not marked paid on the loan can be linked in one tap, so outstanding principal goes down without a second transaction.
- **Interest from the loan's own schedule**: Loans shows interest paid so far, still to pay and for the whole loan, without marking every EMI. Hand-recorded EMIs are split into interest and principal (estimate) in Money flow and Needs/wants/savings.
- **One "saved" figure**: saved = invested + loan principal repaid + what stayed in the bank. Money that left the bank with no record is no longer counted as saved. Overview savings rate, Transactions, Reports, Where Money Went, Plan and Forecast all use it.
- **Fair comparisons mid-month**: spending is compared with the same days of last month (Overview, Expenses, Transactions).
- **Upcoming obligations** uses spendable accounts only (the emergency fund is left out) when it says whether your balance covers the next 30 days. Its footnote now matches how SIPs work since 29.13.
- **Leaks** separates bills and EMIs (late fees, interest) from missed SIPs and RDs (missed saving).
- **Overview → Total receivables** shows how much of it is more than 60 days late.
- **Transactions** opens on this month, so the tiles match the story above them.
- **Shared expenses removed**: the Quick add tick box, the Personal/Shared split on the Overview chart, Expenses, Transactions, Budgets and Reports are gone. Rows marked shared before are kept and count as ordinary expenses; budgets count every spend in their category.

## 29.15.0 · 2026-12-08 · Credit cards follow their billing cycle

- **Card spends count in the month their bill is due**, using each card's statement day and due day (statement 25th, due 13th: a spend on 8 Dec counts in January, one on 27 Dec in February). This applies to Left this month, Expenses, Money flow and reports. It is on by default and can be switched off on Month-end close → Salary. Cards without a statement day count on the day of the spend.
- **Spends on your card for someone** go into **Monthly netting** in the month that card bill is due, not the month of the spend. Until then they are kept out of the "older balance" used for netting, and settling does not add them twice.
- **Card EMIs are fixed monthly commitments** in "Left this month" (group "Card EMIs"). For loans and card EMIs taken for someone, their share for the month is added back ("People repaying EMIs"), so only your own part counts.
- **What each card was used for** now works by bill: pick the month the bill is due, including future months. It shows that cycle's dates, your spends by category, card EMIs, premiums and bills charged to the card (expected), and what you paid for others.
- **Card faces show Last paid and Current due**: once a bill is marked paid, it moves to "Last paid", and "Current due" shows the next bill (the statement amount if recorded, otherwise the billing cycle so far).

## 29.14.0 · 2026-12-08 · Your share of pooled chits in "Left this month"

- For each type of monthly commitment with people (e.g. Chit), Kosh takes what you pay out ("I owe them") minus what others give you towards it ("They owe me"). That is your own share, and it now comes off "Left this month" (Overview, Expenses, Money flow). Example: a ₹16,000 chit, with ₹8,000 + ₹2,000 + ₹2,000 from others, is ₹4,000.
- It shows as "Your share of Chit" under a "Chits & shared" group, marked paid once everyone you pay for it is settled in Monthly netting for that month.

## 29.13.0 · 2026-12-08 · Clearer buttons, month-end salary, more data checks

- **Buttons stand out**: plain buttons inside pages get a tinted teal fill, a firmer border, a teal icon, a small lift on hover and a soft entrance. Row controls are colour-coded: Skip (ochre), Pause (slate), Stop / Close card (rose), Resume / Restart / Reopen (teal). Edit and delete icons sit in visible chips (delete turns rose on hover). Phone-card links ("Mark paid", "Skip") are pills. The Insurance page keeps its look.
- **Salary paid at month-end is for next month** (Month-end close → Salary): a salary credited on or after a chosen day (default 25) counts as the next month's income everywhere (Left this month, Expenses, Money flow, reports). The bank balance still moves on the day it arrives.
- **This month's earlier SIP dates stay in Upcoming obligations** until marked paid or skipped, so what "Left this month" counts as still due is visible and can be settled.
- **Data quality** (Reports → Data quality) adds: overdue payments by type (with names), "paid for me" entries whose spend was deleted, repayment plans for people who owe nothing, cards with a balance but no due day, bills charged to a closed card, balances without an "as of" date, and no income recorded this month.

## 29.12.0 · 2026-12-08 · Skip a SIP month from Upcoming obligations

- SIP instalments in Upcoming obligations have a **Skip** button next to Mark paid. A skipped instalment is neither counted as invested nor subtracted from "Left this month".
- An instalment missed in the last month (already overdue) can now be skipped too, not only upcoming ones. A paid instalment can't be skipped until the payment is undone.
- Skipped dates from the last month stay listed on the SIP so the skip can be undone.

## 29.11.0 · 2026-12-08 · Premiums and bills charged to a credit card

- Insurance policies and recurring bills have a new **Charged to credit card** field (e.g. a health premium auto-charged to a card through an aggregator).
- Upcoming obligations show "Charged to <card>", and **Mark paid** defaults to that card: the premium goes on the card's outstanding, no bank balance moves, and it counts as one insurance spend. The card bill later pays it as a transfer, so it is never counted twice.
- Mark paid for premiums and bills can now pick any open credit card instead of a bank account; premium payments can be edited to a card too.
- Premiums due this month were already included in "Left this month" automatically; this does not change.

## 29.10.0 · 2026-12-08 · Expenses tab, someone else's money, true monthly balance, closing cards

- **Expenses** (new page): spent this month vs last, a day, share of income, by category, running total vs last month, categories vs last month, how you paid (UPI, cards, cash, "Paid by <person>"), top payees, biggest spends (edit or delete in place) and a six-month trend.
- **Paid with someone else's money** (e.g. a parent paid for groceries): Quick add → "Someone's money", or the transaction form. It counts as your spending, moves none of your accounts, and adds the amount to what you owe that person on People. Editing or deleting the spend updates that automatically.
- **Monthly balance that includes commitments**: "Left this month" (Overview, Expenses, Where Money Went) = income − spends − SIPs, RDs, EMIs, premiums, fixed bills and repayments due this month, read from what is already set up. Nothing has to be entered each month; marking one paid, or adding the same amount yourself, counts it once.
- **Money you owe / are owed**: "I owe someone" and "They owe me" buttons on People, and a new "Owe / lend" tab in Quick add (I owe, They owe me, I paid back, They paid me), with an optional bank account.
- **Close a credit card**: Close on each card (needs zero outstanding and no active card EMIs). A closed card leaves every list, total and reminder; a bank whose cards are all closed stops counting its limit. Closed cards are listed with Reopen.

## 29.9.0 · 2026-12-07 · Every rupee: where money went, month-end close, leaks, tax

- **Where Money Went** (new page): one picture per month from income (and money back from people) to every use: spends by category, SIPs, EMIs split into interest and principal, money lent, insurance, and an "Unexplained" band for money the bank balances say left but no row explains. Needs / wants / savings split against 50/30/20, and "Safe to spend until salary".
- **Month-end Close** (new page): per bank account, opening + money in − money out vs the actual closing balance. The gap is shown, and can be booked as "Untracked spending" (moves no balance). Close checklist (salary, balances, gaps, categories, overdue, snapshot). Salary settings (usual take-home and salary day; the real amount is still added each month).
- **Card and bank statement import** (CSV): columns found by name, Dr/Cr handled, card bill payments skipped, duplicates skipped, categories from shop names (Swiggy, Zepto, Uber, Netflix, BESCOM…) and your own rules. Imported rows never move balances.
- **Friend money moves bank balances**: People entries (lent, borrowed, repaid) can name a bank account; friends' EMI repayments (People, Loans and the card-bill dialog) ask which account the money came into. A repayment is still not income.
- **Paid for someone else**: an expense with scope "for_person" counts as money lent to that person, not your spending. Quick add can split a spend with a friend.
- **Leaks & True Cost** (new page): repeat charges, fees and penalties, category spikes vs the 3-month average, small spends, overdue items, lapsed policies; EMI interest vs principal; insurance cover vs ULIP premiums.
- **Tax** (new page): tax year 2026-27 under the Income-tax Act, 2025 (new section numbers with the old ones in brackets). New vs old regime, deductions found in Kosh (EPF, PPF, ELSS, premiums, home loan), capital gains you record (equity LTCG 12.5% above ₹1.25 lakh, STCG 20%), TDS and advance-tax dates.
- **Quick add**: payee with suggested category, UPI / Card / Cash / Bank, pick the card for card spends, split with a friend, one-tap Salary, "Add a Cash wallet".
- **Search** across transactions (by shop, note or ₹ amount), accounts, cards, people, loans, policies and holdings; Ctrl+K or "/" to focus.
- **One month for every page**: Where Money Went, Close, Leaks, Budgets, Reports and Transactions follow the same month picker.
- Overview: new row with Safe to spend, how much of the month is explained, and leaks to fix. Credit Cards: what each card was used for.
- New columns (transactions.payee, payment_method; person_entries.account_id, transaction_id) and tables (category_rules, capital_gains) are added at start-up after a pre-upgrade backup. Existing rows and balances are not changed.

## 29.8.0 · 2026-12-07 · Tabs and switches that move

* One highlight now glides to the active item instead of jumping: page tabs (olive-to-teal underline with a soft wash), every segmented switch (Cards / Table, 6M / 12M, 30/60/90 days, forecast horizon), the Quick add kinds (Expense / Income / Invest / Transfer), the sidebar's active page (with its brass bar) and the phone bottom nav (a brass bar above the active item). Built with `useActiveIndicator` + `SlideIndicator` in `lib/motion.tsx`; it follows resizes and the sidebar collapse.
* Tab content fades up into place on every switch, month labels flip when you page through months, phone card lists and filter rows ease in.
* Reduced motion keeps the highlight but drops the glide (existing global rule).


## 29.7.0 · 2026-12-07 · Every page tells its story

### A one-line story at the top of each page
* New `Insight` banner (`frontend/src/components/Insight.tsx`): one plain-language sentence built only from the page's own recorded numbers, plus up to four fact chips. It hides when there is nothing to say and shows a skeleton while loading. Insurance is unchanged.
* Overview: how net worth moved since the last snapshot, share of this month's income kept, overdue payments. Investments: overall return, which asset class drove it, best/weakest/largest holding. Transactions: this month's spend vs last month and the biggest category. Accounts: own vs owe and growth since the first snapshot, balances older than 30 days. Goals & Budgets: goal funding and budget pace vs days gone. Allocation: the bucket furthest from target and the rupees to fix it. Portfolio Review: leader, laggards, concentration. RDs: monthly total, first to close and its payout. Loans: share repaid, next loan to finish, debt-free month. Credit cards: utilisation vs the 30% mark, bills due. People: net position and overdue friend EMIs. Obligations: cash needed in 30 days against your bank balance. Plan: goals' monthly need vs what you put away. Forecast: projection split into new money and growth (labelled an illustration). Reports: the month in one line. Data: record count and backup age.

### Readability and charts
* KPI rows on Investments, Transactions, Cash flow, Budgets, Allocation, Portfolio Review, Plan, Forecast, Reports and Data now use the icon StatTiles from Insurance, with larger key numbers and plain labels ("Money in", "Left to spend", "What you can put away").
* New charts: Investments "What moved your portfolio" (gain per holding), "Return by asset class" and "Next SIP debits"; Transactions "Where the money went" and "Every rupee in"; Allocation "What it takes to rebalance"; Portfolio Review "Winners and laggards" and weight bars with a 20% line; RDs "How far along each RD is" and "Where the payout comes from"; Reports monthly waterfall and net-worth chart. Goals show a progress ring; budget use has a "today" marker.
* Asset classes read "Mutual funds / Stocks / ETFs" instead of "Mutual_fund / Etf"; account cards flag balances older than 30 days.
* Motion: the story banner rises in with a light sweep and its chips stagger in; all of it is off under reduced motion. On phones the banner drops its icon and shows two facts.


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
