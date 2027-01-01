"""Money with people, in one place (v29.29).

One line per person: what they owe the user now, or what the user owes them now.
Future EMIs are shown apart, because nobody has to pay them today. Money that
changes hands is recorded once, here, and Kosh works out what it settles:

* ``receive``: their oldest EMI due first, then the next, then their balance.
* ``pay``: this month's dues are set off first, then the payment is recorded.
* ``auto_net``: once a month the dues on both sides are set off by themselves for
  people the user settles with (Person.auto_net, or anyone settled before). No
  cash is assumed: what is left stays owed until the user says it was paid.
"""
from __future__ import annotations

import calendar
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ledger, netting
from . import models as m
from .analytics import month_key, people_balances, r2
from .loan_schedule import friend_rows


def _emi_name(name: str) -> str:
    return name if name.lower().rstrip().endswith("emi") else f"{name} EMI"


def _month_end(d: date) -> date:
    return d.replace(day=calendar.monthrange(d.year, d.month)[1])


def _nets_by_itself(db: Session, p: m.Person, settled_before: set[int] | None = None) -> bool:
    if p.auto_net is not None:
        return p.auto_net
    if settled_before is None:
        settled_before = set(db.scalars(select(m.NettingSettlement.person_id)))
    return p.id in settled_before


def person_now(db: Session, p: m.Person, today: date, balances: dict | None = None, rows: list[dict] | None = None) -> dict:
    balances = balances if balances is not None else {b["id"]: b for b in people_balances(db)}
    rows = rows if rows is not None else friend_rows(db, today)
    end = _month_end(today)
    pl = netting.plan(db, p, today.year, today.month, balances)
    net = balances.get(p.id, {}).get("net", 0.0)
    lines: list[dict] = []
    later = 0.0
    later_count = 0
    later_items = []
    for r in rows:
        if r["person_id"] != p.id:
            continue
        due = [d for d in r["pending_due_dates"] if d <= end.isoformat()]
        for d in due:
            lines.append({"kind": "emi", "label": _emi_name(r["loan_name"]), "amount": r["monthly_share"], "due_date": d,
                          "late": d < today.isoformat()})
        rest = r2(max(r["remaining"] - len(due) * r["monthly_share"], 0.0))
        if rest > 0.5:
            n = len(r["pending_due_dates"]) - len(due)
            later += rest
            later_count += n
            later_items.append({"label": r["loan_name"], "amount": rest, "emis": n, "monthly": r["monthly_share"]})
    for t, due in netting.card_spends_for(db, p.id):
        if due > end:
            later += t.amount
            later_items.append({"label": t.description, "amount": r2(t.amount), "emis": 0, "monthly": None})
        elif (due.year, due.month) == (today.year, today.month) and not pl["settled"]:  # a settled month has them set off
            lines.append({"kind": "card", "label": f"{t.description} (on your card)", "amount": r2(t.amount),
                          "due_date": due.isoformat(), "late": False})
    now = net - later
    if not pl["settled"]:  # this month's fixed amounts are not in the balance yet
        for side, sign in (("they_owe", 1), ("i_owe", -1)):
            for it in pl[side]:
                if it["source"] in ("commitment", "rd"):
                    now += sign * it["amount"]
                    lines.append({"kind": "monthly", "label": it["name"], "amount": r2(sign * it["amount"]),
                                  "due_date": it["due_date"], "late": False})
    before = r2(now - sum(x["amount"] for x in lines))
    if abs(before) >= 1:
        lines.append({"kind": "before", "label": "From before", "amount": before, "due_date": None, "late": False})
    now = r2(now)
    return {
        "id": p.id, "name": p.name, "relationship_label": p.relationship_label, "now": now if abs(now) >= 0.5 else 0.0,
        "lines": sorted(lines, key=lambda x: (x["due_date"] or "9999", -x["amount"])),
        "due_this_month": r2(sum(x["amount"] for x in lines if x["kind"] in ("emi", "card") and x["amount"] > 0)),
        "late": any(x["late"] for x in lines),
        "later": r2(later), "later_emis": later_count, "later_items": later_items, "net": r2(net),
        "auto_net": _nets_by_itself(db, p), "has_monthly": any(x["source"] in ("commitment", "rd") for x in pl["i_owe"] + pl["they_owe"]),
        "set_off": {"settled": pl["settled"], "settlement_id": pl["settlement_id"], "settled_on": pl["settled_on"]},
    }


def overview(db: Session, today: date | None = None) -> dict:
    today = today or date.today()
    balances = {b["id"]: b for b in people_balances(db)}
    rows = friend_rows(db, today)
    people = [person_now(db, p, today, balances, rows) for p in db.scalars(
        select(m.Person).where(m.Person.archived.is_(False)).order_by(m.Person.name))]
    people.sort(key=lambda x: (-abs(x["now"]), x["name"]))
    return {
        "month": month_key(today), "people": people,
        "totals": {"owed_to_you": r2(sum(x["now"] for x in people if x["now"] > 0)),
                   "you_owe": r2(-sum(x["now"] for x in people if x["now"] < 0)),
                   "later": r2(sum(x["later"] for x in people)), "late": sum(1 for x in people if x["late"])},
    }


def _post_month(db: Session, p: m.Person, on: date) -> None:
    """Put this month's fixed amounts with this person in the ledger, if not there yet."""
    pl = netting.plan(db, p, on.year, on.month)
    if not pl["settled"] and any(x["source"] in ("commitment", "rd") for x in pl["i_owe"] + pl["they_owe"]):
        netting.settle(db, p, pl["month"], on, pay=False)
        db.flush()


