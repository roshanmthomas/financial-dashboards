"""Monthly netting between the user and each person.

For a month, everything the user owes a person (commitments "i_owe", Post Office
RD instalments paid through them) is set against everything that person owes
the user (commitments "they_owe", EMIs of loans taken for them). Rule chosen by
the user on 2026-12-07: the person's dues for the month come off first, and
whatever the user still owes comes off the person's older balance (money they
already owed). Only what is left after that is paid in cash.

Settling a month writes ordinary People ledger rows (borrowed / lent / offset /
settlements), so balances everywhere stay consistent, and can be undone.
"""
from __future__ import annotations

import json
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m
from . import rd as rdmod
from .analytics import clamp_day, people_balances, r2


def parse_month(month: str | None, today: date | None = None) -> tuple[int, int]:
    if not month:
        t = today or date.today()
        return t.year, t.month
    y, mo = month.split("-")
    return int(y), int(mo)


def _in_range(d: date, start: date | None, end: date | None) -> bool:
    if start and (d.year, d.month) < (start.year, start.month):
        return False
    return not (end and d > end)


def person_items(db: Session, person: m.Person, year: int, month: int) -> dict:
    from .loan_schedule import friend_rows

    i_owe, they_owe = [], []
    loan_rows = [r for r in friend_rows(db) if r["person_id"] == person.id]
    loan_shares = {round(r["monthly_share"], 2) for r in loan_rows}
    for c in db.scalars(select(m.PersonCommitment).where(
            m.PersonCommitment.person_id == person.id, m.PersonCommitment.active.is_(True))):
        d = clamp_day(year, month, c.day_of_month)
        if not _in_range(d, c.start_date, c.end_date):
            continue
        if c.direction == "they_owe" and c.category == "loan" and round(c.amount, 2) in loan_shares:
            continue  # the loan itself is in Kosh: its EMI is already what they owe
        item = {"source": "commitment", "id": c.id, "name": c.name, "category": c.category,
                "amount": r2(c.amount), "due_date": d.isoformat()}
        (i_owe if c.direction == "i_owe" else they_owe).append(item)
    rds = []
    for rd in db.scalars(select(m.RecurringDeposit).where(m.RecurringDeposit.paid_via_person_id == person.id)):
        d = rdmod.due_in_month(rd, year, month)
        if d:
            rds.append((rd, d))
    if rds:  # one line for all RDs paid through this person
        i_owe.append({"source": "rd", "id": rds[0][0].id, "count": len(rds),
                      "name": f"Post Office RDs ({len(rds)})" if len(rds) > 1 else rds[0][0].name,
                      "category": "rd", "amount": r2(sum(rd.monthly_amount for rd, _ in rds)),
                      "due_date": max(d for _, d in rds).isoformat()})
    loan_remaining = 0.0
    for row in loan_rows:
        loan_remaining += row["remaining"]
        for ds in row.get("pending_due_dates", []):
            d = date.fromisoformat(ds)
            if (d.year, d.month) == (year, month):
                they_owe.append({"source": "loan", "id": row["loan_id"], "name": f"{row['loan_name']} EMI",
                                 "category": "loan", "amount": r2(row["monthly_share"]), "due_date": ds})
    # Spends on the user's card for this person count when that card bill is due,
    # not when the spend was made (the user pays for them with that bill).
    card_pending = 0.0
    ym = (year, month)
    for t, due in card_spends_for(db, person.id):
        if (due.year, due.month) == ym:
            they_owe.append({"source": "card_spend", "id": t.id, "name": f"{t.description} (card, bill due {due.strftime('%d %b')})",
                             "category": "card", "amount": r2(t.amount), "due_date": due.isoformat()})
        if (due.year, due.month) >= ym:
            card_pending += t.amount
    return {"i_owe": i_owe, "they_owe": they_owe, "loan_remaining": r2(loan_remaining),
            "card_pending": r2(card_pending)}


