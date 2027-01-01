"""v29.23 phone alerts (Web Push) for the Kosh home-screen app.

Kosh runs on the user's laptop; the iPhone reaches it over Tailscale (HTTPS).
After the user taps "Turn on alerts" in the home-screen app, the phone gives
Kosh a push *subscription* (an Apple/Google push URL plus encryption keys).
Kosh then sends short, end-to-end encrypted messages to that URL while the
laptop is on. Apple/Google only relay the encrypted bytes.

Alerts (each can be switched off in Settings → Notifications):

* ``bills``       a card bill or loan EMI due in N days (default 3) and on the day
* ``other_bills`` premiums, RDs, recurring bills and repayments you pay
* ``big_spend``   an imported email spend at or above a threshold (default ₹5,000)
* ``budget``      a budget reaching 80% and 100% this month
* ``sip``         a SIP debit confirmed by an email
* ``balance``     how much to keep in a bank account before its autopays (v29.29)
* ``friends``     a friend's repayment due in N days, and once if it goes overdue

Due-date checks run once a day after ``KOSH_ALERT_TIME`` (default 09:00 IST);
email-based alerts are sent right after each Gmail import. Every alert is sent
once (a key per item and date is remembered). Nothing here changes any figure.

The signing keys (VAPID) are generated on first use and kept in
``kosh-push-keys.json`` next to kosh.env (never committed), or ``KOSH_PUSH_KEYS``.
"""
from __future__ import annotations

import base64
import json
import os
import threading
from datetime import date, datetime, timedelta
from pathlib import Path

from sqlalchemy import select

from . import analytics, autopay, demo, models as m, money, obligations
from .database import BACKEND_DIR, SessionLocal, db_path

SETTINGS_KEY = "push_alerts"
STATE_KEY = "push_state"
DEFAULTS = {
    "bills": True, "other_bills": True, "big_spend": True, "budget": True, "sip": True, "friends": True, "balance": True,
    "days_before": 3, "big_spend_min": 5000, "budget_pct": 80,
}
KINDS = ["bills", "other_bills", "big_spend", "budget", "sip", "friends", "balance"]
SPEND_KINDS = ("account_debit", "card_spend", "atm_withdrawal")
_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Keys and settings
# ---------------------------------------------------------------------------
def available() -> bool:
    try:
        import pywebpush  # noqa: F401
        return True
    except ImportError:
        return False


def keys_path() -> Path:
    raw = os.environ.get("KOSH_PUSH_KEYS")
    if raw:
        return Path(raw).expanduser().resolve()
    if demo.enabled():
        return db_path().parent / "kosh-push-keys.json"
    return BACKEND_DIR.parent / "kosh-push-keys.json"  # next to kosh.env


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def _keys() -> dict:
    """{"private_pem": ..., "public_key": base64url uncompressed P-256 point}"""
    p = keys_path()
    if p.exists():
        return json.loads(p.read_text())
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    key = ec.generate_private_key(ec.SECP256R1())
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                            serialization.NoEncryption()).decode()
    pub = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    data = {"private_pem": pem, "public_key": _b64(pub), "created": datetime.now().isoformat(timespec="seconds")}
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(data, indent=1))
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass
    return data


def public_key() -> str:
    return _keys()["public_key"]


def contact() -> str:
    # Push services want a mailto: or https://host contact in the signed token.
    # Only Apple/Google see it; set KOSH_PUSH_CONTACT=mailto:you@... to use your own.
    return os.environ.get("KOSH_PUSH_CONTACT") or "mailto:kosh-alerts@example.com"


def get_settings(db) -> dict:
    return {**DEFAULTS, **(money.get_setting(db, SETTINGS_KEY, {}) or {})}


def put_settings(db, value: dict) -> dict:
    cur = get_settings(db)
    for k in KINDS:
        if k in value:
            if not isinstance(value[k], bool):
                raise ValueError(f"{k} must be true or false")
            cur[k] = value[k]
    for k, lo, hi in (("days_before", 0, 15), ("big_spend_min", 1, 10_000_000), ("budget_pct", 10, 100)):
        if k in value:
            v = value[k]
            if not isinstance(v, (int, float)) or isinstance(v, bool) or not lo <= v <= hi:
                raise ValueError(f"{k} must be between {lo} and {hi}")
            cur[k] = int(v)
    money.put_setting(db, SETTINGS_KEY, cur)
    db.commit()
    return cur


def get_state(db) -> dict:
    st = money.get_setting(db, STATE_KEY, {}) or {}
    st.setdefault("sent", {})
    st.setdefault("history", [])
    return st


def put_state(db, st: dict) -> None:
    cut = (date.today() - timedelta(days=120)).isoformat()
    st["sent"] = {k: v for k, v in st["sent"].items() if v >= cut}
    st["history"] = st["history"][-40:]
    money.put_setting(db, STATE_KEY, st)
    db.commit()


