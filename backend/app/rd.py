"""Post Office RD maths: dates from instalments paid, and value estimates.

Post Office RD interest is compounded quarterly. Each monthly instalment made
``k`` months before the end grows by (1 + r/400) ** (k / 3). With 6.7% this
gives about Rs 1,42,700 for Rs 2,000 x 60 months, matching published figures.
Closing before 5 years (allowed after 3) pays the Post Office savings rate
instead of the RD rate, which ``early_close_rate`` holds.
"""
from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m
from .analytics import add_months, clamp_day, r2


def value_after(monthly: float, deposits: int, months_held: int, rate: float) -> float:
    q = 1 + rate / 400
    return sum(monthly * q ** ((months_held - i) / 3) for i in range(deposits))


def start_date(rd: m.RecurringDeposit) -> date | None:
    if rd.start_date:
        return rd.start_date
    if rd.months_paid and rd.months_paid_as_of:
        a = rd.months_paid_as_of
        last = clamp_day(a.year, a.month, rd.day_of_month)
        if last > a:
            last = add_months(last.replace(day=1), -1)
            last = clamp_day(last.year, last.month, rd.day_of_month)
        first = add_months(last.replace(day=1), -(rd.months_paid - 1))
        return clamp_day(first.year, first.month, rd.day_of_month)
    return None


def instalment_dates(rd: m.RecurringDeposit) -> list[date]:
    s = start_date(rd)
    if not s:
        return []
    return [clamp_day(*_ym(add_months(s.replace(day=1), k)), rd.day_of_month) for k in range(rd.tenure_months)]


def _ym(d: date) -> tuple[int, int]:
    return d.year, d.month


def paid_count(rd: m.RecurringDeposit, today: date) -> int:
    """Instalments paid by today: the count the user gave, plus scheduled ones since."""
    dates = instalment_dates(rd)
    if rd.start_date and not rd.months_paid_as_of:
        n = sum(1 for d in dates if d <= today)
    else:
        n = rd.months_paid or 0
        if rd.months_paid_as_of:
            n += sum(1 for d in dates if rd.months_paid_as_of < d <= today)
    limit = rd.plan_close_months or rd.tenure_months
    return min(n, limit) if rd.status == "active" else min(n, rd.tenure_months)


def summary_row(rd: m.RecurringDeposit, today: date) -> dict:
    dates = instalment_dates(rd)
    s = dates[0] if dates else None
    n = paid_count(rd, today)
    close_m = rd.plan_close_months
    plan_n = close_m or rd.tenure_months
    left = max(plan_n - n, 0)
    nxt = next((d for d in dates[:plan_n] if d > today), None) if rd.status == "active" and left else None
    maturity = add_months(s, rd.tenure_months) if s else None
    close_date = add_months(s, close_m) if s and close_m else None
    full = value_after(rd.monthly_amount, rd.tenure_months, rd.tenure_months, rd.interest_rate)
    early = value_after(rd.monthly_amount, close_m, close_m, rd.early_close_rate) if close_m else None
    accrued = value_after(rd.monthly_amount, n, n, rd.interest_rate) if n else 0.0
    return {
        "id": rd.id,
        "name": rd.name,
        "account_number": rd.account_number,
        "institution": rd.institution,
        "holder": rd.holder,
        "monthly_amount": r2(rd.monthly_amount),
        "day_of_month": rd.day_of_month,
        "status": rd.status,
        "paid_via_person_id": rd.paid_via_person_id,
        "start_date": s.isoformat() if s else None,
        "start_is_estimated": rd.start_date is None and s is not None,
        "months_paid": n,
        "months_left": left,
        "plan_months": plan_n,
        "next_due": nxt.isoformat() if nxt else None,
        "paid_so_far": r2(rd.monthly_amount * n),
        "accrued_value_estimate": r2(accrued),
        "maturity_date": maturity.isoformat() if maturity else None,
        "maturity_value_5y": r2(full),
        "plan_close_date": close_date.isoformat() if close_date else None,
        "plan_close_value": r2(early) if early is not None else None,
        "interest_rate": rd.interest_rate,
        "early_close_rate": rd.early_close_rate,
        "progress_pct": round(100 * n / plan_n, 1) if plan_n else None,
    }


def summary(db: Session, today: date | None = None) -> dict:
    today = today or date.today()
    rows = [summary_row(rd, today) for rd in db.scalars(select(m.RecurringDeposit).order_by(m.RecurringDeposit.name))]
    live = [r for r in rows if r["status"] == "active"]
    return {
        "rds": rows,
        "totals": {
            "count": len(live),
            "monthly": r2(sum(r["monthly_amount"] for r in live if r["months_left"])),
            "paid_so_far": r2(sum(r["paid_so_far"] for r in live)),
            "accrued_value_estimate": r2(sum(r["accrued_value_estimate"] for r in live)),
            "plan_value": r2(sum((r["plan_close_value"] or r["maturity_value_5y"]) for r in live)),
        },
    }


def due_in_month(rd: m.RecurringDeposit, year: int, month: int) -> date | None:
    if rd.status != "active":
        return None
    plan_n = rd.plan_close_months or rd.tenure_months
    for d in instalment_dates(rd)[:plan_n]:
        if (d.year, d.month) == (year, month):
            return d
    return None


def networth_value(db: Session, today: date | None = None) -> float:
    """Counted in net worth: deposits paid so far (interest left out to stay conservative)."""
    today = today or date.today()
    return sum(summary_row(rd, today)["paid_so_far"] for rd in db.scalars(
        select(m.RecurringDeposit).where(m.RecurringDeposit.status == "active")))
