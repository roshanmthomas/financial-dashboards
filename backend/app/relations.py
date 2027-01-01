"""How records in every tab link to each other, and a check that the links hold (v29.26).

Three parts:

* ``RELATIONS``: the written map. Every foreign key and every "soft" link (a
  link kept as text, JSON or a source + id pair) is listed once, with what it
  means. A test fails if a new foreign key is added without an entry here.
* ``audit``: reads the data and lists duplicates, the same money counted in two
  tabs, links that are missing and links that are broken. It writes nothing.
* ``apply``: carries out the fixes the user ticked, all or nothing, after a
  safety backup. ``dry_run`` performs the same fixes, measures the figures that
  move and rolls everything back, so the preview can't differ from the result.

A finding is ``sure`` only when an identifier proves it (bank reference, policy
number, card digits, a link to a row that is gone). Everything else is a
suggestion the user has to tick.
"""
from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Callable

from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from . import analytics, ledger, obligations, sync
from . import models as m

# ---------------------------------------------------------------------------
# The map
# ---------------------------------------------------------------------------
TABS = {
    "accounts": "Accounts & Net Worth", "account_snapshots": "Accounts & Net Worth",
    "networth_snapshots": "Accounts & Net Worth", "categories": "Settings · Categories",
    "transactions": "Transactions & Cash Flow", "holdings": "Investments", "sips": "Investments",
    "allocation_targets": "Investment Allocation", "loans": "Loans & EMIs", "loan_payments": "Loans & EMIs",
    "people": "People & Settlements", "person_entries": "People & Settlements",
    "repayment_plans": "People & Settlements", "person_commitments": "People & Settlements",
    "netting_settlements": "People & Settlements", "recurring_deposits": "Post Office RDs",
    "card_groups": "Credit Cards", "credit_cards": "Credit Cards", "insurance_policies": "Insurance",
    "premium_payments": "Insurance", "goals": "Goals & Budgets", "budgets": "Goals & Budgets",
    "recurring_obligations": "Upcoming Obligations", "obligation_marks": "Upcoming Obligations",
    "category_rules": "Settings · Categories", "capital_gains": "Tax", "inbox_items": "Email Inbox",
}

# (table, column, target table, what the link means)
RELATIONS: list[tuple[str, str, str, str]] = [
    ("account_snapshots", "account_id", "accounts", "The account this month-end balance belongs to"),
    ("transactions", "account_id", "accounts", "The bank account or wallet the money left (or, for income, reached)"),
    ("transactions", "to_account_id", "accounts", "Transfers only: the account the money arrived in"),
    ("transactions", "card_id", "credit_cards", "The card charged, or for a bill payment the card that was paid"),
    ("transactions", "person_id", "people", "The person it was paid for, lent to or received from"),
    ("transactions", "funded_by_person_id", "people", "Someone else paid for this spend, so you owe them"),
    ("sips", "holding_id", "holdings", "The fund or ETF this SIP buys"),
    ("sips", "account_id", "accounts", "The bank account the SIP is debited from"),
    ("loans", "account_id", "accounts", "The bank account the EMI is debited from"),
    ("loans", "card_id", "credit_cards", "The card an EMI is billed to"),
    ("loans", "for_person_id", "people", "The person the loan was taken for, who repays you"),
    ("loan_payments", "loan_id", "loans", "The loan this EMI reduces"),
    ("loan_payments", "transaction_id", "transactions", "The money movement for this EMI"),
    ("person_entries", "person_id", "people", "Who owes or is owed"),
    ("person_entries", "loan_id", "loans", "Their repayment of one EMI of a loan taken for them"),
    ("person_entries", "account_id", "accounts", "The bank account the money moved through"),
    ("person_entries", "transaction_id", "transactions", "The bank side of this entry (a transfer, never spending)"),
    ("person_entries", "funded_txn_id", "transactions", "The spend this person paid for you"),
    ("repayment_plans", "person_id", "people", "Who the instalments are with"),
    ("person_commitments", "person_id", "people", "Who the monthly amount is with"),
    ("netting_settlements", "person_id", "people", "Whose month was settled"),
    ("recurring_deposits", "paid_via_person_id", "people", "The person who deposits it for you"),
    ("credit_cards", "group_id", "card_groups", "The bank whose single credit limit this card shares"),
    ("insurance_policies", "pay_card_id", "credit_cards", "The card the premium is charged to"),
    ("insurance_policies", "pay_account_id", "accounts", "The bank account the premium is debited from"),
    ("premium_payments", "policy_id", "insurance_policies", "The policy this premium paid"),
    ("premium_payments", "account_id", "accounts", "The bank account the premium was paid from"),
    ("premium_payments", "card_id", "credit_cards", "The card the premium was charged to"),
    ("premium_payments", "transaction_id", "transactions", "The expense recorded for this premium"),
    ("goals", "linked_account_id", "accounts", "The account holding this goal's savings"),
    ("recurring_obligations", "pay_card_id", "credit_cards", "The card this bill is charged to"),
    ("recurring_obligations", "pay_account_id", "accounts", "The bank account this bill is debited from"),
    ("obligation_marks", "transaction_id", "transactions", "The payment that settled this due date"),
    ("obligation_marks", "person_entry_id", "person_entries", "The repayment that settled this due date"),
    ("obligation_marks", "premium_payment_id", "premium_payments", "The premium that settled this due date"),
    ("inbox_items", "transaction_id", "transactions", "The transaction this email became or matched"),
]

# Links with no foreign key, so nothing but this module checks them.
SOFT_RELATIONS: list[tuple[str, str, str, str]] = [
    ("transactions", "category", "categories", "Matched by name and type"),
    ("budgets", "category", "categories", "Matched by name"),
    ("category_rules", "category", "categories", "Matched by name"),
    ("obligation_marks", "source + source_id", "the scheduled item",
     "The SIP, loan, policy, card, bill, repayment plan, RD or person the due date belongs to"),
    ("netting_settlements", "entry_ids", "person_entries", "The ledger rows a settled month wrote"),
    ("inbox_items", "account_last4", "accounts", "Matched by last 4 digits"),
    ("inbox_items", "card_last4", "credit_cards", "Matched by last 4 digits, including a card's other digits"),
]

MARK_SOURCES: dict[str, type] = {
    "sip": m.Sip, "loan": m.Loan, "insurance": m.InsurancePolicy, "card": m.CreditCard,
    "repayment": m.RepaymentPlan, "rd": m.RecurringDeposit, "netting": m.Person, "recurring": m.RecurringObligation,
}
MODELS = {mp.class_.__tablename__: mp.class_ for mp in m.Base.registry.mappers}


def relation_map(db: Session) -> list[dict]:
    """The written map with live counts: linked, left empty, and pointing at nothing."""
    ids = {t: set(db.scalars(select(MODELS[t].id))) for t in {r[2] for r in RELATIONS}}
    out = []
    for table, col, target, meaning in RELATIONS:
        vals = list(db.scalars(select(getattr(MODELS[table], col))))
        broken = sum(1 for v in vals if v is not None and v not in ids[target])
        empty = sum(1 for v in vals if v is None)
        out.append({"table": table, "column": col, "target": target, "meaning": meaning, "kind": "link",
                    "tab": TABS[table], "target_tab": TABS[target], "rows": len(vals), "empty": empty,
                    "broken": broken, "linked": len(vals) - empty - broken})
    for table, col, target, meaning in SOFT_RELATIONS:
        out.append({"table": table, "column": col, "target": target, "meaning": meaning, "kind": "by name",
                    "tab": TABS[table], "target_tab": TABS.get(target, "Several tabs"),
                    "rows": db.query(MODELS[table]).count(), "empty": None, "broken": None, "linked": None})
    return out


# ---------------------------------------------------------------------------
# Findings
# ---------------------------------------------------------------------------
@dataclass
class Finding:
    key: str
    group: str  # duplicate | double_count | missing_link | broken_link
    confidence: str  # sure | likely | check
    area: str
    title: str
    why: str
    effect: str
    records: list[dict] = field(default_factory=list)
    choices: list[dict] | None = None  # the user must pick one of these
    fix: Callable[[int | None], None] | None = None

    def out(self) -> dict:
        d = {k: getattr(self, k) for k in ("key", "group", "confidence", "area", "title", "why", "effect", "records",
                                           "choices")}
        return {**d, "fixable": self.fix is not None}


