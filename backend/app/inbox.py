"""Turn alert emails into Kosh transactions, matched to what is already scheduled (v29.19).

The fetcher (mail_sync.py) stores each alert as an InboxItem; ``process`` then
decides, for every item not yet settled:

* Already in Kosh (same amount, within 2 days, same account or card): duplicate.
* A SIP, RD, loan EMI, premium, bill or repayment due around that date for that
  amount: marked paid through the same code as the "Mark paid" button, so
  next due dates, loan balances and card bills all move together.
* Two halves of one movement are paired: a debit from one of your accounts and a
  credit of the same amount into another (a transfer), or a bank debit and the
  card's "payment received" email (a card bill payment, a transfer). Transfers
  never count as income or spending.
* A card spend or merchant payment whose category Kosh knows: booked as a spend.
* Everything else (money from or to people, salary, unknown cards, unreadable
  emails, uncategorised spends) goes to the review list with a suggestion. Nothing
  uncertain is booked.

All money values come from the emails. Nothing is estimated.
"""
from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ledger, obligations, statements, sync
from . import models as m

IST = timezone(timedelta(hours=5, minutes=30))
OPEN = ("pending", "review")
CARD_PAY_RE = re.compile(r"cred\b|cred club|credit card|card repayment|cheq|bbps|billdesk|cc payment|card bill|"
                         r"onecard|scapia|sbi ?card|kotak.*card|icici.*card|axis.*card", re.I)
MERCHANT_SIP_RE = re.compile(r"groww|nextbillion|bse ?ltd|iccl|indian clearing|mutual fund|nach|ach[- ]?d|"
                             r"zerodha|kfin|cams|indmoney|mirae|motilal|parag|uti|sbi ?mf|hdfc ?mf", re.I)
PRIORITY = {"card_payment": 0, "sip_allotment": 1, "account_credit": 2, "account_debit": 3, "card_spend": 4,
            "atm_withdrawal": 5, "unparsed": 6}
WAIT_DAYS = 3  # how long a bank debit to CRED waits for the card's own email


def auto_uncategorised() -> bool:
    """Book spends at shops Kosh has no category for (category left empty) instead of asking.

    On by default so the review list stays small; KOSH_MAIL_ASK_CATEGORY=on asks instead."""
    import os

    return os.environ.get("KOSH_MAIL_ASK_CATEGORY", "").lower() not in ("on", "1", "yes", "true")


def today_ist() -> date:
    return datetime.now(IST).date()


def _j(v) -> str | None:
    return json.dumps(v, default=str) if v is not None else None


def _l(s: str | None):
    return json.loads(s) if s else None


# ---------------------------------------------------------------------------
# Storing alerts
# ---------------------------------------------------------------------------
def add_alert(db: Session, message_id: str, sender: str | None, subject: str | None, received_at: datetime | None,
              facts: dict) -> m.InboxItem | None:
    """Store one parsed alert. Returns None if this email was stored before."""
    if db.scalar(select(m.InboxItem.id).where(m.InboxItem.message_id == message_id)) is not None:
        return None
    it = m.InboxItem(
        message_id=message_id[:255], sender=(sender or "")[:160], subject=(subject or "")[:240],
        received_at=received_at, kind=facts["kind"], amount=float(facts["amount"]), txn_date=facts.get("date"),
        account_last4=facts.get("account_last4") or (facts.get("last4") if facts.get("direction") else None),
        card_last4=facts.get("card_last4"), counterparty=(facts.get("counterparty") or None),
        ref=facts.get("ref"), info=(facts.get("info") or "")[:400] or None,
        facts_json=_j({k: v for k, v in facts.items() if k in ("p2p", "direction", "debit_card_last4", "bank")}),
        status="pending")
    db.add(it)
    db.flush()
    return it


# ---------------------------------------------------------------------------
# Lookups
# ---------------------------------------------------------------------------
def _account(db: Session, last4: str | None) -> m.Account | None:
    if not last4:
        return None
    rows = [a for a in db.scalars(select(m.Account).where(m.Account.account_number_last4 == last4))
            if not a.archived]
    return rows[0] if len(rows) == 1 else None


def _card(db: Session, last4: str | None) -> m.CreditCard | None:
    if not last4:
        return None
    cards = [c for c in db.scalars(select(m.CreditCard)) if not c.archived]
    rows = [c for c in cards if c.last4 == last4] or [
        c for c in cards if last4 in re.findall(r"\d+", c.also_last4 or "")]  # v29.26: the card's other numbers
    return rows[0] if len(rows) == 1 else None


def _close(a: float, b: float, pct: float = 0.0) -> bool:
    return abs(a - b) <= max(0.01, pct * b)


def _linked_txns_from_sender(db: Session, sender: str | None) -> set[int]:
    return {t for t in db.scalars(select(m.InboxItem.transaction_id).where(
        m.InboxItem.sender == sender, m.InboxItem.transaction_id.is_not(None)))}