# ---------------------------------------------------------------------------
# Devices and sending
# ---------------------------------------------------------------------------
def subscribe(db, sub: dict, device_name: str | None) -> m.PushSubscription:
    endpoint = (sub or {}).get("endpoint") or ""
    k = (sub or {}).get("keys") or {}
    if not endpoint.startswith("https://") or not k.get("p256dh") or not k.get("auth"):
        raise ValueError("That isn't a valid push subscription")
    row = db.scalar(select(m.PushSubscription).where(m.PushSubscription.endpoint == endpoint))
    if row is None:
        row = m.PushSubscription(endpoint=endpoint, p256dh=k["p256dh"], auth=k["auth"])
        db.add(row)
    row.p256dh, row.auth = k["p256dh"], k["auth"]
    row.device_name = (device_name or "").strip()[:120] or None
    row.last_error = None
    db.commit()
    return row


def device_row(r: m.PushSubscription) -> dict:
    host = r.endpoint.split("/")[2]
    return {"id": r.id, "device_name": r.device_name, "service": "Apple" if "apple.com" in host else
            "Google" if "google" in host else "Mozilla" if "mozilla" in host else host,
            "created_at": r.created_at.isoformat(timespec="minutes") if r.created_at else None,
            "last_sent_at": r.last_sent_at.isoformat(timespec="minutes") if r.last_sent_at else None,
            "last_error": r.last_error, "endpoint_tail": r.endpoint[-10:]}


def send_to(db, rows: list[m.PushSubscription], msg: dict) -> dict:
    """Send one message to each device. Gone devices (404/410) are removed."""
    from pywebpush import WebPushException, webpush
    from py_vapid import Vapid02

    vapid = Vapid02.from_pem(_keys()["private_pem"].encode())
    sent, failed = 0, []
    for r in rows:
        try:
            webpush({"endpoint": r.endpoint, "keys": {"p256dh": r.p256dh, "auth": r.auth}},
                    data=json.dumps(msg), vapid_private_key=vapid, vapid_claims={"sub": contact()},
                    ttl=12 * 3600, timeout=15, headers={"Urgency": msg.get("urgency", "normal")})
            r.last_sent_at, r.last_error = datetime.now(), None
            sent += 1
        except WebPushException as exc:
            code = exc.response.status_code if exc.response is not None else None
            if code in (404, 410):
                db.delete(r)
                failed.append({"id": r.id, "error": "This device turned alerts off; removed"})
            else:
                r.last_error = f"{code or ''} {str(exc)[:200]}".strip()
                failed.append({"id": r.id, "error": r.last_error})
        except Exception as exc:  # noqa: BLE001 - network down etc.
            r.last_error = f"{type(exc).__name__}: {str(exc)[:200]}"
            failed.append({"id": r.id, "error": r.last_error})
    db.commit()
    return {"sent": sent, "failed": failed}


def send(db, msg: dict) -> dict:
    rows = list(db.scalars(select(m.PushSubscription)))
    if not rows:
        return {"sent": 0, "failed": [], "devices": 0}
    return {**send_to(db, rows, msg), "devices": len(rows)}


# ---------------------------------------------------------------------------
# What to alert about
# ---------------------------------------------------------------------------
def inr(x: float) -> str:
    n = int(round(abs(x)))
    s = str(n)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts) + "," + tail
    return ("-" if x < 0 else "") + "₹" + s


def _when(d: date, today: date) -> str:
    n = (d - today).days
    return "today" if n == 0 else "tomorrow" if n == 1 else f"in {n} days ({d.strftime('%a %d %b')})"


BILL_SOURCES = {"card", "loan"}
OTHER_SOURCES = {"insurance", "recurring", "rd", "repayment", "netting"}