OUT = {"expense", "investment", "loan_payment"}
STOP = {"fund", "direct", "growth", "plan", "instalment", "payment", "bank", "card", "credit", "from", "premium", "paid",
        "insurance", "life", "loan", "limited", "india", "personal", "savings", "account", "transfer", "bill", "email"}


KIN = {"amma", "appa", "ammachi", "achan", "achachan", "mother", "father", "mom", "mum", "dad", "wife", "husband", "son",
       "daughter", "brother", "sister", "chechi", "chettan", "aunty", "aunt", "uncle", "grandmother", "grandfather", "jr", "sr"}
# Transactions Kosh writes itself; it chooses their category, so that is not the user's to tidy.
APP_WRITTEN = {"person_entry", "loan_mark_paid", "card_bill_paid", "obligation_mark", "premium_payment"}


def norm(s: str | None) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def words(s: str | None) -> set[str]:
    return {w for w in norm(s).split() if len(w) >= 3 and not w.isdigit()} - STOP


def money(x: float | None) -> str:
    """₹1,23,456 in Indian grouping."""
    s = f"{abs(x or 0):.2f}"
    whole, dec = s.split(".")
    head, tail = whole[:-3], whole[-3:]
    while len(head) > 2:
        tail = head[-2:] + "," + tail
        head = head[:-2]
    return ("-" if (x or 0) < 0 else "") + "₹" + (head + "," if head else "") + tail + ("" if dec == "00" else "." + dec)


class _Ctx:
    """Everything the checks read, loaded once."""

    def __init__(self, db: Session, today: date):
        self.db, self.today = db, today
        self.rows = {t: list(db.scalars(select(MODELS[t]).order_by(MODELS[t].id))) for t in TABS}
        self.by = {t: {r.id: r for r in rows} for t, rows in self.rows.items()}
        self.out: list[Finding] = []
        self.txns = [t for t in self.rows["transactions"] if t.status != "reversed"]
        # What each transaction is the money side of.
        self.links: dict[int, list[str]] = defaultdict(list)
        for mk in self.rows["obligation_marks"]:
            if mk.transaction_id:
                self.links[mk.transaction_id].append("due date marked paid")
        for p in self.rows["loan_payments"]:
            if p.transaction_id and p.status == "paid":
                self.links[p.transaction_id].append("loan EMI")
        for p in self.rows["premium_payments"]:
            if p.transaction_id:
                self.links[p.transaction_id].append("premium")
        for e in self.rows["person_entries"]:
            for tid in (e.transaction_id, e.funded_txn_id):
                if tid:
                    self.links[tid].append("People entry")
        self.inbox_of = {it.transaction_id: it for it in self.rows["inbox_items"]
                         if it.transaction_id and it.status == "booked"}

    def add(self, *a, **kw):
        self.out.append(Finding(*a, **kw))

    def name(self, table: str, rid: int | None) -> str | None:
        o = self.by[table].get(rid) if rid else None
        return None if o is None else getattr(o, "name", None) or getattr(o, "bank", None)

    def txn(self, t: m.Transaction, role: str = "") -> dict:
        where = self.name("accounts", t.account_id) or self.name("credit_cards", t.card_id)
        to = self.name("accounts", t.to_account_id) or (self.name("credit_cards", t.card_id) if t.txn_type == "transfer" else None)
        bits = [t.txn_type.replace("_", " "), where or "no account", f"to {to}" if to and to != where else None,
                t.category, {"gmail": "from email", "manual": "typed in", "statement-import": "from a statement",
                             "gmail-import": "first import"}.get(t.source, (t.source or "").replace("_", " "))]
        bits += self.links.get(t.id, [])
        return {"table": "transactions", "id": t.id, "role": role, "label": t.description, "amount": t.amount,
                "date": t.txn_date.isoformat(), "sub": " · ".join(b for b in bits if b)}

    def rec(self, table: str, o, role: str = "", sub: str | None = None, amount: float | None = None) -> dict:
        label = getattr(o, "name", None) or getattr(o, "bank", None) or getattr(o, "description", None) or f"#{o.id}"
        return {"table": table, "id": o.id, "role": role, "label": label, "amount": amount, "date": None,
                "sub": " · ".join(x for x in (TABS[table], sub) if x)}


# ---------------------------------------------------------------------------
# 1. The same payment recorded twice
# ---------------------------------------------------------------------------
def _undo_sides(db: Session, t: m.Transaction, eff: dict[str, float]) -> None:
    """Take these balance changes back.

    A balance the user has typed in since (a later as-of date) is already the
    true figure, so that side is left alone."""
    live = {}
    for key, delta in eff.items():
        kind, _, sid = key.partition(":")
        o = db.get(m.Account if kind == "a" else m.CreditCard, int(sid))
        asof = o and (o.balance_as_of if kind == "a" else o.outstanding_as_of)
        if o is not None and not (asof and asof > t.txn_date):
            live[key] = delta
    ledger._move(db, live, -1.0)


def _join_effects(db: Session, keep: m.Transaction, drop: m.Transaction) -> None:
    """One payment must have moved each balance once.

    A side both rows moved is taken back once. A side only the dropped row moved
    now belongs to the kept row, and the balance stays as it is."""
    k = json.loads(keep.ledger_json) if keep.ledger_json else {}
    d = json.loads(drop.ledger_json) if drop.ledger_json else {}
    _undo_sides(db, drop, {s: v for s, v in d.items() if s in k})
    k = {**d, **k}
    drop.ledger_json = None
    if k:
        keep.ledger_json, keep.ledger_tracked = json.dumps(k), True


def _repoint_txn(db: Session, old: int, new: int) -> None:
    for table, col, target, _ in RELATIONS:
        if target == "transactions":
            for r in db.scalars(select(MODELS[table]).where(getattr(MODELS[table], col) == old)):
                setattr(r, col, new)
                if isinstance(r, m.InboxItem):
                    b = json.loads(r.booking_json) if r.booking_json else {}
                    if b.get("txn") == old:  # this email's own row is the one going away
                        r.booking_json, r.status = None, "duplicate"
                        r.reason = "Same payment as one already in Kosh"


def merge_txn(db: Session, keep: m.Transaction, drop: m.Transaction) -> None:
    """Make two rows for one payment into one; every balance moves exactly once."""
    _join_effects(db, keep, drop)
    if not keep.account_id and not (keep.card_id and keep.txn_type != "transfer"):
        keep.account_id = drop.account_id
        if not drop.account_id and not keep.card_id:
            keep.card_id = drop.card_id
    for col in ("category", "payee", "payment_method", "reference", "person_id", "funded_by_person_id"):
        if getattr(keep, col) in (None, "") and getattr(drop, col) not in (None, ""):
            setattr(keep, col, getattr(drop, col))
    note = f"Merged with a second record: {drop.description} ({drop.txn_date.isoformat()}, {drop.source})"
    keep.notes = f"{keep.notes}\n{note}" if keep.notes else note
    _repoint_txn(db, drop.id, keep.id)
    db.flush()
    db.delete(drop)
    db.flush()


CARD_PAY_RE = re.compile(r"cred\b|cred club|credit card|card payment|cheq|billdesk|card bill|cc payment", re.I)