def _existing(db: Session, it: m.InboxItem, *, account_id=None, card_id=None, types=(), days=2) -> m.Transaction | None:
    """A transaction already in Kosh for this movement (entered by hand, imported, or
    booked from another email about it). Rows booked from this same sender's other
    emails don't count: two equal spends on one day are two spends."""
    if it.txn_date is None:
        return None
    q = select(m.Transaction).where(
        m.Transaction.txn_date >= it.txn_date - timedelta(days=days),
        m.Transaction.txn_date <= it.txn_date + timedelta(days=days),
        m.Transaction.status != "reversed")
    if types:
        q = q.where(m.Transaction.txn_type.in_(types))
    mine = _linked_txns_from_sender(db, it.sender)
    for t in db.scalars(q):
        if t.id in mine or abs(t.amount - it.amount) > 0.5:
            continue
        if account_id and account_id in (t.account_id, t.to_account_id):
            return t
        if card_id and t.card_id == card_id:
            return t
    return None


def _due_items(db: Session, d: date) -> list[dict]:
    out = []
    for o in obligations.generate(db, days=45, today=d, lookback=45):
        if isinstance(o["due_date"], str):
            o = {**o, "due_date": date.fromisoformat(o["due_date"])}
        out.append(o)
    return out


def _obligation_matches(db: Session, it: m.InboxItem, sources: set[str], card_id: int | None = None,
                        pct: float = 0.02) -> list[dict]:
    if it.txn_date is None:
        return []
    out = []
    for o in _due_items(db, it.txn_date):
        if o["source"] not in sources or o.get("paid_on") or o.get("matched"):
            continue
        if card_id is not None and o.get("pay_card_id") != card_id:
            continue
        if card_id is None and o.get("pay_card_id"):
            continue  # charged to a card: the card alert pays it, not a bank debit
        if not o["amount"] or not obligations._amount_close(it.amount, float(o["amount"])):
            continue
        due = o["due_date"]
        if not obligations._date_close(it.txn_date, due):
            continue
        mk = db.scalar(select(m.ObligationMark).where(
            m.ObligationMark.source == o["source"], m.ObligationMark.source_id == o["source_id"],
            m.ObligationMark.due_date == due))
        if mk is not None and mk.status in ("paid", "skipped", "not_matched"):
            continue
        out.append({**o, "due_date": due})
    return out


def _peers(db: Session, it: m.InboxItem, kinds: tuple[str, ...], days: int, exact: bool = True) -> list[m.InboxItem]:
    if it.txn_date is None:
        return []
    rows = db.scalars(select(m.InboxItem).where(
        m.InboxItem.id != it.id, m.InboxItem.kind.in_(kinds), m.InboxItem.status.in_(OPEN),
        m.InboxItem.txn_date >= it.txn_date - timedelta(days=days),
        m.InboxItem.txn_date <= it.txn_date + timedelta(days=days)))
    return [p for p in rows if not p.user_hold and (abs(p.amount - it.amount) < 0.005 if exact else _close(p.amount, it.amount, 0.02))]


# ---------------------------------------------------------------------------
# Booking (every path records exactly how to undo it)
# ---------------------------------------------------------------------------
def _book_txn(db: Session, it: m.InboxItem, **kw) -> m.Transaction:
    t = ledger.record(db, m.Transaction(
        txn_date=it.txn_date, amount=round(it.amount, 2), source="gmail", reference=(it.ref or None),
        notes=f"From email: {it.subject or it.kind}"[:500], **kw))
    it.transaction_id = t.id
    it.booking_json = _j({"via": "txn", "txn": t.id})
    return t


def _book_obligation(db: Session, it: m.InboxItem, o: dict, account_id: int | None, card_id: int | None = None) -> None:
    src, sid, due = o["source"], o["source_id"], o["due_date"]
    if src == "loan":
        from . import main

        ln = db.get(m.Loan, sid)
        interest = round((ln.outstanding_principal or 0) * (ln.interest_rate or 0) / 1200, 2)
        interest = round(min(max(interest, 0.0), it.amount), 2)
        principal = round(min(it.amount - interest, ln.outstanding_principal or 0), 2)
        p = main._pay_loan(db, ln, it.txn_date, it.amount, principal, round(it.amount - principal, 2), due, True,
                           account_id, "Matched from email")
        db.flush()
        it.transaction_id = p.transaction_id
        it.booking_json = _j({"via": "loan", "payment": p.id})
    else:
        mk = sync.mark_paid(db, src, sid, due, it.txn_date, it.amount, account_id, card_id)
        tid = mk.transaction_id
        if src == "insurance" and mk.premium_payment_id:
            pp = db.get(m.PremiumPayment, mk.premium_payment_id)
            tid = pp.transaction_id if pp else None
        it.transaction_id = tid
        it.booking_json = _j({"via": "mark", "source": src, "source_id": sid, "due": due.isoformat()})
    if it.transaction_id:
        t = db.get(m.Transaction, it.transaction_id)
        if t is not None and not t.reference:
            t.reference = it.ref
    it.reason = f"Marked paid: {o['description']} (due {due.strftime('%d %b')})"


def _done(it: m.InboxItem, status: str, reason: str, partner: m.InboxItem | None = None) -> None:
    it.status, it.reason = status, reason
    if partner is not None:
        it.partner_id = partner.id


def _review(it: m.InboxItem, reason: str, suggestion: dict | None = None, status: str = "review") -> None:
    it.status, it.reason = status, reason
    it.suggestion_json = _j(suggestion or {})


