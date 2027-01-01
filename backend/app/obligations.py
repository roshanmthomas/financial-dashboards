"""Upcoming obligations generated from confirmed schedules.

Instances are generated on the fly from SIPs, loans, insurance policies, credit
cards, repayment plans and custom recurring obligations. Nothing is written
unless the user marks an instance as paid (``obligation_marks``).
"""
from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m
from .analytics import FREQ_MONTHS, add_months, clamp_day, month_start, r2

LOOKBACK_DAYS = 31


def _monthly_dates(day: int, start: date, end: date, step: int = 1, anchor: date | None = None):
    cur = month_start(anchor or start)
    # Step back so that a schedule anchored in the past still lands in-window.
    while cur > month_start(start):
        cur = add_months(cur, -step)
    while cur <= end:
        d = clamp_day(cur.year, cur.month, day)
        if start <= d <= end:
            yield d
        cur = add_months(cur, step)


def _stepped_dates(first: date, freq: str, start: date, end: date):
    step = FREQ_MONTHS.get(freq)
    d = first
    if not step:  # single / unknown -> one-off
        if start <= d <= end:
            yield d
        return
    n = 0
    while d < start:
        n += step
        d = add_months(first, n)
    while d <= end:
        yield d
        n += step
        d = add_months(first, n)


def yearly_interest(ln: m.Loan) -> float:
    return round((ln.outstanding_principal or 0) * (ln.interest_rate or 0) / 100, 2)