def _pair(c: _Ctx, a: m.Transaction, b: m.Transaction) -> tuple[int, str, str] | None:
    """(score, confidence, why) if a and b look like one payment, else None."""
    if abs(a.amount - b.amount) > 0.5 or c.links.get(a.id) and c.links.get(b.id):
        return None  # two settled due dates are two payments
    if a.scope != b.scope and "for_person" in (a.scope, b.scope) and a.person_id and b.person_id and a.person_id != b.person_id:
        return None
    days = abs((a.txn_date - b.txn_date).days)
    same_ref = bool(a.reference and b.reference and norm(a.reference) == norm(b.reference)
                    and re.search(r"\d{6,}", a.reference))
    bill = None
    if a.txn_type in OUT and b.txn_type in OUT or a.txn_type == b.txn_type:
        pass
    elif "transfer" in (a.txn_type, b.txn_type) and OUT & {a.txn_type, b.txn_type}:
        # The bank side of a card bill or of money given to a person, also booked as a spend.
        tr, sp = (a, b) if a.txn_type == "transfer" else (b, a)
        if sp.card_id or c.links.get(sp.id):
            return None
        if tr.card_id and CARD_PAY_RE.search(f"{sp.description} {sp.payee or ''} {sp.notes or ''}"):
            bill = "a card bill payment (not spending) and also as a spend"
        elif tr.person_id and words(c.name("people", tr.person_id)) & words(f"{sp.description} {sp.payee or ''}"):
            bill = "money that moved with a person and also as a spend"
        else:
            return None
    else:
        return None
    # Different known banks or cards: two payments.
    if a.account_id and b.account_id and a.account_id != b.account_id:
        return None
    if a.card_id and b.card_id and a.card_id != b.card_id:
        return None
    if not bill and a.txn_type != "transfer" and ((a.card_id and b.account_id) or (b.card_id and a.account_id)):
        return None
    if a.to_account_id and b.to_account_id and a.to_account_id != b.to_account_id:
        return None
    if a.txn_type == b.txn_type == "transfer" and bool(a.card_id) != bool(b.card_id):
        return None
    if same_ref and days <= 5:
        return 100 - days, "sure", "Both rows carry the same bank reference number."
    same_name = bool(words(a.description) & words(b.description)) or bool(
        words(f"{a.payee or ''}") & words(f"{b.description} {b.payee or ''}"))
    if a.source == b.source:
        if a.source == "gmail" or a.source == "gmail-import" or a.source == "statement-import":
            return None  # two emails or two statement lines are two payments unless the reference matches
        if days == 0 and norm(a.description) == norm(b.description):
            return 50, "check", "Same day, amount and description, entered twice. Two equal spends on one day are possible."
        return None
    if days > 4:
        return None
    if bill:
        return 80 - days, "likely", f"The same amount is recorded as {bill}, so it counts as spent when it wasn't."
    no_side = not (a.account_id or a.card_id) or not (b.account_id or b.card_id)
    linked = bool(c.links.get(a.id) or c.links.get(b.id))
    if same_name:
        return 70 - days, "likely", "Same amount and name within a few days, recorded from two different places."
    if linked and no_side:
        return 60 - days, "likely", ("One was marked paid without naming the bank; the other is the bank's own record of "
                                     "the same amount within a few days.")
    if days <= 1:
        return 40 - days, "check", "Same amount within a day, recorded from two different places, but the names differ."
    return None


def _keep_first(c: _Ctx, a: m.Transaction, b: m.Transaction) -> tuple[m.Transaction, m.Transaction]:
    """Which of two rows to keep: the one other tabs link to, then transfers (a
    bill payment is not spending), then the more complete one, then the older."""
    def rank(t):
        return (bool(c.links.get(t.id)), t.txn_type == "transfer", bool(t.category), bool(t.account_id or t.card_id), -t.id)
    return (a, b) if rank(a) >= rank(b) else (b, a)


def duplicate_txns(c: _Ctx) -> None:
    by_amt: dict[int, list[m.Transaction]] = defaultdict(list)
    for t in c.txns:
        by_amt[int(t.amount)].append(t)
    cands = []
    for amt, rows in by_amt.items():
        near = rows + by_amt.get(amt + 1, [])
        for i, a in enumerate(rows):
            for b in near[i + 1:]:
                if abs((a.txn_date - b.txn_date).days) <= 5:
                    r = _pair(c, a, b)
                    if r:
                        cands.append((-r[0], min(a.id, b.id), max(a.id, b.id), r[1], r[2], a, b))
    used: set[int] = set()
    # Best pairs first, each row in one pair only: three ₹5,000 SIPs and three
    # ₹5,000 debits are three pairs, never nine.
    for _, lo, hi, conf, why, a, b in sorted(cands, key=lambda x: x[:3]):
        if lo in used or hi in used:
            continue
        used |= {lo, hi}
        k, d = _keep_first(c, a, b)
        c.add(f"txn:{lo}:{hi}", "duplicate", conf, "Transactions", f"{k.description}: {money(k.amount)} recorded twice", why,
              "Keeps one row with the details of both. Balances move once.",
              [c.txn(k, "keep"), c.txn(d, "remove")],
              fix=lambda _, k=k.id, d=d.id: merge_txn(c.db, c.db.get(m.Transaction, k), c.db.get(m.Transaction, d)))
    # Money moved between the user's own accounts, booked as spent and earned.
    exp = [t for t in c.txns if t.txn_type == "expense" and t.account_id and t.id not in used and not c.links.get(t.id)]
    for inc in c.txns:
        if inc.txn_type != "income" or not inc.account_id or inc.id in used or inc.amount < 100:
            continue
        for e in exp:
            if e.id in used or e.account_id == inc.account_id or abs(e.amount - inc.amount) > 0.01 \
                    or abs((e.txn_date - inc.txn_date).days) > 1:
                continue
            same = bool(e.reference and norm(e.reference) == norm(inc.reference))
            used |= {e.id, inc.id}
            c.add(f"own:{e.id}:{inc.id}", "double_count", "sure" if same else "check", "Transactions",
                  f"{money(e.amount)} left {c.name('accounts', e.account_id)} and reached {c.name('accounts', inc.account_id)}",
                  "Booked as a spend and as income. " + ("The bank reference is the same." if same else
                                                       "It may be your own money moving between your accounts."),
                  "Becomes one transfer, so it is neither spent nor earned. Bank balances don't change.",
                  [c.txn(e, "keep"), c.txn(inc, "remove")], fix=lambda _, e=e.id, i=inc.id: _to_transfer(c.db, e, i))
            break


def _to_transfer(db: Session, eid: int, iid: int) -> None:
    e, i = db.get(m.Transaction, eid), db.get(m.Transaction, iid)
    _join_effects(db, e, i)
    e.txn_type, e.category, e.to_account_id = "transfer", "Account transfer", i.account_id
    _repoint_txn(db, iid, eid)
    db.flush()
    db.delete(i)
    db.flush()


def duplicate_entries(c: _Ctx) -> None:
    """One loan or repayment written twice in People."""
    netted = {x for s in c.rows["netting_settlements"] for x in json.loads(s.entry_ids or "[]")}
    rows = [e for e in c.rows["person_entries"] if e.id not in netted and e.kind != "offset"]
    used: set[int] = set()
    for i, a in enumerate(rows):
        for b in rows[i + 1:]:
            if {a.id, b.id} & used or (a.person_id, a.kind) != (b.person_id, b.kind) or abs(a.amount - b.amount) > 0.5:
                continue
            if abs((a.entry_date - b.entry_date).days) > 3 or (a.loan_id and b.loan_id and a.due_date != b.due_date):
                continue
            if a.transaction_id and b.transaction_id or a.funded_txn_id and b.funded_txn_id:
                continue  # each has its own bank movement or spend
            k, d = (a, b) if (bool(a.loan_id), bool(a.transaction_id), -a.id) >= (bool(b.loan_id), bool(b.transaction_id), -b.id) else (b, a)
            used |= {a.id, b.id}
            who = c.name("people", a.person_id)
            strong = bool(a.transaction_id) != bool(b.transaction_id) or bool(a.loan_id) != bool(b.loan_id)
            c.add(f"entry:{a.id}:{b.id}", "duplicate", "likely" if strong else "check", "People",
                  f"{who}: {money(a.amount)} {a.kind.replace('_', ' ')} written twice",
                  "Same person, kind and amount within 3 days" + (", and only one is tied to a bank movement or EMI." if strong else "."),
                  f"Keeps one entry, so {who}'s balance counts it once.",
                  [_entry(c, k, "keep"), _entry(c, d, "remove")], fix=lambda _, k=k.id, d=d.id: _merge_entry(c.db, k, d))
    for t in c.txns:
        if t.scope != "for_person" or not t.person_id:
            continue
        e = next((e for e in rows if e.id not in used and e.person_id == t.person_id and e.kind == "lent" and not e.transaction_id
                  and abs(e.amount - t.amount) <= 0.5 and abs((e.entry_date - t.txn_date).days) <= 3), None)
        if e is not None:
            used.add(e.id)
            who = c.name("people", t.person_id)
            c.add(f"lentspend:{t.id}:{e.id}", "double_count", "likely", "People",
                  f"{who}: {money(t.amount)} counted as owed twice",
                  "A spend you paid for them already adds to what they owe; a separate 'lent' entry adds it again.",
                  f"Removes the extra entry. {who} owes {money(t.amount)} less.", [c.txn(t, "keep"), _entry(c, e, "remove")],
                  fix=lambda _, e=e.id: _drop_entry(c.db, e))


