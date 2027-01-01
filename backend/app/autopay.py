"""Payments that happen by themselves (v29.29).

The user says once how each SIP, premium, subscription, bill or bank EMI is paid:
which card or bank, and that it is on autopay. On its due date ``run`` records the
payment through the same code as "Mark paid", so a card autopay lands on that
card's bill and a bank autopay lowers that bank's balance. Rules:

* Nothing due before ``autopay_since`` (the 1st of the month it was switched on)
  is booked, and an instalment already paid, matched, skipped or marked "not
  paid" is left alone.
* When the bank or card alert for the same payment arrives, ``join`` finds the
  booked row: its date and amount become the real ones and nothing is added.
* "Not paid" takes the payment back and it waits for the user like any bill.

``keep_ready`` says how much each bank account needs before its next debits.
"""
from __future__ import annotations

import os
import threading
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ledger, money, obligations, sync
from . import models as m
from .analytics import month_start, r2

LOAN_NOTE = "Paid by autopay"
STATE_KEY = "autopay_state"
LOOKBACK = 31
JOIN_DAYS = 5
MODELS = {"sip": m.Sip, "insurance": m.InsurancePolicy, "recurring": m.RecurringObligation, "loan": m.Loan}
_lock = threading.Lock()


def _state(db: Session) -> dict:
    return money.get_setting(db, STATE_KEY, {}) or {}


def _start(db: Session, today: date) -> date:
    """Bank EMIs were on "auto-debit" before this version: book those from this month on."""
    st = _state(db)
    if not st.get("start"):
        st["start"] = month_start(today).isoformat()
        money.put_setting(db, STATE_KEY, st)
    return date.fromisoformat(st["start"])


# ---------------------------------------------------------------------------
# Booking on the day
# ---------------------------------------------------------------------------
def book_due(db: Session, today: date) -> list[dict]:
    """Record every autopay whose date has come. Caller commits."""
    start = _start(db, today)
    first = today - timedelta(days=LOOKBACK)
    marked = {(mk.source, mk.source_id, mk.due_date) for mk in db.scalars(select(m.ObligationMark).where(
        m.ObligationMark.due_date >= first))}
    out = []
    for it in obligations.generate(db, days=LOOKBACK, today=first, lookback=0, include_paid=True, cards=False, people=False):
        if not it["autopay"] or it["status"] == "paid" or it["source"] not in MODELS:
            continue
        due = date.fromisoformat(it["due_date"])
        row = db.get(MODELS[it["source"]], it["source_id"])
        if due > today or due < (row.autopay_since or start) or (it["source"], it["source_id"], due) in marked:
            continue
        if it["source"] == "loan":
            _book_loan(db, row, due)
        else:
            sync.mark_paid(db, it["source"], row.id, due, due, None, it["pay_account_id"], it["pay_card_id"])
            mk = sync._mark(db, it["source"], row.id, due)
            mk.auto, mk.confirmed = True, False
        db.flush()
        out.append({"source": it["source"], "source_id": row.id, "due_date": it["due_date"],
                    "description": it["description"], "amount": it["amount"], "from": it["pay_from"]})
    return out


def _book_loan(db: Session, ln: m.Loan, due: date) -> None:
    from . import main

    if ln.interest_only:
        amt = interest = obligations.yearly_interest(ln)
    else:
        amt = ln.emi_amount
        interest = round(min((ln.outstanding_principal or 0) * (ln.interest_rate or 0) / 1200, amt), 2)
    principal = round(min(amt - interest, ln.outstanding_principal or 0), 2)
    main._pay_loan(db, ln, due, amt, principal, round(amt - principal, 2), due, True, None, LOAN_NOTE)


def run(today: date | None = None) -> dict:
    """The daily job: autopay, then this month's dues with people set off."""
    from . import people_hub
    from .database import SessionLocal

    today = today or now_date()
    with _lock, SessionLocal() as db:
        booked = book_due(db, today)
        netted = people_hub.auto_net(db, today)
        st = _state(db)
        st["last_run"] = today.isoformat()
        money.put_setting(db, STATE_KEY, st)
        db.commit()
    return {"booked": booked, "set_off": netted}


def now_date() -> date:
    from .mail_sync import now_ist

    return now_ist().date()


def start_scheduler() -> None:
    if os.environ.get("KOSH_AUTOPAY") == "off":
        return
    from .database import SessionLocal

    def loop():
        stop = threading.Event()
        wait = 5
        while not stop.wait(wait):
            wait = 600
            try:
                with SessionLocal() as db:
                    done = _state(db).get("last_run") == now_date().isoformat()
                if not done:
                    r = run()
                    print(f"[kosh] autopay: {len(r['booked'])} booked, {len(r['set_off'])} people set off")
            except Exception as exc:  # noqa: BLE001 - try again at the next check
                print(f"[kosh] autopay failed: {exc}")

    threading.Thread(target=loop, name="kosh-autopay", daemon=True).start()