def _adopt(db: Session, it: m.InboxItem, acct: m.Account) -> bool:
    """A bank debit for a payment already booked from another email that didn't
    say which account paid it (Groww SIP, CRED card payment): set that account."""
    if it.txn_date is None:
        return False
    rows = db.scalars(select(m.InboxItem).where(
        m.InboxItem.status == "booked", m.InboxItem.transaction_id.is_not(None),
        m.InboxItem.kind.in_(("sip_allotment", "card_payment")),
        m.InboxItem.txn_date >= it.txn_date - timedelta(days=4),
        m.InboxItem.txn_date <= it.txn_date + timedelta(days=4)))
    for other in rows:
        t = db.get(m.Transaction, other.transaction_id)
        if t is None or t.account_id is not None or t.status == "reversed":
            continue
        pct = 0.02 if other.kind == "sip_allotment" else 0.0
        if not _close(t.amount, it.amount, pct):
            continue
        ledger.unapply(db, t)
        t.account_id = acct.id
        ledger.apply(db, t)
        it.booking_json = _j({"via": "adopt", "txn": t.id})
        it.transaction_id = t.id
        _done(it, "merged", f"Same payment as {other.counterparty or other.kind.replace('_', ' ')}: paid from {acct.name}",
              other)
        return True
    # v29.26: marked paid (or recorded) in Kosh without naming the bank. This email
    # is that same payment leaving the bank, so the bank is filled in on the
    # existing row; booking it again would count the payment twice.
    who = f"{it.counterparty or ''} {it.info or ''}"
    mine = _linked_txns_from_sender(db, it.sender)
    found = []
    for t in db.scalars(select(m.Transaction).where(
            m.Transaction.txn_date >= it.txn_date - timedelta(days=4),
            m.Transaction.txn_date <= it.txn_date + timedelta(days=4),
            m.Transaction.account_id.is_(None), m.Transaction.to_account_id.is_(None),
            m.Transaction.funded_by_person_id.is_(None), m.Transaction.status == "cleared",
            m.Transaction.txn_type.in_(("expense", "investment", "loan_payment", "transfer")))):
        if t.id in mine or not _close(t.amount, it.amount) or t.deducted_at_source:
            continue
        if t.card_id and t.txn_type != "transfer":
            continue  # charged to a card, not the bank
        if t.card_id and not CARD_PAY_RE.search(who):
            continue
        marked = t.source in ("obligation_mark", "premium_payment", "loan_mark_paid", "card_bill_paid")
        named = _name_overlap(f"{t.description} {t.payee or ''}", who)
        if named or (marked and _vpa_kind(it.info) is not True and (_l(it.facts_json) or {}).get("p2p") is not True):
            found.append((not named, abs((t.txn_date - it.txn_date).days), t))
    if not found:
        return False
    t = min(found, key=lambda x: (x[0], x[1], x[2].id))[2]
    tracked = t.ledger_tracked
    ledger.unapply(db, t)
    t.account_id = acct.id
    if tracked:
        ledger.apply(db, t)
    it.booking_json = _j({"via": "adopt", "txn": t.id})
    it.transaction_id = t.id
    _done(it, "merged", f"Already in Kosh: {t.description}, now shown as paid from {acct.name}")
    return True


# ---------------------------------------------------------------------------
# One item
# ---------------------------------------------------------------------------
def _pay_bill(db: Session, it: m.InboxItem, card: m.CreditCard, account_id: int | None) -> bool:
    """Put a card payment on the bill it pays (and the EMIs inside that bill)."""
    bill = [o for o in _due_items(db, it.txn_date) if o["source"] == "card" and o["source_id"] == card.id
            and not o.get("paid_on")]
    if not bill:
        return False
    o = min(bill, key=lambda x: abs((x["due_date"] - it.txn_date).days))
    if not -10 <= (o["due_date"] - it.txn_date).days <= 40:
        return False
    mk = db.scalar(select(m.ObligationMark).where(
        m.ObligationMark.source == "card", m.ObligationMark.source_id == card.id,
        m.ObligationMark.due_date == o["due_date"]))
    if mk is not None and mk.status == "paid" and mk.transaction_id:
        return False
    mk = sync.pay_card_bill(db, card, o["due_date"], it.txn_date, it.amount, account_id)
    sync.pay_bill_emis(db, card, o["due_date"], it.txn_date)
    it.transaction_id = mk.transaction_id
    it.booking_json = _j({"via": "mark", "source": "card", "source_id": card.id, "due": o["due_date"].isoformat()})
    return True


