"""v29.22 showcase features: Financial Story, Achievements and the What-if
Simulator.

Read-only. Nothing here writes to the database or adds a new definition of a
figure: the story and achievements only restate results of the existing
calculations (analytics.month_summary, money.monthly_expense,
analytics.networth_history, analytics.cashflow_by_month, ...). The what-if
simulator is a pure projection from the user's own hypothetical inputs and
is always labelled as such.
"""
from __future__ import annotations

from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import analytics, money
from . import models as m
from .assistant import inr

NW_MILESTONES = [100_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000, 20_000_000, 50_000_000]


def _label(key: str) -> str:
    y, mo = key.split("-")
    return date(int(y), int(mo), 1).strftime("%B %Y")


def _day(iso: str) -> str:
    return date.fromisoformat(iso[:10]).strftime("%d %b %Y").lstrip("0")


def _lakh(v: float) -> str:
    if v >= 10_000_000:
        n = v / 10_000_000
        return f"₹{n:g} crore"
    return f"₹{v / 100_000:g} lakh"


# --------------------------------------------------------------- story
def financial_story(db: Session, key: str, today: date | None = None) -> dict:
    """Plain-language sentences about one month. Each sentence names the
    figures behind it and the page that shows them."""
    today = today or date.today()
    analytics.month_bounds(key)  # validates
    ms = analytics.month_summary(db, key)
    me = money.monthly_expense(db, key, today=today)
    current = key == analytics.month_key(today)
    label = _label(key)
    s: list[dict] = []

    def add(text: str, page: str, figures: dict, tone: str = "info"):
        s.append({"text": text, "page": page, "figures": figures, "tone": tone})

    if ms["txn_count"] == 0:
        add(f"Nothing is recorded for {label} yet, so there is no story to tell. Kosh never fills in missing months.", "/transactions", {}, "muted")
        return {"month": key, "in_progress": current, "sentences": s}

    income, spent = ms["income"], me["total"]
    if income > 0:
        add(f"{'So far in' if current else 'In'} {label} you recorded {inr(income)} of income.", "/transactions", {"Income": income}, "positive")
    else:
        add(f"No income is recorded for {label}{' yet' if current else ''}.", "/transactions", {"Income": 0}, "warning")

    if spent > 0:
        top = me["categories"][0] if me["categories"] else None
        share = f", {round(spent / income * 100)}% of income" if income > 0 else ""
        text = f"You spent {inr(spent)}{share}"
        if top:
            text += f"; the biggest category was {top['category']} at {inr(top['amount'])}"
        add(text + ".", "/expenses", {"Spent": spent, **({top["category"]: top["amount"]} if top else {})})

    if not current:
        prev_key = analytics.month_key(analytics.add_months(date(int(key[:4]), int(key[5:]), 1), -1))
        prev = money.monthly_expense(db, prev_key, today=today)
        if prev["count"] > 0 and spent > 0:
            diff = spent - prev["total"]
            if abs(diff) >= 1:
                add(f"That is {inr(abs(diff))} {'more' if diff > 0 else 'less'} than {_label(prev_key)} ({inr(prev['total'])}).",
                    "/expenses", {"This month": spent, "Previous month": prev["total"]}, "warning" if diff > 0 else "positive")

    if ms["investment"] > 0 or ms["principal_repaid"] > 0:
        parts = []
        if ms["investment"] > 0:
            parts.append(f"invested {inr(ms['investment'])}")
        if ms["principal_repaid"] > 0:
            parts.append(f"repaid {inr(ms['principal_repaid'])} of loan principal")
        add("You " + " and ".join(parts) + ".", "/money-flow", {"Invested": ms["investment"], "Principal repaid": ms["principal_repaid"]}, "positive")

    if income > 0 and ms["savings_rate"] is not None:
        add(f"Altogether you saved {inr(ms['savings'])}, a savings rate of {round(ms['savings_rate'], 1):g}%.", "/money-flow",
            {"Saved": ms["savings"], "Savings rate %": ms["savings_rate"]}, "positive" if ms["savings_rate"] >= 20 else "info")

    if ms.get("unexplained_out", 0) > 0.5:
        add(f"{inr(ms['unexplained_out'])} left your bank accounts with no record yet. Month-end Close helps find it.", "/close",
            {"Out with no record": ms["unexplained_out"]}, "warning")

    hist = [h for h in analytics.networth_history(db) if h["snapshot_date"] <= f"{key}-31"]
    if len(hist) >= 2:
        a, b = hist[-2], hist[-1]
        d = b["net_worth"] - a["net_worth"]
        add(f"Your snapshot of {_day(b['snapshot_date'])} put net worth at {inr(b['net_worth'])}, {'up' if d >= 0 else 'down'} {inr(abs(d))} from {_day(a['snapshot_date'])}.",
            "/accounts", {"Net worth": b["net_worth"], "Change": d}, "positive" if d >= 0 else "warning")
    if current:
        add(f"{label} is still in progress, so these figures will change as you record more.", "/transactions", {}, "muted")
    return {"month": key, "in_progress": current, "sentences": s}


