"""Card and bank statement CSV import with automatic categories (v29.9).

The user pastes or uploads the CSV their bank gives. Columns are found by name
(date, description/narration, amount or debit/credit, Dr/Cr). Imported rows are
not ledger-tracked: the statement balance the user typed already includes them.
"""
from __future__ import annotations

import csv
import io
import re
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m

# Built-in merchant keywords; the user's own rules (category_rules) win.
BUILTIN_RULES: list[tuple[str, str, str]] = [
    (r"swiggy|zomato|eatsure|domino|mcdonald|kfc|starbucks|cafe|restaurant|dineout", "Dining", "expense"),
    (r"bigbasket|blinkit|zepto|instamart|dmart|jiomart|grocer|supermarket|more retail|reliance fresh", "Groceries", "expense"),
    (r"uber|ola|rapido|metro|irctc|redbus|fastag|parking|namma yatri", "Transport", "expense"),
    (r"petrol|fuel|hpcl|iocl|bpcl|indian oil|bharat petroleum|shell", "Fuel", "expense"),
    (r"amazon|flipkart|myntra|ajio|meesho|nykaa|croma|reliance digital|tata cliq|decathlon", "Shopping", "expense"),
    (r"netflix|spotify|prime video|hotstar|jiocinema|youtube|apple\.com|google play|sonyliv|zee5|chatgpt|openai|"
     r"claude|anthropic|microsoft 365|icloud", "Subscriptions", "expense"),
    (r"airtel|jio|vodafone|\bvi\b|bsnl|act fibernet|electricity|kseb|bescom|tneb|msedcl|water bill|gas bill|"
     r"indane|bharat gas|broadband|recharge", "Utilities", "expense"),
    (r"apollo|pharm|1mg|netmeds|medplus|hospital|clinic|diagnostic|lab", "Health", "expense"),
    (r"makemytrip|goibibo|indigo|air india|vistara|akasa|cleartrip|oyo|booking\.com|agoda|airbnb", "Travel", "expense"),
    (r"bookmyshow|pvr|inox|district", "Entertainment", "expense"),
    (r"finance charge|late fee|late payment|interest charge|annual fee|joining fee|gst on|overlimit|penal", "Bank charges & interest", "expense"),
    (r"rent\b|house rent|nobroker", "Rent", "expense"),
    (r"salary|sal cr|payroll", "Salary", "income"),
    (r"interest (credit|paid)|int\.? ?pd|sb int", "Interest", "income"),
    (r"cashback|reward", "Refund", "income"),
    (r"refund|reversal", "Refund", "income"),
]
CARD_PAYMENT_RE = re.compile(r"payment received|thank you|bbps|autopay|cred club|credit card (bill|payment)|"
                             r"card payment|neft.*card|cc payment", re.I)
DATE_FORMATS = ["%d/%m/%Y", "%d-%m-%Y", "%d/%m/%y", "%d-%m-%y", "%Y-%m-%d", "%d %b %Y", "%d-%b-%Y", "%d %b %y",
                "%d-%b-%y", "%d %B %Y", "%b %d, %Y", "%d.%m.%Y"]


def categorise(db: Session, text: str, txn_type: str | None = None) -> tuple[str | None, str | None]:
    """(category, txn_type) for a description, or (None, None)."""
    low = (text or "").lower()
    for r in db.scalars(select(m.CategoryRule).where(m.CategoryRule.active.is_(True))):
        if r.pattern.lower() in low and (txn_type is None or r.txn_type == txn_type):
            return r.category, r.txn_type
    for pat, cat, typ in BUILTIN_RULES:
        if (txn_type is None or typ == txn_type) and re.search(pat, low):
            return cat, typ
    return None, None


def _date(s: str) -> date | None:
    s = (s or "").strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}[ T]", s):
        s = s[:10]
    for f in DATE_FORMATS:
        try:
            return datetime.strptime(s, f).date()
        except ValueError:
            continue
    return None


def _amount(s: str) -> float | None:
    s = (s or "").strip().replace(",", "").replace("₹", "").replace("INR", "").replace("Rs.", "").strip()
    if not s or s in {"-", "--"}:
        return None
    neg = s.startswith("(") and s.endswith(")")
    s = s.strip("()")
    drcr = None
    mt = re.search(r"\s*(cr|dr)\.?$", s, re.I)
    if mt:
        drcr = mt.group(1).lower()
        s = s[: mt.start()].strip()
    try:
        v = float(s)
    except ValueError:
        return None
    if neg:
        v = -v
    if drcr == "cr":
        v = -abs(v)  # marked as a credit
    return v


def _find(headers: list[str], *names: str) -> int | None:
    low = [h.strip().lower() for h in headers]
    for n in names:
        for i, h in enumerate(low):
            if h == n:
                return i
    for n in names:
        for i, h in enumerate(low):
            if n in h:
                return i
    return None


