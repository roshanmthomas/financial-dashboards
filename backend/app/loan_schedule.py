"""EMI schedules, remaining months and friend repayments for loans (v29.2).

Conventions
* ``start_date`` is the due date of the first EMI. EMI ``i`` (0-based) falls on
  ``start_date + i months`` at the loan's EMI day, so the last EMI is
  ``start_date + (tenure - 1) months``.
* For a credit-card EMI the EMI day is the linked card's due day, because the
  EMI is paid with that card's bill.
* An EMI counts as "done" once its due date has passed (today's EMI is still
  remaining). ``remaining_months`` therefore needs no payment records.
* A loan taken for a friend makes the friend owe ``friend_share`` (or the full
  EMI) for every EMI from ``friend_from_date`` to the last EMI. Each repayment is
  a ``settlement_received`` person entry linked by ``loan_id``/``due_date``.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m
from .analytics import add_months, clamp_day, r2


def emi_day(ln: m.Loan, card: m.CreditCard | None = None) -> int:
    if ln.repayment_mode == "card_emi" and card is not None and card.due_day:
        return card.due_day
    return ln.emi_day or 1


def next_due_from_today(day: int, today: date) -> date:
    """This month's EMI date if it has not passed yet, otherwise next month's."""
    this = clamp_day(today.year, today.month, day)
    if this >= today:
        return this
    nxt = add_months(today.replace(day=1), 1)
    return clamp_day(nxt.year, nxt.month, day)


def start_from_remaining(tenure: int, remaining: int, day: int, today: date) -> date:
    """First EMI date for a loan with ``remaining`` of ``tenure`` EMIs left."""
    nxt = next_due_from_today(day, today)
    first = add_months(nxt.replace(day=1), -(tenure - remaining))
    return clamp_day(first.year, first.month, day)


def schedule(ln: m.Loan, card: m.CreditCard | None = None) -> list[date]:
    if not ln.start_date or not ln.tenure_months or ln.tenure_months <= 0:
        return []
    day = emi_day(ln, card)
    base = ln.start_date.replace(day=1)
    out = []
    for i in range(ln.tenure_months):
        mo = add_months(base, i)
        out.append(clamp_day(mo.year, mo.month, day))
    return out


def friend_share(ln: m.Loan) -> float:
    return ln.friend_share if ln.friend_share is not None else (ln.emi_amount or 0.0)


def friend_instalments(ln: m.Loan, card: m.CreditCard | None = None) -> list[date]:
    if not ln.for_person_id:
        return []
    dates = schedule(ln, card)
    if ln.friend_from_date:
        dates = [d for d in dates if d >= ln.friend_from_date or (d.year, d.month) == (ln.friend_from_date.year, ln.friend_from_date.month)]
    return dates


def _cards(db: Session) -> dict[int, m.CreditCard]:
    return {c.id: c for c in db.scalars(select(m.CreditCard))}


def friend_rows(db: Session, today: date | None = None) -> list[dict]:
    """One row per loan taken for someone, with what they owe and their next due."""
    today = today or date.today()
    cards = _cards(db)
    people = {p.id: p for p in db.scalars(select(m.Person))}
    received: dict[int, list[m.PersonEntry]] = defaultdict(list)
    for e in db.scalars(select(m.PersonEntry).where(m.PersonEntry.loan_id.is_not(None))):
        if e.kind == "settlement_received":
            received[e.loan_id].append(e)
    out = []
    for ln in db.scalars(select(m.Loan).where(m.Loan.for_person_id.is_not(None)).order_by(m.Loan.name)):
        card = cards.get(ln.card_id) if ln.card_id else None
        inst = friend_instalments(ln, card)
        share = friend_share(ln)
        got = received[ln.id]
        got_dates = {e.due_date for e in got if e.due_date}
        undated = sum(1 for e in got if not e.due_date)
        pending = [d for d in inst if d not in got_dates]
        pending = pending[undated:]  # receipts without a due date settle the oldest
        total = share * len(inst)
        received_amt = sum(e.amount for e in got)
        nxt = pending[0] if pending else None
        person = people.get(ln.for_person_id)
        out.append({
            "loan_id": ln.id,
            "loan_name": ln.name,
            "loan_status": ln.status,
            "person_id": ln.for_person_id,
            "person_name": person.name if person else None,
            "repayment_mode": ln.repayment_mode,
            "card_id": ln.card_id,
            "card_name": card.name if card else None,
            "monthly_share": r2(share),
            "instalments_total": len(inst),
            "instalments_received": len(inst) - len(pending),
            "instalments_pending": len(pending),
            "total_owed": r2(total),
            "received": r2(received_amt),
            "remaining": r2(max(total - received_amt, 0.0)),
            "next_due_date": nxt.isoformat() if nxt else None,
            "overdue": bool(nxt and nxt < today),
            "pending_due_dates": [d.isoformat() for d in pending],
            "ready": bool(inst),
        })
    return out


def loan_owed_by_person(db: Session) -> dict[int, float]:
    """Total each person owes through loans taken for them (before repayments)."""
    owed: dict[int, float] = defaultdict(float)
    for row in friend_rows(db):
        owed[row["person_id"]] += row["total_owed"]
    return owed


def loan_extras(ln: m.Loan, card: m.CreditCard | None, today: date) -> dict:
    dates = schedule(ln, card)
    remaining = sum(1 for d in dates if d >= today) if dates else None
    return {
        "effective_emi_day": emi_day(ln, card),
        "end_date": dates[-1].isoformat() if dates else None,
        "remaining_months": remaining,
        "emis_done": (len(dates) - remaining) if dates else None,
    }


def interest_estimate(ln: m.Loan, card: m.CreditCard | None, today: date) -> dict | None:
    """Interest paid so far and still to pay, from the loan's own schedule (v29.16).

    Amortises the original principal at the stated rate with the stated EMI over
    the schedule's dates, so the true cost of a loan shows even when no EMI was
    marked paid in Kosh. An estimate: lenders round and may reset rates.
    """
    dates = schedule(ln, card)
    if not dates or not ln.interest_rate or not ln.emi_amount or not ln.principal:
        return None
    r = ln.interest_rate / 1200
    bal, done, left = float(ln.principal), 0.0, 0.0
    for d in dates:
        if bal <= 0.005:
            break
        i = bal * r
        bal -= min(ln.emi_amount - i, bal)
        if d < today:
            done += i
        else:
            left += i
    return {"interest_to_date": r2(done), "interest_left": r2(left), "interest_total": r2(done + left)}