def _entry(c: _Ctx, e: m.PersonEntry, role: str = "") -> dict:
    bits = [e.kind.replace("_", " "), c.name("people", e.person_id), c.name("accounts", e.account_id),
            "linked to a bank movement" if e.transaction_id else None, "linked to an EMI" if e.loan_id else None]
    return {"table": "person_entries", "id": e.id, "role": role, "label": e.description or e.kind.replace("_", " "),
            "amount": e.amount, "date": e.entry_date.isoformat(), "sub": " · ".join(b for b in bits if b)}


def _merge_entry(db: Session, kid: int, did: int) -> None:
    k, d = db.get(m.PersonEntry, kid), db.get(m.PersonEntry, did)
    for col in ("transaction_id", "account_id", "funded_txn_id", "loan_id", "due_date", "description", "notes"):
        if getattr(k, col) is None:
            setattr(k, col, getattr(d, col))
        if col in ("transaction_id", "funded_txn_id") and getattr(k, col) == getattr(d, col):
            setattr(d, col, None)
    _repoint_entry(db, did, kid)
    db.flush()
    db.delete(d)
    db.flush()


def _repoint_entry(db: Session, old: int, new: int | None) -> None:
    for mk in db.scalars(select(m.ObligationMark).where(m.ObligationMark.person_entry_id == old)):
        mk.person_entry_id = new
    for it in db.scalars(select(m.InboxItem).where(m.InboxItem.booking_json.is_not(None))):
        b = json.loads(it.booking_json)
        if b.get("via") == "person_entry" and b.get("entry") == old:
            it.booking_json = json.dumps({**b, "entry": new}) if new else None


def _drop_entry(db: Session, eid: int) -> None:
    e = db.get(m.PersonEntry, eid)
    _repoint_entry(db, eid, None)
    db.delete(e)
    db.flush()


# ---------------------------------------------------------------------------
# 2. The same thing added twice (two rows for one person, card, policy...)
# ---------------------------------------------------------------------------
def merge_master(db: Session, table: str, kid: int, did: int) -> None:
    """Move every link from one row to the other, then remove the empty one."""
    model = MODELS[table]
    k, d = db.get(model, kid), db.get(model, did)
    for rt, col, target, _ in RELATIONS:
        if target != table:
            continue
        rm = MODELS[rt]
        for r in db.scalars(select(rm).where(getattr(rm, col) == did)):
            clash = None
            if rt == "account_snapshots":
                clash = db.scalar(select(rm).where(rm.account_id == kid, rm.snapshot_date == r.snapshot_date))
            elif rt == "netting_settlements":
                if db.scalar(select(rm).where(rm.person_id == kid, rm.month == r.month)) is not None:
                    raise HTTPException(422, f"Both people have {r.month} settled. Undo one of them first.")
            if clash is not None:
                db.delete(r)
            else:
                setattr(r, col, kid)
    for src, sm in MARK_SOURCES.items():
        if sm is not model:
            continue
        for mk in db.scalars(select(m.ObligationMark).where(m.ObligationMark.source == src, m.ObligationMark.source_id == did)):
            twin = db.scalar(select(m.ObligationMark).where(
                m.ObligationMark.source == src, m.ObligationMark.source_id == kid, m.ObligationMark.due_date == mk.due_date))
            if twin is None:
                mk.source_id = kid
            else:
                db.delete(mk)
    if table in ("accounts", "credit_cards"):
        # Balance changes already applied to the removed row now belong to the kept one.
        p = "a" if table == "accounts" else "c"
        for t in db.scalars(select(m.Transaction).where(m.Transaction.ledger_json.is_not(None))):
            eff = json.loads(t.ledger_json)
            if f"{p}:{did}" in eff:
                eff[f"{p}:{kid}"] = eff.get(f"{p}:{kid}", 0.0) + eff.pop(f"{p}:{did}")
                t.ledger_json = json.dumps(eff)
    cols = {cn.name for cn in model.__table__.columns} - {"id", "created_at", "updated_at"}
    # The more recently dated figure wins; otherwise the kept row's own figure stays.
    for asof, figures in (("balance_as_of", ["current_balance"]), ("outstanding_as_of", ["outstanding", "statement_due"]),
                          ("price_as_of", ["units", "invested_amount", "current_price", "current_value_manual"]),
                          ("fund_value_as_of", ["ulip_fund_value"])):
        if asof in cols and getattr(d, asof) and (not getattr(k, asof) or getattr(d, asof) > getattr(k, asof)):
            for f in (*figures, asof):
                setattr(k, f, getattr(d, f))
    for col in cols:
        if getattr(k, col) in (None, "") and getattr(d, col) not in (None, ""):
            setattr(k, col, getattr(d, col))
    if "archived" in cols and not d.archived:
        k.archived = False
    db.flush()
    db.delete(d)
    db.flush()


def _last4s(card: m.CreditCard) -> set[str]:
    return {x for x in re.findall(r"\d{2,4}", f"{card.last4 or ''},{card.also_last4 or ''}")}


def duplicate_masters(c: _Ctx) -> None:
    def refs(table, rid):
        n = sum(1 for rt, col, tg, _ in RELATIONS if tg == table for r in c.rows[rt] if getattr(r, col) == rid)
        return n + sum(1 for mk in c.rows["obligation_marks"]
                       if MARK_SOURCES.get(mk.source) is MODELS[table] and mk.source_id == rid)

    def pairs(table, proof, guess, sub, area=None):
        rows = [r for r in c.rows[table] if getattr(r, "status", "active") != "closed"]
        gone: set[int] = set()
        cands = []
        for i, a in enumerate(rows):
            for b in rows[i + 1:]:
                conf, why = None, proof(a, b)
                if why:
                    conf = "sure"
                else:
                    conf, why = guess(a, b) or (None, None)
                if conf:
                    cands.append((CONF.index(conf), a.id, b.id, conf, why, a, b))
        for *_, conf, why, a, b in sorted(cands, key=lambda x: x[:3]):  # strongest match first
            if a.id in gone or b.id in gone:
                continue
            ra, rb = refs(table, a.id), refs(table, b.id)
            k, d = (a, b) if (not getattr(a, "archived", False), ra, -a.id) >= (not getattr(b, "archived", False), rb, -b.id) else (b, a)
            gone.add(d.id)
            n = rb if d is b else ra
            c.add(f"{table}:{a.id}:{b.id}", "duplicate", conf, area or TABS[table],
                  f"{c.name(table, k.id)} is in Kosh twice", why,
                  f"Joins them into one; {n} linked record{'' if n == 1 else 's'} move{'s' if n == 1 else ''} across.",
                  [c.rec(table, k, "keep", sub(k)), c.rec(table, d, "remove", sub(d))],
                  fix=lambda _, k=k.id, d=d.id: merge_master(c.db, table, k, d))

    same = lambda a, b: norm(a.name) == norm(b.name)  # noqa: E731
    bankish = lambda a, b: bool(words(f"{a.institution or ''} {a.name}") & words(f"{b.institution or ''} {b.name}"))  # noqa: E731
    pairs("accounts",
          lambda a, b: a.kind == b.kind and a.account_number_last4 and a.account_number_last4 == b.account_number_last4
          and bankish(a, b) and f"Same bank and account number ending {a.account_number_last4}.",
          lambda a, b: a.kind == b.kind and same(a, b) and not (a.account_number_last4 and b.account_number_last4)
          and ("likely", "Same name and type, and at most one has account digits."),
          lambda a: f"{a.institution or 'no bank named'} ••{a.account_number_last4 or '?'} · balance {money(a.current_balance)}")
    pairs("credit_cards",
          lambda a, b: a.last4 and len(a.last4) == 4 and a.last4 == b.last4 and a.group_id == b.group_id
          and f"Same bank and card number ending {a.last4}.",
          lambda a, b: a.group_id == b.group_id and same(a, b) and not (a.last4 and b.last4)
          and ("likely", "Same bank and name, and at most one has card digits."),
          lambda a: f"••{a.last4 or '?'} · outstanding {money(a.outstanding)}")
    bank = lambda g: words(g.bank) or set(norm(g.bank).split())  # noqa: E731
    pairs("card_groups", lambda a, b: None,
          lambda a, b: (bank(a) == bank(b)) and ("likely", "The same bank twice, so its one shared limit counts twice."),
          lambda g: f"limit {money(g.shared_limit)}")
    pairs("people", lambda a, b: None,
          lambda a, b: ("likely", "Same name.") if same(a, b) else
          ("check", "One name is contained in the other.") if words(a.name) and words(b.name)
          and not (set(norm(a.name).split()) ^ set(norm(b.name).split())) & KIN  # "Demo" and "Demo Amma" are two people
          and (set(norm(a.name).split()) < set(norm(b.name).split()) or set(norm(b.name).split()) < set(norm(a.name).split())) else None,
          lambda p: p.relationship_label or "")
    pairs("holdings", lambda a, b: a.folio and norm(a.folio) == norm(b.folio) and same(a, b) and "Same name and folio number.",
          lambda a, b: not (a.folio and b.folio and a.folio != b.folio) and norm(a.broker_or_amc) == norm(b.broker_or_amc)
          and a.asset_class == b.asset_class
          and (same(a, b) or a.symbol and norm(a.symbol) == norm(b.symbol))
          and ("likely", "Same investment at the same broker, so its value counts twice in net worth."),
          lambda h: f"{h.broker_or_amc or 'no broker'} · invested {money(h.invested_amount)}")
    pairs("sips", lambda a, b: None,
          lambda a, b: a.active and b.active and same(a, b) and abs(a.amount - b.amount) < 1
          and ("likely" if a.day_of_month == b.day_of_month else "check", "Same SIP name and amount, so it is due twice a month."),
          lambda s: f"{money(s.amount)} on day {s.day_of_month}")
    pairs("loans", lambda a, b: None,
          lambda a, b: a.for_person_id == b.for_person_id and same(a, b) and abs(a.emi_amount - b.emi_amount) < 1
          and ("likely", "Same name, EMI and person, so the debt counts twice."),
          lambda ln: f"EMI {money(ln.emi_amount)} · outstanding {money(ln.outstanding_principal)}")
    pairs("insurance_policies", lambda a, b: norm(a.policy_number) and norm(a.policy_number) == norm(b.policy_number)
          and f"Same policy number {a.policy_number}.",
          lambda a, b: not (a.policy_number and b.policy_number) and same(a, b) and ("likely", "Same policy name."),
          lambda p: f"{p.insurer or ''} {p.policy_number or 'no number'} · premium {money(p.premium_amount)}")
    pairs("recurring_deposits", lambda a, b: norm(a.account_number) and norm(a.account_number) == norm(b.account_number)
          and f"Same RD account {a.account_number}.",
          lambda a, b: same(a, b) and a.monthly_amount == b.monthly_amount and a.months_paid == b.months_paid
          and not (a.account_number and b.account_number) and ("check", "Same name, amount and months paid."),
          lambda r: f"{money(r.monthly_amount)} a month · {r.months_paid} paid")
    pairs("recurring_obligations", lambda a, b: None,
          lambda a, b: a.active and b.active and same(a, b) and abs(a.amount - b.amount) < 1 and a.frequency == b.frequency
          and ("likely", "Same bill and amount, so it is due twice."), lambda o: f"{money(o.amount)} {o.frequency}")
    pairs("goals", lambda a, b: None, lambda a, b: same(a, b) and ("likely", "Same goal name."),
          lambda g: f"target {money(g.target_amount)}")