# --------------------------------------------------------- achievements
def achievements(db: Session) -> list[dict]:
    """Milestones proven by recorded data only. Never estimated."""
    out: list[dict] = []
    first_inv = db.scalar(select(func.min(m.Transaction.txn_date)).where(m.Transaction.txn_type == "investment", m.Transaction.status != "reversed"))
    if first_inv:
        out.append({"id": "first_investment", "title": "First investment", "detail": "Your first investment recorded in Kosh", "date": first_inv.isoformat()})

    hist = analytics.networth_history(db)
    if hist:
        out.append({"id": "first_snapshot", "title": "First net-worth snapshot", "detail": f"{inr(hist[0]['net_worth'])} recorded", "date": hist[0]["snapshot_date"]})
    # A milestone counts only when a later snapshot crosses it from below.
    reached: set[int] = {t for t in NW_MILESTONES if hist and hist[0]["net_worth"] >= t}
    for h in hist[1:]:
        for t in NW_MILESTONES:
            if t not in reached and h["net_worth"] >= t:
                reached.add(t)
                out.append({"id": f"nw_{t}", "title": f"Net worth crossed {_lakh(t)}", "detail": f"Snapshot showed {inr(h['net_worth'])}", "date": h["snapshot_date"]})

    for ln in db.scalars(select(m.Loan).where((m.Loan.status == "closed") | (m.Loan.outstanding_principal <= 0))):
        out.append({"id": f"loan_{ln.id}", "title": f"Loan repaid: {ln.name}", "detail": f"{inr(ln.principal)} borrowed, now cleared", "date": None})

    accounts = {a.id: a for a in db.scalars(select(m.Account))}
    for g in db.scalars(select(m.Goal)):
        have = accounts[g.linked_account_id].current_balance if g.linked_account_id in accounts else g.current_amount
        if g.target_amount and have is not None and have >= g.target_amount:
            out.append({"id": f"goal_{g.id}", "title": f"Goal reached: {g.name}", "detail": f"{inr(have)} of {inr(g.target_amount)}", "date": None})

    months = [r for r in analytics.cashflow_by_month(db, 24) if r["txn_count"] > 0 and r["income"] > 0 and r["savings_rate"] is not None]
    best = max(months, key=lambda r: r["savings_rate"], default=None)
    if best and best["savings_rate"] >= 20:
        out.append({"id": "savings_20", "title": "Saved 20%+ of income", "detail": f"Best month {_label(best['month'])}: {round(best['savings_rate'], 1):g}% saved", "date": None})
    return out


# ------------------------------------------------------------- what-if
def _amortise(balance: float, annual_rate: float, payment: float, cap: int = 600) -> tuple[int | None, float]:
    """Months to clear a loan and total interest, paying `payment` a month."""
    r = annual_rate / 1200
    months, interest = 0, 0.0
    while balance > 0.005 and months < cap:
        i = balance * r
        if payment <= i:
            return None, interest  # payment never clears the loan
        interest += i
        balance = balance + i - payment
        months += 1
    return months, round(interest, 2)


def what_if(db: Session, monthly_investment: float, annual_return_pct: float, years: int,
            loan_id: int | None = None, extra_emi: float = 0.0, savings_rate_pct: float | None = None) -> dict:
    """Hypothetical projection. Starts from today's recorded investments; every
    output is labelled a projection and nothing is saved."""
    pos = analytics.position(db)
    start = pos["total_investments"]
    basis = "your input"
    if savings_rate_pct is not None:
        cf = analytics.cashflow_by_month(db, 4)
        done = [r for r in cf[:-1] if r["txn_count"] > 0 and r["income"] > 0][-3:]
        if done:
            avg_income = sum(r["income"] for r in done) / len(done)
            monthly_investment = round(avg_income * savings_rate_pct / 100, 2)
            basis = f"{savings_rate_pct:g}% of your average income over {len(done)} recorded month{'s' if len(done) > 1 else ''} ({inr(avg_income)})"
        else:
            basis = "no complete recorded month of income yet; using your monthly amount"
    r = annual_return_pct / 1200
    n = years * 12
    rows = []
    value, added = start, 0.0
    for k in range(1, n + 1):
        value = value * (1 + r) + monthly_investment
        added += monthly_investment
        if k % 12 == 0 or k == n:
            rows.append({"month_index": k, "year": round(k / 12, 2), "projected_value": round(value, 2), "new_money": round(added, 2),
                         "growth": round(value - start - added, 2)})
    result: dict = {
        "projection": True,
        "label": "Projection from your assumptions, not a forecast of actual wealth",
        "start_investments": round(start, 2),
        "monthly_investment": round(monthly_investment, 2),
        "monthly_basis": basis,
        "annual_return_pct": annual_return_pct,
        "years": years,
        "rows": rows,
        "end_value": rows[-1]["projected_value"] if rows else round(start, 2),
    }
    loans = [ln for ln in db.scalars(select(m.Loan).where(m.Loan.status == "active", m.Loan.for_person_id.is_(None))) if ln.outstanding_principal > 0]
    loan = next((ln for ln in loans if ln.id == loan_id), None) if loan_id else max(loans, key=lambda ln: ln.outstanding_principal, default=None)
    if loan and loan.emi_amount and loan.interest_rate is not None:
        base_m, base_i = _amortise(loan.outstanding_principal, loan.interest_rate, loan.emi_amount)
        fast_m, fast_i = _amortise(loan.outstanding_principal, loan.interest_rate, loan.emi_amount + max(extra_emi, 0))
        result["loan"] = {
            "id": loan.id, "name": loan.name, "outstanding": loan.outstanding_principal, "rate": loan.interest_rate, "emi": loan.emi_amount,
            "extra": max(extra_emi, 0), "months_now": base_m, "interest_now": base_i, "months_with_extra": fast_m, "interest_with_extra": fast_i,
            "months_saved": (base_m - fast_m) if base_m is not None and fast_m is not None else None,
            "interest_saved": round(base_i - fast_i, 2) if base_m is not None and fast_m is not None else None,
        }
    result["loans"] = [{"id": ln.id, "name": ln.name} for ln in loans]
    return result