def generate(db: Session, days: int = 60, today: date | None = None, lookback: int = LOOKBACK_DAYS,
             include_paid: bool = False, cards: bool = True, people: bool = True) -> list[dict]:
    """``cards=False`` leaves out card bills (used while working a card bill out);
    ``people=False`` leaves out monthly netting, for callers that don't use it."""
    today = today or date.today()
    start = today - timedelta(days=lookback)
    end = today + timedelta(days=days)
    items: list[dict] = []

    card_names = {c.id: c.name for c in db.scalars(select(m.CreditCard))}
    bank_names = {a.id: a.name for a in db.scalars(select(m.Account))}

    def add(source, sid, due, desc, kind, amount, confirmed=True, estimated=False, note=None, pay_card_id=None,
            bank_id=None, autopay=False):
        if pay_card_id and pay_card_id in card_names:
            note = "; ".join(filter(None, [note, f"Charged to {card_names[pay_card_id]}"]))
        else:
            pay_card_id = None
        items.append(
            {
                "source": source,
                "source_id": sid,
                "due_date": due,
                "description": desc,
                "kind": kind,
                "amount": r2(amount),
                "confirmed": confirmed,
                "estimated": estimated,
                "note": note,
                "pay_card_id": pay_card_id,
                # v29.29: who pays it, and whether it is paid without the user doing anything.
                "pay_account_id": None if pay_card_id or bank_id not in bank_names else bank_id,
                "pay_from": card_names.get(pay_card_id) or bank_names.get(bank_id),
                "autopay": bool(autopay),
            }
        )

    # SIPs
    # Skipped instalments and paused months are left out; stopped SIPs have none.
    from .sip_schedule import due_dates

    for s in db.scalars(select(m.Sip).where(m.Sip.active.is_(True))):
        kind = (
            "ETF SIP" if s.asset_class == "etf"
            else "Mutual fund SIP" if s.asset_class == "mutual_fund"
            else "Gold ETF SIP" if s.asset_class == "gold"
            else "SIP"
        )
        for d in due_dates(s, start, end):
            add("sip", s.id, d, s.name, kind, s.amount, confirmed=s.confirmed, estimated=not s.confirmed,
                bank_id=s.account_id, autopay=s.autopay)

    # Loan EMIs
    paid = {}
    for p in db.scalars(select(m.LoanPayment).where(m.LoanPayment.status == "paid")):
        if p.due_date:
            paid[(p.loan_id, p.due_date)] = p.payment_date
    from .loan_schedule import emi_day, schedule

    all_cards = {c.id: c for c in db.scalars(select(m.CreditCard))}
    for ln in db.scalars(select(m.Loan).where(m.Loan.status == "active")):
        if ln.interest_only:
            # Gold-loan style: the year's interest is due at each renewal.
            if ln.renewal_date and ln.interest_rate and ln.outstanding_principal:
                for d in _stepped_dates(ln.renewal_date, "annual", start, end):
                    add("loan", ln.id, d, f"{ln.name} interest & renewal · {d.strftime('%b %Y')}", "Loan interest",
                        yearly_interest(ln), note="Pay the year's interest to renew; anything extra closes part of the loan")
                    if (ln.id, d) in paid:
                        items[-1]["paid_on"] = paid[(ln.id, d)].isoformat()
            continue
        if not ln.emi_amount or ln.repayment_mode == "card_emi":
            continue  # card EMIs are paid with (and listed under) the card bill
        card = all_cards.get(ln.card_id) if ln.card_id else None
        sched = schedule(ln, card)
        last = sched[-1] if sched else None
        for d in _monthly_dates(emi_day(ln, card), start, end):
            if ln.start_date and (d.year, d.month) < (ln.start_date.year, ln.start_date.month):
                continue
            if last and d > last:
                continue
            add("loan", ln.id, d, f"{ln.name} EMI · {d.strftime('%b %Y')}", "Loan EMI", ln.emi_amount,
                bank_id=ln.account_id, autopay=ln.repayment_mode == "auto_debit")
            if (ln.id, d) in paid:
                items[-1]["paid_on"] = paid[(ln.id, d)].isoformat()

    # Insurance premiums
    for p in db.scalars(select(m.InsurancePolicy).where(m.InsurancePolicy.status == "active")):
        if not p.next_due_date or not p.premium_amount:
            continue
        kind = "LIC premium" if p.policy_type == "lic" else "Insurance premium"
        for d in _stepped_dates(p.next_due_date, p.premium_frequency, start, end):
            add("insurance", p.id, d, f"{p.name} premium", kind, p.premium_amount, pay_card_id=p.pay_card_id,
                bank_id=p.pay_account_id, autopay=p.autopay)
        # Paying a premium moves next_due_date on; keep the paid one listed until
        # its date passes so it can still be undone.
        for mk in db.scalars(select(m.ObligationMark).where(
                m.ObligationMark.source == "insurance", m.ObligationMark.source_id == p.id,
                m.ObligationMark.status == "paid", m.ObligationMark.due_date >= today, m.ObligationMark.due_date < p.next_due_date)):
            add("insurance", p.id, mk.due_date, f"{p.name} premium", kind, mk.amount or p.premium_amount,
                pay_card_id=p.pay_card_id,
                bank_id=p.pay_account_id, autopay=p.autopay)

    # Credit card payments (card EMIs are paid with the bill, so they are noted, not added)
    names = {p.id: p.name for p in db.scalars(select(m.Person))}
    card_loans: dict[int, list] = {}
    for ln in db.scalars(select(m.Loan).where(m.Loan.status == "active", m.Loan.card_id.is_not(None))):
        if ln.repayment_mode == "card_emi":
            card_loans.setdefault(ln.card_id, []).append(ln)
    from .analytics import card_bill_status

    for c in db.scalars(select(m.CreditCard).where(m.CreditCard.archived.is_(False))) if cards else ():
        if not c.due_day:
            continue
        amount = c.statement_due if c.statement_due is not None else c.outstanding
        estimated = c.statement_due is None
        note = "Amount is current outstanding; statement due not recorded" if estimated else None
        if c.billing_day and not c.statement_due:
            # v29.29: the same bill every page shows: its own statement, not every swipe so far.
            cur = card_bill_status(db, c, today)["current_due"]
            amount, estimated = (cur["amount"] if cur else 0), True
            out_already = bool(cur) and cur["basis"] == "estimated"
            note = ("Worked out from the card's balance; type the bill amount when it arrives" if out_already
                    else "Spends recorded so far for this bill")
        if not amount:
            continue
        emis = [ln for ln in card_loans.get(c.id, [])]
        if emis:
            bits = []
            for ln in emis:
                who = names.get(ln.for_person_id) if ln.for_person_id else None
                bits.append(f"{ln.name} EMI" + (f" ({who} repays)" if who else ""))
            note = "; ".join(filter(None, [note, "Includes " + ", ".join(bits)]))
        for d in _monthly_dates(c.due_day, max(start, today - timedelta(days=7)), end):
            add("card", c.id, d, f"{c.name} payment", "Credit card payment", amount, estimated=estimated, note=note)
            items[-1]["linked_emis"] = len(emis)
            break  # only the next statement is known

    # Repayment plans where I pay
    for rp in db.scalars(select(m.RepaymentPlan).where(m.RepaymentPlan.active.is_(True))):
        if rp.direction != "pay" or not rp.next_due_date:
            continue
        person = db.get(m.Person, rp.person_id)
        for d in _stepped_dates(rp.next_due_date, rp.frequency, start, end):
            add("repayment", rp.id, d, f"Repayment to {person.name if person else 'person'}", "Personal repayment", rp.instalment_amount)

    # Post Office RDs paid directly (RDs paid through a person go into netting below)
    from . import netting
    from . import rd as rdmod

    for r in db.scalars(select(m.RecurringDeposit).where(m.RecurringDeposit.status == "active")):
        if r.paid_via_person_id:
            continue
        for d in rdmod.instalment_dates(r)[: r.plan_close_months or r.tenure_months]:
            if start <= d <= end:
                add("rd", r.id, d, r.name, "Post Office RD", r.monthly_amount)

    # Money with people: only the cash left to pay once dues are set off
    cur = month_start(start)
    while people and cur <= end:
        for pl in netting.all_plans(db, f"{cur.year:04d}-{cur.month:02d}")["people"]:
            if pl["cash_to_pay"] <= 0.005:
                continue
            due = max(date.fromisoformat(x["due_date"]) for x in pl["i_owe"])
            if start <= due <= end:
                add("netting", pl["person_id"], due, f"Pay {pl['person_name']} (after netting)", "Monthly netting",
                    pl["cash_to_pay"], note=f"You owe {pl['i_owe_total']:,.0f}, they owe {pl['they_owe_total']:,.0f}, "
                    f"{pl['old_balance_offset']:,.0f} off their older balance")
        cur = add_months(cur, 1)

    # Custom recurring
    for o in db.scalars(select(m.RecurringObligation).where(m.RecurringObligation.active.is_(True))):
        for d in _stepped_dates(o.next_due_date, o.frequency, start, end):
            label = "LIC premium" if o.kind == "lic" else o.kind.replace("_", " ").capitalize()
            add("recurring", o.id, d, o.name, label, o.amount, confirmed=o.confirmed, estimated=o.is_estimate,
                pay_card_id=o.pay_card_id, bank_id=o.pay_account_id, autopay=o.autopay)

    marks = {
        (mk.source, mk.source_id, mk.due_date): mk
        for mk in db.scalars(select(m.ObligationMark).where(m.ObligationMark.due_date >= start))
    }
    matches = match_recorded(db, items, marks, start, end)
    out = []
    for it in items:
        mk = marks.get((it["source"], it["source_id"], it["due_date"]))
        due: date = it["due_date"]
        t = matches.get(id(it))
        if t is not None:
            it["matched_txn_id"] = t.id
            it["paid_on"] = t.txn_date.isoformat()
            it["note"] = "; ".join(filter(None, [it.get("note"),
                                                 f"Matched to \"{t.description}\" recorded on {t.txn_date.strftime('%d %b')}"]))
        if it.get("paid_on") or (mk and mk.status == "paid"):
            status = "paid"
            it.setdefault("paid_on", mk.paid_on.isoformat() if mk and mk.paid_on else None)
            if mk and mk.amount:
                it["amount"] = r2(mk.amount)  # what was actually paid
        elif due < today:
            status = "overdue"
        elif due == today:
            status = "due_today"
        elif (due - today).days <= 7:
            status = "due_soon"
        else:
            status = "upcoming"
        # Past instances that were paid are history, not obligations.
        if due < today and status == "paid" and not include_paid:
            continue
        # Earlier SIP dates of this month stay listed until marked paid or skipped:
        # "Left this month" counts them as still due, so they must be visible to
        # settle (auto-debit went through → Mark paid; money kept → Skip).
        if due < today and it["source"] == "sip" and (due.year, due.month) != (today.year, today.month):
            continue
        if due < today and it["source"] == "sip":
            if not it["autopay"] or (mk and mk.status == "not_paid"):
                it["note"] = "; ".join(filter(None, [it.get("note"), "Did the auto-debit go through? Mark paid, or Skip if you didn't invest"]))
        # Autopay that the user said failed waits for them, like any other bill.
        it["failed"] = bool(mk and mk.status == "not_paid" and status != "paid")
        it["auto_paid"] = bool(mk and mk.status == "paid" and mk.auto)
        it["status"] = status
        it["matched"] = t is not None
        it["days_remaining"] = (due - today).days
        it["due_date"] = due.isoformat()
        out.append(it)
    out.sort(key=lambda x: (x["due_date"], x["description"]))
    return out