# ---------------------------------------------------------------------------
# 3. One commitment counted in two tabs
# ---------------------------------------------------------------------------
def cross_tab(c: _Ctx) -> None:
    def stop(table, o, flag, value, key, conf, title, why, effect, other):
        def fix(_):
            setattr(c.db.get(MODELS[table], o.id), flag, value)
        c.add(key, "double_count", conf, TABS[table], title, why, effect, [other, c.rec(table, o, "stop")], fix=fix)

    close = obligations._amount_close
    for o in c.rows["recurring_obligations"]:
        if not o.active:
            continue
        hit = None
        for p in c.rows["insurance_policies"]:
            if p.status == "active" and p.next_due_date and close(o.amount, p.premium_amount) and (
                    words(o.name) & words(f"{p.name} {p.insurer}") or o.kind == p.policy_type or o.kind == "insurance"):
                hit = ("insurance_policies", p, p.premium_amount)
        for ln in c.rows["loans"]:
            if ln.status == "active" and ln.emi_amount and close(o.amount, ln.emi_amount) and words(o.name) & words(f"{ln.name} {ln.lender}"):
                hit = ("loans", ln, ln.emi_amount)
        for s in c.rows["sips"]:
            if s.active and close(o.amount, s.amount) and words(o.name) & words(s.name):
                hit = ("sips", s, s.amount)
        for r in c.rows["recurring_deposits"]:
            if r.status == "active" and close(o.amount, r.monthly_amount) and words(o.name) & words(r.name):
                hit = ("recurring_deposits", r, r.monthly_amount)
        if hit:
            t, row, amt = hit
            stop("recurring_obligations", o, "active", False, f"bill:{o.id}:{t}:{row.id}", "likely",
                 f"{o.name} is also in {TABS[t]}", f"{TABS[t]} already schedules this {money(amt)}, so it is due twice.",
                 "Stops the extra recurring bill. Past payments stay.", c.rec(t, row, "keep", money(amt)))
    for a in c.rows["accounts"]:
        if a.archived or not a.include_in_networth or a.kind != "recurring_deposit":
            continue
        r = next((r for r in c.rows["recurring_deposits"] if r.status == "active"
                  and words(f"{a.name} {a.institution}") & words(f"{r.name} {r.institution} post office")), None)
        if r is not None:
            stop("accounts", a, "include_in_networth", False, f"rdacct:{a.id}", "check", f"{a.name} may already be in Post Office RDs",
                 f"Its {money(a.current_balance)} and the RDs tab both add to net worth.",
                 "Leaves the account in Kosh but out of net worth.", c.rec("recurring_deposits", r, "keep"))
    for ln in c.rows["loans"]:
        if not ln.for_person_id or ln.status != "active":
            continue
        from .loan_schedule import friend_share

        share, who = friend_share(ln), c.name("people", ln.for_person_id)
        for pc in c.rows["person_commitments"]:
            if pc.active and not (pc.end_date and pc.end_date < c.today) and pc.person_id == ln.for_person_id \
                    and pc.direction == "they_owe" and close(pc.amount, share) and (
                    pc.category == "loan" or words(pc.name) & words(ln.name)):
                stop("person_commitments", pc, "active", False, f"commit:{pc.id}:{ln.id}", "likely",
                     f"{who}'s {ln.name} EMI is counted twice a month",
                     "The loan is linked to them, so its EMI is netted automatically; this monthly commitment adds it again.",
                     f"Stops the commitment of {money(pc.amount)}.", c.rec("loans", ln, "keep", f"EMI share {money(share)}"))
        for e in c.rows["person_entries"]:
            if e.person_id == ln.for_person_id and e.kind == "lent" and not e.loan_id and not e.transaction_id and (
                    abs(e.amount - ln.principal) <= 1 or words(e.description) & words(ln.name) and e.amount >= share * 2):
                c.add(f"loanlent:{e.id}:{ln.id}", "double_count", "check", "People", f"{who}: {ln.name} may be owed twice",
                      "A loan taken for them already counts as money they owe; this 'lent' entry looks like the same loan.",
                      f"Removes the entry. {who} owes {money(e.amount)} less.", [c.rec("loans", ln, "keep"), _entry(c, e, "remove")],
                      fix=lambda _, e=e.id: _drop_entry(c.db, e))
    for rp in c.rows["repayment_plans"]:
        want = "i_owe" if rp.direction == "pay" else "they_owe"
        pc = next((x for x in c.rows["person_commitments"] if rp.active and x.active and x.person_id == rp.person_id
                   and x.direction == want and close(x.amount, rp.instalment_amount)), None)
        if pc is not None:
            who = c.name("people", rp.person_id)
            stop("repayment_plans", rp, "active", False, f"plan:{rp.id}:{pc.id}", "check", f"{who}: {money(pc.amount)} a month is set up twice",
                 "A repayment plan and a monthly commitment have the same amount and direction.",
                 "Stops the repayment plan; the monthly commitment stays.", c.rec("person_commitments", pc, "keep", money(pc.amount)))


    # Post Office RDs paid through someone, entered as RDs and again as a monthly commitment.
    loose = [r for r in c.rows["recurring_deposits"] if r.status == "active" and not r.paid_via_person_id]
    for pc in c.rows["person_commitments"]:
        if loose and pc.active and pc.direction == "i_owe" and pc.category == "rd" and not (pc.end_date and pc.end_date < c.today) \
                and abs(pc.amount - sum(r.monthly_amount for r in loose)) < 1:
            who = c.name("people", pc.person_id)

            def tie(_, pid=pc.person_id, cid=pc.id, ids=[r.id for r in loose]):
                for i in ids:
                    c.db.get(m.RecurringDeposit, i).paid_via_person_id = pid
                c.db.get(m.PersonCommitment, cid).active = False
            c.add(f"rdvia:{pc.id}", "missing_link", "likely", TABS["recurring_deposits"],
                  f"Your {len(loose)} RDs aren't tied to {who}, who pays them in",
                  f"They add up to the {money(pc.amount)} a month you owe {who} under '{pc.name}', but nothing joins the two.",
                  f"Marks the RDs as paid through {who}, so they are netted from the RDs themselves, and stops the separate commitment.",
                  [c.rec("recurring_deposits", r, "link", money(r.monthly_amount)) for r in loose]
                  + [c.rec("person_commitments", pc, "stop", money(pc.amount))], fix=tie)
            break