def _close(a: float, b: float) -> bool:
    return abs(a - b) <= max(1.0, 0.02 * b)


def receive(db: Session, p: m.Person, amount: float, on: date, account_id: int | None = None,
            description: str | None = None) -> dict:
    """They paid the user. One bank entry, split over what it settles. Caller commits."""
    from . import main

    _post_month(db, p, on)
    state = person_now(db, p, on)
    end = _month_end(on)
    pending = sorted((date.fromisoformat(d), r["loan_id"], r["monthly_share"]) for r in friend_rows(db, on)
                     if r["person_id"] == p.id for d in r["pending_due_dates"])
    other = state["now"] - sum(x["amount"] for x in state["lines"] if x["kind"] == "emi")
    left = round(amount, 2)
    entries: list[m.PersonEntry] = []
    settled: list[str] = []
    for d, loan_id, share in pending:
        if left <= 0.005 or (d > end and (other > 1 or d > on + timedelta(days=62))):
            break  # money for later EMIs only once nothing else is owed
        if left < share and not _close(left, share):
            continue
        take = min(left, share)
        ln = db.get(m.Loan, loan_id)
        entries.append(main._record_friend_payment(db, ln, d, on, take))
        settled.append(f"{_emi_name(ln.name)} due {d.strftime('%d %b')}")
        left = round(left - take, 2)
    owes = max(state["net"] - sum(e.amount for e in entries), 0.0)
    for kind, amt, what in (("settlement_received", min(left, owes), "their balance"),
                            ("borrowed", left - min(left, owes), "extra, which you now owe them")):
        if amt > 0.005:
            e = m.PersonEntry(person_id=p.id, entry_date=on, kind=kind, amount=r2(amt),
                              description=(description or f"Received from {p.name}")[:240])
            db.add(e)
            entries.append(e)
            settled.append(what)
    db.flush()
    txn = None
    if account_id:
        txn = ledger.record(db, m.Transaction(
            txn_date=on, description=f"Received from {p.name}", amount=round(amount, 2), txn_type="transfer",
            category="Repayment received", person_id=p.id, source="person_entry", to_account_id=account_id))
        for e in entries:
            e.account_id, e.transaction_id = account_id, txn.id
    db.flush()
    return {"entries": [e.id for e in entries], "settled": settled, "transaction_id": txn.id if txn else None}


def pay(db: Session, p: m.Person, amount: float, on: date, account_id: int | None = None,
        description: str | None = None) -> dict:
    """The user paid them. Caller commits."""
    from . import sync

    _post_month(db, p, on)
    owed = max(-person_now(db, p, on)["now"], 0.0)
    back = r2(min(amount, owed))
    entries, settled = [], []
    if back > 0.005:
        entries.append(netting.pay_rest(db, p, back, on, account_id, description))
        settled.append("what you owed")
    extra = r2(amount - back)
    if extra > 0.005:  # more than you owed: they owe you this
        e = m.PersonEntry(person_id=p.id, entry_date=on, kind="lent", amount=extra, account_id=account_id,
                          description=(description or f"Given to {p.name}")[:240])
        db.add(e)
        db.flush()
        sync.link_person_entry(db, e)
        entries.append(e)
        settled.append("money they now owe you")
    return {"entries": [e.id for e in entries], "settled": settled, "transaction_id": entries[-1].transaction_id if entries else None}


def auto_net(db: Session, today: date) -> list[str]:
    """Set off this month's dues once the last of them is due. Caller commits."""
    before = set(db.scalars(select(m.NettingSettlement.person_id)))
    done = []
    for p in db.scalars(select(m.Person).where(m.Person.archived.is_(False))):
        if not _nets_by_itself(db, p, before):
            continue
        pl = netting.plan(db, p, today.year, today.month)
        fixed = [x for x in pl["i_owe"] + pl["they_owe"] if x["source"] in ("commitment", "rd")]
        if pl["settled"] or not fixed or max(x["due_date"] for x in fixed) > today.isoformat():
            continue
        netting.settle(db, p, pl["month"], today, pay=False)
        db.flush()
        done.append(p.name)
    return done


def match_sender(db: Session, who: str, amount: float, on: date) -> tuple[m.Person | None, bool]:
    """Whose money this is, from the name in a bank alert. (person, certain)

    Certain only when the name fits one person who owes exactly this amount now."""
    words = {w for w in "".join(ch if ch.isalpha() else " " for ch in (who or "").lower()).split() if len(w) >= 4}
    found = []
    for p in db.scalars(select(m.Person).where(m.Person.archived.is_(False))):
        mine = {w for w in p.name.lower().replace(".", " ").split() if len(w) >= 4}
        if words & mine:
            found.append(p)
    if not found:
        return None, False
    rows, balances = friend_rows(db, on), {b["id"]: b for b in people_balances(db)}
    fits = []
    for p in found:
        st = person_now(db, p, on, balances, rows)
        dues = [x["amount"] for x in st["lines"] if x["kind"] in ("emi", "card") and x["amount"] > 0]
        if any(abs(amount - v) < 1 for v in [*dues, sum(dues), st["now"]] if v > 0):
            fits.append(p)
    if len(fits) == 1:
        return fits[0], True
    return (found[0] if len(found) == 1 else None), False