def parse(text: str) -> tuple[list[dict], list[str]]:
    """Rows {date, description, amount (+ = money out / spend), } and warnings."""
    lines = [ln for ln in text.splitlines() if ln.strip()]
    # Banks put a preamble above the table: start at the first line that has a date column header.
    start = next((i for i, ln in enumerate(lines) if re.search(r"\bdate\b", ln, re.I)), 0)
    body = "\n".join(lines[start:])
    try:
        dialect = csv.Sniffer().sniff(body[:2000], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = list(csv.reader(io.StringIO(body), dialect))
    if not rows:
        return [], ["The file is empty"]
    head = rows[0]
    di = _find(head, "transaction date", "txn date", "date", "value date")
    de = _find(head, "description", "narration", "transaction details", "details", "particulars", "merchant", "remarks")
    am = _find(head, "amount (inr)", "amount", "amt")
    dr = _find(head, "debit", "withdrawal", "dr")
    cr = _find(head, "credit", "deposit", "cr")
    ty = _find(head, "type", "dr/cr", "cr/dr", "debit/credit")
    warnings = []
    if di is None or de is None or (am is None and dr is None):
        return [], ["Could not find the date, description and amount columns. Columns seen: " + ", ".join(head)]
    out = []
    for r in rows[1:]:
        if len(r) <= max(x for x in (di, de, am, dr, cr, ty) if x is not None):
            continue
        d = _date(r[di])
        if d is None:
            continue
        if dr is not None and (am is None or dr != am):
            debit = _amount(r[dr]) if dr is not None else None
            credit = _amount(r[cr]) if cr is not None else None
            if debit:
                amt = abs(debit)
            elif credit:
                amt = -abs(credit)
            else:
                continue
        else:
            amt = _amount(r[am])
            if amt is None:
                continue
            if ty is not None and r[ty].strip().lower().startswith("cr"):
                amt = -abs(amt)
        if amt == 0:
            continue
        out.append({"date": d, "description": re.sub(r"\s+", " ", r[de]).strip()[:240], "amount": amt})
    if not out:
        warnings.append("No rows with a date and an amount were found")
    return out, warnings


def import_statement(db: Session, text: str, card_id: int | None, account_id: int | None, dry_run: bool) -> dict:
    rows, warnings = parse(text)
    added, skipped = [], []
    used: set[int] = set()
    for r in rows:
        spend = r["amount"] > 0
        amt = round(abs(r["amount"]), 2)
        desc = r["description"]
        if CARD_PAYMENT_RE.search(desc):
            skipped.append({**_out(r), "reason": "Card bill payment: record it with Pay bill so it stays a transfer"})
            continue
        # v29.26: an email or a typed row can be a day or two off the statement's posting
        # date; each recorded row accounts for one statement line.
        side = (m.Transaction.card_id == card_id) if card_id else (
            (m.Transaction.account_id == account_id) | (m.Transaction.to_account_id == account_id))
        near = [t for t in db.scalars(select(m.Transaction).where(
            m.Transaction.txn_date >= r["date"] - timedelta(days=2), m.Transaction.txn_date <= r["date"] + timedelta(days=2),
            m.Transaction.amount == amt, m.Transaction.status != "reversed", side))
            if t.id not in used and (t.source != "statement-import" or t.txn_date == r["date"])
            and _leaves(t, card_id, account_id) == spend]
        dup = min(near, key=lambda t: (abs((t.txn_date - r["date"]).days), t.id), default=None)
        if dup is not None:
            used.add(dup.id)
            skipped.append({**_out(r), "reason": "Already in Kosh"})
            continue
        if spend:
            from . import autopay

            kw = {"card_id": card_id, "account_id": account_id, "text": desc}
            hit = autopay.find(db, r["date"], amt, **kw)
            if hit is not None and hit[0].id not in used:
                used.add(hit[0].id)
                if not dry_run:
                    autopay.join(db, r["date"], amt, **kw)
                skipped.append({**_out(r), "reason": f"Already in Kosh: autopay of {hit[0].description}"})
                continue
        cat, typ = categorise(db, desc, "expense" if spend else "income")
        txn_type = "expense" if spend else "income"
        if not spend and card_id and not cat:
            cat = "Refund"
        t = m.Transaction(txn_date=r["date"], description=desc, amount=amt, txn_type=txn_type, category=cat,
                          card_id=card_id if card_id else None,
                          account_id=None if card_id else account_id,
                          payment_method="card" if card_id else None,
                          source="statement-import", ledger_tracked=False, status="cleared")
        if card_id and not spend:
            # A refund or cashback on a card: income, kept on the card only for reference.
            t.notes = "Credit on the card statement"
        added.append({**_out(r), "category": cat, "txn_type": txn_type})
        if not dry_run:
            db.add(t)
    if not dry_run:
        db.commit()
    return {"dry_run": dry_run, "found": len(rows), "added": len(added), "skipped": len(skipped),
            "uncategorised": sum(1 for a in added if not a["category"]), "rows": added[:300],
            "skipped_rows": skipped[:100], "warnings": warnings}


def _leaves(t: m.Transaction, card_id: int | None, account_id: int | None) -> bool:
    """Is this row money out of the account (or a charge on the card)?"""
    if t.txn_type == "income":
        return False
    if t.txn_type == "transfer":
        return bool(account_id and t.account_id == account_id)
    return True


def _out(r: dict) -> dict:
    return {"date": r["date"].isoformat(), "description": r["description"], "amount": round(r["amount"], 2)}