def _card_payment(db: Session, it: m.InboxItem, today: date) -> None:
    card = _card(db, it.card_last4)
    if card is None:
        return _review(it, f"Card ending {it.card_last4 or '?'} is not in Kosh. Add it on Credit Cards, or pick the card.",
                       {"mode": "card_payment"})
    for p in _peers(db, it, ("card_payment",), 2):
        if p.card_last4 == it.card_last4:
            p.status = "merged"  # resolved below together with this one
            p.partner_id = it.id
            p.reason = "Same card payment as another email"
    booked_twin = db.scalars(select(m.InboxItem).where(
        m.InboxItem.id != it.id, m.InboxItem.kind == "card_payment", m.InboxItem.card_last4 == it.card_last4,
        m.InboxItem.status == "booked", m.InboxItem.txn_date >= it.txn_date - timedelta(days=2),
        m.InboxItem.txn_date <= it.txn_date + timedelta(days=2))).all()
    for b in booked_twin:
        if abs(b.amount - it.amount) < 0.005:
            return _done(it, "merged", "Same card payment as another email", b)
    dup = _existing(db, it, card_id=card.id, types=("transfer",), days=3)
    if dup is not None:
        it.transaction_id = dup.id
        return _done(it, "duplicate", f"Already in Kosh: {dup.description} on {dup.txn_date.strftime('%d %b')}")
    acct = None
    debit = next((p for p in _peers(db, it, ("account_debit",), WAIT_DAYS) if _account(db, p.account_last4)), None)
    if debit is not None:
        acct = _account(db, debit.account_last4)
    booked = _pay_bill(db, it, card, acct.id if acct else None)
    if not booked:
        _book_txn(db, it, description=f"{card.name} bill payment", txn_type="transfer",
                  category="Credit card bill payment", card_id=card.id, account_id=acct.id if acct else None)
    _done(it, "booked", f"Card bill payment to {card.name}" + (f" from {acct.name}" if acct else
                                                                 " (paying account not known yet)"))
    if debit is not None:
        _done(debit, "merged", f"Paid {card.name}'s bill", it)
        debit.transaction_id = it.transaction_id


def _autopaid(db: Session, it: m.InboxItem, **kw) -> bool:
    """This alert is for a payment autopay already recorded: confirm it, add nothing."""
    from . import autopay

    if it.txn_date is None:
        return False
    t = autopay.join(db, it.txn_date, it.amount, text=f"{it.counterparty or ''} {it.info or ''}", **kw)
    if t is None:
        return False
    it.transaction_id = t.id
    if not t.reference:
        t.reference = it.ref
    _done(it, "duplicate", f"Autopay confirmed: {t.description}")
    return True


def _sip(db: Session, it: m.InboxItem, today: date) -> None:
    if _autopaid(db, it, kinds=("sip",)):
        return
    ms = _obligation_matches(db, it, {"sip"})
    if len(ms) > 1:
        named = [o for o in ms if it.counterparty and _name_overlap(o["description"], it.counterparty)]
        ms = named if len(named) == 1 else ms
    if len(ms) == 1:
        sip = db.get(m.Sip, ms[0]["source_id"])
        _book_obligation(db, it, ms[0], sip.account_id if sip else None)
        it.status = "booked"
        return
    dup = _existing_any(db, it, ("investment",), days=4, pct=0.02)
    if dup is not None:
        it.transaction_id = dup.id
        return _done(it, "duplicate", f"Already in Kosh: {dup.description} on {dup.txn_date.strftime('%d %b')}")
    _review(it, "SIP instalment that doesn't match a SIP in Kosh" if not ms else "Matches more than one SIP",
            {"mode": "investment", "category": "Mutual fund SIP", "options": _opts(ms)})


def _existing_any(db: Session, it: m.InboxItem, types, days=2, pct=0.0) -> m.Transaction | None:
    if it.txn_date is None:
        return None
    for t in db.scalars(select(m.Transaction).where(
            m.Transaction.txn_date >= it.txn_date - timedelta(days=days),
            m.Transaction.txn_date <= it.txn_date + timedelta(days=days),
            m.Transaction.txn_type.in_(types), m.Transaction.status != "reversed")):
        if _close(t.amount, it.amount, pct) and t.id not in _linked_txns_from_sender(db, it.sender):
            return t
    return None


def _name_overlap(a: str, b: str) -> bool:
    wa = {w for w in re.findall(r"[a-z]{4,}", a.lower())} - {"fund", "direct", "growth", "plan", "instalment"}
    wb = {w for w in re.findall(r"[a-z]{4,}", b.lower())}
    return bool(wa & wb)


def _opts(ms: list[dict]) -> list[dict]:
    return [{"source": o["source"], "source_id": o["source_id"], "due_date": o["due_date"].isoformat(),
             "description": o["description"], "amount": o["amount"]} for o in ms]


