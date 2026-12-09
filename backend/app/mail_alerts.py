"""Read bank, card and investment alert emails into plain transaction facts (v29.19).

Each parser handles one sender's format, as seen in the user's own mailbox in
Dec 2026. A parser only reports what the email says: amount, date, the last
four digits of the account or card, who was paid or who paid, a reference. It
never guesses a missing amount. Emails that look like a transaction but that no
parser understands come back as kind ``unparsed`` so they land in the review
list instead of being dropped or booked.

Kinds:
  account_debit   money left a bank account (UPI, NEFT, ACH...)
  account_credit  money came into a bank account
  card_spend      a credit card was used
  card_payment    a credit card bill payment reached the card
  sip_allotment   a SIP instalment was invested (Groww)
  atm_withdrawal  cash taken out at an ATM
  unparsed        looks like a transaction, details not readable
"""
from __future__ import annotations

import html
import re
from datetime import date, datetime

AMT = r"([\d,]+(?:\.\d+)?)"
MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec"
DATE_FORMATS = ["%d-%m-%y", "%d-%m-%Y", "%d-%b-%Y", "%d-%b-%y", "%b %d, %Y", "%b %d,%Y", "%d %b, %Y", "%d %b %Y",
                "%d/%m/%Y", "%d/%m/%y", "%Y-%m-%d"]
TXN_WORDS = re.compile(r"\b(debited|credited|spent|has been used|withdrawal|payment of|received payment|"
                       r"payment was successful|amount paid)\b", re.I)


def amount(s: str | None) -> float | None:
    if not s:
        return None
    try:
        v = float(s.replace(",", ""))
    except ValueError:
        return None
    return round(v, 2) if v > 0 else None


def parse_date(s: str | None) -> date | None:
    s = re.sub(r"\s+", " ", (s or "").strip()).title()
    for f in DATE_FORMATS:
        try:
            return datetime.strptime(s, f).date()
        except ValueError:
            continue
    return None


def clean(text: str) -> str:
    """Email body (plain or HTML) as one line of words."""
    t = text or ""
    if "<" in t and ">" in t:
        t = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", t)
        t = re.sub(r"(?s)<[^>]+>", " ", t)
    t = html.unescape(t)
    t = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", t)  # markdown links
    t = re.sub(r"https?://\S+", " ", t)
    t = t.replace("|", " ").replace("*", " ").replace(" ", " ").replace("’", "'")
    return re.sub(r"\s+", " ", t).strip()


def _a(kind: str, amt, d, **kw) -> dict | None:
    a = amount(amt) if isinstance(amt, str) else amt
    if not a:
        return None
    out = {"kind": kind, "amount": a, "date": d, "account_last4": None, "card_last4": None,
           "counterparty": None, "ref": None, "info": None, "p2p": None}
    out.update({k: (v.strip() if isinstance(v, str) else v) for k, v in kw.items()})
    return out


# ---------------------------------------------------------------------------
# HDFC Bank InstaAlerts (alerts@hdfcbank.bank.in / hdfcbank.net)
# ---------------------------------------------------------------------------
def hdfc(t: str, subject: str) -> dict | None:
    mt = re.search(r"Rs\.? ?" + AMT + r" is debited from your account ending (\d{4}) towards VPA (\S+) \(([^)]*)\) "
                   r"on (\d\d-\d\d-\d\d)\.?(?: UPI transaction reference no\.?:? ?(\d+))?", t, re.I)
    if mt:
        return _a("account_debit", mt.group(1), parse_date(mt.group(5)), account_last4=mt.group(2),
                  counterparty=mt.group(4) or mt.group(3), info=f"UPI to {mt.group(3)}", ref=mt.group(6))
    mt = re.search(r"Rs\.? ?" + AMT + r" has been successfully credited to your HDFC Bank account ending in (\d{4})\.? "
                   r"Transaction Details: a\. Date: (\d\d-\d\d-\d\d) b\. Sender: (.+?) \(VPA: ([^)]*)\)"
                   r"(?: c\. UPI Reference No\.?:? ?(\d+))?", t, re.I)
    if mt:
        return _a("account_credit", mt.group(1), parse_date(mt.group(3)), account_last4=mt.group(2),
                  counterparty=mt.group(4), info=f"UPI from {mt.group(5)}", ref=mt.group(6))
    mt = re.search(r"Amount received: INR " + AMT + r" Account: XX(\d{4}) Date: (\d\d-[A-Za-z]{3}-\d{4}) "
                   r"Reference Details: (.+?)(?: Need| Thank| Warm| Regards| For more|$)", t, re.I)
    if mt:
        ref = mt.group(4).strip()
        return _a("account_credit", mt.group(1), parse_date(mt.group(3)), account_last4=mt.group(2),
                  info=ref[:160], counterparty=None)
    mt = re.search(r"Rs\.? ?" + AMT + r" has been debited from your HDFC Bank Credit Card ending (\d{4}) towards (.+?) "
                   r"on (\d\d [A-Za-z]{3},? \d{4})", t, re.I)
    if mt:
        return _a("card_spend", mt.group(1), parse_date(mt.group(4)), card_last4=mt.group(2),
                  counterparty=mt.group(3), info=mt.group(3))
    mt = re.search(r"Debit Card ending (\d{4}) for ATM withdrawal for Rs\.? ?" + AMT + r" in (.+?) on (\d\d-\d\d-\d{4})",
                   t, re.I)
    if mt:
        return _a("atm_withdrawal", mt.group(2), parse_date(mt.group(4)), info=f"ATM {mt.group(3)}",
                  debit_card_last4=mt.group(1), bank="HDFC")
    mt = re.search(r"Rs\.? ?" + AMT + r" is debited from your account ending (\d{4}) .*?on (\d\d-\d\d-\d\d)", t, re.I)
    if mt:  # other HDFC debits (NEFT, ACH...) in the same wording
        return _a("account_debit", mt.group(1), parse_date(mt.group(3)), account_last4=mt.group(2),
                  info=t[mt.start():mt.start() + 160])
    return None


