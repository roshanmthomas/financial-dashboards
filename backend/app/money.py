"""Where every rupee went (v29.9).

Everything here is computed from rows the user entered or imported. Nothing is
estimated unless the output says so (``estimated: True``).

* month_flow       - income and other money in, and every use of it, for one month
* reconcile        - per bank account: opening + money in - money out vs actual
                     closing balance; the gap is money Kosh has no record of
* leaks            - subscriptions, fees and interest, spending spikes, overdue items
* true_cost        - loan EMIs split into interest (a cost) and principal (saving),
                     insurance cover vs ULIP premiums, card charges
* safe_to_spend    - spendable bank money minus every bill due before next salary
* spend_buckets    - needs / wants / savings for a month
* search           - one box across transactions, accounts, cards, people...
"""
from __future__ import annotations

import json
import re
import statistics
from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from . import models as m
from .analytics import (
    add_months,
    clamp_day,
    counted_transactions,
    month_bounds,
    month_key,
    month_start,
    r2,
)

SPENDABLE_KINDS = {"savings", "current", "cash", "wallet"}
FEE_RE = re.compile(
    r"finance charge|late (payment )?fee|late charge|interest charge|annual fee|joining fee|overlimit|"
    r"over limit|penal|bounce|gst on|cash advance fee|min(imum)? balance|non[- ]maintenance|forex markup|"
    r"bank charges|charges & interest",
    re.I,
)

# Fixed costs that repeat on purpose: never listed as "repeat charges to cancel".
FIXED_NOT_LEAKS = {"Rent", "Insurance premium", "Taxes", "Family support", "Education"}

# Default needs / wants split (the user can override it in settings "spend_buckets").
DEFAULT_BUCKETS = {
    "needs": ["Rent", "Utilities", "Groceries", "Health", "Transport", "Fuel", "Education", "Insurance premium",
              "Taxes", "Household", "Bank charges & interest", "Family support"],
    "wants": ["Dining", "Shopping", "Entertainment", "Travel", "Personal care", "Gifts", "Subscriptions"],
}


def get_setting(db: Session, key: str, default=None):
    row = db.get(m.Setting, key)
    if row is None:
        return default
    try:
        return json.loads(row.value)
    except ValueError:
        return default


def put_setting(db: Session, key: str, value) -> None:
    row = db.get(m.Setting, key)
    if row is None:
        db.add(m.Setting(key=key, value=json.dumps(value)))
    else:
        row.value = json.dumps(value)


def _key(key: str | None, today: date) -> str:
    return key or month_key(today)


# ---------------------------------------------------------------------------
# Loan EMIs: interest vs principal
# ---------------------------------------------------------------------------
def _loan_split(db: Session) -> dict[int, dict]:
    """transaction id -> what that EMI paid (interest, principal, whose loan)."""
    loans = {ln.id: ln for ln in db.scalars(select(m.Loan))}
    out = {}
    for p in db.scalars(select(m.LoanPayment).where(m.LoanPayment.status == "paid",
                                                    m.LoanPayment.transaction_id.is_not(None))):
        ln = loans.get(p.loan_id)
        out[p.transaction_id] = {
            "interest": p.interest_component or 0.0,
            "principal": p.principal_component or 0.0,
            "loan": ln.name if ln else "Loan",
            "for_person": bool(ln and ln.for_person_id),
            "estimated": False,
        }
    # v29.16: EMI rows recorded by hand or imported (not linked to a loan) are
    # split too, estimated from the loan with that EMI: interest = outstanding
    # principal x monthly rate. So the true cost and principal repaid show from
    # day one, not only after "Mark EMI paid".
    cands = [ln for ln in loans.values() if ln.emi_amount and ln.interest_rate and ln.repayment_mode != "card_emi"]
    if cands:
        for t in db.scalars(select(m.Transaction).where(m.Transaction.txn_type == "loan_payment")):
            if t.id in out:
                continue
            ln = next((x for x in cands if abs(t.amount - x.emi_amount) <= max(1.0, 0.02 * x.emi_amount)), None)
            if ln is None:
                continue
            interest = round(min(t.amount, (ln.outstanding_principal or 0) * ln.interest_rate / 1200), 2)
            out[t.id] = {"interest": interest, "principal": round(t.amount - interest, 2), "loan": ln.name,
                         "for_person": bool(ln.for_person_id), "estimated": True}
    return out


def month_savings(db: Session, key: str, today: date | None = None, cash_left: float | None = None) -> dict:
    """One definition of "saved" for every page (v29.16).

    saved = invested (SIPs, RDs, EPF/PPF, shares) + loan principal repaid
            + what stayed in the bank.
    "Stayed in the bank" is income minus everything recorded going out, less any
    money the bank balances show left with no record (Month-end close): money
    that left unrecorded is never counted as saved. Loan interest is a cost.
    """
    from .analytics import pct

    today = today or date.today()
    start, end = month_bounds(key)
    split = _loan_split(db)
    income = spent = invested = emis = principal = 0.0
    for t in counted_transactions(db, start, end):
        if t.txn_type == "income":
            income += t.amount
        elif t.txn_type == "expense":
            spent += t.amount
        elif t.txn_type == "investment":
            invested += t.amount
        elif t.txn_type == "loan_payment":
            emis += t.amount
            sp = split.get(t.id)
            if sp and not sp["for_person"]:
                principal += sp["principal"]
    left = income - spent - invested - emis if cash_left is None else cash_left
    unexplained = reconcile(db, key, today)["untracked_out"] if start <= today else 0.0
    kept = max(0.0, left - unexplained)
    saved = invested + principal + kept
    return {"month": key, "income": r2(income), "invested": r2(invested), "principal_repaid": r2(principal),
            "kept": r2(kept), "unexplained_out": r2(unexplained), "saved": r2(saved),
            "rate": pct(saved, income) if income > 0 else None}


def _premium_types(db: Session) -> dict[int, str]:
    """transaction id -> policy type, for premiums paid in the app."""
    types = {p.id: p.policy_type for p in db.scalars(select(m.InsurancePolicy))}
    return {pp.transaction_id: types.get(pp.policy_id, "other")
            for pp in db.scalars(select(m.PremiumPayment).where(m.PremiumPayment.transaction_id.is_not(None)))}


# ---------------------------------------------------------------------------
# Money flow for one month
# ---------------------------------------------------------------------------
def monthly_expense(db: Session, key: str | None = None, today: date | None = None) -> dict:
    """v29.20: THE monthly expense. Every page that shows what was spent in a
    month shows this figure (Overview, Expenses, Where money went, Transactions
    for a month, Budgets, Next month budget, Credit Cards' share).

    Rules: every expense row in the month, however it was paid (bank, UPI,
    cash, any credit card, or someone else's money); a card spend counts on the
    day it was made (unless "count card spends in the bill month" is switched
    on). Not spending: transfers (incl. card bill payments), money spent for
    someone else (lent), reversed rows, amounts deducted at source.
    """
    today = today or date.today()
    key = _key(key, today)
    start, end = month_bounds(key)
    cards = {c.id: c.name for c in db.scalars(select(m.CreditCard))}
    people = {p.id: p.name for p in db.scalars(select(m.Person))}
    rows = [t for t in counted_transactions(db, start, end) if t.txn_type == "expense"]
    per_card: dict[str, float] = defaultdict(float)
    cats: dict[str, float] = defaultdict(float)
    others: dict[str, float] = defaultdict(float)
    bank = 0.0
    for t in rows:
        cats[t.category or "Uncategorised"] += t.amount
        if t.funded_by_person_id:
            others[people.get(t.funded_by_person_id, "Someone")] += t.amount
        elif t.card_id and not t.account_id:
            per_card[cards.get(t.card_id, "Credit card")] += t.amount
        else:
            bank += t.amount
    total = sum(t.amount for t in rows)
    card_total = sum(per_card.values())
    accounts = {a.id: a.name for a in db.scalars(select(m.Account))}
    method_label = {"upi": "UPI", "card": "Card", "cash": "Cash", "netbanking": "Bank transfer",
                    "auto_debit": "Auto-debit", "cheque": "Cheque", "other": "Other"}

    def paid_with(t) -> tuple[str, str]:
        if t.funded_by_person_id:
            return "others", f"{people.get(t.funded_by_person_id, 'Someone')}'s money"
        if t.card_id and not t.account_id:
            return "card", cards.get(t.card_id, "Credit card")
        how = method_label.get(t.payment_method or "")
        where = accounts.get(t.account_id) if t.account_id else None
        return "bank", " · ".join(x for x in (where, how) if x) or "Bank / cash (not set)"

    audit = []
    for t in sorted(rows, key=lambda t: (t.txn_date, t.id)):
        kind, label = paid_with(t)
        audit.append({"id": t.id, "date": t.txn_date.isoformat(), "description": t.description,
                      "payee": t.payee, "category": t.category or "Uncategorised", "amount": r2(t.amount),
                      "paid_with": label, "paid_kind": kind, "source": t.source,
                      # a card spend counted in its bill month (only when that setting is on)
                      "spent_on": getattr(t, "paid_on", None).isoformat() if getattr(t, "paid_on", None) else None})
    srt = lambda d: [{"label": k, "amount": r2(v)} for k, v in sorted(d.items(), key=lambda kv: -kv[1])]
    return {
        "month": key, "total": r2(total), "count": len(rows),
        "cards_total": r2(card_total), "per_card": srt(per_card),
        "bank_total": r2(bank), "others_total": r2(sum(others.values())), "paid_by_others": srt(others),
        "categories": [{"category": c["label"], "amount": c["amount"]} for c in srt(cats)],
        "rows": audit,
    }