def _debit(db: Session, it: m.InboxItem, today: date) -> None:
    acct = _account(db, it.account_last4)
    facts = _l(it.facts_json) or {}
    who = it.counterparty or ""
    if acct is None:
        return _review(it, f"Account ending {it.account_last4 or '?'} is not in Kosh. Add its last 4 digits on Accounts, "
                           "or pick the account.", {"mode": "spend"})
    if _autopaid(db, it, account_id=acct.id) or _adopt(db, it, acct):
        return
    dup = _existing(db, it, account_id=acct.id, types=("expense", "investment", "loan_payment", "transfer"))
    if dup is not None:
        it.transaction_id = dup.id
        return _done(it, "duplicate", f"Already in Kosh: {dup.description} on {dup.txn_date.strftime('%d %b')}")
    # Money moved to another of your own accounts.
    for p in _peers(db, it, ("account_credit",), 1):
        other = _account(db, p.account_last4)
        if other is None or other.id == acct.id:
            continue
        if it.ref and p.ref and it.ref != p.ref:
            continue
        _book_txn(db, it, description=f"{acct.name} → {other.name}", txn_type="transfer", category="Account transfer",
                  account_id=acct.id, to_account_id=other.id, payee=other.name, payment_method="upi" if it.ref else None)
        _done(it, "booked", f"Transfer between your accounts: {acct.name} → {other.name}")
        _done(p, "merged", f"Transfer from {acct.name}", it)
        p.transaction_id = it.transaction_id
        return
    # Paying a card bill: wait for the card's own email to say which card.
    if CARD_PAY_RE.search(f"{who} {it.info or ''}"):
        if it.txn_date and (today - it.txn_date).days < WAIT_DAYS:
            return _review(it, "Card bill payment: waiting for the card's \"payment received\" email to say which card",
                           {"mode": "card_payment", "account_id": acct.id}, status="pending")
        return _review(it, "Looks like a card bill payment, but no card email arrived. Pick the card.",
                       {"mode": "card_payment", "account_id": acct.id})
    # A scheduled payment: SIP, RD, loan EMI, premium, bill, repayment to a person.
    ms = _obligation_matches(db, it, {"sip", "rd", "loan", "insurance", "recurring", "repayment"})
    if len(ms) > 1 and who:
        named = [o for o in ms if _name_overlap(o["description"], who)]
        ms = named if len(named) == 1 else ms
    if len(ms) == 1 and (facts.get("p2p") is not True or ms[0]["source"] == "repayment"):
        _book_obligation(db, it, ms[0], acct.id)
        it.status = "booked"
        return
    if len(ms) == 1 and MERCHANT_SIP_RE.search(who + " " + (it.info or "")):
        _book_obligation(db, it, ms[0], acct.id)
        it.status = "booked"
        return
    if ms:
        return _review(it, "Could be one of your scheduled payments. Pick which.",
                       {"mode": "obligation", "account_id": acct.id, "options": _opts(ms)})
    cat, typ = statements.categorise(db, f"{who} {it.info or ''}", "expense")
    if cat and facts.get("p2p") is not True:
        _book_txn(db, it, description=who or "Payment", txn_type="expense", category=cat, account_id=acct.id,
                  payee=who or None, payment_method="upi" if it.ref else None)
        return _done(it, "booked", f"Spend: {cat}")
    p2p = facts.get("p2p")
    if p2p is None:
        p2p = _vpa_kind(it.info)
    if p2p is True or (p2p is None and _looks_like_person(who)):
        return _review(it, f"Money sent to {who or 'someone'}: a spend, money lent, or a repayment?",
                       {"mode": "person", "account_id": acct.id, "person_kind": "lent"})
    if auto_uncategorised():
        _book_txn(db, it, description=who or "Payment", txn_type="expense", category=None, account_id=acct.id,
                  payee=who or None, payment_method="upi" if it.ref else None)
        return _done(it, "booked", f"Spend at {who or 'a shop'}: no category yet (add one on Transactions if you like)")
    return _review(it, f"Payment to {who or 'unknown'}: pick a category",
                   {"mode": "spend", "account_id": acct.id})


MERCHANT_VPA = re.compile(r"paytm|razorpay|bharatpe|pinelabs|cashfree|payu|billdesk|okbiz|ikwik|yespay|"
                          r"\bq\d{5,}@|merchant|@hdfcbank|\.rzp|gpay-\d|mswipe|petpooja|swiggy|zomato|bdpg", re.I)
PERSON_VPA = re.compile(r"@ok(axis|sbi|hdfcbank|icici)\b|^\W*\d{10}@", re.I)


def _vpa_kind(info: str | None) -> bool | None:
    """From the UPI id in an HDFC alert: True = a person's UPI id, False = a shop's, None = can't tell."""
    mt = re.search(r"UPI to (\S+)", info or "")
    if not mt:
        return None
    vpa = mt.group(1)
    if MERCHANT_VPA.search(vpa):
        return False
    if PERSON_VPA.search(vpa):
        return True
    return None


def _looks_like_person(name: str) -> bool:
    n = (name or "").strip()
    if not n or re.search(r"\d|ltd|pvt|limited|store|services|bank|club|pay|mart|enterprises|company|co\b|restaurant|"
                          r"hotel|fuel|petro|medical|pharma|tech|india", n, re.I):
        return False
    return 1 <= len(n.split()) <= 4 and n.replace(".", "").replace(" ", "").isalpha()