# ---------------------------------------------------------------------------
# 3b. Money that left (or reached) a bank only on paper
# ---------------------------------------------------------------------------
def _unbank(db: Session, eid: int) -> None:
    """Keep the People entry, take away the bank movement it wrote."""
    e = db.get(m.PersonEntry, eid)
    tid, e.transaction_id, e.account_id = e.transaction_id, None, None
    db.flush()
    _drop_txn(db, tid)


OLD_BILL_CHOICES = [{"id": 1, "label": "Paid once, before I last typed the bank balance: put the money back"},
                    {"id": 2, "label": "Paid once, and the bank balance should still drop for it"}]


def _old_bill(db: Session, pick: int, mark_id: int, prior_id: int) -> None:
    """Move a payment from this month's bill to last month's, which it really paid."""
    mk, prior = db.get(m.ObligationMark, mark_id), db.get(m.ObligationMark, prior_id)
    t = db.get(m.Transaction, mk.transaction_id)
    if pick == 1:
        eff = json.loads(t.ledger_json or "{}")
        _undo_sides(db, t, {k: v for k, v in eff.items() if k.startswith("a:")})
        t.ledger_json = json.dumps({k: v for k, v in eff.items() if not k.startswith("a:")}) or None
    t.txn_date = prior.paid_on or prior.due_date
    prior.transaction_id, prior.amount, prior.statement_before = t.id, mk.amount, mk.statement_before
    db.delete(mk)


def _annuity(emi: float, rate: float | None, n: int) -> float:
    i = (rate or 0) / 1200
    return emi * n if not i else emi * (1 - (1 + i) ** -n) / i


def paper_money(c: _Ctx) -> None:
    from .loan_schedule import schedule

    db = c.db
    # A bill ticked paid with no amount leaves its statement figure on the card, so the next month offers it again.
    marks = [mk for mk in c.rows["obligation_marks"] if mk.source == "card" and mk.status == "paid"]
    for mk in marks:
        t = c.by["transactions"].get(mk.transaction_id)
        if t is None or not mk.statement_before or abs(mk.amount - mk.statement_before) > 1:
            continue
        prior = next((p for p in marks if p.source_id == mk.source_id and not p.transaction_id and not p.amount
                      and 20 <= (mk.due_date - p.due_date).days <= 45), None)
        if prior is None:
            continue
        card, bank = c.name("credit_cards", mk.source_id), c.name("accounts", t.account_id)
        c.add(f"oldbill:{mk.id}", "double_count", "likely", TABS["credit_cards"],
              f"{card}: the {mk.due_date.strftime('%b')} payment is {prior.due_date.strftime('%b')}'s bill again",
              f"The bill due {prior.due_date.strftime('%d %b')} was ticked paid without an amount, so its {money(mk.amount)} stayed on "
              f"the card and was offered again for {mk.due_date.strftime('%d %b')}.",
              f"Moves the payment to the {prior.due_date.strftime('%d %b')} bill and opens the {mk.due_date.strftime('%d %b')} bill again"
              + (f". Say whether {bank} should still drop by it." if bank else "."),
              [c.rec("credit_cards", c.by["credit_cards"][mk.source_id], "keep"), c.txn(t, "move")], choices=OLD_BILL_CHOICES,
              fix=lambda pick, a=mk.id, b=prior.id: _old_bill(db, pick, a, b))
    # An EMI ticked paid after typing an outstanding that already left it out.
    for ln in c.rows["loans"]:
        pays = sorted((p for p in c.rows["loan_payments"] if p.loan_id == ln.id and p.status == "paid" and p.due_date
                       and p.principal_component), key=lambda p: p.due_date)
        if not pays or not ln.emi_amount or not ln.interest_rate or ln.status == "closed" and not ln.outstanding_principal:
            continue
        left = sum(1 for d in schedule(ln, c.by["credit_cards"].get(ln.card_id)) if d > pays[-1].due_date)
        want, back = _annuity(ln.emi_amount, ln.interest_rate, left), pays[0].principal_component
        gap = abs(ln.outstanding_principal + back - want)
        if not left or want - ln.outstanding_principal < 0.6 * ln.emi_amount or gap > 0.25 * ln.emi_amount:
            continue

        def add_back(_, lid=ln.id, back=back):
            x = db.get(m.Loan, lid)
            x.outstanding_principal, x.status = round(x.outstanding_principal + back, 2), "active"
        c.add(f"loanlow:{ln.id}", "double_count", "likely" if gap < 0.05 * ln.emi_amount else "check", TABS["loans"],
              f"{ln.name}: one EMI came off the balance twice",
              f"{left} EMI{'' if left == 1 else 's'} of {money(ln.emi_amount)} {'is' if left == 1 else 'are'} left, which is about "
              f"{money(want)} of principal, but the loan shows {money(ln.outstanding_principal)}. The balance you first typed seems "
              f"to have already left out the EMI due {pays[0].due_date.strftime('%d %b')}.",
              f"Adds its principal back: outstanding becomes {money(ln.outstanding_principal + back)}"
              + (", and the loan is open again." if ln.status == "closed" else "."),
              [c.rec("loans", ln, "fix", f"{left} left")], fix=add_back)
    first: dict[int, int] = {}
    for e in sorted(c.rows["person_entries"], key=lambda e: (e.entry_date, e.id)):
        first.setdefault(e.person_id, e.id)
    for e in c.rows["person_entries"]:
        t, p = c.by["transactions"].get(e.transaction_id), c.by["people"].get(e.person_id)
        if t is None or p is None or t.source != "person_entry" or "a:" not in (t.ledger_json or ""):
            continue
        bank = c.name("accounts", e.account_id)
        if e.kind in ("lent", "borrowed") and first[p.id] == e.id and not e.description and not e.loan_id and p.created_at \
                and 0 <= (e.entry_date - p.created_at.date()).days <= 3:
            owes = f"{p.name} owes you" if e.kind == "lent" else f"you owe {p.name}"
            c.add(f"olddebt:{e.id}", "double_count", "check", "People",
                  f"{p.name}: was this {money(e.amount)} an older debt?",
                  f"It was entered when {p.name} was first added, and it also moved {bank} by the full amount that day.",
                  f"If the money changed hands earlier, this puts it back on {bank}. What {owes} stays the same. "
                  "If it did move that day, choose to ignore this.", [_entry(c, e, "keep"), c.txn(t, "remove")],
                  fix=lambda _, e=e.id: _unbank(db, e))
        if e.kind == "settlement_received" and e.loan_id and e.due_date:
            month = e.due_date.strftime("%Y-%m")
            for st in c.rows["netting_settlements"]:
                if st.person_id != p.id or st.month != month:
                    continue
                ids = set(json.loads(st.entry_ids or "[]"))
                names = [norm(x.name) for x in c.rows["person_commitments"] if x.person_id == p.id and x.category == "loan"]
                hit = next((x for x in c.rows["person_entries"] if x.id in ids and x.kind == "lent" and abs(x.amount - e.amount) < 1
                            and any(norm(x.description).startswith(n) for n in names)), None)
                if hit:
                    c.add(f"emicash:{e.id}", "double_count", "likely", "People",
                          f"{p.name}'s {e.due_date.strftime('%b')} EMI was netted and also received in {bank}",
                          f"The same {money(e.amount)} was set against what you owe {p.name} that month, so it did not also come in as cash.",
                          f"Takes {money(e.amount)} off {bank}. The EMI stays repaid.", [_entry(c, hit, "keep"), c.txn(t, "remove")],
                          fix=lambda _, e=e.id: _unbank(db, e))