def month_flow(db: Session, key: str | None = None, today: date | None = None) -> dict:
    today = today or date.today()
    key = _key(key, today)
    start, end = month_bounds(key)
    loan_split = _loan_split(db)
    prem = _premium_types(db)

    sources: dict[str, dict] = {}
    uses: dict[str, dict] = {}

    def add(bucket: dict, k: str, label: str, group: str, amt: float, note: str | None = None):
        if amt <= 0:
            return
        row = bucket.setdefault(k, {"key": k, "label": label, "group": group, "amount": 0.0, "count": 0,
                                    "note": note})
        row["amount"] += amt
        row["count"] += 1

    for t in counted_transactions(db, start, end):
        cat = t.category or "Uncategorised"
        if t.txn_type == "income":
            add(sources, f"inc:{cat}", cat, "Income", t.amount)
        elif t.txn_type == "expense":
            if cat == "Insurance premium" and prem.get(t.id) == "ulip":
                add(uses, "exp:ULIP premium", "ULIP premium (cover + investment)", "Insurance", t.amount)
            elif cat == "Insurance premium":
                add(uses, "exp:Insurance cover", "Insurance cover", "Insurance", t.amount)
            elif FEE_RE.search(f"{t.description} {cat}"):
                add(uses, "exp:Fees", "Fees, interest & charges", "Leaks", t.amount)
            else:
                add(uses, f"exp:{cat}", cat, "Spending", t.amount)
        elif t.txn_type == "investment":
            add(uses, f"inv:{cat}", cat, "Investing", t.amount)
        elif t.txn_type == "loan_payment":
            sp = loan_split.get(t.id)
            if sp and sp["for_person"]:
                add(uses, "loan:friends", "EMIs for friends (they repay you)", "People", t.amount)
            elif sp and (sp["interest"] or sp["principal"]):
                add(uses, "loan:interest", "Loan interest", "Debt cost", sp["interest"])
                add(uses, "loan:principal", "Loan principal (your saving)", "Debt repaid", sp["principal"])
            else:
                add(uses, "loan:emi", "Loan EMIs (split not recorded)", "Debt repaid", t.amount)

    # Paid on someone's behalf, lent, repaid, got back.
    for t in db.scalars(select(m.Transaction).where(
            m.Transaction.scope == "for_person", m.Transaction.status != "reversed",
            m.Transaction.txn_date >= start, m.Transaction.txn_date <= end)):
        add(uses, "ppl:paid_for", "Paid for others", "People", t.amount)
    for e in db.scalars(select(m.PersonEntry).where(m.PersonEntry.entry_date >= start,
                                                    m.PersonEntry.entry_date <= end)):
        if e.kind == "lent":
            add(uses, "ppl:lent", "Lent to people", "People", e.amount)
        elif e.kind == "settlement_paid":
            add(uses, "ppl:repaid", "Repaid to people", "People", e.amount)
        elif e.kind == "settlement_received":
            add(sources, "ppl:back", "Got back from people", "People", e.amount)
        elif e.kind == "borrowed":
            add(sources, "ppl:borrowed", "Borrowed from people", "People", e.amount)

    # What the bank balances say that no row explains.
    rec = reconcile(db, key, today)
    if rec["untracked_out"] > 0:
        add(uses, "gap:out", "Unexplained (not recorded)", "Unexplained", rec["untracked_out"],
            "Bank balances fell by more than the rows recorded")
    if rec["untracked_in"] > 0:
        add(sources, "gap:in", "Unexplained money in", "Unexplained", rec["untracked_in"],
            "Bank balances rose by more than the rows recorded")

    # Commitments still due this month (SIPs, EMIs, premiums, bills not yet paid).
    plan = month_plan(db, key, today)
    if plan["still_due"] > 0:
        add(uses, "due", "Still due this month", "Commitments", plan["still_due"],
            "SIPs, RDs, EMIs, premiums and bills scheduled but not paid yet")
    if plan["friends_cover"] > 0:
        add(sources, "friends_cover", "People repaying EMIs", "People", plan["friends_cover"],
            "Shares of EMIs on loans taken for them, due this month")
    if plan["own_share"] > 0:
        add(uses, "own_share", "Your share of chits", "Commitments", plan["own_share"],
            "What you pay in pooled chits after others' shares")

    total_in = sum(s["amount"] for s in sources.values())
    total_out = sum(u["amount"] for u in uses.values())
    kept = total_in - total_out
    if kept > 0.5:
        add(uses, "kept", "Kept in the bank", "Kept", kept)
    elif kept < -0.5:
        add(sources, "drawn", "Taken from savings", "Savings", -kept)

    def finish(rows):
        out = sorted(rows.values(), key=lambda r: -r["amount"])
        for r in out:
            r["amount"] = r2(r["amount"])
        return out

    groups: dict[str, float] = defaultdict(float)
    for u in uses.values():
        groups[u["group"]] += u["amount"]
    salary_recorded = any(s["key"] == "inc:Salary" for s in sources.values())
    return {
        "month": key,
        "sources": finish(sources),
        "uses": finish(uses),
        "groups": [{"group": g, "amount": r2(a)} for g, a in sorted(groups.items(), key=lambda kv: -kv[1])],
        "total_in": r2(total_in),
        "total_out": r2(total_out),
        "kept": r2(max(kept, 0.0)),
        "from_savings": r2(max(-kept, 0.0)),
        "salary_recorded": salary_recorded,
        "reconciled_accounts": rec["reconciled_count"],
        "accounts_needing_balances": rec["missing_count"],
        "tracked_pct": rec["tracked_pct"],
        "still_due": plan["still_due"],
        # v29.16: the one "saved" figure every page shows (money.month_savings)
        "saved": month_savings(db, key, today),
        # v29.20: the one monthly expense every page shows (money.monthly_expense)
        "spent": monthly_expense(db, key, today)["total"],
    }


# ---------------------------------------------------------------------------
# Reconciliation (month-end close)
# ---------------------------------------------------------------------------
def _snap(db: Session, account_id: int, on: date) -> m.AccountSnapshot | None:
    return db.scalar(select(m.AccountSnapshot).where(m.AccountSnapshot.account_id == account_id,
                                                     m.AccountSnapshot.snapshot_date == on))


def _opening(db: Session, a: m.Account, start: date) -> tuple[float | None, date | None, str]:
    """Balance at the end of the day before ``start``."""
    s = db.scalar(select(m.AccountSnapshot).where(
        m.AccountSnapshot.account_id == a.id,
        m.AccountSnapshot.snapshot_date < start,
        m.AccountSnapshot.snapshot_date >= start - timedelta(days=5),
    ).order_by(m.AccountSnapshot.snapshot_date.desc()))
    if s:
        return s.balance, s.snapshot_date, "snapshot"
    return None, None, "missing"


def _closing(db: Session, a: m.Account, start: date, end: date, today: date) -> tuple[float | None, date | None, str]:
    s = _snap(db, a.id, end)
    if s:
        return s.balance, end, "snapshot"
    as_of = a.balance_as_of
    if as_of and start <= as_of <= end:
        return a.current_balance or 0.0, as_of, "current balance"
    if start <= today <= end and as_of is None:
        return a.current_balance or 0.0, today, "current balance"
    return None, None, "missing"


def _account_flows(db: Session, account_id: int, after: date, upto: date) -> tuple[float, float, int]:
    """Money in and out of an account for rows dated after ``after`` up to ``upto``."""
    rows = db.scalars(select(m.Transaction).where(
        or_(m.Transaction.account_id == account_id, m.Transaction.to_account_id == account_id),
        m.Transaction.status == "cleared",
        m.Transaction.deducted_at_source.is_(False),
        m.Transaction.txn_date > after, m.Transaction.txn_date <= upto,
    )).all()
    i = o = 0.0
    for t in rows:
        if t.to_account_id == account_id and t.txn_type == "transfer":
            i += t.amount
        if t.account_id == account_id:
            if t.txn_type == "income":
                i += t.amount
            elif t.card_id and t.txn_type != "transfer" and t.source == "loan_mark_paid":
                continue  # card EMI: paid inside the card bill, not from the bank
            else:
                o += t.amount
    return i, o, len(rows)


def reconcile(db: Session, key: str | None = None, today: date | None = None) -> dict:
    today = today or date.today()
    key = _key(key, today)
    start, end = month_bounds(key)
    rows = []
    for a in db.scalars(select(m.Account).where(m.Account.archived.is_(False)).order_by(m.Account.name)):
        if a.kind not in SPENDABLE_KINDS:
            continue
        ob, ob_date, ob_src = _opening(db, a, start)
        cb, cb_date, cb_src = _closing(db, a, start, end, today)
        row = {
            "account_id": a.id, "name": a.name, "kind": a.kind, "institution": a.institution,
            "opening": r2(ob), "opening_date": ob_date.isoformat() if ob_date else None, "opening_source": ob_src,
            "closing": r2(cb), "closing_date": cb_date.isoformat() if cb_date else None, "closing_source": cb_src,
            "money_in": None, "money_out": None, "expected": None, "gap": None, "rows": 0, "status": "missing",
        }
        if ob is not None and cb is not None:
            i, o, n = _account_flows(db, a.id, ob_date, cb_date)
            expected = ob + i - o
            gap = expected - cb  # > 0: money left the account that no row explains
            row.update(money_in=r2(i), money_out=r2(o), expected=r2(expected), gap=r2(gap), rows=n,
                       status="ok" if abs(gap) < 1 else ("untracked_out" if gap > 0 else "untracked_in"))
        rows.append(row)
    done = [r for r in rows if r["status"] != "missing"]
    out_gap = sum(r["gap"] for r in done if r["gap"] and r["gap"] > 0)
    in_gap = -sum(r["gap"] for r in done if r["gap"] and r["gap"] < 0)
    moved = sum((r["money_out"] or 0) for r in done)
    tracked_pct = r2(100 * moved / (moved + out_gap)) if (moved + out_gap) > 0 else None
    return {
        "month": key, "start": start.isoformat(), "end": end.isoformat(),
        "is_current": start <= today <= end,
        "accounts": rows,
        "untracked_out": r2(out_gap), "untracked_in": r2(in_gap),
        "reconciled_count": len(done), "missing_count": len(rows) - len(done),
        "tracked_pct": tracked_pct,
    }


def save_balances(db: Session, key: str, balances: list[dict]) -> None:
    """Store opening (end of previous month) and closing (month end) balances as snapshots."""
    start, end = month_bounds(key)
    for b in balances:
        aid = int(b["account_id"])
        if db.get(m.Account, aid) is None:
            continue
        for field, on in (("opening", start - timedelta(days=1)), ("closing", end)):
            if b.get(field) is None:
                continue
            s = _snap(db, aid, on)
            if s is None:
                db.add(m.AccountSnapshot(account_id=aid, snapshot_date=on, balance=float(b[field]),
                                         notes="Month-end close"))
            else:
                s.balance = float(b[field])


def book_gap(db: Session, key: str, account_id: int, today: date | None = None) -> m.Transaction | None:
    """Record an account's unexplained gap as one row so the month adds up.

    The row is not ledger-tracked: the balance the user entered is already right.
    """
    rec = reconcile(db, key, today)
    row = next((r for r in rec["accounts"] if r["account_id"] == account_id), None)
    if not row or row["gap"] is None or abs(row["gap"]) < 1:
        return None
    gap = row["gap"]
    t = m.Transaction(
        txn_date=date.fromisoformat(row["closing_date"]),
        description=f"{row['name']}: not recorded in {key}",
        amount=round(abs(gap), 2),
        txn_type="expense" if gap > 0 else "income",
        category="Untracked spending" if gap > 0 else "Untracked money in",
        account_id=account_id, source="reconcile", ledger_tracked=False,
        notes="Booked from Month-end close: the bank balance moved by this much more than the rows recorded.",
    )
    db.add(t)
    return t