def _credit(db: Session, it: m.InboxItem, today: date) -> None:
    acct = _account(db, it.account_last4)
    who = it.counterparty or ""
    if acct is None:
        return _review(it, f"Account ending {it.account_last4 or '?'} is not in Kosh. Add its last 4 digits on Accounts, "
                           "or pick the account.", {"mode": "income"})
    dup = _existing(db, it, account_id=acct.id, types=("income", "transfer"))
    if dup is not None:
        it.transaction_id = dup.id
        return _done(it, "duplicate", f"Already in Kosh: {dup.description} on {dup.txn_date.strftime('%d %b')}")
    for p in _peers(db, it, ("account_debit",), 1):
        other = _account(db, p.account_last4)
        if other is None or other.id == acct.id or (it.ref and p.ref and it.ref != p.ref):
            continue
        _book_txn(db, it, description=f"{other.name} → {acct.name}", txn_type="transfer", category="Account transfer",
                  account_id=other.id, to_account_id=acct.id, payee=acct.name)
        _done(it, "booked", f"Transfer between your accounts: {other.name} → {acct.name}")
        _done(p, "merged", f"Transfer to {acct.name}", it)
        p.transaction_id = it.transaction_id
        return
    text = f"{who} {it.info or ''}"
    cat, typ = statements.categorise(db, text, "income")
    if cat and cat != "Salary":
        _book_txn(db, it, description=who or cat, txn_type="income", category=cat, to_account_id=None,
                  account_id=acct.id, payee=who or None)
        return _done(it, "booked", f"Money in: {cat}")
    sal = (db.get(m.Setting, "salary") and json.loads(db.get(m.Setting, "salary").value)) or {}
    usual = sal.get("usual_amount") if isinstance(sal, dict) else None
    bank_credit = re.search(r"neft|imps|rtgs|\bsal", text, re.I)
    if bank_credit and (re.search(r"\bsal(ary)?\b", text, re.I) or (usual and _close(it.amount, float(usual), 0.10))):
        _book_txn(db, it, description=who or "Salary", txn_type="income", category="Salary", account_id=acct.id,
                  payee=who or None)
        return _done(it, "booked", "Salary" + (" (within 10% of your usual salary)" if usual else ""))
    if cat == "Salary" or (usual and _close(it.amount, float(usual), 0.25) and bank_credit):
        return _review(it, "Looks like your salary. Check it and accept.",
                       {"mode": "income", "category": "Salary", "account_id": acct.id})
    if who and _looks_like_person(who):
        from . import people_hub

        person, certain = people_hub.match_sender(db, who, it.amount, it.txn_date or today)
        if person is not None and certain:
            r = people_hub.receive(db, person, it.amount, it.txn_date, acct.id, f"Received from {who}")
            it.transaction_id = r["transaction_id"]
            it.booking_json = _j({"via": "people", "entries": r["entries"]})
            return _done(it, "booked", f"{person.name} paid you: {', '.join(r['settled'])}")
        return _review(it, f"Money from {who}: a repayment, your share of a cost, or income?",
                       {"mode": "person", "account_id": acct.id, "person_kind": "settlement_received",
                        **({"person_id": person.id} if person else {})})
    return _review(it, f"Money in from {who or (it.info or 'unknown')[:60]}: what is it?",
                   {"mode": "income", "account_id": acct.id})


def _card_spend(db: Session, it: m.InboxItem, today: date) -> None:
    card = _card(db, it.card_last4)
    who = it.counterparty or ""
    if card is None:
        return _review(it, f"Card ending {it.card_last4 or '?'} is not in Kosh. Add it on Credit Cards (with its last 4 "
                           "digits), or pick the card.", {"mode": "spend"})
    if _autopaid(db, it, card_id=card.id):
        return
    dup = _existing(db, it, card_id=card.id, types=("expense", "investment", "loan_payment"))
    if dup is not None:
        it.transaction_id = dup.id
        return _done(it, "duplicate", f"Already in Kosh: {dup.description} on {dup.txn_date.strftime('%d %b')}")
    ms = _obligation_matches(db, it, {"insurance", "recurring", "sip"}, card_id=card.id)
    if len(ms) == 1:
        _book_obligation(db, it, ms[0], None, card.id)
        it.status = "booked"
        return
    cat, typ = statements.categorise(db, f"{who} {it.info or ''}", "expense")
    if cat:
        _book_txn(db, it, description=who or "Card spend", txn_type="expense", category=cat, card_id=card.id,
                  payee=who or None, payment_method="card")
        return _done(it, "booked", f"Card spend on {card.name}: {cat}")
    if auto_uncategorised():
        _book_txn(db, it, description=who or "Card spend", txn_type="expense", category=None, card_id=card.id,
                  payee=who or None, payment_method="card")
        return _done(it, "booked", f"Card spend on {card.name} at {who or 'a shop'}: no category yet")
    return _review(it, f"Spend on {card.name} at {who or 'unknown'}: pick a category",
                   {"mode": "spend", "card_id": card.id})


def _atm(db: Session, it: m.InboxItem, today: date) -> None:
    facts = _l(it.facts_json) or {}
    accts = [a for a in db.scalars(select(m.Account)) if not a.archived and a.kind in ("savings", "current")
             and facts.get("bank") and (a.institution or a.name).lower().startswith(facts["bank"].lower())]
    cash = [a for a in db.scalars(select(m.Account)) if not a.archived and a.kind == "cash"]
    acct = accts[0] if len(accts) == 1 else None
    if acct is not None:
        dup = _existing(db, it, account_id=acct.id, types=("expense", "transfer"))
        if dup is not None:
            it.transaction_id = dup.id
            return _done(it, "duplicate", f"Already in Kosh: {dup.description} on {dup.txn_date.strftime('%d %b')}")
        if len(cash) == 1:
            _book_txn(db, it, description="ATM cash withdrawal", txn_type="transfer", category="Cash withdrawal",
                      account_id=acct.id, to_account_id=cash[0].id, payment_method="cash")
            return _done(it, "booked", f"Cash: {acct.name} → {cash[0].name}")
        if auto_uncategorised():
            _book_txn(db, it, description="ATM cash withdrawal", txn_type="expense", category=None,
                      account_id=acct.id, payment_method="cash")
            return _done(it, "booked", f"Cash taken out of {acct.name}, counted as spent (no cash wallet in Kosh)")
    _review(it, "Cash withdrawn at an ATM: move it to your cash wallet, or record what it paid for.",
            {"mode": "transfer", "account_id": acct.id if acct else None,
             "to_account_id": cash[0].id if len(cash) == 1 else None, "category": "Cash withdrawal"})