def due_alerts(db, cfg: dict, today: date) -> list[dict]:
    """Bills, EMIs and friends' repayments: once N days before and once on the day."""
    out: list[dict] = []
    n = cfg["days_before"]
    wanted = (BILL_SOURCES if cfg["bills"] else set()) | (OTHER_SOURCES if cfg["other_bills"] else set())
    if wanted:
        for it in obligations.generate(db, days=max(n, 0) + 1, today=today, lookback=0):
            if it["source"] not in wanted or it["status"] == "paid":
                continue
            if it["autopay"] and not it["failed"]:
                continue  # pays itself; the balance alert covers it
            due = date.fromisoformat(it["due_date"])
            left = (due - today).days
            if not 0 <= left <= n:
                continue
            # One alert when it enters the window (even if Kosh was off on the
            # exact day) and one on the due day.
            stage = "today" if left == 0 else "soon"
            what = "Card bill" if it["source"] == "card" else "EMI" if it["source"] == "loan" else it["kind"]
            out.append({
                "key": f"due:{stage}:{it['source']}:{it['source_id']}:{it['due_date']}",
                "kind": "bills" if it["source"] in BILL_SOURCES else "other_bills",
                "title": f"{what} due {_when(due, today)}",
                "body": f"{it['description']}: {inr(it['amount'])}" + (" (estimate)" if it.get("estimated") else ""),
                "url": "/credit-cards/" if it["source"] == "card" else "/loans/" if it["source"] == "loan" else "/obligations/",
            })
    if cfg["friends"]:
        from .loan_schedule import friend_rows

        for fr in friend_rows(db, today):
            for ds in fr.get("pending_due_dates") or []:
                d = date.fromisoformat(ds)
                left = (d - today).days
                who = fr.get("person_name") or "A friend"
                if 0 <= left <= n:
                    stage = "today" if left == 0 else "soon"
                    out.append({"key": f"friend:{stage}:{fr['loan_id']}:{ds}", "kind": "friends",
                                "title": f"{who}'s repayment due {_when(d, today)}",
                                "body": f"{fr['loan_name']}: {inr(fr.get('monthly_share') or 0)} to collect",
                                "url": "/people/"})
                elif left == -1:
                    out.append({"key": f"friend:late:{fr['loan_id']}:{ds}", "kind": "friends",
                                "title": f"{who} hasn't repaid yet",
                                "body": f"{fr['loan_name']}: {inr(fr.get('monthly_share') or 0)} was due yesterday",
                                "url": "/people/"})
        for rp in db.scalars(select(m.RepaymentPlan).where(m.RepaymentPlan.active.is_(True),
                                                           m.RepaymentPlan.direction == "receive")):
            if not rp.next_due_date:
                continue
            left = (rp.next_due_date - today).days
            if 0 <= left <= n:
                p = db.get(m.Person, rp.person_id)
                stage = "today" if left == 0 else "soon"
                out.append({"key": f"plan:{stage}:{rp.id}:{rp.next_due_date.isoformat()}", "kind": "friends",
                            "title": f"{p.name if p else 'Someone'}'s repayment due {_when(rp.next_due_date, today)}",
                            "body": f"{inr(rp.instalment_amount)} to collect", "url": "/people/"})
    return out


def budget_alerts(db, cfg: dict, today: date) -> list[dict]:
    if not cfg["budget"]:
        return []
    key = analytics.month_key(today)
    out = []
    for r in analytics.budget_report(db, key)["rows"]:
        u = r.get("utilisation_pct")
        if u is None or not r["budget"]:
            continue
        level = 100 if u >= 100 else cfg["budget_pct"] if u >= cfg["budget_pct"] else None
        if level is None:
            continue
        over = level == 100
        out.append({
            "key": f"budget:{key}:{r['id']}:{level}", "kind": "budget",
            "title": f"{r['category']} budget {'used up' if over else f'at {int(u)}%'}",
            "body": (f"Spent {inr(r['actual'])} of {inr(r['budget'])}" +
                     (f", {inr(-r['remaining'])} over" if r["remaining"] < 0 else f", {inr(r['remaining'])} left")),
            "url": "/budgets/",
        })
    return out


def inbox_alerts(db, cfg: dict, today: date) -> list[dict]:
    """Spends and SIP debits that the Gmail import booked (or wants you to look at)."""
    out = []
    since = today - timedelta(days=4)
    rows = db.scalars(select(m.InboxItem).where(m.InboxItem.txn_date >= since,
                                                m.InboxItem.status.in_(("booked", "review", "duplicate"))))
    for it in rows:
        if it.kind == "sip_allotment" and cfg["sip"] and it.status in ("booked", "duplicate"):
            out.append({"key": f"sip:{it.id}", "kind": "sip", "title": "SIP debited",
                        "body": f"{inr(it.amount)} · {it.counterparty or 'mutual fund'}"
                                + (f" on {it.txn_date.strftime('%d %b')}" if it.txn_date else ""),
                        "url": "/investments/"})
        elif it.kind in SPEND_KINDS and cfg["big_spend"] and it.amount >= cfg["big_spend_min"] and it.status != "duplicate":
            t = db.get(m.Transaction, it.transaction_id) if it.transaction_id else None
            if t is not None and t.txn_type != "expense":
                continue  # transfers, card bills, investments are not spends
            where = f"card ending {it.card_last4}" if it.card_last4 else f"account ending {it.account_last4}" if it.account_last4 else ""
            body = " · ".join(filter(None, [it.counterparty, where]))
            if it.status == "review":
                out.append({"key": f"spend:{it.id}", "kind": "big_spend", "title": f"Big spend of {inr(it.amount)} needs you",
                            "body": (body + " · " if body else "") + "Tap to book it in the Email inbox", "url": "/inbox/"})
            else:
                out.append({"key": f"spend:{it.id}", "kind": "big_spend", "title": f"Big spend: {inr(it.amount)}",
                            "body": body or "Booked from your bank alert email", "url": "/transactions/"})
    return out