def close_checklist(db: Session, key: str | None = None, today: date | None = None) -> list[dict]:
    today = today or date.today()
    key = _key(key, today)
    start, end = month_bounds(key)
    txns = counted_transactions(db, start, end)
    salary = [t for t in txns if t.txn_type == "income" and (t.category or "").lower() == "salary"]
    uncategorised = [t for t in txns if not t.category]
    rec = reconcile(db, key, today)
    snap = db.scalar(select(m.NetWorthSnapshot).where(m.NetWorthSnapshot.snapshot_date >= start,
                                                      m.NetWorthSnapshot.snapshot_date <= end))
    from .obligations import generate

    overdue = [o for o in generate(db, days=0, today=today) if o["status"] == "overdue"]
    if end < today:  # v29.28: a finished month is judged on its own bills, not today's
        overdue = [o for o in overdue if start.isoformat() <= o["due_date"] <= end.isoformat()]
    return [
        {"id": "salary", "label": "Salary recorded", "done": bool(salary),
         "detail": f"₹{sum(t.amount for t in salary):,.0f} recorded" if salary else "Add this month's take-home salary"},
        {"id": "balances", "label": "Bank balances entered", "done": rec["missing_count"] == 0 and rec["reconciled_count"] > 0,
         "detail": f"{rec['missing_count']} account(s) need an opening or closing balance" if rec["missing_count"]
         else "All accounts have balances"},
        {"id": "gaps", "label": "Every rupee explained", "done": rec["reconciled_count"] > 0 and rec["untracked_out"] < 1
         and rec["untracked_in"] < 1,
         "detail": f"₹{rec['untracked_out']:,.0f} out and ₹{rec['untracked_in']:,.0f} in not recorded"},
        {"id": "categories", "label": "Every row has a category", "done": not uncategorised,
         "detail": f"{len(uncategorised)} row(s) without a category" if uncategorised else "All categorised"},
        {"id": "overdue", "label": "Nothing overdue", "done": not overdue,
         "detail": ", ".join(o["description"] for o in overdue[:4]) if overdue else "All bills and EMIs marked"},
        {"id": "snapshot", "label": "Net-worth snapshot saved", "done": snap is not None,
         "detail": f"Saved {snap.snapshot_date.isoformat()}" if snap else "Save one on the last day of the month"},
    ]


# ---------------------------------------------------------------------------
# Leaks
# ---------------------------------------------------------------------------
def _norm(text: str) -> str:
    text = re.sub(r"[^a-z ]+", " ", (text or "").lower())
    words = [w for w in text.split() if len(w) > 2 and w not in {"upi", "pos", "the", "payment", "txn", "ref", "for"}]
    return " ".join(words[:3])


def recurring_spends(db: Session, today: date, months: int = 6) -> list[dict]:
    first = add_months(month_start(today), -(months - 1))
    groups: dict[str, list[m.Transaction]] = defaultdict(list)
    for t in counted_transactions(db, first, today):
        if t.txn_type != "expense" or (t.category or "") in FIXED_NOT_LEAKS:
            continue
        k = _norm(t.payee or t.description)
        if k:
            groups[k].append(t)
    out = []
    for k, rows in groups.items():
        months_seen = {month_key(t.txn_date) for t in rows}
        if len(months_seen) < 2:
            continue
        amts = [t.amount for t in rows]
        if max(amts) > 1.35 * min(amts):
            continue  # not a fixed charge
        rows.sort(key=lambda t: t.txn_date)
        out.append({
            "name": rows[-1].payee or rows[-1].description,
            "category": rows[-1].category,
            "monthly": r2(statistics.mean(amts) * len(rows) / max(len(months_seen), 1)),
            "yearly": r2(statistics.mean(amts) * len(rows) / max(len(months_seen), 1) * 12),
            "months_seen": len(months_seen),
            "last_date": rows[-1].txn_date.isoformat(),
            "last_amount": r2(rows[-1].amount),
        })
    return sorted(out, key=lambda r: -r["monthly"])


def leaks(db: Session, key: str | None = None, today: date | None = None) -> dict:
    today = today or date.today()
    key = _key(key, today)
    start, end = month_bounds(key)
    items = []

    subs = recurring_spends(db, min(end, today))
    for o in db.scalars(select(m.RecurringObligation).where(m.RecurringObligation.active.is_(True),
                                                            m.RecurringObligation.kind == "subscription")):
        if not any(_norm(o.name) == _norm(s["name"]) for s in subs):
            from .analytics import monthly_equivalent
            mo = monthly_equivalent(o.amount, o.frequency)
            subs.append({"name": o.name, "category": "Subscriptions", "monthly": r2(mo), "yearly": r2(mo * 12),
                         "months_seen": None, "last_date": None, "last_amount": r2(o.amount)})
    if subs:
        items.append({"kind": "subscriptions", "severity": "info", "title": "Repeat charges",
                      "detail": f"{len(subs)} charge(s) repeat every month: about ₹{sum(s['monthly'] for s in subs):,.0f} a month, "
                                f"₹{sum(s['yearly'] for s in subs):,.0f} a year. Cancel what you don't use.",
                      "amount": r2(sum(s["monthly"] for s in subs)), "rows": subs})

    # Fees, interest and penalties over the last 12 months.
    fees = [t for t in counted_transactions(db, add_months(start, -11), end)
            if t.txn_type == "expense" and FEE_RE.search(f"{t.description} {t.category or ''}")]
    loan_interest = sum(p.interest_component or 0 for p in db.scalars(select(m.LoanPayment).where(
        m.LoanPayment.status == "paid", m.LoanPayment.payment_date >= add_months(start, -11),
        m.LoanPayment.payment_date <= end)))
    if fees:
        items.append({"kind": "fees", "severity": "warning", "title": "Fees, interest and penalties",
                      "detail": f"₹{sum(t.amount for t in fees):,.0f} in the last 12 months. Paying cards in full by the "
                                f"due date avoids most of it.",
                      "amount": r2(sum(t.amount for t in fees)),
                      "rows": [{"name": t.description, "date": t.txn_date.isoformat(), "amount": r2(t.amount)}
                               for t in sorted(fees, key=lambda t: t.txn_date, reverse=True)[:12]]})

    # Spending spikes: this month's category vs the average of the 3 before it.
    cur: dict[str, float] = defaultdict(float)
    prev: dict[str, float] = defaultdict(float)
    for t in counted_transactions(db, add_months(start, -3), end):
        if t.txn_type != "expense":
            continue
        if t.txn_date >= start:
            cur[t.category or "Uncategorised"] += t.amount
        else:
            prev[t.category or "Uncategorised"] += t.amount
    spikes = []
    for cat, amt in cur.items():
        avg = prev.get(cat, 0.0) / 3
        if avg > 0 and amt > 1.3 * avg and amt - avg >= 1000:
            spikes.append({"name": cat, "amount": r2(amt), "average": r2(avg), "extra": r2(amt - avg),
                           "pct": r2(100 * (amt - avg) / avg)})
    if spikes:
        spikes.sort(key=lambda s: -s["extra"])
        items.append({"kind": "spikes", "severity": "warning", "title": "Spending above your usual",
                      "detail": f"{len(spikes)} categor{'y is' if len(spikes) == 1 else 'ies are'} over 30% above the "
                                f"3-month average: ₹{sum(s['extra'] for s in spikes):,.0f} extra.",
                      "amount": r2(sum(s["extra"] for s in spikes)), "rows": spikes})

    # Small spends add up.
    small = [t for t in counted_transactions(db, start, end) if t.txn_type == "expense" and t.amount < 300]
    if len(small) >= 8:
        items.append({"kind": "small", "severity": "info", "title": "Small spends add up",
                      "detail": f"{len(small)} spends under ₹300 this month came to ₹{sum(t.amount for t in small):,.0f}.",
                      "amount": r2(sum(t.amount for t in small)), "rows": []})

    from .obligations import generate

    overdue = [o for o in generate(db, days=0, today=today) if o["status"] == "overdue"]
    # v29.16: only bills and EMIs cost money when late; a missed SIP or RD is a
    # missed saving, not a fee.
    costly = [o for o in overdue if o["source"] not in ("sip", "rd")]
    missed = [o for o in overdue if o["source"] in ("sip", "rd")]
    if costly:
        items.append({"kind": "overdue", "severity": "error", "title": "Overdue: late fees and interest risk",
                      "detail": "Pay or mark these paid. An unpaid card bill starts finance charges of about 3-3.75% "
                                "a month on the whole balance; a late EMI adds a bounce charge and penal interest.",
                      "amount": r2(sum(o["amount"] or 0 for o in costly)),
                      "rows": [{"name": o["description"], "date": o["due_date"], "amount": o["amount"]} for o in costly]})
    if missed:
        items.append({"kind": "missed_saving", "severity": "warning", "title": "Missed saving: SIP or RD not confirmed",
                      "detail": "No fee, but the month's saving didn't happen unless the debit went through. Mark paid "
                                "if it did, or Skip a SIP you chose not to invest. A Post Office RD charges a small "
                                "default fee per missed month.",
                      "amount": r2(sum(o["amount"] or 0 for o in missed)),
                      "rows": [{"name": o["description"], "date": o["due_date"], "amount": o["amount"]} for o in missed]})
    lapsed = db.scalars(select(m.InsurancePolicy).where(m.InsurancePolicy.status == "lapsed")).all()
    if lapsed:
        items.append({"kind": "lapsed", "severity": "error", "title": "Lapsed insurance",
                      "detail": "Premiums paid so far may be wasted and the cover is gone. Revive or surrender on purpose.",
                      "amount": None, "rows": [{"name": p.name, "date": None, "amount": p.premium_amount} for p in lapsed]})
    return {"month": key, "items": items, "loan_interest_12m": r2(loan_interest)}


# ---------------------------------------------------------------------------
# True cost
# ---------------------------------------------------------------------------
def true_cost(db: Session, today: date | None = None) -> dict:
    today = today or date.today()
    since = add_months(month_start(today), -11)
    loans = []
    for ln in db.scalars(select(m.Loan).where(m.Loan.status == "active").order_by(m.Loan.name)):
        pays = db.scalars(select(m.LoanPayment).where(m.LoanPayment.loan_id == ln.id, m.LoanPayment.status == "paid",
                                                      m.LoanPayment.payment_date >= since)).all()
        est = (ln.outstanding_principal or 0) * (ln.interest_rate or 0) / 1200 if ln.interest_rate else None
        loans.append({
            "id": ln.id, "name": ln.name, "emi": ln.emi_amount, "rate": ln.interest_rate,
            "for_person": bool(ln.for_person_id),
            "interest_12m": r2(sum(p.interest_component or 0 for p in pays)),
            "principal_12m": r2(sum(p.principal_component or 0 for p in pays)),
            "payments_12m": len(pays),
            # This month's EMI, split by the outstanding x rate / 12 (an estimate).
            "est_interest_now": r2(min(est, ln.emi_amount or est)) if est is not None else None,
            "est_principal_now": r2(max((ln.emi_amount or 0) - est, 0)) if est is not None and ln.emi_amount else None,
        })
    cover = ulip = 0.0
    for p in db.scalars(select(m.InsurancePolicy).where(m.InsurancePolicy.status == "active")):
        from .analytics import monthly_equivalent

        yearly = monthly_equivalent(p.premium_amount or 0, p.premium_frequency) * 12
        if p.policy_type == "ulip":
            ulip += yearly
        else:
            cover += yearly
    fees = sum(t.amount for t in counted_transactions(db, since, today)
               if t.txn_type == "expense" and FEE_RE.search(f"{t.description} {t.category or ''}"))
    return {
        "loans": loans,
        "insurance_cover_yearly": r2(cover),
        "ulip_premium_yearly": r2(ulip),
        "fees_12m": r2(fees),
    }