def _unparsed(db: Session, it: m.InboxItem, today: date) -> None:
    facts = _l(it.facts_json) or {}
    credit = facts.get("direction") == "credit"
    _review(it, "Kosh couldn't read every detail of this email. Check the amount and fill in the rest.",
            {"mode": "income" if credit else "spend"})


HANDLERS = {"card_payment": _card_payment, "sip_allotment": _sip, "account_debit": _debit, "account_credit": _credit,
            "card_spend": _card_spend, "atm_withdrawal": _atm, "unparsed": _unparsed}


def process(db: Session, today: date | None = None) -> dict:
    """Settle every open item that can be settled. Safe to run any number of times."""
    today = today or today_ist()
    items = db.scalars(select(m.InboxItem).where(m.InboxItem.status.in_(OPEN))).all()
    items.sort(key=lambda x: (x.txn_date or today, PRIORITY.get(x.kind, 9), x.id))
    before = {it.id: it.status for it in items}
    for it in items:
        db.refresh(it)
        if it.status not in OPEN or it.user_hold:
            continue
        sp = db.begin_nested()
        try:
            HANDLERS.get(it.kind, _unparsed)(db, it, today)
            sp.commit()
        except Exception as exc:  # one odd email must never stop the rest
            sp.rollback()
            db.refresh(it)
            msg = exc.detail if isinstance(exc, HTTPException) else f"{type(exc).__name__}: {exc}"
            _review(it, f"Kosh couldn't book this automatically ({msg}). Book it yourself or ignore it.",
                    _l(it.suggestion_json))
        db.flush()
    db.commit()
    counts = {"booked": 0, "duplicate": 0, "merged": 0, "review": 0, "pending": 0}
    for iid, old in before.items():
        new = db.get(m.InboxItem, iid).status
        if new != old or new in ("review", "pending"):
            counts[new] = counts.get(new, 0) + 1
    return counts


# ---------------------------------------------------------------------------
# What the user does on the Inbox page
# ---------------------------------------------------------------------------
MODES = ["spend", "income", "investment", "transfer", "card_payment", "person", "obligation"]
PERSON_KINDS = {"lent": "out", "settlement_paid": "out", "borrowed": "in", "settlement_received": "in"}


def accept(db: Session, it: m.InboxItem, body: dict) -> m.InboxItem:
    """Book an item the way the user chose. Amount and date always come from the email."""
    require = sync.require
    require(it.status in OPEN, "This one is already settled. Undo it first to change it.")
    mode = body.get("mode")
    require(mode in MODES, f"mode must be one of {', '.join(MODES)}")
    require(it.txn_date is not None, "This email has no date")
    acct = sync._account(db, body.get("account_id"))
    card = sync._card(db, body.get("card_id"))
    cat = (body.get("category") or "").strip() or None
    who = (body.get("payee") or it.counterparty or "").strip() or None
    desc = (body.get("description") or who or it.subject or "From email").strip()[:240]
    if mode in ("spend", "income", "investment"):
        typ = {"spend": "expense"}.get(mode, mode)
        require(acct or card, "Pick the account or card")
        require(not (typ == "income" and card), "Money in goes to a bank account")
        _book_txn(db, it, description=desc, txn_type=typ, category=cat, account_id=None if card else acct,
                  card_id=card, payee=who, payment_method="card" if card else ("upi" if it.ref else None),
                  scope="for_person" if body.get("for_person_id") else "personal",
                  person_id=body.get("for_person_id"))
        if body.get("remember") and who and cat and len(who) >= 3:
            exists = db.scalar(select(m.CategoryRule).where(m.CategoryRule.pattern == who.lower()))
            if exists is None:
                db.add(m.CategoryRule(pattern=who.lower(), category=cat, txn_type=typ, active=True))
        reason = f"Booked by you: {cat or typ}"
    elif mode == "transfer":
        to = sync._account(db, body.get("to_account_id"))
        require(acct and to and acct != to, "Pick both accounts")
        _book_txn(db, it, description=desc, txn_type="transfer", category=cat or "Account transfer", account_id=acct,
                  to_account_id=to)
        reason = "Booked by you: transfer"
    elif mode == "card_payment":
        require(card, "Pick the card that was paid")
        c = db.get(m.CreditCard, card)
        if not _pay_bill(db, it, c, acct):
            _book_txn(db, it, description=f"{c.name} bill payment", txn_type="transfer",
                      category="Credit card bill payment", account_id=acct, card_id=card)
        reason = f"Booked by you: {c.name} bill payment"
    elif mode == "person":
        pid, kind = body.get("person_id"), body.get("person_kind")
        require(kind in PERSON_KINDS, "Pick what this money was")
        if not pid and body.get("new_person"):
            p = m.Person(name=str(body["new_person"]).strip()[:120])
            db.add(p)
            db.flush()
            pid = p.id
        require(pid and db.get(m.Person, pid), "Pick the person")
        if kind in ("settlement_received", "settlement_paid"):
            # v29.29: the same as People → "Paid me" / "I paid": it also closes their oldest EMI.
            from . import people_hub

            fn = people_hub.receive if kind == "settlement_received" else people_hub.pay
            r = fn(db, db.get(m.Person, pid), it.amount, it.txn_date, acct, desc)
            it.transaction_id, it.booking_json = r["transaction_id"], _j({"via": "people", "entries": r["entries"]})
        else:
            e = m.PersonEntry(person_id=pid, entry_date=it.txn_date, kind=kind, amount=round(it.amount, 2),
                              description=desc, account_id=acct)
            db.add(e)
            db.flush()
            sync.link_person_entry(db, e)
            it.transaction_id = e.transaction_id
            it.booking_json = _j({"via": "person_entry", "entry": e.id})
        reason = f"Booked by you: {kind.replace('_', ' ')} ({db.get(m.Person, pid).name})"
    else:  # obligation
        src, sid, due = body.get("source"), body.get("source_id"), body.get("due_date")
        require(src and sid and due, "Pick the scheduled payment")
        o = {"source": src, "source_id": int(sid), "due_date": date.fromisoformat(str(due)),
             "description": body.get("label") or src}
        _book_obligation(db, it, o, acct, card)
        reason = f"Marked paid by you: {o['description']}"
    it.status, it.reason, it.user_hold = "booked", reason, True
    return it


