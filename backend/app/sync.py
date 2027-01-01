"""Linked updates: one action, every figure that depends on it (v29.6).

Each function here does all the writes for one user action inside the caller's
session, so the caller commits them together or not at all. The pages then read
the results through ``analytics`` and ``obligations``, which derive every total
from these rows.
"""
from __future__ import annotations

from datetime import date

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ledger
from . import models as m
from .analytics import FREQ_MONTHS, add_months, clamp_day


def require(cond, msg: str):
    if not cond:
        raise HTTPException(422, msg)


def _account(db: Session, account_id: int | None) -> int | None:
    if account_id is None:
        return None
    require(db.get(m.Account, account_id) is not None, "Unknown account")
    return account_id


def _card(db: Session, card_id: int | None) -> int | None:
    if card_id is None:
        return None
    require(db.get(m.CreditCard, card_id) is not None, "Unknown credit card")
    return card_id


def _payer(db: Session, account_id: int | None, card_id: int | None, default_card: int | None):
    """Where a payment came from: a bank account, or a credit card (then the card owes it).

    With neither given, a bill set up as charged to a card goes on that card."""
    _account(db, account_id)
    _card(db, card_id)
    if account_id is None and card_id is None and default_card and db.get(m.CreditCard, default_card):
        card_id = default_card
    return (None, card_id) if card_id else (account_id, None)


# ---------------------------------------------------------------------------
# CRUD hooks
# ---------------------------------------------------------------------------
def txn_before_update(db: Session, t: m.Transaction, data: dict) -> None:
    ledger.unapply(db, t)
    _unlink_funded(db, t)


def txn_before_commit(db: Session, t: m.Transaction, created: bool) -> None:
    if created and t.ledger_tracked is None:
        t.ledger_tracked = True
    ledger.apply(db, t)
    _link_funded(db, t)


def txn_before_delete(db: Session, t: m.Transaction) -> None:
    ledger.unapply(db, t)
    _unlink_funded(db, t)
    # A mark that recorded this payment no longer stands.
    for mk in db.scalars(select(m.ObligationMark).where(m.ObligationMark.transaction_id == t.id)):
        db.delete(mk)
    # A People entry whose bank movement is removed no longer names a bank.
    for e in db.scalars(select(m.PersonEntry).where(m.PersonEntry.transaction_id == t.id)):
        e.transaction_id = e.account_id = None
    db.flush()


def _funded_entry(db: Session, t: m.Transaction) -> m.PersonEntry | None:
    return db.scalar(select(m.PersonEntry).where(m.PersonEntry.funded_txn_id == t.id))


def _link_funded(db: Session, t: m.Transaction) -> None:
    """A spend paid with someone's money: the user now owes them that amount."""
    if not t.funded_by_person_id or t.status == "reversed" or _funded_entry(db, t) is not None:
        return
    db.add(m.PersonEntry(person_id=t.funded_by_person_id, entry_date=t.txn_date, kind="borrowed",
                         amount=round(t.amount, 2), funded_txn_id=t.id,
                         description=f"Paid for: {t.description}"))


def _unlink_funded(db: Session, t: m.Transaction) -> None:
    e = _funded_entry(db, t)
    if e is not None:
        db.delete(e)
        db.flush()


def account_before_update(db: Session, a: m.Account, data: dict) -> None:
    # A balance typed in now is the balance as of today unless a date is given.
    if "current_balance" in data and data["current_balance"] != a.current_balance and data.get(
            "balance_as_of", a.balance_as_of) == a.balance_as_of:  # the form sends the old date back unchanged
        data["balance_as_of"] = date.today()


def card_before_update(db: Session, c: m.CreditCard, data: dict) -> None:
    if data.get("due_day") and c.due_day and data["due_day"] != c.due_day:
        move_card_due_day(db, c, data["due_day"])
    if "outstanding" in data and data["outstanding"] != c.outstanding and data.get(
            "outstanding_as_of", c.outstanding_as_of) == c.outstanding_as_of:
        data["outstanding_as_of"] = date.today()


# ---------------------------------------------------------------------------
# Insurance premiums
# ---------------------------------------------------------------------------
def _premium_txn(db: Session, pol: m.InsurancePolicy, pp: m.PremiumPayment) -> m.Transaction:
    return ledger.record(db, m.Transaction(
        txn_date=pp.payment_date, description=f"{pol.name} premium", amount=round(pp.amount, 2),
        txn_type="expense", category="Insurance premium", account_id=None if pp.card_id else pp.account_id,
        card_id=pp.card_id, source="premium_payment"))