# ---------------------------------------------------------------------------
# Safe to spend
# ---------------------------------------------------------------------------
def _next_salary(db: Session, today: date) -> tuple[date, str]:
    sal = get_setting(db, "salary", {}) or {}
    day = sal.get("salary_day")
    source = "your salary day"
    if not day:
        last = db.scalar(select(m.Transaction).where(m.Transaction.txn_type == "income",
                                                     m.Transaction.category == "Salary")
                         .order_by(m.Transaction.txn_date.desc()))
        if last:
            day, source = last.txn_date.day, "the day your last salary came in"
    if not day:
        return add_months(month_start(today), 1), "the 1st (set your salary day)"
    d = clamp_day(today.year, today.month, int(day))
    if d <= today:
        nxt = add_months(month_start(today), 1)
        d = clamp_day(nxt.year, nxt.month, int(day))
    return d, source


def _card_dues(db: Session, today: date, pay_day: date) -> tuple[list[dict], list[dict], float]:
    """Every rupee already on a credit card that is not paid yet.

    (bills due before payday, swipes that fall on later bills, what people owe on them)"""
    bills, later, from_people = [], [], 0.0
    first = month_start(today)
    for i in range(4):
        key = month_key(add_months(first, i))
        for c in card_bills(db, key, today, payable=True)["cards"]:
            if c["paid"] or not c["due_date"]:
                continue
            row = {"card_id": c["card_id"], "card": c["card"], "due_date": c["due_date"]}
            if c["due_date"] < pay_day.isoformat():
                if c["payable"] >= 0.5:
                    bills.append({**row, "amount": c["payable"], "basis": c["basis"], "parts": c["parts"]})
                    from_people += sum(p["amount"] for p in c["for_people"])
            elif c.get("count") is not None:
                # Only what is on the card, or goes on it before payday; next month's EMIs wait for next month's salary.
                soon = [x for x in c["scheduled"] if x["date"] < pay_day.isoformat()]
                amt = c["spends"] + c["for_others"] + sum(x["amount"] for x in soon)
                if amt >= 0.5:
                    later.append({**row, "amount": r2(amt), "basis": "recorded", "parts": [
                        {"label": "Swiped so far", "amount": r2(c["spends"] + c["for_others"])},
                        *({"label": x["name"], "amount": x["amount"]} for x in soon)]})
                    from_people += c["for_others"]
    return bills, later, from_people


def safe_to_spend(db: Session, today: date | None = None) -> dict:
    """What is really free: money in the bank minus every unpaid card bill, every
    swipe already made for a later bill, and everything else due before payday."""
    today = today or date.today()
    pay_day, pay_src = _next_salary(db, today)
    accounts = [a for a in db.scalars(select(m.Account).where(m.Account.archived.is_(False)))
                if a.kind in SPENDABLE_KINDS and a.include_in_networth and not a.is_emergency_fund]
    cash = sum(a.current_balance or 0 for a in accounts)
    from .obligations import generate

    days = (pay_day - today).days
    bills, later, from_people = _card_dues(db, today, pay_day)
    # Paid straight from the bank; what is charged to a card is inside the card lines.
    other = [o for o in generate(db, days=max(days - 1, 0), today=today, cards=False)
             if o["status"] != "paid" and o["due_date"] < pay_day.isoformat() and not o["pay_card_id"]]
    bills_total, later_total = sum(b["amount"] for b in bills), sum(b["amount"] for b in later)
    other_total = sum(o["amount"] or 0 for o in other)
    due_total = bills_total + later_total + other_total
    from .loan_schedule import friend_rows

    expected_back = from_people
    for fr in friend_rows(db):
        for d in fr.get("pending_due_dates", []):
            if d < pay_day.isoformat():
                expected_back += fr.get("monthly_share") or 0
    safe = cash - due_total
    stale = [a.name for a in accounts if not a.balance_as_of or (today - a.balance_as_of).days > 7]
    iso = today.isoformat()
    dues = [{"description": f"{b['card']} bill", "due_date": b["due_date"], "amount": b["amount"],
             "status": "overdue" if b["due_date"] < iso else "upcoming", "group": "card_bill"} for b in bills]
    dues += [{"description": f"{b['card']}, on the next bill", "due_date": b["due_date"], "amount": b["amount"],
              "status": "upcoming", "group": "card_later"} for b in later]
    dues += [{"description": o["description"], "due_date": o["due_date"], "amount": o["amount"], "status": o["status"],
              "group": "other"} for o in other]
    return {
        "today": iso,
        "next_salary": pay_day.isoformat(), "next_salary_source": pay_src, "days_left": days,
        "spendable": r2(cash), "accounts": [{"id": a.id, "name": a.name, "balance": r2(a.current_balance)} for a in accounts],
        "dues": sorted(dues, key=lambda d: d["due_date"]),
        "card_bills": bills, "card_later": later,
        "card_bills_total": r2(bills_total), "card_later_total": r2(later_total), "other_total": r2(other_total),
        "due_total": r2(due_total),
        "safe": r2(safe),
        "per_day": r2(safe / days) if days > 0 and safe > 0 else 0.0,
        "expected_from_friends": r2(expected_back),
        "stale_balances": stale,
        # A savings balance below zero cannot be real: the user has to type the true one.
        "wrong_balances": [a.name for a in accounts if (a.current_balance or 0) < 0 and a.kind in ("savings", "cash", "wallet")],
    }


# ---------------------------------------------------------------------------
# Needs / wants / savings
# ---------------------------------------------------------------------------
def spend_buckets(db: Session, key: str | None = None, today: date | None = None) -> dict:
    today = today or date.today()
    key = _key(key, today)
    start, end = month_bounds(key)
    cfg = get_setting(db, "spend_buckets", None) or DEFAULT_BUCKETS
    needs = {c.lower() for c in cfg.get("needs", [])}
    wants = {c.lower() for c in cfg.get("wants", [])}
    split = _loan_split(db)
    b = {"needs": 0.0, "wants": 0.0, "savings": 0.0, "unsorted": 0.0}
    cats: dict[str, dict[str, float]] = {k: defaultdict(float) for k in b}
    income = 0.0
    for t in counted_transactions(db, start, end):
        cat = t.category or "Uncategorised"
        if t.txn_type == "income":
            income += t.amount
            continue
        if t.txn_type == "investment":
            k = "savings"
        elif t.txn_type == "loan_payment":
            sp = split.get(t.id)
            if sp and (sp["interest"] or sp["principal"]):
                b["needs"] += sp["interest"]
                cats["needs"]["Loan interest"] += sp["interest"]
                b["savings"] += sp["principal"]
                cats["savings"]["Loan principal"] += sp["principal"]
                continue
            k = "needs"
        elif cat.lower() in needs:
            k = "needs"
        elif cat.lower() in wants:
            k = "wants"
        else:
            k = "unsorted"
        b[k] += t.amount
        cats[k][cat] += t.amount
    return {
        "month": key, "income": r2(income),
        "buckets": [{"bucket": k, "amount": r2(v), "pct_of_income": r2(100 * v / income) if income else None,
                     "target_pct": {"needs": 50, "wants": 30, "savings": 20}.get(k),
                     "categories": [{"category": c, "amount": r2(a)} for c, a in sorted(cats[k].items(), key=lambda kv: -kv[1])]}
                    for k, v in b.items()],
        "config": cfg,
    }


# ---------------------------------------------------------------------------
# Search
# ---------------------------------------------------------------------------
def search(db: Session, q: str, limit: int = 25) -> list[dict]:
    q = (q or "").strip()
    if len(q) < 2:
        return []
    like = f"%{q}%"
    out: list[dict] = []
    amt = None
    try:
        amt = float(q.replace(",", "").replace("₹", ""))
    except ValueError:
        pass
    conds = [m.Transaction.description.ilike(like), m.Transaction.category.ilike(like),
             m.Transaction.payee.ilike(like), m.Transaction.notes.ilike(like), m.Transaction.reference.ilike(like)]
    if amt is not None:
        conds.append(m.Transaction.amount == amt)
    for t in db.scalars(select(m.Transaction).where(or_(*conds)).order_by(m.Transaction.txn_date.desc()).limit(limit)):
        out.append({"type": "transaction", "id": t.id, "title": t.description,
                    "subtitle": f"{t.txn_date.isoformat()} · {t.category or t.txn_type}", "amount": t.amount,
                    "kind": t.txn_type, "href": f"/transactions?q={q}"})
    simple = [
        (m.Account, m.Account.name, "account", "/accounts", lambda o: o.institution or o.kind),
        (m.CreditCard, m.CreditCard.name, "card", "/credit-cards", lambda o: f"Outstanding ₹{o.outstanding or 0:,.0f}"),
        (m.Person, m.Person.name, "person", "/people", lambda o: o.relationship_label or "Person"),
        (m.Loan, m.Loan.name, "loan", "/loans", lambda o: f"EMI ₹{o.emi_amount or 0:,.0f}"),
        (m.InsurancePolicy, m.InsurancePolicy.name, "policy", "/insurance", lambda o: o.insurer or o.policy_type),
        (m.Holding, m.Holding.name, "holding", "/investments", lambda o: o.broker_or_amc or o.asset_class),
    ]
    for model, col, typ, href, sub in simple:
        for o in db.scalars(select(model).where(col.ilike(like)).limit(6)):
            out.insert(0, {"type": typ, "id": o.id, "title": col_value(o, col), "subtitle": sub(o), "href": href})
    return out


def col_value(o, col) -> str:
    return getattr(o, col.key)


# ---------------------------------------------------------------------------
# v29.10: the month's plan - what is left after every commitment
# ---------------------------------------------------------------------------
COMMIT_SOURCES = {"sip": "SIPs", "rd": "Recurring deposits", "loan": "Loan EMIs", "insurance": "Insurance premiums",
                  "recurring": "Fixed bills (rent, fees…)", "repayment": "Repaying people"}