def card_spends_for(db: Session, person_id: int) -> list[tuple]:
    """Spends paid on the user's credit card for a person, with their bill due date."""
    from .analytics import card_bill_due

    cards = {c.id: c for c in db.scalars(select(m.CreditCard))}
    out = []
    for t in db.scalars(select(m.Transaction).where(
            m.Transaction.scope == "for_person", m.Transaction.person_id == person_id,
            m.Transaction.card_id.is_not(None), m.Transaction.status != "reversed")):
        c = cards.get(t.card_id)
        if c and c.billing_day and c.due_day and not t.account_id:
            out.append((t, card_bill_due(t.txn_date, c.billing_day, c.due_day)))
    return out


def plan(db: Session, person: m.Person, year: int, month: int, balances: dict[int, dict] | None = None) -> dict:
    key = f"{year:04d}-{month:02d}"
    done = db.scalar(select(m.NettingSettlement).where(
        m.NettingSettlement.person_id == person.id, m.NettingSettlement.month == key))
    items = person_items(db, person, year, month)
    i_total = sum(x["amount"] for x in items["i_owe"])
    t_total = sum(x["amount"] for x in items["they_owe"])
    bal = (balances or {p["id"]: p for p in people_balances(db)}).get(person.id, {"net": 0.0})
    # "Older balance": what they owe apart from this month's items and future loan EMIs.
    older = max(bal["net"] - items["loan_remaining"] - items["card_pending"], 0.0)
    matched = min(i_total, t_total)
    left_i = i_total - matched
    old_off = min(left_i, older)
    cash = left_i - old_off  # I pay them
    they_pay = t_total - matched  # they pay me
    return {
        "person_id": person.id,
        "person_name": person.name,
        "month": key,
        "i_owe": items["i_owe"],
        "they_owe": items["they_owe"],
        "i_owe_total": r2(i_total),
        "they_owe_total": r2(t_total),
        "matched": r2(matched),
        "older_balance": r2(older),
        "old_balance_offset": r2(old_off),
        "older_balance_after": r2(older - old_off),
        "cash_i_pay": r2(cash),
        # v29.29: still to hand over: all of it until the month is set off, then what wasn't paid.
        "cash_to_pay": r2(cash if done is None else max(done.cash - done.cash_paid, 0.0) if done.cash_paid is not None else 0.0),
        "cash_they_pay": r2(they_pay),
        "settled": done is not None,
        "settlement_id": done.id if done else None,
        "settled_on": done.settled_on.isoformat() if done else None,
    }


def all_plans(db: Session, month: str | None = None) -> dict:
    y, mo = parse_month(month)
    balances = {p["id"]: p for p in people_balances(db)}
    out = []
    for p in db.scalars(select(m.Person).where(m.Person.archived.is_(False)).order_by(m.Person.name)):
        pl = plan(db, p, y, mo, balances)
        if pl["i_owe"] or pl["they_owe"]:
            out.append(pl)
    return {
        "month": f"{y:04d}-{mo:02d}",
        "people": out,
        "totals": {
            "cash_i_pay": r2(sum(p["cash_i_pay"] for p in out if not p["settled"])),
            "cash_they_pay": r2(sum(p["cash_they_pay"] for p in out if not p["settled"])),
            "old_balance_offset": r2(sum(p["old_balance_offset"] for p in out if not p["settled"])),
        },
    }


