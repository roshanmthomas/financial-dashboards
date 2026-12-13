"""Fetch bank and card alert emails from Gmail three times a day (v29.19).

Runs inside Kosh on the laptop, so there is no separate job to install: while
Kosh is running it checks every minute whether a run time has passed (default
08:00, 13:00 and 20:00 India time). If the laptop was off or asleep at a run
time, the missed run happens as soon as Kosh is running again.

Gmail access is read-only IMAP with a Google *app password* kept in kosh.env on
the laptop (KOSH_GMAIL_ADDRESS, KOSH_GMAIL_APP_PASSWORD). It is never stored in
the database, in backups or in the browser. The mailbox is opened read-only and
messages are fetched with BODY.PEEK, so nothing is marked read, moved or changed.
"""
from __future__ import annotations

import email
import email.header
import email.utils
import imaplib
import json
import os
import threading
from datetime import date, datetime, timedelta

from . import inbox, mail_alerts
from . import models as m
from .database import SessionLocal

STATE_KEY = "mail_sync_state"
DEFAULT_TIMES = "08:00,13:00,20:00"
_lock = threading.Lock()


def config() -> dict:
    addr = (os.environ.get("KOSH_GMAIL_ADDRESS") or "").strip()
    pw = (os.environ.get("KOSH_GMAIL_APP_PASSWORD") or "").replace(" ", "").strip()
    times = []
    for part in (os.environ.get("KOSH_MAIL_TIMES") or DEFAULT_TIMES).split(","):
        try:
            hh, mm = part.strip().split(":")
            if 0 <= int(hh) < 24 and 0 <= int(mm) < 60:
                times.append((int(hh), int(mm)))
        except ValueError:
            continue
    extra = [s.strip() for s in (os.environ.get("KOSH_MAIL_EXTRA_SENDERS") or "").split(",") if s.strip()]
    return {"address": addr, "password": pw, "configured": bool(addr and pw), "times": sorted(times) or [(8, 0), (13, 0), (20, 0)],
            "senders": mail_alerts.DEFAULT_SENDERS + extra,
            "first_days": int(os.environ.get("KOSH_MAIL_FIRST_DAYS") or 7),
            "start": (os.environ.get("KOSH_MAIL_START") or "").strip(),
            "disabled": os.environ.get("KOSH_MAIL_SYNC") == "off"}


def first_since(today: date, cfg: dict) -> date:
    """The very first run reads from the 1st of this month (or KOSH_MAIL_START), and at
    least KOSH_MAIL_FIRST_DAYS back, so the month so far is picked up in one go."""
    if cfg.get("start"):
        try:
            return date.fromisoformat(cfg["start"])
        except ValueError:
            pass
    return min(today.replace(day=1), today - timedelta(days=cfg.get("first_days", 7)))


def get_state(db) -> dict:
    row = db.get(m.Setting, STATE_KEY)
    try:
        return json.loads(row.value) if row else {}
    except ValueError:
        return {}


def put_state(db, st: dict) -> None:
    row = db.get(m.Setting, STATE_KEY)
    if row is None:
        db.add(m.Setting(key=STATE_KEY, value=json.dumps(st, default=str)))
    else:
        row.value = json.dumps(st, default=str)
    db.commit()


def now_ist() -> datetime:
    return datetime.now(inbox.IST).replace(tzinfo=None)


def last_slot(now: datetime, times: list[tuple[int, int]]) -> datetime:
    """The latest run time at or before now."""
    for day in (now.date(), now.date() - timedelta(days=1)):
        for hh, mm in reversed(times):
            t = datetime(day.year, day.month, day.day, hh, mm)
            if t <= now:
                return t
    return now


def next_slot(now: datetime, times: list[tuple[int, int]]) -> datetime:
    for day in (now.date(), now.date() + timedelta(days=1)):
        for hh, mm in times:
            t = datetime(day.year, day.month, day.day, hh, mm)
            if t > now:
                return t
    return now