def card_emi_rows(db: Session, start: date, end: date, today: date) -> tuple[list[dict], float, list[dict]]:
    """Card EMIs due this month (fixed commitments billed on the card), and what
    people repay this month for EMIs of loans taken for them."""
    from .analytics import clamp_day
    from .loan_schedule import emi_day, friend_instalments, friend_share, schedule

    cards = {c.id: c for c in db.scalars(select(m.CreditCard))}
    people = {p.id: p.name for p in db.scalars(select(m.Person))}
    paid = {(p.loan_id, p.due_date) for p in db.scalars(select(m.LoanPayment).where(m.LoanPayment.status == "paid"))}
    rows, cover, lines = [], 0.0, []
    got = {(e.loan_id, e.due_date) for e in db.scalars(select(m.PersonEntry).where(
        m.PersonEntry.loan_id.is_not(None), m.PersonEntry.kind == "settlement_received"))}
    for ln in db.scalars(select(m.Loan)):
        if not ln.emi_amount:
            continue
        if ln.status != "active":
            # Finished: its last EMI is still on this month's bill if they paid for it.
            card = cards.get(ln.card_id) if ln.card_id else None
            for d in friend_instalments(ln, card):
                if start <= d <= end and (ln.id, d) in got:
                    cover += friend_share(ln)
                    lines.append({"loan": ln.name, "person": people.get(ln.for_person_id),
                                  "amount": r2(friend_share(ln)), "due_date": d.isoformat()})
            continue
        card = cards.get(ln.card_id) if ln.card_id else None
        if ln.repayment_mode == "card_emi" and not (card and card.archived):
            dates = schedule(ln, card) or [clamp_day(start.year, start.month, emi_day(ln, card))]
            for d in dates:
                if start <= d <= end:
                    done = (ln.id, d) in paid
                    rows.append({"source": "card_emi", "group": "Card EMIs", "on_card": True,
                                 "description": (ln.name if "emi" in ln.name.lower() else f"{ln.name} EMI") + (f" (on {card.name})" if card else ""),
                                 "due_date": d.isoformat(), "amount": round(ln.emi_amount, 2), "paid": done,
                                 "overdue": not done and d < today})
        if ln.for_person_id:
            share = friend_share(ln)
            for d in friend_instalments(ln, card):
                if start <= d <= end and share:
                    cover += share
                    lines.append({"loan": ln.name, "person": people.get(ln.for_person_id), "amount": r2(share),
                                  "due_date": d.isoformat()})
    return rows, round(cover, 2), lines


def own_share_rows(db: Session, key: str, start: date, end: date) -> list[dict]:
    """The user's own part of costs pooled with people, per type (e.g. a chit).

    For each type of monthly commitment with people, what the user pays out
    ("I owe them") minus what others give the user towards it ("They owe me").
    A ₹16,000 chit paid to one person, with ₹8,000 + ₹2,000 + ₹2,000 given by
    others, is a ₹4,000 own share. "paid" means every person the user pays for
    it has that month settled in Monthly netting.
    """
    from .analytics import clamp_day

    out_by: dict[str, float] = defaultdict(float)
    in_by: dict[str, float] = defaultdict(float)
    payees: dict[str, set] = defaultdict(set)
    names: dict[str, str] = {}
    rds_paid_direct = sum(r.monthly_amount for r in db.scalars(select(m.RecurringDeposit).where(
        m.RecurringDeposit.paid_via_person_id.is_(None), m.RecurringDeposit.status == "active")))
    for c in db.scalars(select(m.PersonCommitment).where(m.PersonCommitment.active.is_(True))):
        d = clamp_day(start.year, start.month, c.day_of_month)
        if (c.start_date and (d.year, d.month) < (c.start_date.year, c.start_date.month)) or (c.end_date and d > c.end_date):
            continue
        cat = c.category or "other"
        if cat == "rd" and c.direction == "i_owe" and abs(c.amount - rds_paid_direct) < 1:
            continue  # the same RDs are already in this month's SIPs and savings
        if c.direction == "i_owe":
            out_by[cat] += c.amount
            payees[cat].add(c.person_id)
            names.setdefault(cat, c.name)
        else:
            in_by[cat] += c.amount
    # RDs a person deposits for the user are paid to that person (once, if the same
    # RDs were also typed in as a monthly item with them).
    from . import rd as rdmod

    typed = {c.person_id for c in db.scalars(select(m.PersonCommitment).where(
        m.PersonCommitment.active.is_(True), m.PersonCommitment.category == "rd", m.PersonCommitment.direction == "i_owe"))}
    for r in db.scalars(select(m.RecurringDeposit).where(m.RecurringDeposit.paid_via_person_id.is_not(None),
                                                         m.RecurringDeposit.status == "active")):
        if r.paid_via_person_id not in typed and rdmod.due_in_month(r, start.year, start.month):
            out_by["rd"] += r.monthly_amount
            payees["rd"].add(r.paid_via_person_id)
            names.setdefault("rd", "Post Office RDs")
    settled = {s.person_id for s in db.scalars(select(m.NettingSettlement).where(m.NettingSettlement.month == key))}
    rows = []
    for cat, paid_out in out_by.items():
        own = round(paid_out - in_by.get(cat, 0.0), 2)
        if own <= 0:
            continue
        rows.append({"source": "own_share", "group": "Chits & shared", "own_share": True,
                     "description": f"Your share of {names[cat]}", "due_date": start.isoformat(), "amount": own,
                     "paid": payees[cat] <= settled, "overdue": False})
    return rows


def _due_dates_of_rows(db: Session) -> dict[int, date]:
    """Recorded payments that settle a dated instalment -> that due date."""
    out: dict[int, date] = {}
    for mk in db.scalars(select(m.ObligationMark).where(m.ObligationMark.transaction_id.is_not(None),
                                                        m.ObligationMark.source != "card")):
        out[mk.transaction_id] = mk.due_date
    for model in (m.PremiumPayment, m.LoanPayment):
        for p in db.scalars(select(model).where(model.transaction_id.is_not(None), model.due_date.is_not(None))):
            out[p.transaction_id] = p.due_date
    return out


def salary_pays(db: Session, key: str, today: date, commitments: list[dict], friends_cover: float,
                friend_lines: list[dict]) -> dict:
    """v29.29: what one month's salary pays (the user's rule of 2027-01-01).

    * Each card bill by its DUE date: January pays the December statement, and a
      swipe after the statement day is on the next bill.
    * Bank, UPI and cash payments in the month they are made; an instalment
      (SIP, EMI, premium, bill) in the month it is due, even if paid early.
    * EMIs and premiums charged to a card are inside that card's bill, never
      listed a second time.
    * People's shares of those bills come back: their EMIs and what was bought for them.
    """
    from .analytics import _counted_rows

    start, end = month_bounds(key)
    bills = [b for b in card_bills(db, key, today, payable=True)["cards"] if b["payable"] > 0.005]
    due_of = _due_dates_of_rows(db)
    fixed_ids = _fixed_bill_txn_ids(db, start, end)
    fixed: list[dict] = []
    cats: dict[str, float] = defaultdict(float)
    invested = emis = 0.0
    for t in _counted_rows(db, start - timedelta(days=45), end + timedelta(days=45)):
        if t.txn_type == "income" or t.funded_by_person_id or (t.card_id and not t.account_id):
            continue
        due = due_of.get(t.id)
        on = due if due and abs((due - t.txn_date).days) <= 45 else t.txn_date
        if not start <= on <= end:
            continue
        if t.txn_type == "investment":
            invested += t.amount
        elif t.txn_type == "loan_payment":
            emis += t.amount
        elif t.id in fixed_ids or due or (t.category or "") in FIXED_NOT_LEAKS:
            fixed.append({"description": t.description, "amount": r2(t.amount), "date": t.txn_date.isoformat()})
        else:
            cats[t.category or "Uncategorised"] += t.amount
    due_rows = [r for r in commitments if not r["paid"] and not r.get("own_share") and not r.get("on_card")]
    cover_items = [{"label": f"{x['person'] or 'Someone'} · {x['loan']}", "amount": x["amount"]} for x in friend_lines]
    cover_items += [{"label": f"{p['person']} · bought on {b['card']}", "amount": p["amount"]} for b in bills for p in b["for_people"]]
    cards_total = sum(b["payable"] for b in bills)
    bank_fixed, bank_personal = sum(f["amount"] for f in fixed), sum(cats.values())
    return {
        "card_bills": [{k: b[k] for k in ("card_id", "card", "payable", "paid", "paid_on", "basis", "due_date", "statement_date",
                                          "cycle_start", "parts")} for b in bills],
        "cards_total": r2(cards_total), "cards_unpaid": r2(sum(b["payable"] for b in bills if not b["paid"])),
        "fixed_items": sorted(fixed, key=lambda f: -f["amount"]), "bank_fixed": r2(bank_fixed),
        "bank_categories": [{"category": c, "amount": r2(a)} for c, a in sorted(cats.items(), key=lambda kv: -kv[1])],
        "bank_personal": r2(bank_personal), "bank_spent": r2(bank_fixed + bank_personal),
        "invested": r2(invested), "emis": r2(emis),
        "still_due": r2(sum(r["amount"] for r in due_rows)),
        "due_items": sorted(due_rows, key=lambda r: r["due_date"]),
        "cover": r2(friends_cover + sum(p["amount"] for b in bills for p in b["for_people"])),
        "cover_items": cover_items,
    }


