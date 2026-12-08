"""Data quality and reconciliation checks. Read-only."""
from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import models as m
from .analytics import add_months, month_key, month_start, networth_history, people_balances


def run_checks(db: Session, today: date | None = None) -> list[dict]:
    today = today or date.today()
    out: list[dict] = []

    def add(severity, area, title, detail, count=None):
        out.append({"severity": severity, "area": area, "title": title, "detail": detail, "count": count})

    # Transactions
    uncategorised = db.scalar(
        select(func.count()).select_from(m.Transaction).where(
            m.Transaction.category.is_(None), m.Transaction.txn_type != "transfer"
        )
    )
    if uncategorised:
        add("warning", "Transactions", "Uncategorised transactions",
            "These rows are grouped as 'Uncategorised' in expense and contribution charts.", uncategorised)
    bad_transfers = db.scalar(
        select(func.count()).select_from(m.Transaction).where(
            m.Transaction.txn_type == "transfer", m.Transaction.to_account_id.is_(None), m.Transaction.card_id.is_(None),
            m.Transaction.person_id.is_(None),
        )
    )
    if bad_transfers:
        add("warning", "Transactions", "Transfers without a destination",
            "Transfers should name the receiving account or card so they reconcile.", bad_transfers)
    future = db.scalar(
        select(func.count()).select_from(m.Transaction).where(m.Transaction.txn_date > today)
    )
    if future:
        add("info", "Transactions", "Future-dated transactions",
            "Future-dated rows are included in the month they fall in.", future)
    nonpos = db.scalar(select(func.count()).select_from(m.Transaction).where(m.Transaction.amount <= 0))
    if nonpos:
        add("error", "Transactions", "Zero or negative amounts",
            "Amounts must be positive; the transaction type sets the direction.", nonpos)
    dupes = db.execute(
        select(m.Transaction.txn_date, m.Transaction.amount, m.Transaction.description, func.count())
        .group_by(m.Transaction.txn_date, m.Transaction.amount, m.Transaction.description)
        .having(func.count() > 1)
    ).all()
    if dupes:
        add("warning", "Transactions", "Possible duplicate transactions",
            "Same date, amount and description appear more than once. Review before deleting.", len(dupes))

    # Accounts
    stale = [
        a.name for a in db.scalars(select(m.Account).where(m.Account.archived.is_(False)))
        if not a.balance_as_of or a.balance_as_of < today - timedelta(days=45)
    ]
    if stale:
        add("warning", "Accounts", "Balances older than 45 days",
            "Update these balances: " + ", ".join(stale[:8]) + ("…" if len(stale) > 8 else ""), len(stale))

    # Holdings
    at_cost = [
        h.name for h in db.scalars(select(m.Holding).where(m.Holding.archived.is_(False)))
        if not ((h.units is not None and h.current_price is not None) or h.current_value_manual is not None)
    ]
    if at_cost:
        add("warning", "Investments", "Holdings valued at cost",
            "No current price or value recorded, so the invested amount is used: " + ", ".join(at_cost[:6]), len(at_cost))
    zero_inv = db.scalar(
        select(func.count()).select_from(m.Holding).where(m.Holding.invested_amount <= 0, m.Holding.archived.is_(False))
    )
    if zero_inv:
        add("info", "Investments", "Holdings with no invested amount",
            "Return % cannot be calculated for these holdings.", zero_inv)

    # Insurance
    ulip_missing = db.scalar(
        select(func.count()).select_from(m.InsurancePolicy).where(
            m.InsurancePolicy.policy_type == "ulip",
            m.InsurancePolicy.status.in_(("active", "lapsed", "paid_up")),
            m.InsurancePolicy.ulip_fund_value.is_(None),
        )
    )
    if ulip_missing:
        add("warning", "Insurance", "ULIPs without a fund value",
            "ULIPs count towards assets only when a fund value is recorded.", ulip_missing)
    overdue_policies = db.scalar(
        select(func.count()).select_from(m.InsurancePolicy).where(
            m.InsurancePolicy.status == "active", m.InsurancePolicy.next_due_date < today
        )
    )
    if overdue_policies:
        add("error", "Insurance", "Premium due date has passed",
            "Record the payment and move the next due date forward.", overdue_policies)

    # Credit cards
    for g in db.scalars(select(m.CardGroup)):
        outstanding = sum(c.outstanding or 0 for c in db.scalars(select(m.CreditCard).where(m.CreditCard.group_id == g.id)))
        if g.shared_limit and outstanding > g.shared_limit:
            add("error", "Credit cards", f"{g.bank}: outstanding exceeds shared limit",
                "Check the card balances and the bank's shared limit.")

    # Loans
    for ln in db.scalars(select(m.Loan)):
        if ln.outstanding_principal > ln.principal + 0.005:
            add("error", "Loans", f"{ln.name}: outstanding above principal",
                "Outstanding principal is higher than the original principal.")
        if ln.status == "active" and ln.outstanding_principal <= 0:
            add("info", "Loans", f"{ln.name}: fully repaid but active", "Consider marking the loan as closed.")

    # People
    for p in people_balances(db):
        if p["settled_received"] > p["lent"] + 0.005:
            add("warning", "People", f"{p['name']}: settlements exceed amount lent",
                "More was received back than was lent. Check for a duplicated settlement.")
        if p["settled_paid"] > p["borrowed"] + 0.005:
            add("warning", "People", f"{p['name']}: repayments exceed amount borrowed",
                "More was paid back than was borrowed. Check for a duplicated settlement.")

    linked = db.scalars(select(m.PersonEntry).where(m.PersonEntry.funded_txn_id.is_not(None))).all()
    lost = [e for e in linked if db.get(m.Transaction, e.funded_txn_id) is None]
    if lost:
        add("warning", "People", "Owed amounts whose spend was deleted",
            "These 'paid for me' entries point to a spend that no longer exists. Delete them if the spend was removed.",
            len(lost))
    balances = {p["id"]: p for p in people_balances(db)}
    for rp in db.scalars(select(m.RepaymentPlan).where(m.RepaymentPlan.active.is_(True))):
        bal = balances.get(rp.person_id)
        if bal is not None and abs(bal["net"]) < 1:
            add("info", "People", f"{bal['name']}: repayment plan but nothing owed",
                "Their balance is settled; stop or delete the repayment plan so it stops showing as due.")

    # Missed payments: anything due in the last month that is neither paid nor skipped.
    from . import obligations

    overdue = [o for o in obligations.generate(db, days=0, today=today, lookback=31)
               if o.get("status") == "overdue"]
    for kind in sorted({o["kind"] for o in overdue}):
        rows = [o for o in overdue if o["kind"] == kind]
        names = ", ".join(sorted({o["description"] for o in rows}))
        add("warning", "Payments", f"{kind}: {len(rows)} overdue",
            f"{names}. Mark them paid if you paid (SIPs: Skip if you didn't invest) so balances and 'Left this month' are right.",
            len(rows))

    # Cards and accounts
    no_due = [c.name for c in db.scalars(select(m.CreditCard).where(m.CreditCard.archived.is_(False)))
              if (c.outstanding or 0) > 0 and not c.due_day]
    if no_due:
        add("info", "Credit cards", "Cards with a balance but no due day",
            "Their bill can't show in Upcoming obligations: " + ", ".join(no_due), len(no_due))
    open_cards = {c.id for c in db.scalars(select(m.CreditCard).where(m.CreditCard.archived.is_(False)))}
    stale_card = [p.name for p in db.scalars(select(m.InsurancePolicy)) if p.pay_card_id and p.pay_card_id not in open_cards]
    stale_card += [o.name for o in db.scalars(select(m.RecurringObligation)) if o.pay_card_id and o.pay_card_id not in open_cards]
    if stale_card:
        add("warning", "Credit cards", "Charged to a closed card",
            "Pick the card these are charged to now: " + ", ".join(stale_card), len(stale_card))
    no_asof = [a.name for a in db.scalars(select(m.Account).where(m.Account.archived.is_(False))) if a.balance_as_of is None]
    if no_asof:
        add("info", "Accounts", "Balances without an 'as of' date",
            "Type today's balance once so later spends move it correctly: " + ", ".join(no_asof), len(no_asof))

    # Salary for this month
    from .analytics import counted_transactions

    ms = month_start(today)
    if today.day >= 10 and not any(t.txn_type == "income" for t in counted_transactions(db, ms, today)):
        add("info", "Income", "No income recorded for this month",
            "Add this month's salary in Quick add → Income, so 'Left this month' is right.")

    # Snapshots
    hist = networth_history(db)
    if not hist:
        add("info", "Net worth", "No net-worth snapshots yet",
            "Capture a snapshot at each month end to build the Net Worth Trend.")
    else:
        last = date.fromisoformat(hist[-1]["snapshot_date"])
        if month_key(last) < month_key(add_months(month_start(today), -1)):
            add("info", "Net worth", "Last month's snapshot is missing",
                f"The latest snapshot is from {last.isoformat()}.")
        months = [h["month"] for h in hist]
        gaps = 0
        for a, b in zip(months, months[1:]):
            ya, ma = map(int, a.split("-"))
            yb, mb = map(int, b.split("-"))
            gaps += max((yb - ya) * 12 + (mb - ma) - 1, 0)
        if gaps:
            add("info", "Net worth", "Gaps in snapshot history",
                "Months without a snapshot are left blank in the trend chart, not filled in.", gaps)

    # Budgets vs categories
    cats = {c.name for c in db.scalars(select(m.Category))}
    orphan_budgets = [b.category for b in db.scalars(select(m.Budget)) if b.category not in cats]
    if orphan_budgets:
        add("info", "Budgets", "Budgets for unknown categories",
            "No category with this name exists: " + ", ".join(orphan_budgets), len(orphan_budgets))
    return out