# ---------------------------------------------------------------------------
# 4. Links that are missing or broken
# ---------------------------------------------------------------------------
def missing_links(c: _Ctx) -> None:
    db = c.db
    taken = {int(x) for f in c.out if f.key.startswith("txn:") for x in f.key.split(":")[1:]}
    # Payments Kosh recognises on screen but that are not tied together in the data.
    first = min((t.txn_date for t in c.txns), default=c.today)
    span = min(max((c.today - first).days + 7, 62), 400)
    for o in obligations.generate(db, days=10, today=c.today, lookback=span, include_paid=True):
        if not o.get("matched"):
            continue
        t, due = c.by["transactions"][o["matched_txn_id"]], date.fromisoformat(o["due_date"])
        if t.id in taken:
            continue
        src, sid = o["source"], o["source_id"]
        effect = {"loan": "Ties them together. Say whether the loan's outstanding already takes this EMI into account.",
                  "insurance": "Ties them together, adds the premium to the policy's history and moves its next due date on."}.get(
            src, "Ties them together. No amount changes.")
        what = MARK_SOURCES[src].__tablename__
        c.add(f"match:{src}:{sid}:{due}:{t.id}", "missing_link", "likely" if src != "loan" else "check", TABS[what],
              f"{o['description']} due {due.strftime('%d %b')} isn't tied to its payment",
              "Same type and amount around the due date, but nothing in the data joins them.", effect,
              [c.rec(what, c.by[what][sid], "link"), c.txn(t, "link")],
              choices=LOAN_CHOICES if src == "loan" else None,
              fix=lambda pick, src=src, sid=sid, due=due, tid=t.id: _tie(db, src, sid, due, tid, pick))
    holds = [h for h in c.rows["holdings"] if not h.archived]
    for s in c.rows["sips"]:
        if s.holding_id or not s.active:
            continue
        exact = [h for h in holds if norm(h.name) == norm(s.name) or h.symbol and norm(h.symbol) in norm(s.name).split()]
        near = exact or [h for h in holds if h.asset_class == s.asset_class and len(words(h.name) & words(s.name)) >= 2]
        if len(near) == 1:
            h = near[0]
            c.add(f"siphold:{s.id}", "missing_link", "likely", "Investments", f"{s.name} SIP isn't tied to what it buys",
                  "The names match one holding.", f"Links the SIP to {h.name}. No amount changes.",
                  [c.rec("sips", s, "link", money(s.amount)), c.rec("holdings", h, "link")],
                  fix=lambda _, s=s.id, h=h.id: setattr(db.get(m.Sip, s), "holding_id", h))
    banks = [{"id": a.id, "label": a.name} for a in c.rows["accounts"] if not a.archived and a.kind in ("savings", "current", "wallet")]
    for table, rows, what in (("sips", [s for s in c.rows["sips"] if s.active and not s.account_id], "SIP"),
                              ("loans", [x for x in c.rows["loans"] if x.status == "active" and not x.account_id and x.emi_amount
                                         and x.repayment_mode != "card_emi"], "loan EMI")):
        if rows and banks:
            ids = [r.id for r in rows]

            def set_bank(pick, table=table, ids=ids):
                for i in ids:
                    db.get(MODELS[table], i).account_id = pick
            c.add(f"bank:{table}:{'-'.join(map(str, ids))}", "missing_link", "check", TABS[table],
                  f"{len(rows)} {what}{'' if len(rows) == 1 else 's'} with no bank account",
                  "Without it, marking one paid can't lower a bank balance, and the bank's email may be booked as a second payment.",
                  "Pick the bank they are debited from. Change any single one later on its own tab.",
                  [c.rec(table, r, "link") for r in rows], choices=banks, fix=set_bank)
    # Emails about a card or account Kosh can't place.
    cards = [x for x in c.rows["credit_cards"] if not x.archived]
    open_items = [it for it in c.rows["inbox_items"] if it.status in ("review", "pending")]
    for l4, n in Counter(it.card_last4 for it in open_items if it.card_last4).items():
        if any(l4 in _last4s(x) for x in cards) or not cards:
            continue

        def alias(pick, l4=l4):
            card = db.get(m.CreditCard, pick)
            if not card.last4:
                card.last4 = l4
            else:
                card.also_last4 = ", ".join(filter(None, [card.also_last4, l4]))
        c.add(f"card4:{l4}", "missing_link", "check", "Credit Cards", f"Card ending {l4} isn't linked to a card in Kosh",
              f"{n} email{'' if n == 1 else 's'} about it can't be booked.",
              "Pick the card it belongs to (e.g. a second or replaced number on the same card). Its emails are then booked there.",
              [], choices=[{"id": x.id, "label": f"{x.name}{f' ••{x.last4}' if x.last4 else ''}"} for x in cards], fix=alias)
    for l4, n in Counter(it.account_last4 for it in open_items if it.account_last4).items():
        free = [a for a in c.rows["accounts"] if not a.archived and not a.account_number_last4 and a.kind in ("savings", "current", "wallet")]
        if free and not any(a.account_number_last4 == l4 for a in c.rows["accounts"]):
            c.add(f"acct4:{l4}", "missing_link", "check", "Accounts", f"Account ending {l4} isn't linked to an account in Kosh",
                  f"{n} email{'' if n == 1 else 's'} about it can't be booked.", "Saves these digits on the account you pick.", [],
                  choices=[{"id": a.id, "label": a.name} for a in free],
                  fix=lambda pick, l4=l4: setattr(db.get(m.Account, pick), "account_number_last4", l4))


LOAN_CHOICES = [{"id": 1, "label": "Outstanding already includes this EMI"},
                {"id": 2, "label": "Lower the outstanding by its principal part"}]


def _tie(db: Session, src: str, sid: int, due: date, tid: int, pick: int | None = None) -> None:
    t = db.get(m.Transaction, tid)
    if src == "loan":
        from .main import link_loan_row

        ln = db.get(m.Loan, sid)
        p = link_loan_row(db, ln, due, t)
        if pick == 1:
            ln.outstanding_principal = round(ln.outstanding_principal + p.principal_component, 2)
        return
    mk = sync._mark(db, src, sid, due)
    mk.status, mk.paid_on, mk.amount = "paid", t.txn_date, t.amount
    if src == "insurance":
        pol = db.get(m.InsurancePolicy, sid)
        pp = m.PremiumPayment(policy_id=sid, payment_date=t.txn_date, amount=t.amount, due_date=due,
                              account_id=t.account_id, card_id=t.card_id, transaction_id=tid)
        db.add(pp)
        db.flush()
        mk.premium_payment_id = pp.id
        step = analytics.FREQ_MONTHS.get(pol.premium_frequency)
        if step and pol.next_due_date == due:
            pol.next_due_date = analytics.add_months(due, step)
    else:
        mk.transaction_id = tid
    db.flush()