# ---------------------------------------------------------------------------
# Gmail over IMAP
# ---------------------------------------------------------------------------
def _decode(h: str | None) -> str:
    if not h:
        return ""
    out = []
    for part, enc in email.header.decode_header(h):
        out.append(part.decode(enc or "utf-8", "replace") if isinstance(part, bytes) else part)
    return "".join(out)


def _body(msg: email.message.Message) -> str:
    plain, html = None, None
    for part in msg.walk() if msg.is_multipart() else [msg]:
        if part.get_content_maintype() == "multipart" or part.get_filename():
            continue
        ctype = part.get_content_type()
        try:
            payload = part.get_payload(decode=True)
        except Exception:  # noqa: BLE001
            continue
        if payload is None:
            continue
        text = payload.decode(part.get_content_charset() or "utf-8", "replace")
        if ctype == "text/plain" and plain is None:
            plain = text
        elif ctype == "text/html" and html is None:
            html = text
    # Bank alerts often carry a near-empty plain part; the HTML has the details.
    if plain and (not html or len(mail_alerts.clean(plain)) > 80):
        return plain
    return html or plain or ""


def fetch(cfg: dict, since: date, imap_factory=None) -> list[dict]:
    """Alert emails since a date, read-only. Returns [{message_id, sender, subject, received_at, body}]."""
    conn = (imap_factory or (lambda: imaplib.IMAP4_SSL("imap.gmail.com", 993, timeout=60)))()
    try:
        conn.login(cfg["address"], cfg["password"])
        box = '"[Gmail]/All Mail"'
        typ, _ = conn.select(box, readonly=True)
        if typ != "OK":
            typ, _ = conn.select("INBOX", readonly=True)
        q = "from:(" + " OR ".join(cfg["senders"]) + f") after:{since.strftime('%Y/%m/%d')} -category:promotions"
        typ, data = conn.uid("SEARCH", "X-GM-RAW", '"' + q.replace('"', "") + '"')
        if typ != "OK":
            raise RuntimeError(f"Gmail search failed: {data}")
        uids = (data[0] or b"").split()
        out = []
        for i in range(0, len(uids), 50):
            chunk = b",".join(uids[i:i + 50])
            typ, rows = conn.uid("FETCH", chunk, "(BODY.PEEK[])")
            if typ != "OK":
                continue
            for row in rows:
                if not isinstance(row, tuple):
                    continue
                msg = email.message_from_bytes(row[1])
                mid = (msg.get("Message-ID") or "").strip() or f"uid-{row[0][:40]!r}"
                try:
                    received = email.utils.parsedate_to_datetime(msg.get("Date"))
                    received = received.astimezone(inbox.IST).replace(tzinfo=None)
                except Exception:  # noqa: BLE001
                    received = None
                out.append({"message_id": mid, "sender": email.utils.parseaddr(msg.get("From") or "")[1],
                            "subject": _decode(msg.get("Subject")), "received_at": received, "body": _body(msg)})
        return out
    finally:
        try:
            conn.logout()
        except Exception:  # noqa: BLE001
            pass


def ingest(db, emails: list[dict]) -> dict:
    """Parse and store emails; skip ones seen before. Returns counts."""
    seen = new = skipped = 0
    for e in emails:
        received = e.get("received_at")
        facts = mail_alerts.parse(e.get("sender") or "", e.get("subject") or "", e.get("body") or "",
                                  received.date() if isinstance(received, datetime) else None)
        if facts is None:
            skipped += 1
            continue
        it = inbox.add_alert(db, e["message_id"], e.get("sender"), e.get("subject"), received, facts)
        if it is None:
            seen += 1
        else:
            new += 1
    db.commit()
    return {"emails": len(emails), "new": new, "already_seen": seen, "not_transactions": skipped}