def run_checks(reason: str, today: date | None = None, daily: bool = True, dry_run: bool = False) -> dict:
    """Work out which alerts are new and send them. Never raises."""
    if not _lock.acquire(timeout=30):
        return {"ok": False, "error": "busy"}
    try:
        today = today or now_ist().date()
        with SessionLocal() as db:
            cfg = get_settings(db)
            st = get_state(db)
            found = inbox_alerts(db, cfg, today)
            if daily:
                found += due_alerts(db, cfg, today) + (
                    autopay.balance_alerts(db, today, cfg["days_before"]) if cfg["balance"] else []) + budget_alerts(db, cfg, today)
            new = [a for a in found if a["key"] not in st["sent"]]
            has_devices = db.scalar(select(m.PushSubscription.id).limit(1)) is not None
            sent, delivered = 0, []
            if new and has_devices and not dry_run and available():
                # More than 4 at once become one summary so the phone isn't flooded.
                groups = [[a] for a in new] if len(new) <= 4 else [new]
                for group in groups:
                    a = group[0]
                    msg = {"title": a["title"], "body": a["body"], "url": a["url"], "tag": a["key"]} if len(group) == 1 else {
                        "title": f"{len(group)} things in Kosh need a look",
                        "body": "; ".join(x["title"] for x in group[:5]) + ("…" if len(group) > 5 else ""),
                        "url": "/obligations/", "tag": f"kosh-summary-{today.isoformat()}"}
                    r = send(db, msg)
                    if r["sent"]:
                        sent += r["sent"]
                        delivered += group
            elif not has_devices:
                # Without a device nothing is remembered, so turning alerts on
                # later still shows what is due now.
                delivered = []
            if not dry_run:
                stamp = today.isoformat()
                for a in delivered:
                    st["sent"][a["key"]] = stamp
                    st["history"].append({"at": datetime.now().isoformat(timespec="minutes"), "kind": a["kind"],
                                          "title": a["title"], "body": a["body"]})
                failed = bool(new) and has_devices and not delivered
                if daily:
                    if failed:
                        # Phone service unreachable (laptop offline?): try again in 30 minutes.
                        st["last_daily_failed"] = datetime.now().isoformat(timespec="seconds")
                    else:
                        st["last_daily"] = today.isoformat()
                        st.pop("last_daily_failed", None)
                st["last_run"] = {"at": datetime.now().isoformat(timespec="minutes"), "reason": reason,
                                  "new": len(new), "pushed": sent, "failed": failed}
                put_state(db, st)
            return {"ok": True, "new": new, "pushed": sent}
    except Exception as exc:  # noqa: BLE001 - alerts must never break Kosh
        print(f"[kosh] alerts failed: {exc}")
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    finally:
        _lock.release()


# ---------------------------------------------------------------------------
# Schedule
# ---------------------------------------------------------------------------
def now_ist() -> datetime:
    from .mail_sync import now_ist as _n

    return _n()


def alert_time() -> tuple[int, int]:
    raw = os.environ.get("KOSH_ALERT_TIME") or "09:00"
    try:
        h, mm = (int(x) for x in raw.split(":"))
        return h, mm
    except ValueError:
        return 9, 0


def daily_due(st: dict, now: datetime) -> bool:
    h, mm = alert_time()
    if (now.hour, now.minute) < (h, mm) or now.hour >= 22:
        return False  # not before the alert time, and not late at night
    if st.get("last_daily") == now.date().isoformat():
        return False
    failed = st.get("last_daily_failed")
    return not (failed and datetime.now() - datetime.fromisoformat(failed) < timedelta(minutes=30))


def start_scheduler() -> None:
    if os.environ.get("KOSH_PUSH") == "off":
        return

    def loop():
        stop = threading.Event()
        while not stop.wait(60):
            try:
                with SessionLocal() as db:
                    if db.scalar(select(m.PushSubscription.id).limit(1)) is None:
                        continue
                    st = get_state(db)
                now = now_ist()
                if daily_due(st, now):
                    r = run_checks("daily")
                    print(f"[kosh] daily alerts: {len(r.get('new', []))} new, {r.get('pushed', 0)} pushed")
            except Exception as exc:  # noqa: BLE001
                print(f"[kosh] alert scheduler: {exc}")

    threading.Thread(target=loop, name="kosh-push", daemon=True).start()


def after_import() -> None:
    """Called after each Gmail import: big spends and SIP debits go out right away."""
    if os.environ.get("KOSH_PUSH") == "off":
        return
    run_checks("email import", daily=False)