def month_plan(db: Session, key: str | None = None, today: date | None = None) -> dict:
    """Income minus what's already spent minus every commitment still due this month.

    Commitments come from what is already set up (SIPs, RDs, loans, premiums,
    recurring bills, repayment plans): nothing has to be entered again each
    month. A commitment already marked paid (or matched by a recorded row of the
    same amount) is counted once, as the recorded row.
    """
    from .obligations import generate

    today = today or date.today()
    key = _key(key, today)
    start, end = month_bounds(key)
    txns = counted_transactions(db, start, end)
    income = sum(t.amount for t in txns if t.txn_type == "income")
    spent = sum(t.amount for t in txns if t.txn_type == "expense")
    invested = sum(t.amount for t in txns if t.txn_type == "investment")
    emis = sum(t.amount for t in txns if t.txn_type == "loan_payment")
    # Money returned to people. What a monthly settlement wrote is left out: that is
    # the chits and RDs already counted as "own share".
    netted = {i for st in db.scalars(select(m.NettingSettlement)) for i in json.loads(st.entry_ids or "[]")}
    repaid = sum(e.amount for e in db.scalars(select(m.PersonEntry).where(
        m.PersonEntry.kind == "settlement_paid", m.PersonEntry.entry_date >= start, m.PersonEntry.entry_date <= end))
        if e.id not in netted)

    # Every scheduled item due this month, with paid/unpaid from the marks.
    items = generate(db, days=(end - start).days, today=start, lookback=0, cards=False, people=False)
    # Rows recorded by hand or imported count as paid: obligations.match_recorded
    # links them to their instalment, so every page agrees.
    rows = []
    for it in items:
        if it["source"] not in COMMIT_SOURCES:
            continue  # card bills: the spends are counted when made; netting is shown on People
        paid = it["status"] == "paid"
        amt = round(it["amount"] or 0, 2)
        rows.append({"source": it["source"], "group": COMMIT_SOURCES[it["source"]], "description": it["description"],
                     "due_date": it["due_date"], "amount": amt, "paid": paid, "on_card": bool(it.get("pay_card_id")),
                     "overdue": not paid and it["due_date"] < today.isoformat()})
    emi_rows, friends_cover, friend_lines = card_emi_rows(db, start, end, today)
    rows += emi_rows
    still_due = sum(r["amount"] for r in rows if not r["paid"])
    shared_rows = own_share_rows(db, key, start, end)
    shared = sum(r["amount"] for r in shared_rows)
    rows += shared_rows
    groups: dict[str, dict] = {}
    for r in rows:
        g = groups.setdefault(r["group"], {"group": r["group"], "total": 0.0, "paid": 0.0, "due": 0.0, "count": 0})
        g["total"] += r["amount"]
        g["count"] += 1
        g["paid" if r["paid"] else "due"] += r["amount"]
    sal = get_setting(db, "salary", {}) or {}
    expected_salary = None
    if not any(t.txn_type == "income" and (t.category or "") == "Salary" for t in txns) and sal.get("usual_amount") \
            and end >= today:
        expected_salary = float(sal["usual_amount"])
    # Own share of chits and other costs pooled with people (paid through People,
    # so it never appears as a recorded spend): always taken off, paid or not.
    # EMIs of loans taken for someone are paid back by them: add their shares back.
    # v29.29: "left" is what this month's salary has left after what it really
    # pays: the card bills due this month (mostly last month's swipes) and
    # everything that leaves the bank. This month's swipes are next month's bill.
    pay = salary_pays(db, key, today, rows, friends_cover, friend_lines)
    left = (income - pay["cards_total"] - pay["bank_spent"] - pay["invested"] - pay["emis"] - repaid
            - pay["still_due"] - shared + pay["cover"])
    return {
        "month": key,
        "income": r2(income),
        "expected_salary": r2(expected_salary) if expected_salary else None,
        "spent": r2(spent),
        "invested": r2(invested),
        "emis": r2(emis),
        "repaid_people": r2(repaid),
        "commitments_total": r2(sum(r["amount"] for r in rows)),
        "commitments_paid": r2(sum(r["amount"] for r in rows if r["paid"] and not r.get("own_share"))),
        "still_due": r2(still_due),
        "own_share": r2(shared),
        "friends_cover": r2(friends_cover),
        "friends_cover_items": friend_lines,
        "pay": pay,
        "left": r2(left),
        "left_if_salary": r2(left + expected_salary) if expected_salary else None,
        "groups": [{k: (r2(v) if isinstance(v, float) else v) for k, v in g.items()} for g in groups.values()],
        "items": sorted(rows, key=lambda r: (r["paid"], r["due_date"])),
    }


# ---------------------------------------------------------------------------
# v29.10: Expenses page
# ---------------------------------------------------------------------------
def expenses_report(db: Session, key: str | None = None, today: date | None = None) -> dict:
    today = today or date.today()
    key = _key(key, today)
    start, end = month_bounds(key)
    prev_key = month_key(add_months(start, -1))
    pstart, pend = month_bounds(prev_key)
    people = {p.id: p.name for p in db.scalars(select(m.Person))}
    cards = {c.id: c.name for c in db.scalars(select(m.CreditCard))}

    def spends(a, b):
        return [t for t in counted_transactions(db, a, b) if t.txn_type == "expense"]

    cur, prev = spends(start, end), spends(pstart, pend)
    total, prev_total = sum(t.amount for t in cur), sum(t.amount for t in prev)
    income = sum(t.amount for t in counted_transactions(db, start, end) if t.txn_type == "income")
    days_in = (end - start).days + 1
    days_gone = (min(today, end) - start).days + 1 if today >= start else 0

    cats: dict[str, float] = defaultdict(float)
    prev_cats: dict[str, float] = defaultdict(float)
    for t in cur:
        cats[t.category or "Uncategorised"] += t.amount
    for t in prev:
        prev_cats[t.category or "Uncategorised"] += t.amount

    daily = [0.0] * days_in
    for t in cur:
        daily[(t.txn_date - start).days] += t.amount
    pdays = (pend - pstart).days + 1
    pdaily = [0.0] * pdays
    for t in prev:
        pdaily[(t.txn_date - pstart).days] += t.amount
    cum, pcum, run, prun = [], [], 0.0, 0.0
    for i in range(max(days_in, pdays)):
        if i < days_in:
            run += daily[i]
        if i < pdays:
            prun += pdaily[i]
        cum.append({"day": i + 1,
                    "this_month": r2(run) if i < days_in and (start + timedelta(days=i)) <= today else None,
                    "last_month": r2(prun) if i < pdays else None})

    def group(fn):
        out: dict[str, float] = defaultdict(float)
        for t in cur:
            out[fn(t)] += t.amount
        return [{"label": k, "amount": r2(v)} for k, v in sorted(out.items(), key=lambda kv: -kv[1])]

    method_label = {"upi": "UPI", "card": "Credit card", "cash": "Cash", "netbanking": "Bank transfer",
                    "auto_debit": "Auto-debit", "cheque": "Cheque", "other": "Other"}

    def how(t):
        if t.funded_by_person_id:
            return f"Paid by {people.get(t.funded_by_person_id, 'someone')}"
        if t.card_id:
            return cards.get(t.card_id, "Credit card")
        return method_label.get(t.payment_method or "", "Not set")

    trend = []
    for i in range(5, -1, -1):
        ms = add_months(start, -i)
        a, b = month_bounds(month_key(ms))
        rows = spends(a, b)
        trend.append({"month": month_key(ms), "total": r2(sum(t.amount for t in rows))})
    top_cats = [c for c, _ in sorted(cats.items(), key=lambda kv: -kv[1])[:5]]
    for row in trend:
        a, b = month_bounds(row["month"])
        rows = spends(a, b)
        for c in top_cats:
            row[c] = r2(sum(t.amount for t in rows if (t.category or "Uncategorised") == c))
        row["Other"] = r2(row["total"] - sum(row[c] for c in top_cats))

    funded = [t for t in cur if t.funded_by_person_id]
    biggest = sorted(cur, key=lambda t: -t.amount)[:8]
    # v29.16: a month still running is compared with the same days of last
    # month (1-8 Dec against 1-8 Nov), not with all of last month.
    partial = start <= today <= end and days_gone < days_in
    same = sum(t.amount for t in prev if (t.txn_date - pstart).days < days_gone) if partial else prev_total
    compare_label = (f"1–{min(days_gone, pdays)} {pstart.strftime('%b')}" if partial else pstart.strftime("%B %Y"))
    return {
        "month": key, "previous_month": prev_key,
        "total": r2(total), "previous_total": r2(prev_total),
        "previous_same_period": r2(same), "compare_label": compare_label, "partial_month": partial,
        "change_pct": r2(100 * (total - same) / same) if same else None,
        "count": len(cur), "income": r2(income),
        "pct_of_income": r2(100 * total / income) if income else None,
        "per_day": r2(total / days_gone) if days_gone else None,
        "projected": r2(total / days_gone * days_in) if days_gone and days_gone < days_in else None,
        "days_gone": days_gone, "days_in_month": days_in,
        "categories": [{"category": c, "amount": r2(a), "previous": r2(prev_cats.get(c, 0.0)),
                        "change": r2(a - prev_cats.get(c, 0.0))} for c, a in sorted(cats.items(), key=lambda kv: -kv[1])],
        "cumulative": cum,
        "by_method": group(how),
        "by_payee": group(lambda t: (t.payee or t.description or "Unknown").strip())[:10],
        "trend": trend, "trend_series": top_cats + ["Other"],
        "funded_by_others": {"total": r2(sum(t.amount for t in funded)),
                             "people": [{"name": people.get(pid, "Someone"), "amount": r2(sum(t.amount for t in funded if t.funded_by_person_id == pid))}
                                        for pid in {t.funded_by_person_id for t in funded}]},
        "biggest": [{"id": t.id, "date": t.txn_date.isoformat(), "description": t.description, "category": t.category,
                     "amount": r2(t.amount), "how": how(t)} for t in biggest],
    }


# ---------------------------------------------------------------------------
# v29.15: card bills by billing cycle (Credit cards → what each card was used for)
# ---------------------------------------------------------------------------
def card_cycle_for_bill(billing_day: int, due_day: int, year: int, month: int) -> tuple[date, date, date]:
    """(cycle start, statement date, due date) of the bill due in year-month."""
    from .analytics import clamp_day

    due = clamp_day(year, month, due_day)
    sy, sm = (year, month) if due_day > billing_day else ((year - 1, 12) if month == 1 else (year, month - 1))
    stmt = clamp_day(sy, sm, billing_day)
    py, pm = (sy - 1, 12) if sm == 1 else (sy, sm - 1)
    start = clamp_day(py, pm, billing_day) + timedelta(days=1)
    return start, stmt, due


def _bill_payable(db: Session, c: m.CreditCard, key: str, today: date, row: dict | None, mark) -> dict:
    """What a card's bill of one month comes to, best figure first: what was paid,
    the statement amount, an estimate from the outstanding, or the swipes recorded."""
    from .analytics import card_bill_status

    made_of = []
    if row:
        made_of = [{"label": "Your spends", "amount": row["spends"]}]
        made_of += [{"label": f"Bought for {p['person']}", "amount": p["amount"]} for p in row["for_people"]]
        made_of += [{"label": e["name"], "amount": e["amount"]} for e in row["emis"]]
        made_of += [{"label": x["name"], "amount": x["amount"]} for x in row["scheduled"]]
        made_of = [x for x in made_of if x["amount"]]
    total = row["total"] if row else 0.0
    paid = mark is not None and mark.status == "paid"
    if paid and mark.amount:
        amt, basis = mark.amount, "paid"
    elif paid:
        amt, basis = total, "recorded"
    else:
        cur = card_bill_status(db, c, today)["current_due"]
        if cur and cur["due_date"][:7] == key:
            amt, basis = cur["amount"], {"statement": "statement", "estimated": "estimated"}.get(cur["basis"], "recorded")
        else:
            amt, basis = total, "recorded"
    gap = round(amt - total, 2)
    if made_of and abs(gap) >= 1:
        made_of.append({"label": "Not explained by recorded spends" if gap > 0 else "Less than the recorded spends", "amount": gap})
    return {"payable": r2(amt), "paid": paid, "paid_on": mark.paid_on.isoformat() if paid and mark.paid_on else None,
            "basis": basis, "parts": made_of}