def premium_before_commit(db: Session, pp: m.PremiumPayment, created: bool) -> None:
    """A premium recorded from the Insurance page: cash flow, balance, schedule."""
    pol = db.get(m.InsurancePolicy, pp.policy_id)
    require(pol is not None, "Unknown policy")
    require(pp.amount and pp.amount > 0, "amount must be greater than zero")
    _account(db, pp.account_id)
    _card(db, pp.card_id)
    if pp.card_id:
        pp.account_id = None  # charged to the card; the bank pays later with the card bill
    if created:
        if pp.due_date is None and pol.next_due_date and abs((pp.payment_date - pol.next_due_date).days) <= 60:
            pp.due_date = pol.next_due_date  # the premium this most likely pays
        _link_premium(db, pol, pp)
        return
    # Edited: keep the linked transaction in step.
    t = db.get(m.Transaction, pp.transaction_id) if pp.transaction_id else None
    if t is not None:
        ledger.unapply(db, t)
        t.amount, t.txn_date, t.account_id, t.card_id = round(pp.amount, 2), pp.payment_date, pp.account_id, pp.card_id
        ledger.apply(db, t)


def _link_premium(db: Session, pol: m.InsurancePolicy, pp: m.PremiumPayment) -> None:
    t = _premium_txn(db, pol, pp)
    pp.transaction_id = t.id
    if pp.due_date is None:
        return
    mk = _mark(db, "insurance", pol.id, pp.due_date)
    mk.status, mk.paid_on, mk.amount = "paid", pp.payment_date, pp.amount
    mk.premium_payment_id = pp.id
    # Paying the premium that is next due moves the policy on to the one after.
    step = FREQ_MONTHS.get(pol.premium_frequency)
    if step and pol.next_due_date == pp.due_date:
        pol.next_due_date = add_months(pp.due_date, step)


def premium_before_delete(db: Session, pp: m.PremiumPayment) -> None:
    ledger.reverse(db, db.get(m.Transaction, pp.transaction_id) if pp.transaction_id else None)
    pol = db.get(m.InsurancePolicy, pp.policy_id)
    if pp.due_date and pol is not None:
        step = FREQ_MONTHS.get(pol.premium_frequency)
        if step and pol.next_due_date == add_months(pp.due_date, step):
            pol.next_due_date = pp.due_date
    for mk in db.scalars(select(m.ObligationMark).where(m.ObligationMark.premium_payment_id == pp.id)):
        db.delete(mk)


def pay_premium(db: Session, pol: m.InsurancePolicy, due: date, paid_on: date, amount: float | None,
                account_id: int | None, card_id: int | None = None) -> m.PremiumPayment:
    dup = db.scalar(select(m.PremiumPayment).where(m.PremiumPayment.policy_id == pol.id, m.PremiumPayment.due_date == due))
    require(dup is None, f"The premium due on {due.isoformat()} is already recorded")
    amt = amount if amount is not None else pol.premium_amount
    require(amt and amt > 0, "amount must be greater than zero")
    account_id, card_id = _payer(db, account_id, card_id, pol.pay_card_id)
    pp = m.PremiumPayment(policy_id=pol.id, payment_date=paid_on, amount=round(amt, 2), due_date=due,
                          account_id=account_id, card_id=card_id)
    db.add(pp)
    db.flush()
    _link_premium(db, pol, pp)
    return pp


# ---------------------------------------------------------------------------
# Obligation marks
# ---------------------------------------------------------------------------
def _mark(db: Session, source: str, source_id: int, due: date) -> m.ObligationMark:
    mk = db.scalar(select(m.ObligationMark).where(
        m.ObligationMark.source == source, m.ObligationMark.source_id == source_id, m.ObligationMark.due_date == due))
    if mk is None:
        mk = m.ObligationMark(source=source, source_id=source_id, due_date=due)
        db.add(mk)
        db.flush()
    return mk


def drop_marks(source: str):
    """Before a scheduled item is deleted: its paid ticks go too. Left behind, they
    would belong to whatever record is given the same number next."""
    def hook(db: Session, o) -> None:
        for mk in db.scalars(select(m.ObligationMark).where(
                m.ObligationMark.source == source, m.ObligationMark.source_id == o.id)):
            db.delete(mk)
        db.flush()
    return hook


