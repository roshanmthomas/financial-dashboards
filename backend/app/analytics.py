"""Financial calculations for MyFinance v29.

Every figure shown in the UI is computed here from recorded data only. Rules
(see docs/CALCULATIONS.md for the full reference):

* Net worth = total assets - total liabilities.
* Insurance sum assured / life cover is never an asset. Only a ULIP's recorded
  fund value is counted.
* Holdings are valued at units x current price, else a manually entered current
  value, else at cost (flagged as ``valued_at_cost``).
* Credit card limits are stored once per bank group and summed once per group.
* Transfers and ``deducted_at_source`` rows never count as income/outflow, and
  reversed rows are ignored.
* Savings = income - expenses - investment contributions - loan payments.
"""
from __future__ import annotations

import calendar
import json
from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m

ZERO = 0.0


def r2(x: float | None) -> float | None:
    return None if x is None else round(float(x) + 0.0, 2)


def pct(part: float | None, whole: float | None) -> float | None:
    if part is None or whole is None or abs(whole) < 1e-9:
        return None
    return round(part / whole * 100.0, 2)


def change(current: float | None, previous: float | None) -> dict | None:
    if current is None or previous is None:
        return None
    diff = current - previous
    return {
        "previous": r2(previous),
        "change": r2(diff),
        "change_pct": pct(diff, abs(previous)) if abs(previous) > 1e-9 else None,
    }


# ---------------------------------------------------------------------------
# Date helpers
# ---------------------------------------------------------------------------
def month_key(d: date) -> str:
    return f"{d.year:04d}-{d.month:02d}"


def month_start(d: date) -> date:
    return d.replace(day=1)


def add_months(d: date, n: int) -> date:
    y, mo = divmod(d.month - 1 + n, 12)
    y += d.year
    mo += 1
    return date(y, mo, min(d.day, calendar.monthrange(y, mo)[1]))


def clamp_day(year: int, month: int, day: int) -> date:
    return date(year, month, min(max(day, 1), calendar.monthrange(year, month)[1]))


FREQ_MONTHS = {
    "monthly": 1,
    "quarterly": 3,
    "half_yearly": 6,
    "semi_annual": 6,
    "annual": 12,
    "yearly": 12,
}


def monthly_equivalent(amount: float, frequency: str) -> float:
    if frequency in ("single", "one_time"):
        return 0.0
    return amount / FREQ_MONTHS.get(frequency, 1)


# ---------------------------------------------------------------------------
# Holdings / portfolio
# ---------------------------------------------------------------------------
def fx(h: m.Holding) -> float:
    """Rupees per unit of the holding's price currency (1 for INR holdings)."""
    if h.currency and h.currency.upper() != "INR":
        return h.fx_rate or 0.0
    return 1.0


def holding_value(h: m.Holding) -> tuple[float, bool]:
    """Return (current_value, valued_at_cost)."""
    if h.units is not None and h.current_price is not None:
        return h.units * h.current_price * fx(h), False
    if h.current_value_manual is not None:
        return h.current_value_manual, False
    return h.invested_amount or 0.0, True


def holding_row(h: m.Holding) -> dict:
    value, at_cost = holding_value(h)
    invested = h.invested_amount or 0.0
    gain = value - invested
    return {
        "id": h.id,
        "name": h.name,
        "symbol": h.symbol,
        "asset_class": h.asset_class,
        "sub_category": h.sub_category,
        "broker_or_amc": h.broker_or_amc,
        "units": h.units,
        "current_price": h.current_price,
        "currency": (h.currency or "INR").upper(),
        "fx_rate": h.fx_rate,
        "invested": r2(invested),
        "current_value": r2(value),
        "gain": r2(gain),
        "return_pct": pct(gain, invested) if invested > 0 else None,
        "valued_at_cost": at_cost,
        "price_as_of": h.price_as_of.isoformat() if h.price_as_of else None,
    }


def portfolio(db: Session) -> dict:
    holdings = db.scalars(select(m.Holding).where(m.Holding.archived.is_(False))).all()
    rows = [holding_row(h) for h in holdings]
    by_class: dict[str, dict] = {}
    for row in rows:
        c = by_class.setdefault(
            row["asset_class"], {"asset_class": row["asset_class"], "invested": 0.0, "current_value": 0.0, "count": 0}
        )
        c["invested"] += row["invested"]
        c["current_value"] += row["current_value"]
        c["count"] += 1
    classes = []
    for c in by_class.values():
        gain = c["current_value"] - c["invested"]
        classes.append(
            {
                **c,
                "invested": r2(c["invested"]),
                "current_value": r2(c["current_value"]),
                "gain": r2(gain),
                "return_pct": pct(gain, c["invested"]) if c["invested"] > 0 else None,
            }
        )
    invested = sum(r["invested"] for r in rows)
    value = sum(r["current_value"] for r in rows)
    total_value = value or 0.0
    for row in rows:
        row["weight_pct"] = pct(row["current_value"], total_value)
    return {
        "holdings": sorted(rows, key=lambda r: -r["current_value"]),
        "by_class": sorted(classes, key=lambda c: -c["current_value"]),
        "totals": {
            "invested": r2(invested),
            "current_value": r2(value),
            "gain": r2(value - invested),
            "return_pct": pct(value - invested, invested) if invested > 0 else None,
            "count": len(rows),
            "valued_at_cost_count": sum(1 for r in rows if r["valued_at_cost"]),
        },
    }