def broken_links(c: _Ctx) -> None:
    db = c.db
    for table, col, target, _ in RELATIONS:
        bad = [r for r in c.rows[table] if getattr(r, col) is not None and getattr(r, col) not in c.by[target]]
        if not bad:
            continue
        nullable = MODELS[table].__table__.columns[col].nullable
        ids = [r.id for r in bad]

        def clear(_, table=table, col=col, ids=ids, nullable=nullable):
            for i in ids:
                o = db.get(MODELS[table], i)
                if nullable:
                    setattr(o, col, None)
                else:
                    db.delete(o)
        c.add(f"fk:{table}:{col}:{'-'.join(map(str, ids))}", "broken_link", "sure", TABS[table],
              f"{len(bad)} {table.replace('_', ' ')} point to something deleted in {TABS[target]}",
              f"Their '{col}' names a record that no longer exists.",
              "Clears the dead link; the records stay." if nullable else "Removes these leftovers; they belong to nothing.",
              [c.rec(table, r, "unlink" if nullable else "remove") for r in bad[:20]], fix=clear)
    orphans = [mk for mk in c.rows["obligation_marks"] if mk.source in MARK_SOURCES
               and mk.source_id not in c.by[MARK_SOURCES[mk.source].__tablename__]]
    for src in sorted({mk.source for mk in orphans}):
        ids = [mk.id for mk in orphans if mk.source == src]
        c.add(f"marks:{src}:{'-'.join(map(str, ids))}", "broken_link", "sure", "Upcoming Obligations",
              f"{len(ids)} paid tick{'' if len(ids) == 1 else 's'} left behind by a deleted {src.replace('_', ' ')}",
              "A new record can be given the same number and would then look already paid.",
              "Removes the ticks. Recorded payments stay.", [],
              fix=lambda _, ids=ids: [db.delete(db.get(m.ObligationMark, i)) for i in ids])
    # The bank half of a People entry whose entry is gone.
    linked = {e.transaction_id for e in c.rows["person_entries"] if e.transaction_id}
    for t in c.txns:
        if t.source == "person_entry" and t.id not in linked:
            c.add(f"orphan:{t.id}", "broken_link", "likely", "Transactions", f"{t.description}: its People entry is gone",
                  "This bank movement was written by a People entry that was deleted.",
                  "Removes the movement and puts the bank balance back.", [c.txn(t, "remove")],
                  fix=lambda _, t=t.id: _drop_txn(db, t))
    for e in c.rows["person_entries"]:
        if e.account_id and not e.transaction_id and e.kind != "offset":
            c.add(f"half:{e.id}", "broken_link", "check", "People",
                  f"{c.name('people', e.person_id)}: {money(e.amount)} names a bank but never moved its balance",
                  "The bank movement for this entry is missing.",
                  f"Records the movement on {c.name('accounts', e.account_id)} (skipped if the balance was typed in later).",
                  [_entry(c, e, "link")], fix=lambda _, e=e.id: sync.link_person_entry(db, db.get(m.PersonEntry, e)))
    # Categories are linked by name: spelling must match the list exactly.
    known = defaultdict(dict)
    for x in c.rows["categories"]:
        known[x.kind][norm(x.name)] = x.name
    use: dict[tuple, list] = defaultdict(list)
    for t in c.txns:
        if t.category and (t.source not in APP_WRITTEN or norm(t.category) in known[t.txn_type]):
            use[("transactions", t.txn_type, t.category)].append(t.id)
    for b in c.rows["budgets"]:
        use[("budgets", "expense", b.category)].append(b.id)
    for r in c.rows["category_rules"]:
        use[("category_rules", r.txn_type, r.category)].append(r.id)
    for (table, kind, cat), ids in sorted(use.items()):
        right = known[kind].get(norm(cat))
        if right == cat:
            continue
        if table == "budgets" and any(b.category == right for b in c.rows["budgets"]):
            continue  # two budgets for one category: the user decides which amount stands
        n = len(ids)
        if right:
            def rename(_, table=table, ids=ids, right=right):
                for i in ids:
                    db.get(MODELS[table], i).category = right
            c.add(f"cat:{table}:{kind}:{cat}", "broken_link", "sure", "Categories", f"'{cat}' is the same category as '{right}'",
                  f"{n} {table.replace('_', ' ')} spell it differently, so they total separately.", f"Renames them to '{right}'.", [],
                  fix=rename)
        else:
            c.add(f"catnew:{kind}:{norm(cat)}:{table}", "missing_link", "likely", "Categories", f"'{cat}' isn't in your category list",
                  f"{n} {table.replace('_', ' ')} use it, but it can't be picked or budgeted.", f"Adds '{cat}' to {kind.replace('_', ' ')} categories.",
                  [], fix=lambda _, kind=kind, cat=cat: _add_category(db, kind, cat))


def _add_category(db: Session, kind: str, cat: str) -> None:
    if db.scalar(select(m.Category).where(m.Category.kind == kind, m.Category.name == cat)) is None:
        db.add(m.Category(name=cat, kind=kind))


def _drop_txn(db: Session, tid: int) -> None:
    t = db.get(m.Transaction, tid)
    _undo_sides(db, t, json.loads(t.ledger_json) if t.ledger_json else {})
    db.delete(t)


# ---------------------------------------------------------------------------
# Running it
# ---------------------------------------------------------------------------
IGNORED_KEY = "relations_ignored"
GROUPS = ["duplicate", "double_count", "broken_link", "missing_link"]
CONF = ["sure", "likely", "check"]


def _ignored(db: Session) -> list[str]:
    row = db.get(m.Setting, IGNORED_KEY)
    return json.loads(row.value) if row else []


def findings(db: Session, today: date | None = None) -> list[Finding]:
    c = _Ctx(db, today or date.today())
    duplicate_txns(c)
    duplicate_entries(c)
    duplicate_masters(c)
    cross_tab(c)
    paper_money(c)
    broken_links(c)
    missing_links(c)
    hide = set(_ignored(db))
    return sorted((f for f in c.out if f.key not in hide),
                  key=lambda f: (GROUPS.index(f.group), CONF.index(f.confidence), f.area, f.key))


def audit(db: Session, today: date | None = None) -> dict:
    fs = findings(db, today)
    return {"findings": [f.out() for f in fs], "counts": {g: sum(1 for f in fs if f.group == g) for g in GROUPS},
            "ignored": len(_ignored(db)), "map": relation_map(db),
            "integrity": db.execute(text("PRAGMA integrity_check")).scalar()}


def ignore(db: Session, key: str | None) -> None:
    """Remember "these are different"; with no key, forget every earlier answer."""
    keys = _ignored(db)
    keys = sorted({*keys, key}) if key else []
    row = db.get(m.Setting, IGNORED_KEY)
    if row is None:
        db.add(m.Setting(key=IGNORED_KEY, value=json.dumps(keys)))
    else:
        row.value = json.dumps(keys)


def _figures(db: Session, today: date) -> dict[str, float]:
    from .money import monthly_expense

    pos = analytics.position(db)
    out = {"Net worth": pos["net_worth"], "Loans outstanding": pos["loan_outstanding"], "Cards outstanding": pos["card_outstanding"],
           "People owe you": pos["receivables"], "You owe people": pos["payables"]}
    for a in db.scalars(select(m.Account).where(m.Account.archived.is_(False))):
        out[f"{a.name} balance"] = analytics.r2(a.current_balance)
    for back in range(3):
        d = analytics.add_months(analytics.month_start(today), -back)
        out[f"{d.strftime('%b %Y')} expense"] = monthly_expense(db, analytics.month_key(d), today)["total"]
    return out


def apply(db: Session, picks: list[dict], dry_run: bool, today: date | None = None) -> dict:
    """Carry out the ticked fixes together. ``picks``: [{key, choice?}]."""
    from . import data_io, inbox

    today = today or date.today()
    if not picks:
        raise HTTPException(422, "Tick at least one fix")
    db.rollback()
    before = _figures(db, today)
    backup = None if dry_run else data_io.make_backup("pre-relations").name
    done, skipped = [], []
    try:
        for p in picks:
            # Look again each time: an earlier fix can settle or change a later one.
            f = next((x for x in findings(db, today) if x.key == p.get("key")), None)
            if f is None or f.fix is None:
                skipped.append({"key": p.get("key"), "reason": "Already settled by another fix, or no longer there"})
                continue
            pick = p.get("choice")
            if f.choices is not None and pick not in {x["id"] for x in f.choices}:
                raise HTTPException(422, f"Pick an option for: {f.title}")
            f.fix(pick)
            db.flush()
            db.expire_all()
            done.append({"key": f.key, "title": f.title})
        bad = db.execute(text("PRAGMA foreign_key_check")).fetchall()
        known_bad = [f for f in findings(db, today) if f.key.startswith("fk:")]
        if bad and not known_bad:
            raise HTTPException(500, "The fix would leave a broken link, so nothing was changed")
        after = _figures(db, today)
        moved = [{"label": k, "before": before.get(k), "after": after.get(k)} for k in {**before, **after}
                 if abs((before.get(k) or 0) - (after.get(k) or 0)) > 0.005]
        if dry_run:
            db.rollback()
        else:
            db.add(m.ImportHistory(action="data_fix", status="success", safety_backup=backup,
                                   summary_json=json.dumps({"fixed": [d["title"] for d in done], "figures": moved})))
            db.commit()
            if any(d["key"].startswith(("card4:", "acct4:")) for d in done):
                inbox.process(db)  # the emails that were waiting for this link
    except Exception:
        db.rollback()
        raise
    return {"dry_run": dry_run, "fixed": done, "skipped": skipped, "figures": moved, "safety_backup": backup}