# ---------------------------------------------------------------------------
# The same payment arriving as an email or on a statement
# ---------------------------------------------------------------------------
def find(db: Session, on: date, amount: float, *, account_id: int | None = None, card_id: int | None = None,
         text: str = "", kinds: tuple[str, ...] = ()) -> tuple[m.Transaction, object] | None:
    """The autopay row this alert is about: same card or bank, within 2% and 5 days, not confirmed yet."""
    cands = []
    for mk in db.scalars(select(m.ObligationMark).where(m.ObligationMark.auto.is_(True), m.ObligationMark.status == "paid",
                                                        m.ObligationMark.confirmed.is_not(True))):
        tid = mk.transaction_id
        if mk.premium_payment_id:
            pp = db.get(m.PremiumPayment, mk.premium_payment_id)
            tid = pp.transaction_id if pp else None
        if tid and (not kinds or mk.source in kinds):
            cands.append((db.get(m.Transaction, tid), mk))
    if not kinds or "loan" in kinds:
        for p in db.scalars(select(m.LoanPayment).where(m.LoanPayment.notes == LOAN_NOTE, m.LoanPayment.status == "paid",
                                                        m.LoanPayment.transaction_id.is_not(None))):
            cands.append((db.get(m.Transaction, p.transaction_id), p))
    hits = []
    for t, ref in cands:
        if t is None or t.status == "reversed" or abs((t.txn_date - on).days) > JOIN_DAYS:
            continue
        if not obligations._amount_close(amount, t.amount):
            continue
        if card_id and t.card_id != card_id or account_id and t.account_id not in (account_id, None):
            continue
        from .inbox import _name_overlap

        hits.append((not _name_overlap(t.description, text), round(abs(t.amount - amount), 2), abs((t.txn_date - on).days), t.id, t, ref))
    if not hits:
        return None
    best = min(hits, key=lambda h: h[:4])
    return best[4], best[5]


def join(db: Session, on: date, amount: float, **kw) -> m.Transaction | None:
    """Confirm the autopay row with what the bank says. Returns it, or None."""
    hit = find(db, on, amount, **kw)
    if hit is None:
        return None
    t, ref = hit
    ledger.unapply(db, t)
    t.txn_date = on
    if kw.get("account_id") and t.account_id is None and not t.card_id:
        t.account_id = kw["account_id"]
    if isinstance(ref, m.ObligationMark):
        t.amount = round(amount, 2)
        ref.amount, ref.paid_on, ref.confirmed = t.amount, on, True
        if ref.premium_payment_id:
            pp = db.get(m.PremiumPayment, ref.premium_payment_id)
            pp.amount, pp.payment_date = t.amount, on
    else:
        ref.notes = f"{LOAN_NOTE}, seen in the bank"
    ledger.apply(db, t)
    db.flush()
    return t


# ---------------------------------------------------------------------------
# The Autopay page
# ---------------------------------------------------------------------------
GROUPS = [("mutual_fund", "Mutual fund SIPs"), ("etf", "ETF and share SIPs"), ("insurance", "Insurance and LIC"),
          ("recurring", "Subscriptions and bills"), ("loan", "Loan EMIs from the bank")]


def _row(source: str, o, group: str, amount: float, when: str, next_due: date | None) -> dict:
    card = getattr(o, "pay_card_id", None)
    acct = o.account_id if source in ("sip", "loan") else o.pay_account_id
    return {"source": source, "id": o.id, "group": group, "name": o.name, "amount": r2(amount), "when": when,
            "next_due": next_due.isoformat() if next_due else None, "card_id": card, "account_id": None if card else acct,
            "autopay": (o.repayment_mode == "auto_debit") if source == "loan" else bool(o.autopay),
            "card_allowed": source in ("insurance", "recurring")}