RECURRING_CATEGORY = {"rent": "Rent", "lic": "Insurance premium", "insurance": "Insurance premium",
                      "utilities": "Utilities", "school_fees": "Education", "education": "Education",
                      "subscription": "Subscriptions", "tax": "Taxes"}


def mark_paid(db: Session, source: str, source_id: int, due: date, paid_on: date,
              amount: float | None, account_id: int | None, card_id: int | None = None) -> m.ObligationMark:
    """Mark one scheduled item paid and record the money it moved."""
    _account(db, account_id)
    _card(db, card_id)
    if source == "insurance":
        pol = db.get(m.InsurancePolicy, source_id)
        require(pol is not None, "Policy not found")
        pay_premium(db, pol, due, paid_on, amount, account_id, card_id)
        return _mark(db, "insurance", pol.id, due)
    if source == "card":
        card = db.get(m.CreditCard, source_id)
        require(card is not None, "Card not found")
        mk = pay_card_bill(db, card, due, paid_on, amount, account_id)
        pay_bill_emis(db, card, due, paid_on)
        return mk
    if source == "netting":
        from . import netting

        person = db.get(m.Person, source_id)
        require(person is not None, "Person not found")
        key = f"{due.year:04d}-{due.month:02d}"
        done = db.scalar(select(m.NettingSettlement).where(
            m.NettingSettlement.person_id == person.id, m.NettingSettlement.month == key))
        try:
            if done is not None and done.cash_paid is not None and done.cash_paid < done.cash:
                netting.pay_rest(db, person, amount or round(done.cash - done.cash_paid, 2), paid_on, account_id)
            else:
                netting.settle(db, person, key, paid_on, account_id)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        mk = _mark(db, source, source_id, due)
        mk.status, mk.paid_on = "paid", paid_on
        return mk
    mk = _mark(db, source, source_id, due)
    require(mk.status != "paid" or mk.transaction_id is None, "Already marked paid")
    mk.status, mk.paid_on = "paid", paid_on
    if source == "recurring":
        o = db.get(m.RecurringObligation, source_id)
        require(o is not None, "Obligation not found")
        amt = amount if amount is not None else o.amount
        acct, card = _payer(db, account_id, card_id, o.pay_card_id)
        t = ledger.record(db, m.Transaction(
            txn_date=paid_on, description=o.name, amount=round(amt, 2), txn_type="expense",
            category=RECURRING_CATEGORY.get(o.kind, "Other expense"), account_id=acct, card_id=card,
            source="obligation_mark"))
        mk.transaction_id, mk.amount = t.id, amt
    elif source in ("sip", "rd"):
        row = db.get(m.Sip if source == "sip" else m.RecurringDeposit, source_id)
        require(row is not None, "Not found")
        default = row.amount if source == "sip" else row.monthly_amount
        amt = amount if amount is not None else default
        cat = "Mutual fund SIP" if source == "sip" and row.asset_class == "mutual_fund" else (
            "ETF" if source == "sip" and row.asset_class == "etf" else
            "Other investment")
        t = ledger.record(db, m.Transaction(
            txn_date=paid_on, description=f"{row.name} instalment", amount=round(amt, 2), txn_type="investment",
            category=cat, account_id=account_id, source="obligation_mark"))
        mk.transaction_id, mk.amount = t.id, amt
    elif source == "repayment":
        rp = db.get(m.RepaymentPlan, source_id)
        require(rp is not None, "Repayment plan not found")
        person = db.get(m.Person, rp.person_id)
        amt = amount if amount is not None else rp.instalment_amount
        e = m.PersonEntry(person_id=rp.person_id, entry_date=paid_on, kind="settlement_paid", amount=round(amt, 2),
                          description=f"Repayment due {due.strftime('%d %b %Y')}")
        db.add(e)
        db.flush()
        mk.person_entry_id, mk.amount = e.id, amt
        if account_id:
            t = ledger.record(db, m.Transaction(
                txn_date=paid_on, description=f"Repayment to {person.name if person else 'person'}", amount=round(amt, 2), txn_type="transfer",
                category="Account transfer", account_id=account_id, person_id=rp.person_id,
                source="obligation_mark"))
            # A repayment settles a debt: not spending, so it stays a transfer out
            # of cash flow, but the bank balance still goes down.
            mk.transaction_id = t.id
    return mk