# ---------------------------------------------------------------------------
# Axis Bank (alerts@axis.bank.in / axisbank.com)
# ---------------------------------------------------------------------------
def axis(t: str, subject: str) -> dict | None:
    mt = re.search(r"Amount (Debited|Credited): INR " + AMT + r" Account Number: XX(\d{4}) Date & Time: "
                   r"(\d\d-\d\d-\d\d(?:\d\d)?)[^A-Za-z]*(?:IST )?Transaction Info: (.+?)"
                   r"(?: If this transaction| Feel free| Call us| Always open| Regards|$)", t, re.I)
    if mt:
        info = mt.group(5).strip()
        parts = [x.strip() for x in info.split("/")]
        who, ref, p2p = None, None, None
        if parts[0].upper() == "UPI" and len(parts) >= 4:
            ref = parts[2] if parts[2].isdigit() else None
            who = parts[3] or None
            p2p = True if parts[1].upper() == "P2A" else False if parts[1].upper() == "P2M" else None
        elif len(parts) >= 2:
            named = [x for x in parts[1:] if re.search(r"[A-Za-z]{3}", x)]
            who = max(named, key=len) if named else None
        kind = "account_debit" if mt.group(1).lower() == "debited" else "account_credit"
        return _a(kind, mt.group(2), parse_date(mt.group(4)), account_last4=mt.group(3), info=info[:160],
                  counterparty=who, ref=ref, p2p=p2p)
    mt = re.search(r"Transaction Amount: INR " + AMT + r" Merchant Name: (.+?) Axis Bank Credit Card No\.? XX(\d{4}) "
                   r"Date & Time: (\d\d-\d\d-\d{4})", t, re.I)
    if mt:
        return _a("card_spend", mt.group(1), parse_date(mt.group(4)), card_last4=mt.group(3),
                  counterparty=mt.group(2), info=mt.group(2))
    return None


# ---------------------------------------------------------------------------
# ICICI Bank credit cards (credit_cards@icici.bank.in / icicibank.com)
# ---------------------------------------------------------------------------
def icici(t: str, subject: str) -> dict | None:
    mt = re.search(r"Credit Card XX(\d{4}) has been used for a transaction of INR " + AMT +
                   r" on ([A-Za-z]{3} \d\d, \d{4})(?: at [\d:]+)?\.? Info: (.+?)\. The Available", t, re.I)
    if mt:
        info = mt.group(4).strip()
        who = info
        upi = re.match(r"UPI-(\d+)-(.+)", info)
        if upi:
            who = upi.group(2)
        return _a("card_spend", mt.group(2), parse_date(mt.group(3)), card_last4=mt.group(1),
                  counterparty=who, info=info, ref=upi.group(1) if upi else None)
    mt = re.search(r"received payment of INR " + AMT + r" on your ICICI Bank Credit Card account [\dX ]*?(\d{4}) "
                   r"on (\d\d-[A-Za-z]{3}-\d{4})", t, re.I)
    if mt:
        return _a("card_payment", mt.group(1), parse_date(mt.group(3)), card_last4=mt.group(2),
                  info="Payment received on the card")
    return None


# ---------------------------------------------------------------------------
# CRED (protect@cred.club): "your credit card bill payment was successful"
# ---------------------------------------------------------------------------
def cred(t: str, subject: str) -> dict | None:
    if "payment was successful" not in (subject or "").lower() and "payment was successful" not in t.lower():
        return None
    mt = re.search(r"([A-Za-z][A-Za-z ]{1,30}?) •+ ?(\d{4}) payment details amount paid ₹ ?" + AMT +
                   r" payment date ([A-Za-z]{3} \d\d, \d{4})", t)
    if mt:
        bank = re.sub(r"^.*seconds ", "", mt.group(1)).strip()
        return _a("card_payment", mt.group(3), parse_date(mt.group(4)), card_last4=mt.group(2),
                  info=f"Paid through CRED ({bank})")
    return None