def settle(db: Session, person: m.Person, month: str | None, settled_on: date, account_id: int | None = None,
           pay: bool = True) -> m.NettingSettlement:
    """Write the month's ledger rows. Caller commits.

    ``pay=False`` (v29.29, done by itself each month) only sets the dues off; what
    is left stays owed until the user confirms the cash (``pay_rest``)."""
    from .main import _record_friend_payment  # reuse loan EMI receipt logic

    y, mo = parse_month(month)
    pl = plan(db, person, y, mo)
    if pl["settled"]:
        raise ValueError(f"{person.name}: {pl['month']} is already settled")
    if not (pl["i_owe"] or pl["they_owe"]):
        raise ValueError(f"Nothing to settle with {person.name} in {pl['month']}")
    label = date(y, mo, 1).strftime("%b %Y")
    rows: list[m.PersonEntry] = []

    def add(kind: str, amount: float, desc: str):
        if amount > 0.005:
            e = m.PersonEntry(person_id=person.id, entry_date=settled_on, kind=kind, amount=r2(amount),
                              description=desc[:240], notes=f"Monthly netting {pl['month']}")
            db.add(e)
            rows.append(e)

    for it in pl["i_owe"]:
        add("borrowed", it["amount"], f"{it['name']}: {label} instalment (you owe)")
    room = pl["i_owe_total"]  # loan EMIs are netted only while you owe at least that much
    loans = 0.0
    for it in pl["they_owe"]:
        if it["source"] == "loan":
            if it["amount"] > room + 0.005:
                continue  # stays pending: they pay this EMI in cash
            room -= it["amount"]
            loans += it["amount"]
            ln = db.get(m.Loan, it["id"])
            e = _record_friend_payment(db, ln, date.fromisoformat(it["due_date"]), settled_on, it["amount"])
            e.notes = f"Monthly netting {pl['month']}: netted, not paid in cash"
            rows.append(e)
            # The EMI is "paid" by reducing what you owe them, not in cash.
            add("settlement_paid", it["amount"], f"{it['name']} {label} netted against what you owe")
        elif it["source"] == "card_spend":
            pass  # already owed since the spend was recorded; it is netted below
        else:
            add("lent", it["amount"], f"{it['name']}: {label} (they owe)")
    other_they = sum(x["amount"] for x in pl["they_owe"] if x["source"] != "loan")
    left_i = pl["i_owe_total"] - loans  # what you still owe after their EMIs
    # Their non-loan dues of this month cancel against what you owe.
    if left_i > 0 and other_they > 0:
        add("offset", min(left_i, other_they), f"{label}: their dues netted against yours")
    add("offset", pl["old_balance_offset"], f"{label}: taken off the older balance they owe")
    if pay:
        add("settlement_paid", pl["cash_i_pay"], f"{label}: balance paid" + ("" if account_id else " in cash"))
        if account_id and pl["cash_i_pay"] > 0.005:
            from . import sync

            db.flush()
            rows[-1].account_id = account_id
            sync.link_person_entry(db, rows[-1])
    db.flush()
    st = m.NettingSettlement(
        person_id=person.id, month=pl["month"], settled_on=settled_on, i_owe=pl["i_owe_total"],
        they_owe=pl["they_owe_total"], old_balance_offset=pl["old_balance_offset"],
        cash=pl["cash_i_pay"] - pl["cash_they_pay"],
        cash_paid=None if pay or pl["cash_i_pay"] <= 0.005 else 0.0, entry_ids=json.dumps([e.id for e in rows]))
    db.add(st)
    return st


def pay_rest(db: Session, person: m.Person, amount: float, paid_on: date, account_id: int | None,
             description: str | None = None) -> m.PersonEntry:
    """Money handed to a person: a repayment, also ticked off this month's set-off. Caller commits."""
    from . import sync

    e = m.PersonEntry(person_id=person.id, entry_date=paid_on, kind="settlement_paid", amount=r2(amount),
                      account_id=account_id, description=(description or f"Paid to {person.name}")[:240])
    db.add(e)
    db.flush()
    sync.link_person_entry(db, e)
    st = db.scalar(select(m.NettingSettlement).where(
        m.NettingSettlement.person_id == person.id, m.NettingSettlement.cash_paid.is_not(None),
        m.NettingSettlement.cash > m.NettingSettlement.cash_paid).order_by(m.NettingSettlement.month))
    if st is not None:
        room = r2(st.cash - st.cash_paid)
        st.cash_paid = r2(st.cash_paid + min(amount, room))
        if amount <= room + 0.005:  # wholly this month's set-off: undone with it
            st.entry_ids = json.dumps(json.loads(st.entry_ids or "[]") + [e.id])
    return e


def undo(db: Session, st: m.NettingSettlement) -> None:
    from . import sync

    for eid in json.loads(st.entry_ids or "[]"):
        e = db.get(m.PersonEntry, eid)
        if e:
            sync.unlink_person_entry(db, e)
            db.delete(e)
    db.delete(st)