def listing(db: Session, today: date | None = None) -> dict:
    from .sip_schedule import next_due

    today = today or date.today()
    rows = []
    paid = {(mk.source_id, mk.due_date) for mk in db.scalars(select(m.ObligationMark).where(
        m.ObligationMark.source == "sip", m.ObligationMark.status == "paid"))}

    def sip_next(s):
        d = next_due(s, today)
        return next_due(s, d + timedelta(days=1)) if d and (s.id, d) in paid else d

    for s in db.scalars(select(m.Sip).where(m.Sip.active.is_(True)).order_by(m.Sip.day_of_month, m.Sip.name)):
        rows.append(_row("sip", s, "mutual_fund" if s.asset_class == "mutual_fund" else "etf", s.amount,
                         f"Day {s.day_of_month}", sip_next(s)))
    for p in db.scalars(select(m.InsurancePolicy).where(m.InsurancePolicy.status == "active").order_by(m.InsurancePolicy.name)):
        if p.premium_amount and p.next_due_date:
            rows.append(_row("insurance", p, "insurance", p.premium_amount,
                             "One payment" if p.premium_frequency == "single" else p.premium_frequency.replace("_", " ").capitalize(),
                             p.next_due_date))
    for o in db.scalars(select(m.RecurringObligation).where(m.RecurringObligation.active.is_(True)).order_by(m.RecurringObligation.name)):
        nxt = next(iter(obligations._stepped_dates(o.next_due_date, o.frequency, today, today + timedelta(days=400))), None)
        rows.append(_row("recurring", o, "recurring", o.amount, o.frequency.replace("_", " ").capitalize(), nxt))
    for ln in db.scalars(select(m.Loan).where(m.Loan.status == "active").order_by(m.Loan.name)):
        if ln.repayment_mode != "card_emi" and ln.emi_amount and not ln.interest_only:
            rows.append(_row("loan", ln, "loan", ln.emi_amount, f"Day {ln.emi_day}", None))
    cards = [{"id": c.id, "name": c.name, "last4": c.last4, "billing_day": c.billing_day, "due_day": c.due_day,
              "statement_due": c.statement_due} for c in db.scalars(
                  select(m.CreditCard).where(m.CreditCard.archived.is_(False)).order_by(m.CreditCard.name))]
    banks = [{"id": a.id, "name": a.name} for a in db.scalars(select(m.Account).where(
        m.Account.archived.is_(False), m.Account.kind.in_(("savings", "current", "wallet", "cash"))).order_by(m.Account.name))]
    return {"groups": [{"key": k, "label": label, "rows": [r for r in rows if r["group"] == k]}
                       for k, label in GROUPS if any(r["group"] == k for r in rows) or k == "recurring"],
            "cards": cards, "accounts": banks, "keep_ready": keep_ready(db, today), "recent": recent(db, today)}


def save(db: Session, items: list[dict], today: date | None = None) -> None:
    """Who pays each item and whether by itself. Caller commits."""
    today = today or date.today()
    for it in items:
        src = it.get("source")
        sync.require(src in MODELS, "Unknown kind of payment")
        o = db.get(MODELS[src], it.get("id"))
        sync.require(o is not None, "That payment is no longer in Kosh")
        acct, card = sync._account(db, it.get("account_id")), sync._card(db, it.get("card_id"))
        on = bool(it.get("autopay"))
        sync.require(not card or src in ("insurance", "recurring"), f"{o.name}: pick a bank account")
        sync.require(not on or acct or card, f"{o.name}: pick the card or bank that pays it")
        was = (o.repayment_mode == "auto_debit") if src == "loan" else bool(o.autopay)
        if src in ("sip", "loan"):
            o.account_id = acct
        else:
            o.pay_card_id, o.pay_account_id = card, None if card else acct
        if src == "loan":
            o.repayment_mode = "auto_debit" if on else ("manual" if was else o.repayment_mode)
        else:
            o.autopay = on
        if on and not was:
            o.autopay_since = month_start(today)


def recent(db: Session, today: date, days: int = 35) -> list[dict]:
    """What autopay paid lately, and what the user said didn't go through."""
    names = {("sip", s.id): s.name for s in db.scalars(select(m.Sip))}
    names |= {("insurance", p.id): f"{p.name} premium" for p in db.scalars(select(m.InsurancePolicy))}
    names |= {("recurring", o.id): o.name for o in db.scalars(select(m.RecurringObligation))}
    loans = {ln.id: ln.name for ln in db.scalars(select(m.Loan))}
    cards = {c.id: c.name for c in db.scalars(select(m.CreditCard))}
    banks = {a.id: a.name for a in db.scalars(select(m.Account))}

    def src_of(t):
        return (cards.get(t.card_id) or banks.get(t.account_id)) if t is not None else None

    out = []
    for mk in db.scalars(select(m.ObligationMark).where(m.ObligationMark.auto.is_(True), m.ObligationMark.status == "paid",
                                                        m.ObligationMark.due_date >= today - timedelta(days=days))):
        tid = mk.transaction_id
        if mk.premium_payment_id:
            pp = db.get(m.PremiumPayment, mk.premium_payment_id)
            tid = pp.transaction_id if pp else None
        out.append({"source": mk.source, "source_id": mk.source_id, "due_date": mk.due_date.isoformat(),
                    "name": names.get((mk.source, mk.source_id), "Payment"), "amount": r2(mk.amount),
                    "paid_on": mk.paid_on.isoformat() if mk.paid_on else None, "confirmed": bool(mk.confirmed),
                    "from": src_of(db.get(m.Transaction, tid) if tid else None)})
    for p in db.scalars(select(m.LoanPayment).where(m.LoanPayment.notes.like(f"{LOAN_NOTE}%"), m.LoanPayment.status == "paid",
                                                    m.LoanPayment.payment_date >= today - timedelta(days=days))):
        out.append({"source": "loan", "source_id": p.loan_id, "due_date": p.due_date.isoformat(), "name": f"{loans.get(p.loan_id)} EMI",
                    "amount": r2(p.amount), "paid_on": p.payment_date.isoformat(), "confirmed": p.notes != LOAN_NOTE,
                    "from": src_of(db.get(m.Transaction, p.transaction_id) if p.transaction_id else None)})
    return sorted(out, key=lambda r: r["due_date"], reverse=True)