# ---------------------------------------------------------------------------
# Jupiter (Federal Bank savings)
# ---------------------------------------------------------------------------
def jupiter(t: str, subject: str) -> dict | None:
    mt = re.search(r"received ₹ ?" + AMT + r" in Federal Bank Savings Account ending with (\d{4})\.? "
                   r"Payment from: (.+?) Date ([A-Za-z]{3} \d\d, \d{4})", t, re.I)
    if mt:
        return _a("account_credit", mt.group(1), parse_date(mt.group(4)), account_last4=mt.group(2),
                  counterparty=mt.group(3), info=f"From {mt.group(3)}")
    mt = re.search(r"(?:spent|paid|debited) ₹ ?" + AMT + r" (?:from|in) (?:your )?Federal Bank Savings Account "
                   r"ending with (\d{4})", t, re.I)
    if mt:
        return _a("account_debit", mt.group(1), None, account_last4=mt.group(2), info=t[mt.start():mt.start() + 160])
    return None


# ---------------------------------------------------------------------------
# Groww SIP confirmations (mutual fund and stock SIPs)
# ---------------------------------------------------------------------------
def groww(t: str, subject: str) -> dict | None:
    s = (subject or "").lower()
    if not ("units allocated" in s or ("sip" in s and "successful" in s)):
        return None
    mt = re.search(r"(?:SCHEME NAME|STOCK) (.+?) SIP AMOUNT ₹ ?" + AMT, t)
    if mt:
        order = re.search(r"ORDER ID (\S+)", t)
        return _a("sip_allotment", mt.group(2), None, counterparty=mt.group(1), info=f"SIP: {mt.group(1)}",
                  ref=order.group(1) if order else None)
    return None


PARSERS = [
    (re.compile(r"hdfcbank\.(bank\.in|net|com)$"), hdfc),
    (re.compile(r"axis\.bank\.in$|axisbank\.com$"), axis),
    (re.compile(r"icici\.bank\.in$|icicibank\.com$"), icici),
    (re.compile(r"cred\.club$"), cred),
    (re.compile(r"jupiter\.money$"), jupiter),
    (re.compile(r"groww\.in$"), groww),
]

# Gmail search used by the fetcher: senders of transaction alerts. Statements
# and offers from these senders are read too and simply produce nothing.
DEFAULT_SENDERS = [
    "alerts@hdfcbank.bank.in", "alerts@hdfcbank.net", "alerts@axis.bank.in", "alerts@axisbank.com",
    "credit_cards@icici.bank.in", "credit_cards@icicibank.com", "protect@cred.club", "noreply@jupiter.money",
    "noreply@groww.in", "bankalerts@kotak.bank.in", "bankalerts@kotak.com", "onlinesbicard@sbicard.com",
    "alerts@sbicard.com", "cbsalerts.sbi@alerts.sbi.co.in", "alerts@federalbank.co.in", "alerts@scapia.cards",
    "alerts@bobcard.co.in",
]
SKIP_SUBJECT = re.compile(r"statement|offer|reward|registration|maintenance|update your|due in|reminder|"
                          r"restart your|activate|apple pay|ready for", re.I)


def generic(t: str, subject: str) -> dict | None:
    """Not a known format, but reads like a transaction: keep it for review."""
    if SKIP_SUBJECT.search(subject or "") or not TXN_WORDS.search(t):
        return None
    mt = re.search(r"(?:Rs\.?|INR|₹) ?" + AMT, t)
    if not mt:
        return None
    low = t.lower()
    direction = "credit" if re.search(r"\bcredited\b|received", low) and not re.search(r"\bdebited\b|spent", low) else "debit"
    last4 = re.search(r"(?:ending(?: with| in)?|XX|x{2,}|\*{2,})\s?(\d{4})\b", t, re.I)
    return _a("unparsed", mt.group(1), None, info=t[max(0, mt.start() - 80):mt.start() + 160],
              direction=direction, last4=last4.group(1) if last4 else None)


def parse(sender: str, subject: str, body: str, received: date | None = None) -> dict | None:
    """One email -> one transaction fact, or None when it is not a transaction alert."""
    t = clean(body)
    addr = (sender or "").lower().strip().strip("<>")
    if "@" in addr:
        addr = addr.rsplit("@", 1)[1]
    out = None
    for pat, fn in PARSERS:
        if pat.search(addr):
            out = fn(t, subject or "")
            break
    if out is None:
        out = generic(t, subject or "")
    if out is not None and out.get("date") is None:
        out["date"] = received
    return out
