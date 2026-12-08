"""Keep stored balances in step with the transactions entered in the app (v29.6).

Account balances and card outstanding are stored figures that the user types
in. Every page reads them through ``analytics.position``, so they must move
when money moves. This module applies a transaction's effect to them:

* income                    -> account balance up
* expense / investment /
  loan_payment              -> account balance down, or card outstanding up
                               when the row is charged to a card
* transfer                  -> source account down; destination account up,
                               or card outstanding down (a card bill payment)

Rules that keep it safe for data the user already has:

* Only rows marked ``ledger_tracked`` move balances. Rows created in the app
  after the upgrade are tracked; imported, restored and older rows are not,
  because the balances the user typed in already include them.
* A side is skipped when the row is dated before that account's
  ``balance_as_of`` (or the card's ``outstanding_as_of``): that balance already
  includes it.
* Reversed and pending rows, and rows deducted at source, move nothing.
* A card EMI recorded by "mark EMI paid" moves nothing on the card: the bank
  already billed it into the card outstanding.
* What was applied is written to ``ledger_json``; undo reverses exactly that,
  even if the account's as-of date changed since.
"""
from __future__ import annotations

import json

from sqlalchemy.orm import Session

from . import models as m

OUTFLOW_TYPES = {"expense", "investment", "loan_payment"}


def _effects(db: Session, t: m.Transaction) -> dict[str, float]:
    if t.status != "cleared" or t.deducted_at_source or not t.amount:
        return {}
    if t.funded_by_person_id:
        return {}  # someone else's money: none of the user's accounts moved
    if t.source == "loan_mark_paid" and t.card_id:
        return {}  # card EMI: already part of the card outstanding
    out: dict[str, float] = {}

    def acct(aid: int | None, delta: float):
        a = db.get(m.Account, aid) if aid else None
        if a is None or (a.balance_as_of and t.txn_date < a.balance_as_of):
            return
        out[f"a:{a.id}"] = out.get(f"a:{a.id}", 0.0) + delta

    def card(cid: int | None, delta: float):
        c = db.get(m.CreditCard, cid) if cid else None
        if c is None or (c.outstanding_as_of and t.txn_date < c.outstanding_as_of):
            return
        out[f"c:{c.id}"] = out.get(f"c:{c.id}", 0.0) + delta

    amt = float(t.amount)
    if t.txn_type == "income":
        acct(t.account_id, amt)
    elif t.txn_type in OUTFLOW_TYPES:
        if t.card_id and not t.account_id:
            card(t.card_id, amt)
        else:
            acct(t.account_id, -amt)
    elif t.txn_type == "transfer":
        acct(t.account_id, -amt)
        if t.to_account_id:
            acct(t.to_account_id, amt)
        elif t.card_id:
            card(t.card_id, -amt)
    return out


def _move(db: Session, effects: dict[str, float], sign: float) -> None:
    for key, delta in effects.items():
        kind, _, sid = key.partition(":")
        if kind == "a":
            a = db.get(m.Account, int(sid))
            if a is not None:
                a.current_balance = round((a.current_balance or 0.0) + sign * delta, 2)
        elif kind == "c":
            c = db.get(m.CreditCard, int(sid))
            if c is not None:
                # An overpayment leaves a negative outstanding: a credit on the card.
                c.outstanding = round((c.outstanding or 0.0) + sign * delta, 2)


def apply(db: Session, t: m.Transaction) -> None:
    """Apply a tracked transaction's effect (no-op for untracked rows)."""
    if not t.ledger_tracked or t.ledger_json:
        return
    eff = _effects(db, t)
    _move(db, eff, 1.0)
    t.ledger_json = json.dumps(eff) if eff else None


def unapply(db: Session, t: m.Transaction) -> None:
    """Reverse whatever was applied for this transaction."""
    if not t.ledger_json:
        return
    _move(db, json.loads(t.ledger_json), -1.0)
    t.ledger_json = None


def record(db: Session, t: m.Transaction) -> m.Transaction:
    """Add a new app-created transaction and apply its effect."""
    t.ledger_tracked = True
    db.add(t)
    db.flush()
    apply(db, t)
    return t


def reverse(db: Session, t: m.Transaction | None) -> None:
    """Mark a transaction reversed and undo its effect on balances."""
    if t is None:
        return
    unapply(db, t)
    t.status = "reversed"