# ---------------------------------------------------------------------------
# Keep enough in the bank
# ---------------------------------------------------------------------------
def keep_ready(db: Session, today: date | None = None, days: int = 35, run_days: int = 7) -> list[dict]:
    """For each bank account: its next run of debits (all within a week of the first),
    what they add up to, and how much the account is short today."""
    today = today or date.today()
    accounts = {a.id: a for a in db.scalars(select(m.Account).where(m.Account.archived.is_(False)))}
    by: dict[int, list[dict]] = {}
    for it in obligations.generate(db, days=days, today=today, lookback=0, cards=False, people=False):
        if it["status"] != "paid" and it["pay_account_id"] in accounts and it["source"] in MODELS:
            by.setdefault(it["pay_account_id"], []).append(it)
    out = []
    for aid, items in by.items():
        first = date.fromisoformat(items[0]["due_date"])
        items = [i for i in items if date.fromisoformat(i["due_date"]) <= first + timedelta(days=run_days)]
        need, have = sum(i["amount"] for i in items), accounts[aid].current_balance or 0.0
        # Below zero a savings balance cannot be real, so it says nothing about what is short.
        unknown = have < 0
        out.append({"account_id": aid, "account": accounts[aid].name, "need": r2(need), "by": first.isoformat(),
                    "until": items[-1]["due_date"], "days_left": (first - today).days, "balance": r2(have),
                    "balance_as_of": accounts[aid].balance_as_of.isoformat() if accounts[aid].balance_as_of else None,
                    "balance_unknown": unknown, "short": 0.0 if unknown else r2(max(need - have, 0.0)),
                    "items": [{"name": i["description"], "amount": i["amount"], "due_date": i["due_date"], "autopay": i["autopay"]}
                              for i in items]})
    return sorted(out, key=lambda r: r["by"])


def balance_alerts(db: Session, today: date, before: int, run_days: int = 7) -> list[dict]:
    """Phone alerts: N days before the first debit, and the day before if it is still short.

    Debits close together are one run: once its first debit has gone, no new reminder."""
    from .push import _when, inr

    started: dict[int, str] = {}
    back = today - timedelta(days=run_days)
    for it in obligations.generate(db, days=run_days, today=back, lookback=0, include_paid=True, cards=False, people=False):
        if it["pay_account_id"] and it["source"] in MODELS and it["due_date"] <= today.isoformat():
            started.setdefault(it["pay_account_id"], it["due_date"])
    out = []
    for r in keep_ready(db, today, run_days=run_days):
        first = date.fromisoformat(r["by"])
        if r["days_left"] > max(before, 1) or not any(i["autopay"] for i in r["items"]):
            continue
        run = started.get(r["account_id"], r["by"])
        if date.fromisoformat(r["until"]) > date.fromisoformat(run) + timedelta(days=run_days):
            run = r["by"]
        short = r["short"] > 0
        if r["days_left"] <= 1 and short:
            stage, title = "short", f"Add {inr(r['short'])} to {r['account']} {'now' if r['days_left'] == 0 else 'today'}"
        elif r["days_left"] >= 1 and run == r["by"]:
            stage, title = "soon", f"Keep {inr(r['need'])} in {r['account']}"
        else:
            continue
        what = f"{len(r['items'])} payments start" if len(r["items"]) > 1 else f"{r['items'][0]['name']} goes out"
        have = ("Open Kosh and type this bank's real balance." if r["balance_unknown"] else
                f"You have {inr(r['balance'])}" + (f", {inr(r['short'])} short." if short else ", which is enough."))
        out.append({"key": f"balance:{stage}:{r['account_id']}:{run}", "kind": "balance", "title": title,
                    "body": f"{what} {_when(first, today)}. {have}", "url": "/obligations/"})
    return out