def card_bills(db: Session, key: str | None = None, today: date | None = None, only: int | None = None,
               payable: bool = False) -> dict:
    """Each card's bill due in a month: spends in its billing cycle by category,
    plus what is already committed to it (card EMIs, premiums and bills charged
    to the card). Works for future months, where only the committed part and
    spends already made are known. Cards without a statement day fall back to
    spends made in the calendar month."""
    from .analytics import clamp_day
    from .loan_schedule import schedule
    from .obligations import generate

    today = today or date.today()
    key = _key(key, today)
    y, mo = (int(x) for x in key.split("-"))
    mstart, mend = month_bounds(key)
    people = {p.id: p.name for p in db.scalars(select(m.Person))}
    marks = {mk.source_id: mk for mk in db.scalars(select(m.ObligationMark).where(
        m.ObligationMark.source == "card", m.ObligationMark.status == "paid",
        m.ObligationMark.due_date >= mstart, m.ObligationMark.due_date <= mend))} if payable else {}
    out = []
    for c in db.scalars(select(m.CreditCard).where(m.CreditCard.archived.is_(False)).order_by(m.CreditCard.name)):
        if only is not None and c.id != only:
            continue
        cycle = bool(c.billing_day and c.due_day)
        if cycle:
            start, stmt, due = card_cycle_for_bill(c.billing_day, c.due_day, y, mo)
        else:
            start, stmt, due = mstart, mend, clamp_day(y, mo, c.due_day) if c.due_day else None
        txns = db.scalars(select(m.Transaction).where(
            m.Transaction.card_id == c.id, m.Transaction.account_id.is_(None),
            m.Transaction.txn_type.in_(("expense", "investment")), m.Transaction.status != "reversed",
            m.Transaction.txn_date >= start, m.Transaction.txn_date <= stmt)).all()
        cats: dict[str, float] = defaultdict(float)
        mine = others = 0.0
        for_people: dict[str, float] = defaultdict(float)
        for t in txns:
            if t.scope == "for_person":
                others += t.amount
                for_people[people.get(t.person_id, "Someone")] += t.amount
            else:
                mine += t.amount
                cats[t.category or "Uncategorised"] += t.amount
        emis = []
        for ln in db.scalars(select(m.Loan).where(m.Loan.status == "active", m.Loan.card_id == c.id,
                                                   m.Loan.repayment_mode == "card_emi")):
            dates = schedule(ln, c) or [clamp_day(y, mo, c.due_day or 1)]
            if any((d.year, d.month) == (y, mo) for d in dates):
                emis.append({"name": ln.name if "emi" in ln.name.lower() else f"{ln.name} EMI", "amount": r2(ln.emi_amount or 0),
                             "person": people.get(ln.for_person_id) if ln.for_person_id else None})
        scheduled = []
        if cycle:
            for o in generate(db, days=(stmt - start).days, today=start, lookback=0, cards=False, people=False):
                if o.get("pay_card_id") == c.id and o["status"] != "paid" and start.isoformat() <= o["due_date"] <= stmt.isoformat():
                    scheduled.append({"name": o["description"], "amount": r2(o["amount"]), "date": o["due_date"]})
        emi_total = sum(e["amount"] for e in emis)
        sched_total = sum(s["amount"] for s in scheduled)
        if not (txns or emis or scheduled):
            if payable:
                pay = _bill_payable(db, c, key, today, None, marks.get(c.id))
                if pay["payable"] > 0.005:
                    out.append({"card_id": c.id, "card": c.name, "statement_date": stmt.isoformat(), "cycle_start": start.isoformat(),
                                "due_date": due.isoformat() if due else None, "for_people": [], "total": 0.0, **pay})
            continue
        out.append({
            "card_id": c.id, "card": c.name, "by_cycle": cycle,
            "cycle_start": start.isoformat(), "statement_date": stmt.isoformat(),
            "due_date": due.isoformat() if due else None, "future": stmt >= today,
            "spends": r2(mine), "for_others": r2(others),
            "for_people": [{"person": k, "amount": r2(v)} for k, v in sorted(for_people.items(), key=lambda kv: -kv[1])],
            "count": len(txns),
            "categories": [{"category": k, "amount": r2(v)} for k, v in sorted(cats.items(), key=lambda kv: -kv[1])],
            "emis": emis, "emi_total": r2(emi_total),
            "scheduled": scheduled, "scheduled_total": r2(sched_total),
            "total": r2(mine + others + emi_total + sched_total),
            # Backwards-compatible fields used by older screens.
            "committed_total": r2(emi_total + sched_total),
        })
        if payable:
            out[-1].update(_bill_payable(db, c, key, today, out[-1], marks.get(c.id)))
    out.sort(key=lambda r: -r["total"])
    return {"month": key, "cards": out}


# ---------------------------------------------------------------------------
# v29.19: next month's budget, with card spends counted when they are made
# ---------------------------------------------------------------------------
def _fixed_bill_txn_ids(db: Session, start: date, end: date) -> set[int]:
    """Recorded spends that pay a fixed commitment (rent, premium, a bill).

    Those come back next month as commitments, so they are left out of
    "everyday spending" to avoid counting them twice."""
    from .obligations import generate

    ids = {x for x in db.scalars(select(m.ObligationMark.transaction_id)) if x}
    ids |= {x for x in db.scalars(select(m.PremiumPayment.transaction_id)) if x}
    for it in generate(db, days=(end - start).days, today=start, lookback=0, include_paid=True, cards=False, people=False):
        if it.get("matched_txn_id"):
            ids.add(it["matched_txn_id"])
    return ids


def spend_month_expenses(db: Session, key: str, today: date | None = None) -> dict:
    """Everything the user spent in a month, counted on the day it was spent:
    bank, UPI and cash spends plus every personal credit-card spend (the card
    bill itself is a transfer and is never counted). Money spent for someone
    else is lent, not spent; spends paid with someone else's money count."""
    from .analytics import _counted_rows

    today = today or date.today()
    start, end = month_bounds(key)
    cards = {c.id: c.name for c in db.scalars(select(m.CreditCard))}
    people = {p.id: p.name for p in db.scalars(select(m.Person))}
    rows = [t for t in _counted_rows(db, start, end) if t.txn_type == "expense"]
    fixed_ids = _fixed_bill_txn_ids(db, start, end)
    everyday = [t for t in rows if t.id not in fixed_ids]
    fixed = [t for t in rows if t.id in fixed_ids]

    def how(t):
        if t.funded_by_person_id:
            return f"Paid by {people.get(t.funded_by_person_id, 'someone')}"
        if t.card_id and not t.account_id:
            return cards.get(t.card_id, "Credit card")
        return "Bank, UPI & cash"

    by_how: dict[str, float] = defaultdict(float)
    cats: dict[str, float] = defaultdict(float)
    for t in everyday:
        by_how[how(t)] += t.amount
        cats[t.category or "Uncategorised"] += t.amount
    card_total = sum(t.amount for t in everyday if t.card_id and not t.account_id and not t.funded_by_person_id)
    days_in = (end - start).days + 1
    days_gone = (min(today, end) - start).days + 1 if today >= start else 0
    total = sum(t.amount for t in everyday)
    partial = start <= today < end
    # What the other pages count this month: card spends there follow their
    # bill's due date (Month-end close → Salary), so they can be lower.
    due_view = sum(t.amount for t in counted_transactions(db, start, end) if t.txn_type == "expense")
    from .analytics import _card_cycles, card_counts_on

    cycles = _card_cycles(db)
    moved = sum(t.amount for t in rows if (card_counts_on(t, cycles) or t.txn_date) > end)
    return {
        "month": key,
        "total": r2(total),
        "count": len(everyday),
        "card_spends": r2(card_total),
        "other_spends": r2(total - card_total),
        "fixed_bills": r2(sum(t.amount for t in fixed)),
        # v29.20: the same monthly expense every other page shows (everyday + fixed bills).
        "all_total": r2(total + sum(t.amount for t in fixed)),
        "fixed_items": [{"description": t.description, "amount": r2(t.amount), "date": t.txn_date.isoformat()} for t in fixed],
        "by_how": [{"label": k, "amount": r2(v)} for k, v in sorted(by_how.items(), key=lambda kv: -kv[1])],
        "categories": [{"category": k, "amount": r2(v)} for k, v in sorted(cats.items(), key=lambda kv: -kv[1])],
        "days_gone": days_gone, "days_in_month": days_in, "partial_month": partial,
        "projected": r2(total / days_gone * days_in) if partial and days_gone else None,
        "other_pages_spent": r2(due_view),
        "card_spends_counted_later": r2(moved),
    }


def next_month_budget(db: Session, key: str | None = None, today: date | None = None) -> dict:
    """Budget for the month after ``key``:

        next month's income − monthly expense − next month's commitments

    Monthly expense counts card spends on the day they were made (bank-based
    figures elsewhere are unchanged). Commitments are what is already set up for
    next month (SIPs, RDs, loan and card EMIs, premiums, fixed bills, repayment
    plans, own share of chits), less what people repay towards EMIs of loans
    taken for them. Three ways to read "monthly expense" are returned: the
    month as recorded, the month at its current pace, and the last three full
    months' average; ``basis`` says which one ``remaining`` uses."""
    today = today or date.today()
    key = _key(key, today)
    start, _ = month_bounds(key)
    nkey = month_key(add_months(start, 1))
    nstart, nend = month_bounds(nkey)

    exp = spend_month_expenses(db, key, today)
    history = []
    for i in range(3, 0, -1):
        k = month_key(add_months(start, -i))
        history.append({"month": k, "total": spend_month_expenses(db, k, today)["total"]})
    months_with = [h for h in history if h["total"] > 0]
    avg3 = r2(sum(h["total"] for h in months_with) / len(months_with)) if months_with else None

    # Income that pays for next month: recorded (a month-end salary counts for
    # next month when that setting is on), else the usual salary.
    txns = [t for t in counted_transactions(db, nstart, nend) if t.txn_type == "income"]
    recorded = sum(t.amount for t in txns)
    sal = get_setting(db, "salary", {}) or {}
    usual = float(sal["usual_amount"]) if sal.get("usual_amount") else None
    has_salary = any((t.category or "") == "Salary" for t in txns)
    income = recorded + (usual if usual and not has_salary else 0.0)
    income_src = ("recorded" if has_salary else "usual salary" if usual else "recorded") if recorded or usual else "none"

    plan = month_plan(db, nkey, today)
    commitments = [r for r in plan["items"]]
    commit_total = sum(r["amount"] for r in commitments)
    cover = plan["friends_cover"]

    basis = "projected" if exp["partial_month"] and exp["projected"] is not None else "month"
    expense = {"month": exp["total"], "projected": exp["projected"], "average": avg3}
    used = expense[basis] or 0.0
    remaining = income - used - commit_total + cover
    return {
        "month": key, "next_month": nkey,
        "income": r2(income), "income_recorded": r2(recorded), "usual_salary": r2(usual) if usual else None,
        "income_source": income_src,
        "expense": exp,
        "expense_options": expense, "history": history, "basis": basis,
        "commitments_total": r2(commit_total),
        "commitments": commitments,
        "commitment_groups": plan["groups"],
        "friends_cover": r2(cover), "friends_cover_items": plan["friends_cover_items"],
        "remaining": r2(remaining),
        "per_day": r2(remaining / ((nend - nstart).days + 1)) if remaining > 0 else 0.0,
    }