def ignore(db: Session, it: m.InboxItem) -> m.InboxItem:
    sync.require(it.status in OPEN, "Only items waiting for you can be ignored")
    it.status, it.reason, it.user_hold = "ignored", "Ignored by you", True
    return it


def undo(db: Session, it: m.InboxItem) -> m.InboxItem:
    """Take back what this item wrote, then leave it waiting for you."""
    b = _l(it.booking_json) or {}
    via = b.get("via")
    if it.status == "booked" and via:
        if via == "txn":
            t = db.get(m.Transaction, b["txn"])
            if t is not None:
                sync.txn_before_delete(db, t)
                db.delete(t)
        elif via == "mark":
            sync.mark_unpaid(db, b["source"], b["source_id"], date.fromisoformat(b["due"]))
        elif via == "loan":
            p = db.get(m.LoanPayment, b["payment"])
            if p is not None and p.status == "paid":
                ln = db.get(m.Loan, p.loan_id)
                ln.outstanding_principal = round(ln.outstanding_principal + p.principal_component, 2)
                p.status, p.reversed_at = "reversed", m.utcnow()
                if p.transaction_id:
                    ledger.reverse(db, db.get(m.Transaction, p.transaction_id))
        elif via == "person_entry":
            e = db.get(m.PersonEntry, b["entry"])
            if e is not None:
                sync.unlink_person_entry(db, e)
                db.delete(e)
        elif via == "people":
            for eid in b["entries"]:
                e = db.get(m.PersonEntry, eid)
                if e is not None:
                    sync.unlink_person_entry(db, e)
                    db.delete(e)
                    db.flush()
        # Emails merged into this one go back to waiting too.
        for p in db.scalars(select(m.InboxItem).where(m.InboxItem.partner_id == it.id, m.InboxItem.status == "merged")):
            p.status, p.reason, p.transaction_id, p.user_hold = "review", "Its pair was undone", None, True
    elif it.status == "merged" and via == "adopt":
        t = db.get(m.Transaction, b["txn"])
        if t is not None:
            ledger.unapply(db, t)
            t.account_id = None
            ledger.apply(db, t)
    else:
        sync.require(it.status in ("booked", "duplicate", "merged", "ignored"), "Nothing to undo")
    it.status, it.reason, it.transaction_id, it.booking_json, it.user_hold = (
        "review", "Undone by you: book it again your way, or ignore it", None, None, True)
    return it


def to_row(db: Session, it: m.InboxItem) -> dict:
    acct = _account(db, it.account_last4)
    card = _card(db, it.card_last4)
    return {
        "id": it.id, "status": it.status, "kind": it.kind, "amount": round(it.amount, 2),
        "date": it.txn_date.isoformat() if it.txn_date else None,
        "received_at": it.received_at.isoformat() if it.received_at else None,
        "sender": it.sender, "subject": it.subject, "counterparty": it.counterparty, "ref": it.ref, "info": it.info,
        "account_last4": it.account_last4, "card_last4": it.card_last4,
        "account": {"id": acct.id, "name": acct.name} if acct else None,
        "card": {"id": card.id, "name": card.name} if card else None,
        "reason": it.reason, "suggestion": _l(it.suggestion_json) or {}, "transaction_id": it.transaction_id,
        "can_undo": it.status in ("booked", "duplicate", "merged", "ignored"),
        "direction": "in" if it.kind == "account_credit" or (_l(it.facts_json) or {}).get("direction") == "credit"
        else "move" if it.kind == "card_payment" else "out",
    }