def mark_unpaid(db: Session, source: str, source_id: int, due: date) -> None:
    """Undo a mark and everything it recorded."""
    mk = db.scalar(select(m.ObligationMark).where(
        m.ObligationMark.source == source, m.ObligationMark.source_id == source_id, m.ObligationMark.due_date == due))
    if source == "insurance":
        pp = db.get(m.PremiumPayment, mk.premium_payment_id) if mk and mk.premium_payment_id else db.scalar(
            select(m.PremiumPayment).where(m.PremiumPayment.policy_id == source_id, m.PremiumPayment.due_date == due))
        if pp is not None:
            premium_before_delete(db, pp)
            db.delete(pp)
    if mk is None:
        return
    if mk.transaction_id:
        ledger.reverse(db, db.get(m.Transaction, mk.transaction_id))
    if mk.person_entry_id:
        e = db.get(m.PersonEntry, mk.person_entry_id)
        if e is not None:
            db.delete(e)
    if source == "card":
        card = db.get(m.CreditCard, source_id)
        if card is not None:
            unpay_bill_emis(db, card, due)
        if card is not None and mk.statement_before is not None and card.statement_due in (None, 0):
            card.statement_due = mk.statement_before
    if db.get(m.ObligationMark, mk.id) is not None:
        db.delete(mk)
    db.flush()
    keep_failed(db, source, source_id, due)


def keep_failed(db: Session, source: str, source_id: int, due: date) -> None:
    """An autopay item the user undid must not be booked again by itself."""
    row = {"sip": m.Sip, "insurance": m.InsurancePolicy, "recurring": m.RecurringObligation, "loan": m.Loan}.get(source)
    o = db.get(row, source_id) if row else None
    if o is None or not (o.repayment_mode == "auto_debit" if source == "loan" else o.autopay):
        return
    _mark(db, source, source_id, due).status = "not_paid"


# ---------------------------------------------------------------------------
# Credit card bill
# ---------------------------------------------------------------------------
def pay_card_bill(db: Session, card: m.CreditCard, due: date, paid_on: date, amount: float | None,
                  account_id: int | None) -> m.ObligationMark:
    """Mark the bill paid; with an amount, lower the outstanding and the paying account."""
    mk = _mark(db, "card", card.id, due)
    require(not (mk.status == "paid" and mk.transaction_id), "This bill is already marked paid")
    mk.status, mk.paid_on = "paid", paid_on
    if amount is None:  # status only: the statement is settled, so next month must not offer it again
        if card.statement_due is not None:
            mk.statement_before, card.statement_due = card.statement_due, None
        return mk
    require(amount > 0, "amount must be greater than zero")
    t = ledger.record(db, m.Transaction(
        txn_date=paid_on, description=f"{card.name} bill payment", amount=round(amount, 2), txn_type="transfer",
        category="Credit card bill payment", account_id=_account(db, account_id), card_id=card.id,
        source="card_bill_paid"))
    mk.transaction_id, mk.amount = t.id, amount
    if card.statement_due is not None:
        mk.statement_before = card.statement_due
        left = round(card.statement_due - amount, 2)
        card.statement_due = left if left > 0.005 else None
    return mk


# ---------------------------------------------------------------------------
# v29.29: EMIs on a card are paid by paying that card's bill
# ---------------------------------------------------------------------------
BILL_EMI_NOTE = "Paid with card bill"


def pay_bill_emis(db: Session, card: m.CreditCard, due: date, paid_on: date, interest: dict[int, float] | None = None,
                  only: set[int] | None = None) -> list[m.LoanPayment]:
    """Mark the EMIs on this bill paid: the loans go down, no second payment is recorded."""
    from . import main

    out = []
    for it in main._bill_items(db, card, due):
        if not it["emi_due_date"] or it["emi_already_paid"] or (only is not None and it["loan_id"] not in only):
            continue
        ln = db.get(m.Loan, it["loan_id"])
        amt = float(it["emi_amount"] or 0)
        i = (interest or {}).get(ln.id, it["estimated_interest"] or 0.0)
        principal = round(min(amt - i, ln.outstanding_principal or 0), 2)
        if amt > 0 and principal >= 0:
            out.append(main._pay_loan(db, ln, paid_on, amt, principal, round(amt - principal, 2),
                                      date.fromisoformat(it["emi_due_date"]), True, None, BILL_EMI_NOTE))
    db.flush()
    return out