def run(reason: str = "manual", imap_factory=None, cfg: dict | None = None) -> dict:
    """One fetch + process. Never raises: the outcome is saved for the Inbox page."""
    cfg = cfg or config()
    if not _lock.acquire(blocking=False):
        return {"ok": False, "error": "A fetch is already running"}
    try:
        with SessionLocal() as db:
            st = get_state(db)
            started = now_ist()
            st.update({"last_attempt": started.isoformat(timespec="seconds"), "last_reason": reason})
            if not cfg["configured"]:
                st.update({"last_error": "Gmail is not set up yet. Run scripts\\windows\\setup_gmail.bat."})
                put_state(db, st)
                return {"ok": False, "error": st["last_error"]}
            last_ok = st.get("last_success")
            since = (datetime.fromisoformat(last_ok).date() - timedelta(days=2)) if last_ok else \
                first_since(started.date(), cfg)
            try:
                emails = fetch(cfg, since, imap_factory)
                got = ingest(db, emails)
                done = inbox.process(db)
            except imaplib.IMAP4.error as exc:
                msg = str(exc)
                if "AUTHENTICATIONFAILED" in msg.upper() or "invalid credentials" in msg.lower():
                    msg = "Gmail refused the app password. Make a new one and run setup_gmail.bat again."
                st.update({"last_error": msg})
                put_state(db, st)
                return {"ok": False, "error": msg}
            except Exception as exc:  # noqa: BLE001 - network down, Gmail busy...
                st.update({"last_error": f"{type(exc).__name__}: {exc}"})
                put_state(db, st)
                return {"ok": False, "error": st["last_error"]}
            result = {**got, **done, "since": since.isoformat()}
            st.update({"last_success": started.isoformat(timespec="seconds"), "last_error": None,
                       "last_result": result, "last_slot_done": last_slot(started, cfg["times"]).isoformat()})
            put_state(db, st)
        # v29.23: big spends and SIP debits from these emails go to the phone now.
        from . import push

        threading.Thread(target=push.after_import, name="kosh-push-import", daemon=True).start()
        return {"ok": True, **result}
    finally:
        _lock.release()


def status() -> dict:
    cfg = config()
    with SessionLocal() as db:
        st = get_state(db)
        waiting = db.query(m.InboxItem).filter(m.InboxItem.status == "review").count()
        pending = db.query(m.InboxItem).filter(m.InboxItem.status == "pending").count()
    now = now_ist()
    return {
        "configured": cfg["configured"], "disabled": cfg["disabled"],
        "address": (cfg["address"][:2] + "…@" + cfg["address"].split("@")[-1]) if cfg["address"] else None,
        "times": [f"{h:02d}:{mm:02d}" for h, mm in cfg["times"]], "timezone": "India time (IST)",
        "next_run": next_slot(now, cfg["times"]).isoformat(timespec="minutes") if cfg["configured"] and not cfg["disabled"] else None,
        "last_attempt": st.get("last_attempt"), "last_success": st.get("last_success"),
        "last_error": st.get("last_error"), "last_result": st.get("last_result"),
        "waiting_for_you": waiting, "waiting_for_pair": pending,
    }


def due_now(st: dict, cfg: dict, now: datetime) -> bool:
    slot = last_slot(now, cfg["times"])
    done = st.get("last_slot_done")
    if done and datetime.fromisoformat(done) >= slot:
        return False
    # After a failure, try again at most every 15 minutes until the slot is done.
    tried = st.get("last_attempt")
    if tried and st.get("last_error") and now - datetime.fromisoformat(tried) < timedelta(minutes=15):
        return False
    return True


def start_scheduler() -> None:
    cfg = config()
    if cfg["disabled"]:
        return

    def loop():
        stop = threading.Event()
        while not stop.wait(60):
            try:
                c = config()
                if not c["configured"]:
                    continue
                with SessionLocal() as db:
                    st = get_state(db)
                if due_now(st, c, now_ist()):
                    print(f"[kosh] fetching alert emails ({now_ist():%d %b %H:%M})")
                    r = run("scheduled", cfg=c)
                    print(f"[kosh] email fetch: {r}")
            except Exception as exc:  # noqa: BLE001 - never crash Kosh
                print(f"[kosh] email fetch failed: {exc}")

    threading.Thread(target=loop, name="kosh-mail-sync", daemon=True).start()