# ---------------------------------------------------------------------------
# v29.16: recorded rows count as paid
# ---------------------------------------------------------------------------
MATCH_TYPES = {"sip": "investment", "rd": "investment", "loan": "loan_payment",
               "insurance": "expense", "recurring": "expense"}
MATCH_DAYS = 7  # outside the due month, how far a payment may be from its due date


def _amount_close(a: float, b: float) -> bool:
    return abs(a - b) <= max(1.0, 0.02 * b)


def _date_close(t: date, due: date) -> bool:
    return (t.year, t.month) == (due.year, due.month) or abs((t - due).days) <= MATCH_DAYS


def match_recorded(db: Session, items: list[dict], marks: dict, start: date, end: date) -> dict[int, "m.Transaction"]:
    """Link scheduled items to transactions the user already recorded.

    A SIP, RD, loan EMI, premium or bill that was added by hand or imported
    (not through "Mark paid") is the same payment: same type, amount within 2%
    (or ₹1), dated in the due month or within a week of the due date. Each
    recorded row pays one instalment, nearest date first. An instance the user
    said "not this payment" for (mark status ``not_matched``) is never matched.
    Nothing is written: every page reads the same answer.
    """
    want = [it for it in items if it["source"] in MATCH_TYPES and not it.get("paid_on")]
    if not want:
        return {}
    linked = {x for x in db.scalars(select(m.ObligationMark.transaction_id)) if x} | \
        {x for x in db.scalars(select(m.LoanPayment.transaction_id).where(m.LoanPayment.status == "paid")) if x} | \
        {x for x in db.scalars(select(m.PremiumPayment.transaction_id)) if x}
    lo = month_start(start) - timedelta(days=MATCH_DAYS)
    hi = end + timedelta(days=MATCH_DAYS + 31)
    pool = [t for t in db.scalars(select(m.Transaction).where(
        m.Transaction.txn_date >= lo, m.Transaction.txn_date <= hi,
        m.Transaction.txn_type.in_(set(MATCH_TYPES.values()))))
        if t.id not in linked and not t.deducted_at_source and (t.status or "cleared") != "reversed"]
    used: set[int] = set()
    out: dict[int, m.Transaction] = {}
    for it in sorted(want, key=lambda x: x["due_date"]):
        mk = marks.get((it["source"], it["source_id"], it["due_date"]))
        if mk is not None and mk.status in ("paid", "not_matched", "skipped"):
            continue
        due, amt, typ = it["due_date"], float(it["amount"] or 0), MATCH_TYPES[it["source"]]
        if amt <= 0:
            continue
        cands = [t for t in pool if t.id not in used and t.txn_type == typ
                 and _amount_close(t.amount, amt) and _date_close(t.txn_date, due)]
        if not cands:
            continue
        best = min(cands, key=lambda t: (abs((t.txn_date - due).days), t.id))
        used.add(best.id)
        out[id(it)] = best
    return out


def matched_loan_dues(db: Session, today: date | None = None) -> dict[tuple[int, date], dict]:
    """Loan EMIs (loan_id, due date) paid by a recorded row that is not yet linked to the loan."""
    out = {}
    for it in generate(db, days=62, today=today, include_paid=True):
        if it["source"] == "loan" and it.get("matched"):
            out[(it["source_id"], date.fromisoformat(it["due_date"]))] = it
    return out