def unpay_bill_emis(db: Session, card: m.CreditCard, due: date) -> None:
    for ln in db.scalars(select(m.Loan).where(m.Loan.card_id == card.id)):
        for p in db.scalars(select(m.LoanPayment).where(
                m.LoanPayment.loan_id == ln.id, m.LoanPayment.status == "paid", m.LoanPayment.notes == BILL_EMI_NOTE)):
            if p.due_date and (p.due_date.year, p.due_date.month) == (due.year, due.month):
                ln.outstanding_principal = round((ln.outstanding_principal or 0) + p.principal_component, 2)
                p.status, p.reversed_at = "reversed", m.utcnow()
                if p.transaction_id:
                    ledger.reverse(db, db.get(m.Transaction, p.transaction_id))


def move_card_due_day(db: Session, c: m.CreditCard, day: int) -> None:
    """The due day was corrected: what was already ticked for a month stays ticked.

    Bill ticks, EMI payments and people's repayments are kept by due date, so they
    move to the new day of the same month."""
    def shift(d: date) -> date:
        return clamp_day(d.year, d.month, day)

    for mk in list(db.scalars(select(m.ObligationMark).where(
            m.ObligationMark.source == "card", m.ObligationMark.source_id == c.id))):
        new = shift(mk.due_date)
        if new != mk.due_date and db.scalar(select(m.ObligationMark.id).where(
                m.ObligationMark.source == "card", m.ObligationMark.source_id == c.id, m.ObligationMark.due_date == new)) is None:
            mk.due_date = new
            db.flush()
    for ln in db.scalars(select(m.Loan).where(m.Loan.card_id == c.id, m.Loan.repayment_mode == "card_emi")):
        for model in (m.LoanPayment, m.PersonEntry):
            for r in db.scalars(select(model).where(model.loan_id == ln.id, model.due_date.is_not(None))):
                r.due_date = shift(r.due_date)


# ---------------------------------------------------------------------------
# v29.9: people entries that name a bank account move its balance
# ---------------------------------------------------------------------------
_OUT_KINDS = {"lent": "Money lent", "settlement_paid": "Repaid to person"}
_IN_KINDS = {"borrowed": "Money borrowed", "settlement_received": "Repayment received"}


def link_person_entry(db: Session, e: m.PersonEntry) -> None:
    """Record the bank side of a people entry as a transfer (not income, not spending)."""
    if not e.account_id or e.transaction_id or e.kind not in {**_OUT_KINDS, **_IN_KINDS}:
        return
    person = db.get(m.Person, e.person_id)
    who = person.name if person else "person"
    out = e.kind in _OUT_KINDS
    label = (_OUT_KINDS if out else _IN_KINDS)[e.kind]
    t = ledger.record(db, m.Transaction(
        txn_date=e.entry_date, description=f"{label}: {who}", amount=round(e.amount, 2), txn_type="transfer",
        category=label, person_id=e.person_id, source="person_entry",
        account_id=e.account_id if out else None, to_account_id=None if out else e.account_id))
    e.transaction_id = t.id


def unlink_person_entry(db: Session, e: m.PersonEntry) -> None:
    if not e.transaction_id:
        return
    t = db.get(m.Transaction, e.transaction_id)
    others = db.scalar(select(m.PersonEntry.id).where(
        m.PersonEntry.transaction_id == e.transaction_id, m.PersonEntry.id != e.id).limit(1))
    if t is not None:
        ledger.unapply(db, t)
        if others is not None:  # one bank payment that settled several things: only this part goes
            t.amount = round(t.amount - e.amount, 2)
            ledger.apply(db, t)
        else:
            db.delete(t)
    e.transaction_id = None


def person_entry_before_update(db: Session, e: m.PersonEntry, data: dict) -> None:
    unlink_person_entry(db, e)


def person_entry_before_commit(db: Session, e: m.PersonEntry, created: bool) -> None:
    link_person_entry(db, e)


def person_entry_before_delete(db: Session, e: m.PersonEntry) -> None:
    unlink_person_entry(db, e)
    if e.funded_txn_id:
        # The spend stays; it simply no longer counts as owed to this person.
        t = db.get(m.Transaction, e.funded_txn_id)
        if t is not None:
            t.funded_by_person_id = None