# ---------------------------------------------------------------------------
# People
# ---------------------------------------------------------------------------
def people_balances(db: Session) -> list[dict]:
    from .loan_schedule import loan_owed_by_person

    people = db.scalars(select(m.Person)).all()
    entries = db.scalars(select(m.PersonEntry)).all()
    agg: dict[int, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    last: dict[int, date] = {}
    # EMIs of loans taken for someone count as money lent to them.
    via_loans = loan_owed_by_person(db)
    for pid, amt in via_loans.items():
        agg[pid]["lent"] += amt
    for e in entries:
        agg[e.person_id][e.kind] += e.amount
        if e.person_id not in last or e.entry_date > last[e.person_id]:
            last[e.person_id] = e.entry_date
    # v29.9: spends paid for someone (scope for_person) are money lent to them.
    for t in db.scalars(select(m.Transaction).where(
            m.Transaction.scope == "for_person", m.Transaction.person_id.is_not(None),
            m.Transaction.status != "reversed")):
        agg[t.person_id]["lent"] += t.amount
        if t.person_id not in last or t.txn_date > last[t.person_id]:
            last[t.person_id] = t.txn_date
    out = []
    for p in people:
        a = agg[p.id]
        # Gross receivable/payable after settlements; offsets cancel both sides.
        receivable = a["lent"] - a["settlement_received"] - a["offset"]
        payable = a["borrowed"] - a["settlement_paid"] - a["offset"]
        net = receivable - payable
        out.append(
            {
                "id": p.id,
                "name": p.name,
                "relationship_label": p.relationship_label,
                "archived": p.archived,
                "lent": r2(a["lent"]),
                "lent_via_loans": r2(via_loans.get(p.id, 0.0)),
                "borrowed": r2(a["borrowed"]),
                "settled_received": r2(a["settlement_received"]),
                "settled_paid": r2(a["settlement_paid"]),
                "offset": r2(a["offset"]),
                "net": r2(net),
                # Net position: a positive net is a receivable, negative a payable.
                "receivable": r2(max(net, 0.0)),
                "payable": r2(max(-net, 0.0)),
                "last_activity": last[p.id].isoformat() if p.id in last else None,
            }
        )
    return sorted(out, key=lambda x: -abs(x["net"]))


# ---------------------------------------------------------------------------
# Credit cards
# ---------------------------------------------------------------------------
def card_bill_status(db: Session, c: m.CreditCard, today: date | None = None) -> dict:
    """Last bill paid and the current due (the next bill not yet paid).

    The current due is the statement amount when one is recorded, otherwise
    the running total of the billing cycle that bill covers (spends so far +
    card EMIs + premiums/bills charged to the card)."""
    today = today or date.today()
    marks = db.scalars(select(m.ObligationMark).where(
        m.ObligationMark.source == "card", m.ObligationMark.source_id == c.id,
        m.ObligationMark.status == "paid").order_by(m.ObligationMark.due_date.desc())).all()
    last = marks[0] if marks else None
    paid_dues = {mk.due_date for mk in marks}
    out: dict = {
        "last_paid": {"amount": r2(last.amount), "paid_on": last.paid_on.isoformat() if last.paid_on else None,
                      "due_date": last.due_date.isoformat()} if last else None,
        "current_due": None,
    }
    if not c.due_day:
        return out
    d = clamp_day(today.year, today.month, c.due_day)
    if d < today - timedelta(days=7) or d in paid_dues:
        nxt = add_months(today.replace(day=1), 1)
        d = clamp_day(nxt.year, nxt.month, c.due_day)
        if d in paid_dues:
            nxt = add_months(nxt, 1)
            d = clamp_day(nxt.year, nxt.month, c.due_day)
    parts: list[dict] = []
    if c.statement_due:
        amount, basis = c.statement_due, "statement"
        parts = [{"label": "Statement amount you entered", "amount": r2(c.statement_due)}]
    else:
        from .money import card_bills

        bill = next((b for b in card_bills(db, month_key(d), today, only=c.id)["cards"] if b["card_id"] == c.id), None)
        amount, basis = (bill["total"] if bill else 0.0), ("cycle_so_far" if c.billing_day else "month_so_far")
        if bill:
            # v29.21: what the running bill is made of (hover breakdown on the card).
            parts = [{"label": "Your spends", "amount": bill["spends"]}]
            parts += [{"label": f"Spends for {p['person']}", "amount": p["amount"], "note": "they owe you"}
                      for p in bill["for_people"]]
            parts += [{"label": e["name"], "amount": e["amount"], "note": f"EMI for {e['person']}" if e["person"] else "card EMI"}
                      for e in bill["emis"]]
            parts += [{"label": x["name"], "amount": x["amount"], "note": "auto-charged to this card"} for x in bill["scheduled"]]
            parts = [x for x in parts if x["amount"]]
        stmt = date.fromisoformat(bill["statement_date"]) if bill and bill.get("by_cycle") else None
        if c.billing_day and stmt is None:
            from .money import card_cycle_for_bill

            stmt = card_cycle_for_bill(c.billing_day, c.due_day, d.year, d.month)[1]
        # A statement amount of 0 typed in after that statement: nothing to pay.
        nil = c.statement_due == 0 and stmt and c.outstanding_as_of and c.outstanding_as_of > stmt
        if nil:
            amount, basis, parts = 0.0, "statement", []
        elif stmt and stmt < today and (c.outstanding or 0) > 0:
            # The statement is out but its amount wasn't entered: the outstanding
            # minus spends made after the statement date is the best estimate.
            later = sum(t.amount for t in db.scalars(select(m.Transaction).where(
                m.Transaction.card_id == c.id, m.Transaction.account_id.is_(None),
                m.Transaction.txn_type.in_(("expense", "investment")), m.Transaction.status != "reversed",
                m.Transaction.txn_date > stmt)))
            est = max((c.outstanding or 0) - later, 0.0)
            if est > amount:
                amount, basis = est, "estimated"
                parts = [{"label": "Outstanding", "amount": r2(c.outstanding or 0)},
                         {"label": "Less spends after the statement date", "amount": -r2(later)}]
    out["current_due"] = {"amount": r2(amount), "due_date": d.isoformat(), "basis": basis, "parts": parts}
    return out


def credit_summary(db: Session) -> dict:
    groups = db.scalars(select(m.CardGroup)).all()
    all_cards = db.scalars(select(m.CreditCard)).all()
    cards = [c for c in all_cards if not c.archived]
    # v29.10: a bank whose cards are all closed no longer has a limit to count.
    closed_groups = {c.group_id for c in all_cards} - {c.group_id for c in cards}
    groups = [g for g in groups if g.id not in closed_groups]
    by_group: dict[int, list[m.CreditCard]] = defaultdict(list)
    for c in cards:
        by_group[c.group_id].append(c)
    # v29.21: card EMIs: the bank blocks the remaining balance on the limit.
    emi_bal: dict[int, list[dict]] = defaultdict(list)
    for ln in db.scalars(select(m.Loan).where(m.Loan.status == "active", m.Loan.repayment_mode == "card_emi",
                                              m.Loan.card_id.is_not(None))):
        if (ln.outstanding_principal or 0) > 0:
            emi_bal[ln.card_id].append({"name": ln.name, "amount": r2(ln.outstanding_principal)})
    out = []
    for g in groups:
        gc = by_group.get(g.id, [])
        outstanding = sum(c.outstanding or 0.0 for c in gc)
        util = pct(outstanding, g.shared_limit)
        g_emi = sum(x["amount"] for c in gc for x in emi_bal.get(c.id, []))
        out.append(
            {
                "id": g.id,
                "bank": g.bank,
                "shared_limit": r2(g.shared_limit),
                "outstanding": r2(outstanding),
                "available": r2(max(g.shared_limit - outstanding, 0.0)),
                "utilisation_pct": util,
                "level": utilisation_level(util),
                "emi_balance": r2(g_emi),
                "utilisation_with_emis_pct": pct(outstanding + g_emi, g.shared_limit) if g_emi else None,
                "cards": [
                    {
                        "id": c.id,
                        "name": c.name,
                        "last4": c.last4,
                        "network": c.network,
                        "billing_day": c.billing_day,
                        "due_day": c.due_day,
                        "outstanding": r2(c.outstanding),
                        "statement_due": r2(c.statement_due),
                        "outstanding_as_of": c.outstanding_as_of.isoformat() if c.outstanding_as_of else None,
                        "share_of_group_pct": pct(c.outstanding, outstanding) if outstanding else None,
                        "emi_balance": r2(sum(x["amount"] for x in emi_bal.get(c.id, []))),
                        "emi_balances": emi_bal.get(c.id, []),
                        **card_bill_status(db, c),
                    }
                    for c in gc
                ],
            }
        )
    total_limit = sum(g.shared_limit for g in groups)  # once per bank group
    total_out = sum(x["outstanding"] for x in out)
    util = pct(total_out, total_limit)
    return {
        "groups": out,
        "totals": {
            "total_limit": r2(total_limit),
            "outstanding": r2(total_out),
            "available": r2(max(total_limit - total_out, 0.0)),
            "utilisation_pct": util,
            "level": utilisation_level(util),
            "emi_balance": r2(sum(x["emi_balance"] for x in out)),
            "utilisation_with_emis_pct": pct(total_out + sum(x["emi_balance"] for x in out), total_limit)
            if any(x["emi_balance"] for x in out) else None,
            "card_count": len(cards),
            "bank_count": len(groups),
        },
        "closed_cards": [{"id": c.id, "name": c.name, "last4": c.last4, "notes": c.notes} for c in all_cards if c.archived],
    }


def utilisation_level(u: float | None) -> str:
    if u is None:
        return "none"
    if u >= 50:
        return "high"
    if u >= 30:
        return "elevated"
    return "healthy"


# ---------------------------------------------------------------------------
# Loans
# ---------------------------------------------------------------------------
def loan_rows(db: Session, today: date | None = None) -> list[dict]:
    from .loan_schedule import emi_day, friend_rows, interest_estimate, loan_extras

    today = today or date.today()
    loans = db.scalars(select(m.Loan)).all()
    cards = {c.id: c for c in db.scalars(select(m.CreditCard))}
    people = {p.id: p.name for p in db.scalars(select(m.Person))}
    friends = {f["loan_id"]: f for f in friend_rows(db, today)}
    matched = None  # EMIs paid by a recorded row, worked out once when first needed
    pays = db.scalars(select(m.LoanPayment)).all()
    by_loan: dict[int, list[m.LoanPayment]] = defaultdict(list)
    for p in pays:
        by_loan[p.loan_id].append(p)
    out = []
    for ln in loans:
        lp = [p for p in by_loan[ln.id] if p.status == "paid"]
        repaid = (ln.principal or 0) - (ln.outstanding_principal or 0)
        card = cards.get(ln.card_id) if ln.card_id else None
        day = emi_day(ln, card)
        extras = loan_extras(ln, card, today)
        # The oldest EMI not yet marked paid, looking back as far as Upcoming
        # obligations does, so a missed month is paid before the next one and
        # both pages agree on what is overdue.
        next_due = None
        unpaid: list[date] = []
        recorded: list[date] = []
        if ln.status == "active" and ln.emi_amount and ln.repayment_mode != "card_emi":
            from .loan_schedule import schedule

            paid_dues = {p.due_date for p in lp}
            if matched is None:
                from .obligations import matched_loan_dues

                matched = matched_loan_dues(db, today)
            recorded = sorted(d for (lid, d) in matched if lid == ln.id)
            sched = schedule(ln, card)
            last_emi = sched[-1] if sched else None
            cur = month_start(today - timedelta(days=31))
            while len(unpaid) < 24:
                cand = clamp_day(cur.year, cur.month, day)
                cur = add_months(cur, 1)
                if cand < today - timedelta(days=31) or (ln.start_date and cand < ln.start_date):
                    continue
                if last_emi and cand > last_emi:
                    break
                if cand not in paid_dues and cand not in recorded:
                    unpaid.append(cand)
                    if cand >= today:
                        break
            next_due = unpaid[0] if unpaid else None
        elif ln.status == "active" and ln.emi_amount:
            cand = clamp_day(today.year, today.month, day)
            if ln.start_date and cand < ln.start_date:
                cand = clamp_day(ln.start_date.year, ln.start_date.month, day)
            paid_dues = {p.due_date for p in lp}
            while cand in paid_dues:
                nxt = add_months(cand.replace(day=1), 1)
                cand = clamp_day(nxt.year, nxt.month, day)
            next_due = cand
        out.append(
            {
                "id": ln.id,
                "name": ln.name,
                "lender": ln.lender,
                "loan_type": ln.loan_type,
                "principal": r2(ln.principal),
                "outstanding_principal": r2(ln.outstanding_principal),
                "repaid_principal": r2(repaid),
                "progress_pct": pct(repaid, ln.principal),
                "interest_rate": ln.interest_rate,
                "emi_amount": r2(ln.emi_amount),
                "emi_day": day,
                # v29.25: interest-only (gold loan) renewed yearly
                "interest_only": bool(ln.interest_only),
                "renewal_date": ln.renewal_date.isoformat() if ln.renewal_date else None,
                "yearly_interest": r2((ln.outstanding_principal or 0) * (ln.interest_rate or 0) / 100) if ln.interest_only else None,
                "status": ln.status,
                "next_due_date": next_due.isoformat() if next_due else None,
                "overdue_due_dates": [d.isoformat() for d in unpaid if d < today],
                # v29.16: EMIs a recorded row already paid, waiting to be linked
                # so outstanding principal goes down (Loans page: "Link").
                "recorded_emis": [{"due_date": d.isoformat(), "transaction_id": matched[(ln.id, d)]["matched_txn_id"],
                                   "paid_on": matched[(ln.id, d)]["paid_on"]} for d in recorded],
                "payments_count": len(lp),
                "total_paid": r2(sum(p.amount for p in lp)),
                "interest_paid": r2(sum(p.interest_component for p in lp)),
                "interest_estimate": interest_estimate(ln, card, today),
                "tenure_months": ln.tenure_months,
                "start_date": ln.start_date.isoformat() if ln.start_date else None,
                **extras,
                "repayment_mode": ln.repayment_mode,
                "account_id": ln.account_id,
                "card_id": ln.card_id,
                "card_name": card.name if card else None,
                "for_person_id": ln.for_person_id,
                "person_name": people.get(ln.for_person_id) if ln.for_person_id else None,
                "friend": friends.get(ln.id),
            }
        )
        if ln.interest_only:
            # Next renewal that has not been paid (missed ones up to 31 days back stay due).
            paid_dues = {p.due_date for p in lp if p.due_date}
            nxt = None
            if ln.renewal_date:
                k, d = 0, ln.renewal_date
                while d < today - timedelta(days=31) or d in paid_dues:
                    k += 12
                    d = add_months(ln.renewal_date, k)
                nxt = d
            out[-1].update({"next_due_date": nxt.isoformat() if nxt else None, "emi_amount": 0.0,
                            "overdue_due_dates": [nxt.isoformat()] if nxt and nxt < today else []})
    return out


# ---------------------------------------------------------------------------
# Position: assets, liabilities, net worth
# ---------------------------------------------------------------------------
BANK_KINDS = {"savings", "current", "cash", "wallet"}
ALLOCATION_LABELS = {
    "stocks": "Stocks",
    "mutual_funds": "Mutual funds",
    "etfs": "ETFs",
    "ulips": "ULIPs",
    "epf": "EPF",
    "ppf": "PPF",
    "nps": "NPS",
    "deposits": "Fixed & recurring deposits",
    "bank": "Bank & cash balances",
    "gold": "Gold",
    "bonds": "Bonds",
    "other": "Other investments",
}
CLASS_TO_BUCKET = {
    "stock": "stocks",
    "mutual_fund": "mutual_funds",
    "etf": "etfs",
    "gold": "gold",
    "bond": "bonds",
    "other": "other",
}
ACCOUNT_TO_BUCKET = {
    "epf": "epf",
    "ppf": "ppf",
    "nps": "nps",
    "fixed_deposit": "deposits",
    "recurring_deposit": "deposits",
    "savings": "bank",
    "current": "bank",
    "cash": "bank",
    "wallet": "bank",
    "other_asset": "other",
}
INVESTMENT_BUCKETS = {"stocks", "mutual_funds", "etfs", "ulips", "epf", "ppf", "nps", "deposits", "gold", "bonds"}


def position(db: Session) -> dict:
    buckets: dict[str, float] = defaultdict(float)
    liabilities: dict[str, float] = defaultdict(float)

    accounts = db.scalars(
        select(m.Account).where(m.Account.archived.is_(False), m.Account.include_in_networth.is_(True))
    ).all()
    emergency = None
    for a in accounts:
        bal = a.current_balance or 0.0
        if bal < 0:  # overdraft
            liabilities["overdrafts"] += -bal
            continue
        buckets[ACCOUNT_TO_BUCKET.get(a.kind, "other")] += bal
        if a.is_emergency_fund:
            emergency = (emergency or 0.0) + bal

    pf = portfolio(db)
    for row in pf["holdings"]:
        buckets[CLASS_TO_BUCKET.get(row["asset_class"], "other")] += row["current_value"]

    ulips = db.scalars(
        select(m.InsurancePolicy).where(
            m.InsurancePolicy.policy_type == "ulip",
            # A lapsed or paid-up ULIP still holds units that belong to the user.
            m.InsurancePolicy.status.in_(("active", "lapsed", "paid_up")),
        )
    ).all()
    for p in ulips:
        if p.ulip_fund_value:
            buckets["ulips"] += p.ulip_fund_value

    from .rd import networth_value

    buckets["deposits"] += networth_value(db)  # Post Office RDs: deposits paid so far

    people = people_balances(db)
    receivables = sum(p["receivable"] for p in people)
    payables = sum(p["payable"] for p in people)

    loans = db.scalars(select(m.Loan).where(m.Loan.status == "active")).all()
    liabilities["loans"] += sum(max(ln.outstanding_principal or 0, 0) for ln in loans)
    cards = credit_summary(db)
    liabilities["credit_cards"] += cards["totals"]["outstanding"] or 0.0
    liabilities["payables"] += payables

    tracked = sum(buckets.values())
    total_assets = tracked + receivables
    total_liabilities = sum(liabilities.values())
    total_investments = sum(v for k, v in buckets.items() if k in INVESTMENT_BUCKETS)

    allocation = [
        {"key": k, "label": ALLOCATION_LABELS[k], "value": r2(v), "pct": pct(v, tracked)}
        for k, v in sorted(buckets.items(), key=lambda kv: -kv[1])
        if v > 0
    ]
    return {
        "total_assets": r2(total_assets),
        "total_liabilities": r2(total_liabilities),
        "net_worth": r2(total_assets - total_liabilities),
        "total_investments": r2(total_investments),
        "tracked_assets": r2(tracked),
        "receivables": r2(receivables),
        "payables": r2(payables),
        "emergency_fund": r2(emergency),
        "loan_outstanding": r2(liabilities["loans"]),
        "card_outstanding": r2(liabilities["credit_cards"]),
        "allocation": allocation,
        "asset_breakdown": {k: r2(v) for k, v in buckets.items()},
        "liability_breakdown": {k: r2(v) for k, v in liabilities.items() if v},
        "portfolio_invested": pf["totals"]["invested"],
        "portfolio_value": pf["totals"]["current_value"],
    }


# ---------------------------------------------------------------------------
# Cash flow
# ---------------------------------------------------------------------------
class _CountedIn:
    """A transaction read as if dated on another day (salary counted for next month).

    Read-only stand-in: every attribute comes from the real row except txn_date,
    so nothing is written back to the database."""

    __slots__ = ("_t", "txn_date", "paid_on")

    def __init__(self, t: m.Transaction, counts_on: date):
        self._t, self.txn_date, self.paid_on = t, counts_on, t.txn_date

    def __getattr__(self, name):
        return getattr(self._t, name)


def card_bill_due(spent_on: date, billing_day: int, due_day: int) -> date:
    """The due date of the card bill a spend lands on.

    A spend on or before the statement day goes on this month's statement,
    otherwise on next month's; the bill is due on the next due day after the
    statement (e.g. statement 25th, due 13th: a spend on 8 Dec is due 13 Jan,
    one on 27 Dec is due 13 Feb)."""
    y, mo = spent_on.year, spent_on.month
    if spent_on.day > billing_day:
        y, mo = y + (mo == 12), mo % 12 + 1
    if due_day <= billing_day:
        y, mo = y + (mo == 12), mo % 12 + 1
    return clamp_day(y, mo, due_day)


def _card_cycles(db: Session) -> dict[int, tuple[int, int]] | None:
    """Cards whose spends count in the month their bill is due (None = setting off).

    v29.20: off unless switched on. The user wants every monthly expense figure
    to count a card spend on the day it was made; the card bill itself still
    follows its due date on Credit Cards and Upcoming Obligations. The older
    key ``card_spends_when_due`` (on by default in v29.15) is ignored."""
    import json

    row = db.get(m.Setting, "salary")
    try:
        cfg = json.loads(row.value) if row else {}
    except ValueError:
        cfg = {}
    if cfg.get("card_spends_by_bill_month") is not True:
        return None
    return {c.id: (c.billing_day, c.due_day) for c in db.scalars(select(m.CreditCard))
            if c.billing_day and c.due_day}


def card_counts_on(t, cycles: dict[int, tuple[int, int]] | None) -> date | None:
    """When a spend on a credit card counts: the day its bill is due."""
    if not cycles or not t.card_id or t.account_id or t.txn_type not in ("expense", "investment"):
        return None
    cyc = cycles.get(t.card_id)
    return card_bill_due(t.txn_date, *cyc) if cyc else None


def salary_next_month_from(db: Session) -> int | None:
    """Day of month from which a salary credit pays for the NEXT month's spending.

    Set on Month-end close → Salary ("Salary paid at month-end is for next month")."""
    import json

    row = db.get(m.Setting, "salary")
    try:
        cfg = json.loads(row.value) if row else {}
    except ValueError:
        cfg = {}
    day = cfg.get("next_month_from_day") if cfg.get("counts_for_next_month") else None
    return int(day) if isinstance(day, (int, float)) and 1 <= day <= 31 else None


def counts_on(t, shift_day: int | None) -> date:
    """The day a transaction counts in: a late-month salary counts on the 1st of next month."""
    d = t.txn_date
    if shift_day and t.txn_type == "income" and (t.category or "").lower() == "salary" and d.day >= shift_day:
        return date(d.year + (d.month == 12), d.month % 12 + 1, 1)
    return d


def counted_transactions(db: Session, start: date | None = None, end: date | None = None):
    shift = salary_next_month_from(db)
    cycles = _card_cycles(db)
    if not shift and not cycles:
        return _counted_rows(db, start, end)
    # Card spends move up to ~2 months later, a salary to the next month.
    rows = _counted_rows(db, start - timedelta(days=75) if start else None, end)
    out = []
    for t in rows:
        eff = card_counts_on(t, cycles) or counts_on(t, shift)
        if (start and eff < start) or (end and eff > end):
            continue
        out.append(t if eff == t.txn_date else _CountedIn(t, eff))
    return out


def _counted_rows(db: Session, start: date | None = None, end: date | None = None):
    stmt = select(m.Transaction).where(
        m.Transaction.status != "reversed",
        m.Transaction.deducted_at_source.is_(False),
        m.Transaction.txn_type != "transfer",
        # Paid on someone else's behalf: money lent, not the user's spending.
        m.Transaction.scope != "for_person",
    )
    if start:
        stmt = stmt.where(m.Transaction.txn_date >= start)
    if end:
        stmt = stmt.where(m.Transaction.txn_date <= end)
    return db.scalars(stmt).all()


def _empty_month(key: str) -> dict:
    return {
        "month": key,
        "income": 0.0,
        "expenses": 0.0,
        "investment": 0.0,
        "loan_payment": 0.0,
        "txn_count": 0,
    }


def summarise_month(row: dict, db: Session | None = None, today: date | None = None) -> dict:
    """v29.16: "savings" is what was saved (invested + loan principal + kept in
    the bank, never money that left unrecorded), the same on every page; see
    money.month_savings. "cash_left" is income minus everything recorded."""
    cash_left = row["income"] - row["expenses"] - row["investment"] - row["loan_payment"]
    out = {k: (r2(v) if isinstance(v, float) else v) for k, v in row.items()}
    out["cash_left"] = r2(cash_left)
    if db is not None:
        from .money import month_savings

        sav = month_savings(db, row["month"], today, cash_left=cash_left)
        out.update(savings=sav["saved"], savings_rate=sav["rate"], principal_repaid=sav["principal_repaid"],
                   kept=sav["kept"], unexplained_out=sav["unexplained_out"])
    else:
        out["savings"] = r2(cash_left)
        out["savings_rate"] = pct(cash_left, row["income"]) if row["income"] > 0 else None
    return out


def cashflow_by_month(db: Session, months: int = 12, today: date | None = None) -> list[dict]:
    today = today or date.today()
    first = add_months(month_start(today), -(months - 1))
    rows = {month_key(add_months(first, i)): _empty_month(month_key(add_months(first, i))) for i in range(months)}
    for t in counted_transactions(db, first, None):
        key = month_key(t.txn_date)
        if key not in rows:
            continue
        r = rows[key]
        r["txn_count"] += 1
        if t.txn_type == "income":
            r["income"] += t.amount
        elif t.txn_type == "expense":
            r["expenses"] += t.amount
        elif t.txn_type == "investment":
            r["investment"] += t.amount
        elif t.txn_type == "loan_payment":
            r["loan_payment"] += t.amount
    return [summarise_month(rows[k], db if rows[k]["txn_count"] else None, today) for k in sorted(rows)]


def month_bounds(key: str) -> tuple[date, date]:
    y, mo = (int(x) for x in key.split("-"))
    return date(y, mo, 1), date(y, mo, calendar.monthrange(y, mo)[1])


def month_summary(db: Session, key: str) -> dict:
    start, end = month_bounds(key)
    row = _empty_month(key)
    cats: dict[str, float] = defaultdict(float)
    inv_cats: dict[str, float] = defaultdict(float)
    for t in counted_transactions(db, start, end):
        row["txn_count"] += 1
        if t.txn_type == "income":
            row["income"] += t.amount
        elif t.txn_type == "expense":
            row["expenses"] += t.amount
            cats[t.category or "Uncategorised"] += t.amount
        elif t.txn_type == "investment":
            row["investment"] += t.amount
            inv_cats[t.category or "Uncategorised"] += t.amount
        elif t.txn_type == "loan_payment":
            row["loan_payment"] += t.amount
    out = summarise_month(row, db)
    out["categories"] = [
        {"category": k, "amount": r2(v)} for k, v in sorted(cats.items(), key=lambda kv: -kv[1])
    ]
    out["investment_categories"] = [
        {"category": k, "amount": r2(v)} for k, v in sorted(inv_cats.items(), key=lambda kv: -kv[1])
    ]
    return out


def investment_contributions(db: Session, months: int = 12, today: date | None = None) -> dict:
    today = today or date.today()
    first = add_months(month_start(today), -(months - 1))
    keys = [month_key(add_months(first, i)) for i in range(months)]
    data: dict[str, dict[str, float]] = {k: defaultdict(float) for k in keys}
    series: set[str] = set()
    for t in counted_transactions(db, first, None):
        if t.txn_type != "investment":
            continue
        k = month_key(t.txn_date)
        if k in data:
            cat = t.category or "Uncategorised"
            data[k][cat] += t.amount
            series.add(cat)
    return {
        "series": sorted(series),
        "rows": [{"month": k, **{s: r2(v) for s, v in data[k].items()}} for k in keys],
    }


# ---------------------------------------------------------------------------
# History (snapshots only - never synthesised)
# ---------------------------------------------------------------------------
def networth_history(db: Session) -> list[dict]:
    snaps = db.scalars(select(m.NetWorthSnapshot).order_by(m.NetWorthSnapshot.snapshot_date)).all()
    latest_per_month: dict[str, m.NetWorthSnapshot] = {}
    for s in snaps:
        latest_per_month[month_key(s.snapshot_date)] = s  # ordered -> keeps last in month
    return [
        {
            "month": k,
            "snapshot_date": s.snapshot_date.isoformat(),
            "total_assets": r2(s.total_assets),
            "total_liabilities": r2(s.total_liabilities),
            "net_worth": r2(s.net_worth),
            "total_investments": r2(s.total_investments),
            "invested_amount": r2(s.invested_amount),
            "market_value": r2(s.market_value),
        }
        for k, s in sorted(latest_per_month.items())
    ]


def capture_snapshot(db: Session, snap_date: date, overwrite: bool, notes: str | None = None) -> dict:
    pos = position(db)
    existing = db.scalar(select(m.NetWorthSnapshot).where(m.NetWorthSnapshot.snapshot_date == snap_date))
    if existing and not overwrite:
        return {"status": "exists", "snapshot_date": snap_date.isoformat()}
    snap = existing or m.NetWorthSnapshot(snapshot_date=snap_date)
    snap.total_assets = pos["total_assets"]
    snap.total_liabilities = pos["total_liabilities"]
    snap.net_worth = pos["net_worth"]
    snap.total_investments = pos["total_investments"]
    snap.invested_amount = pos["portfolio_invested"]
    snap.market_value = pos["portfolio_value"]
    snap.breakdown_json = json.dumps(
        {"assets": pos["asset_breakdown"], "liabilities": pos["liability_breakdown"], "receivables": pos["receivables"]}
    )
    snap.source = "manual"
    if notes:
        snap.notes = notes
    db.add(snap)
    accounts = db.scalars(select(m.Account).where(m.Account.archived.is_(False))).all()
    for a in accounts:
        acc_snap = db.scalar(
            select(m.AccountSnapshot).where(
                m.AccountSnapshot.account_id == a.id, m.AccountSnapshot.snapshot_date == snap_date
            )
        )
        if acc_snap is None:
            db.add(m.AccountSnapshot(account_id=a.id, snapshot_date=snap_date, balance=a.current_balance or 0.0))
        elif overwrite:
            acc_snap.balance = a.current_balance or 0.0
    db.commit()
    return {"status": "updated" if existing else "created", "snapshot_date": snap_date.isoformat(), **{
        k: pos[k] for k in ("total_assets", "total_liabilities", "net_worth")}}


def previous_month_snapshot(db: Session, today: date) -> m.NetWorthSnapshot | None:
    return db.scalar(
        select(m.NetWorthSnapshot)
        .where(m.NetWorthSnapshot.snapshot_date < month_start(today))
        .order_by(m.NetWorthSnapshot.snapshot_date.desc())
        .limit(1)
    )


# ---------------------------------------------------------------------------
# SIPs
# ---------------------------------------------------------------------------
def sip_summary(db: Session, today: date | None = None) -> dict:
    """Live SIPs. The monthly total counts only SIPs that are running now:
    paused SIPs are listed (with their status) but not added in."""
    from .sip_schedule import extras

    today = today or date.today()
    sips = db.scalars(select(m.Sip).where(m.Sip.active.is_(True))).all()
    live = [s for s in sips if not s.end_date or s.end_date >= today]
    rows = []
    for s in live:
        ex = extras(s, today)
        rows.append(
            {
                "id": s.id,
                "name": s.name,
                "asset_class": s.asset_class,
                "amount": r2(s.amount),
                "frequency": s.frequency,
                "monthly_equivalent": r2(monthly_equivalent(s.amount, s.frequency)),
                "day_of_month": s.day_of_month,
                "confirmed": s.confirmed,
                "status": ex["status"],
                "next_due": ex["next_due"],
            }
        )
    running = [r for r in rows if r["status"] != "paused"]
    total = sum(r["monthly_equivalent"] for r in running)
    for r in rows:
        r["pct"] = pct(r["monthly_equivalent"], total) if r["status"] != "paused" else None
    return {
        "sips": rows,
        "monthly_total": r2(total),
        "count": len(running),
        "paused_count": len(rows) - len(running),
    }


# ---------------------------------------------------------------------------
# KPIs
# ---------------------------------------------------------------------------
def _overdue_receivables(db: Session, today: date, days: int = 60) -> float:
    from .loan_schedule import friend_rows

    cut = (today - timedelta(days=days)).isoformat()
    return r2(sum((fr.get("monthly_share") or 0) for fr in friend_rows(db, today)
                  for d in fr.get("pending_due_dates", []) if d < cut))


def overview(db: Session, today: date | None = None, month: str | None = None) -> dict:
    """v29.25: `month` (YYYY-MM, a past month) shows that month: income, spends,
    savings and the month plan as of its last day, and wealth figures from the
    month-end snapshot recorded in it (today's position if none was recorded)."""
    today = today or date.today()
    position_basis = "today"
    past_snap = None
    if month and month < month_key(today):
        today = month_bounds(month)[1]
        past_snap = db.scalar(select(m.NetWorthSnapshot)
                              .where(m.NetWorthSnapshot.snapshot_date >= month_start(today),
                                     m.NetWorthSnapshot.snapshot_date <= today)
                              .order_by(m.NetWorthSnapshot.snapshot_date.desc()).limit(1))
        position_basis = "snapshot" if past_snap else "today"
    pos = position(db)
    if past_snap:
        pos = {**pos, "total_assets": r2(past_snap.total_assets), "total_liabilities": r2(past_snap.total_liabilities),
               "net_worth": r2(past_snap.net_worth), "total_investments": r2(past_snap.total_investments)}
    hist = networth_history(db)
    prev = previous_month_snapshot(db, today)
    cf = cashflow_by_month(db, 12, today)
    this_m, last_m = cf[-1], cf[-2]
    has_last = last_m["txn_count"] > 0

    def spark(field):
        pts = [h[field] for h in hist[-12:]]
        return pts if len(pts) >= 2 else None

    def cf_spark(field):
        pts = [row[field] for row in cf if row["txn_count"] > 0]
        return pts if len(pts) >= 2 else None

    ls, le = month_bounds(last_m["month"])
    same_upto = min(ls + timedelta(days=today.day - 1), le)
    last_same = sum(t.amount for t in counted_transactions(db, ls, same_upto) if t.txn_type == "expense")

    kpis = {
        "net_worth": {
            "value": pos["net_worth"],
            "comparison": change(pos["net_worth"], prev.net_worth) if prev else None,
            "spark": spark("net_worth"),
        },
        "total_investments": {
            "value": pos["total_investments"],
            "comparison": change(pos["total_investments"], prev.total_investments) if prev else None,
            "spark": spark("total_investments"),
        },
        "total_assets": {
            "value": pos["total_assets"],
            "comparison": change(pos["total_assets"], prev.total_assets) if prev else None,
            "spark": spark("total_assets"),
        },
        "total_liabilities": {
            "value": pos["total_liabilities"],
            "comparison": change(pos["total_liabilities"], prev.total_liabilities) if prev else None,
            "spark": spark("total_liabilities"),
            "lower_is_better": True,
        },
        "monthly_income": {
            "value": this_m["income"],
            "comparison": change(this_m["income"], last_m["income"]) if has_last else None,
            "spark": cf_spark("income"),
            "period": "month_to_date",
        },
        "monthly_expenses": {
            "value": this_m["expenses"],
            # v29.16: month to date against the same days of last month
            "comparison": change(this_m["expenses"], last_same) if has_last else None,
            "compare_label": f"vs 1–{same_upto.day} {same_upto.strftime('%b')}",
            "spark": cf_spark("expenses"),
            "lower_is_better": True,
            "period": "month_to_date",
        },
    }
    sips = sip_summary(db, today)
    from .money import month_plan

    plan = month_plan(db, this_m["month"], today)
    secondary = {
        # v29.10: what is left after every commitment due this month, paid or not.
        "left_this_month": plan["left"],
        "still_due": plan["still_due"],
        "commitments_total": plan["commitments_total"],
        "monthly_savings": this_m["savings"],
        "savings_rate": this_m["savings_rate"],
        "last_month_savings": last_m["savings"] if has_last else None,
        "last_month_savings_rate": last_m["savings_rate"] if has_last else None,
        "sip_commitments": sips["monthly_total"] if sips["count"] else None,
        "sip_count": sips["count"],
        "receivables": pos["receivables"],
        # v29.16: friends' EMI shares more than 60 days late (still in receivables)
        "receivables_overdue": _overdue_receivables(db, today),
        "loan_outstanding": pos["loan_outstanding"],
        "emergency_fund": pos["emergency_fund"],
    }
    return {
        "as_of": today.isoformat(),
        "month": this_m["month"],
        "is_past_month": bool(month and month < month_key(date.today())),
        "position_basis": position_basis,
        "position_snapshot_date": past_snap.snapshot_date.isoformat() if past_snap else None,
        "previous_snapshot_date": prev.snapshot_date.isoformat() if prev else None,
        "kpis": kpis,
        "secondary": secondary,
        "position": pos,
        "history_points": len(hist),
    }


def budget_report(db: Session, key: str) -> dict:
    """Budgets vs spend for one month (moved from the /api/analytics/budgets route
    in v29.23 so phone alerts use the very same numbers)."""
    start, end = month_bounds(key)
    txns = [t for t in counted_transactions(db, start, end) if t.txn_type == "expense"]
    rows = []
    for b in db.scalars(select(m.Budget).where(m.Budget.active.is_(True)).order_by(m.Budget.category)):
        actual = sum(
            t.amount for t in txns
            # v29.16: the personal / shared split is gone; a budget counts every spend in its category
            if (t.category or "Uncategorised") == b.category
        )
        rows.append({
            "id": b.id, "category": b.category, "scope": b.scope,
            "budget": r2(b.monthly_amount), "actual": r2(actual),
            "remaining": r2(b.monthly_amount - actual),
            "utilisation_pct": pct(actual, b.monthly_amount),
        })
    total_b = sum(r["budget"] for r in rows)
    total_a = sum(r["actual"] for r in rows)
    return {"month": key, "rows": rows, "totals": {
        "budget": r2(total_b), "actual": r2(total_a),
        "remaining": r2(total_b - total_a), "utilisation_pct": pct(total_a, total_b)}}