# ---------------------------------------------------------------------------
# v29.28: My Month - one statement for the month, and ways to spend less next month
# ---------------------------------------------------------------------------
def _spend_class(db: Session):
    """category -> need / want / unsorted, from the same setting as Needs, wants and savings."""
    cfg = get_setting(db, "spend_buckets", None) or DEFAULT_BUCKETS
    needs = {c.lower() for c in cfg.get("needs", [])}
    wants = {c.lower() for c in cfg.get("wants", [])}
    return lambda cat: "need" if cat.lower() in needs else "want" if cat.lower() in wants else "unsorted"


def _personal_by_month(db: Session, key: str) -> tuple[list, list]:
    """The month's spends split into personal (everyday) rows and fixed bills.

    Fixed = the row pays a commitment set up in Kosh, or its category is one
    that repeats on purpose (rent, premiums, taxes, school fees, family
    support). Together the two are exactly ``monthly_expense``."""
    start, end = month_bounds(key)
    fixed_ids = _fixed_bill_txn_ids(db, start, end)
    personal, fixed = [], []
    for t in counted_transactions(db, start, end):
        if t.txn_type == "expense":
            (fixed if t.id in fixed_ids or (t.category or "") in FIXED_NOT_LEAKS else personal).append(t)
    return personal, fixed


def _usual_by_category(db: Session, key: str) -> tuple[dict[str, float], int]:
    """Average personal spend per category over the (up to) 3 months before, skipping months with no records."""
    start, _ = month_bounds(key)
    tot: dict[str, float] = defaultdict(float)
    n = 0
    for i in range(1, 4):
        rows, _fixed = _personal_by_month(db, month_key(add_months(start, -i)))
        if not rows:
            continue
        n += 1
        for t in rows:
            tot[t.category or "Uncategorised"] += t.amount
    return ({c: v / n for c, v in tot.items()} if n else {}), n


def _round_up(v: float, step: int = 100) -> float:
    return float(-(-int(round(v)) // step) * step)


def savings_ideas(db: Session, key: str, today: date) -> dict:
    """Where next month's spending can come down, each with a rupee figure.

    Facts only: fees paid, categories above the user's own 3-month usual, and
    repeat charges. A category with nothing unusual but marked as a "want" is
    offered as a 20% trim and flagged ``example``. Each category appears once,
    so the ideas can be added up. Early in a month (before the 15th) there is
    too little to go on, so the month before is used and named."""
    src = key
    if key >= month_key(today) and (key > month_key(today) or today.day < 15):
        src = month_key(add_months(month_start(today), -1))
    rows, _ = _personal_by_month(db, src)
    usual, months = _usual_by_category(db, src)
    cls = _spend_class(db)
    budgets = {b.category: b for b in db.scalars(select(m.Budget).where(m.Budget.active.is_(True)))}
    ideas: list[dict] = []
    fees = [t for t in rows if FEE_RE.search(f"{t.description} {t.category or ''}")]
    if fees:
        ideas.append({"kind": "fees", "title": "Avoid fees and charges", "category": None, "spent": r2(sum(t.amount for t in fees)),
                      "usual": None, "target": 0.0, "save": r2(sum(t.amount for t in fees)), "example": False,
                      "detail": ", ".join(t.description for t in fees[:3])})
    fee_ids = {t.id for t in fees}
    cats: dict[str, float] = defaultdict(float)
    count: dict[str, int] = defaultdict(int)
    for t in rows:
        if t.id not in fee_ids:
            cats[t.category or "Uncategorised"] += t.amount
            count[t.category or "Uncategorised"] += 1
    used: set[str] = set()
    for cat, amt in cats.items():
        avg = usual.get(cat, 0.0)
        target = _round_up(avg)
        if avg > 0 and amt > 1.15 * avg and amt - target >= 500:
            used.add(cat)
            ideas.append({"kind": "above_usual", "title": f"Bring {cat} back to your usual", "category": cat, "spent": r2(amt),
                          "usual": r2(avg), "target": target, "save": r2(amt - target), "example": False,
                          "detail": f"{count[cat]} spend{'' if count[cat] == 1 else 's'}"})
    trims = sorted(((c, a) for c, a in cats.items() if c not in used and cls(c) == "want" and a >= 1000), key=lambda x: -x[1])
    for cat, amt in trims[:3]:
        target = _round_up(amt * 0.8)
        if amt - target < 100:
            continue
        used.add(cat)
        ideas.append({"kind": "trim", "title": f"Trim {cat} by about a fifth", "category": cat, "spent": r2(amt),
                      "usual": r2(usual[cat]) if cat in usual else None, "target": target, "save": r2(amt - target),
                      "example": True, "detail": f"{count[cat]} spend{'' if count[cat] == 1 else 's'}"})
    s_end = month_bounds(src)[1]
    for s in recurring_spends(db, min(s_end, today))[:12]:
        if (s["category"] or "Uncategorised") in used or cls(s["category"] or "Uncategorised") != "want":
            continue
        ideas.append({"kind": "repeat", "title": f"Cancel {s['name']} if you don't use it", "category": s["category"],
                      "spent": s["monthly"], "usual": None, "target": 0.0, "save": s["monthly"], "example": False,
                      "detail": "Repeats every month"})
    for i in ideas:
        b = budgets.get(i["category"]) if i["category"] and i["kind"] in ("above_usual", "trim") else None
        i["budget_id"], i["budget"] = (b.id, r2(b.monthly_amount)) if b else (None, None)
    ideas.sort(key=lambda i: -i["save"])
    ideas = ideas[:6]
    goal = None
    accounts = {a.id: a for a in db.scalars(select(m.Account))}
    rank = {"high": 0, "medium": 1, "low": 2}
    open_goals = []
    for g in db.scalars(select(m.Goal).where(m.Goal.archived.is_(False), m.Goal.paused.is_not(True))):
        linked = accounts.get(g.linked_account_id) if g.linked_account_id else None
        have = (linked.current_balance or 0.0) if linked else (g.current_amount or 0.0)
        if g.target_amount and g.target_amount > have:
            open_goals.append((rank.get(g.priority, 1), g.target_date or date.max, g, g.target_amount - have))
    if open_goals:
        _, _, g, remaining = min(open_goals, key=lambda x: (x[0], x[1], x[2].id))
        goal = {"id": g.id, "name": g.name, "remaining": r2(remaining),
                "target_date": g.target_date.isoformat() if g.target_date else None}
    return {"based_on": src, "months_compared": months, "ideas": ideas, "total": r2(sum(i["save"] for i in ideas)), "goal": goal}


def month_overview(db: Session, key: str | None = None, today: date | None = None) -> dict:
    """The month as one statement the user can follow top to bottom (v29.29):

        money in − card bills due this month − bank, UPI and cash spends
                 − SIPs and savings − bank EMIs − still to pay − chits
                 − repaid to people + people's shares = should be left

    ``pay`` holds those lines (``salary_pays``), so the last line equals "left" on
    every other page. ``spent`` is the other question, "what did I spend": every
    spend on the day it was made, the same monthly expense as everywhere."""
    today = today or date.today()
    key = _key(key, today)
    start, end = month_bounds(key)
    plan = month_plan(db, key, today)
    txns = counted_transactions(db, start, end)
    salary = sum(t.amount for t in txns if t.txn_type == "income" and (t.category or "").lower() == "salary")
    personal, fixed = _personal_by_month(db, key)
    usual, months = _usual_by_category(db, key)
    cls = _spend_class(db)
    cats: dict[str, float] = defaultdict(float)
    for t in personal:
        cats[t.category or "Uncategorised"] += t.amount
    trend = [month_summary_lite(db, month_key(add_months(start, -i)), today) for i in range(5, -1, -1)]
    return {
        "month": key, "state": "past" if end < today else "future" if start > today else "current",
        "has_records": bool(txns),
        "income": plan["income"], "salary": r2(salary), "other_income": r2(plan["income"] - salary),
        "expected_salary": plan["expected_salary"],
        "spent": plan["spent"], "fixed_bills": r2(sum(t.amount for t in fixed)), "personal": r2(sum(cats.values())),
        "fixed_items": [{"description": t.description, "amount": r2(t.amount), "date": t.txn_date.isoformat()}
                        for t in sorted(fixed, key=lambda t: -t.amount)],
        "invested": plan["invested"], "emis": plan["emis"], "repaid_people": plan["repaid_people"],
        "still_due": plan["still_due"], "own_share": plan["own_share"], "friends_cover": plan["friends_cover"],
        "pay": plan["pay"],
        "left": plan["left"], "left_if_salary": plan["left_if_salary"],
        "due_items": [i for i in plan["items"] if not i["paid"] and not i.get("own_share")],
        "commitments_total": plan["commitments_total"], "commitments_paid": plan["commitments_paid"],
        "unrecorded_out": month_savings(db, key, today)["unexplained_out"],
        "personal_categories": [{"category": c, "amount": r2(a), "usual": r2(usual[c]) if c in usual else None, "kind": cls(c)}
                                for c, a in sorted(cats.items(), key=lambda kv: -kv[1])],
        "usual_months": months, "usual_personal": r2(sum(usual.values())) if months else None,
        "biggest": [{"id": t.id, "date": t.txn_date.isoformat(), "description": t.description,
                     "category": t.category, "amount": r2(t.amount)} for t in sorted(personal, key=lambda t: -t.amount)[:5]],
        "trend": trend,
        "save_more": savings_ideas(db, key, today),
    }


def month_summary_lite(db: Session, key: str, today: date) -> dict:
    """Income, spending and saved for one month of the small history chart."""
    sav = month_savings(db, key, today)
    return {"month": key, "income": sav["income"], "spent": monthly_expense(db, key, today)["total"], "saved": sav["saved"]}


def month_transactions(db: Session, key: str) -> dict:
    """Which recorded rows belong to a month on every page.

    Mostly by date. A late-month salary that pays for the next month, and card
    spends counted in their bill month (both optional settings), belong to the
    month they count in, so the list adds up to the month's totals."""
    start, end = month_bounds(key)
    lo = start - timedelta(days=75)
    counted = {t.id: t.txn_date for t in counted_transactions(db, lo, end + timedelta(days=75))}
    ids, moved = [], []
    for t in db.scalars(select(m.Transaction).where(m.Transaction.txn_date >= lo, m.Transaction.txn_date <= end)):
        on = counted.get(t.id, t.txn_date)
        if start <= on <= end:
            ids.append(t.id)
            if on != t.txn_date:
                moved.append(t.id)
    return {"month": key, "ids": ids, "moved": moved}
