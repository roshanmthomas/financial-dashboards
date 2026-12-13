"""Phone alerts (v29.23). Temporary database only; no real push service is called."""
import base64
import json
from datetime import date, timedelta

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from app import models as m
from app import push
from app.database import SessionLocal
from app.loan_schedule import next_due_from_today, start_from_remaining


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def _phone():
    """A fake browser subscription with real keys, so encryption can be checked."""
    key = ec.generate_private_key(ec.SECP256R1())
    pub = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    auth = b"0123456789abcdef"
    sub = {"endpoint": "https://web.push.apple.com/QTEST-device-token", "keys": {"p256dh": _b64(pub), "auth": _b64(auth)}}
    return key, auth, sub


class FakeResp:
    def __init__(self, code):
        self.status_code = code
        self.text = ""
        self.reason = ""
        self.headers = {}
        self.content = b""


class FakeSession:
    def __init__(self, code=201):
        self.code = code
        self.calls = []

    def post(self, url, data=None, headers=None, timeout=None):
        self.calls.append({"url": url, "data": data, "headers": headers})
        return FakeResp(self.code)


def _patch_session(monkeypatch, code=201):
    import pywebpush

    sess = FakeSession(code)
    real = pywebpush.webpush

    def fake(*a, **kw):
        kw["requests_session"] = sess
        return real(*a, **kw)

    monkeypatch.setattr(pywebpush, "webpush", fake)
    return sess


def test_status_creates_keys_and_subscribe_roundtrip(client):
    st = client.get("/api/push/status").json()
    assert st["available"] is True
    raw = base64.urlsafe_b64decode(st["public_key"] + "==")
    assert len(raw) == 65 and raw[0] == 4  # uncompressed P-256 point, as iOS expects
    assert push.keys_path().exists()
    assert client.get("/api/push/status").json()["public_key"] == st["public_key"]  # stable

    _, _, sub = _phone()
    r = client.post("/api/push/subscribe", json={"subscription": sub, "device_name": "iPhone"})
    assert r.status_code == 200, r.text
    assert r.json()["service"] == "Apple"
    # Subscribing again updates rather than duplicates.
    client.post("/api/push/subscribe", json={"subscription": sub, "device_name": "Roshan's iPhone"})
    devs = client.get("/api/push/status").json()["devices"]
    assert len(devs) == 1 and devs[0]["device_name"] == "Roshan's iPhone"
    bad = client.post("/api/push/subscribe", json={"subscription": {"endpoint": "http://x"}})
    assert bad.status_code == 400
    client.post("/api/push/unsubscribe", json={"endpoint": sub["endpoint"]})
    assert client.get("/api/push/status").json()["devices"] == []


def test_settings_are_validated(client):
    r = client.put("/api/push/settings", json={"big_spend": False, "big_spend_min": 10000, "days_before": 2})
    assert r.status_code == 200 and r.json()["big_spend"] is False and r.json()["big_spend_min"] == 10000
    assert client.put("/api/push/settings", json={"budget_pct": 500}).status_code == 400
    assert client.put("/api/push/settings", json={"sip": "yes"}).status_code == 400
    assert client.get("/api/push/status").json()["settings"]["days_before"] == 2


def test_test_message_is_encrypted_for_the_phone(client, monkeypatch):
    import http_ece

    key, auth, sub = _phone()
    client.post("/api/push/subscribe", json={"subscription": sub})
    sess = _patch_session(monkeypatch)
    r = client.post("/api/push/test", json={})
    assert r.status_code == 200 and r.json()["sent"] == 1, r.text
    call = sess.calls[0]
    assert call["url"] == sub["endpoint"]
    assert call["headers"]["content-encoding"] == "aes128gcm"
    assert call["headers"]["authorization"].startswith("vapid t=")
    msg = json.loads(http_ece.decrypt(call["data"], private_key=key, auth_secret=auth, version="aes128gcm"))
    assert msg["title"] == "Kosh alerts are on" and msg["url"].startswith("/")


def test_gone_device_is_removed(client, monkeypatch):
    _, _, sub = _phone()
    client.post("/api/push/subscribe", json={"subscription": sub})
    _patch_session(monkeypatch, code=410)
    r = client.post("/api/push/test", json={}).json()
    assert r["sent"] == 0 and client.get("/api/push/status").json()["devices"] == []


def test_card_bill_and_friend_repayment_due_alerts(client):
    today = date.today()
    in3 = today + timedelta(days=3)
    g = client.post("/api/card-groups", json={"bank": "SBI", "shared_limit": 100000}).json()
    client.post("/api/credit-cards", json={"group_id": g["id"], "name": "SBI Card", "outstanding": 8000, "due_day": in3.day})
    # A friend's laptop EMI on another card, due on day 15.
    card = client.post("/api/credit-cards", json={"group_id": g["id"], "name": "Millennia", "due_day": 15}).json()
    vivek = client.post("/api/people", json={"name": "Vivek"}).json()
    nxt = next_due_from_today(15, today)
    client.post("/api/loans", json={
        "name": "Laptop", "principal": 60000, "outstanding_principal": 30000, "emi_amount": 5000,
        "tenure_months": 12, "start_date": start_from_remaining(12, 6, 15, today).isoformat(),
        "repayment_mode": "card_emi", "card_id": card["id"], "for_person_id": vivek["id"],
        "friend_from_date": nxt.isoformat()})
    with SessionLocal() as db:
        cfg = push.get_settings(db)
        found = push.due_alerts(db, cfg, in3 - timedelta(days=3))
        card_alert = [a for a in found if a["kind"] == "bills" and "SBI Card" in a["body"]]
        assert card_alert and card_alert[0]["title"].startswith("Card bill due in 3 days")
        # On the friend's due day, their share is an alert too.
        friends = [a for a in push.due_alerts(db, cfg, nxt) if a["kind"] == "friends"]
        assert friends and "Vivek" in friends[0]["title"] and "₹5,000" in friends[0]["body"]
        # Turning bills off silences card alerts.
        quiet = push.due_alerts(db, {**cfg, "bills": False}, today)
        assert not [a for a in quiet if a["kind"] == "bills"]


def test_budget_alert_at_80_and_100(client):
    client.post("/api/budgets", json={"category": "Dining", "monthly_amount": 1000})
    client.post("/api/transactions", json={"txn_date": date.today().isoformat(), "amount": 850, "txn_type": "expense",
                                           "category": "Dining", "description": "Dinner"})
    with SessionLocal() as db:
        a = push.budget_alerts(db, push.get_settings(db), date.today())
        assert len(a) == 1 and "85%" in a[0]["title"] and "₹150 left" in a[0]["body"]
    client.post("/api/transactions", json={"txn_date": date.today().isoformat(), "amount": 300, "txn_type": "expense",
                                           "category": "Dining", "description": "Lunch"})
    with SessionLocal() as db:
        a = push.budget_alerts(db, push.get_settings(db), date.today())
        assert "used up" in a[0]["title"] and "₹150 over" in a[0]["body"] and a[0]["key"].endswith(":100")


def test_imported_big_spend_and_sip_alerts_are_sent_once(client, monkeypatch):
    today = push.now_ist().date()
    with SessionLocal() as db:
        db.add_all([
            m.InboxItem(message_id="a", kind="card_spend", amount=12500, txn_date=today, card_last4="2222",
                        counterparty="Croma", status="booked"),
            m.InboxItem(message_id="b", kind="card_spend", amount=499, txn_date=today, card_last4="2222",
                        counterparty="Swiggy", status="booked"),
            m.InboxItem(message_id="c", kind="sip_allotment", amount=5000, txn_date=today,
                        counterparty="Flexi Cap Fund", status="booked"),
        ])
        db.commit()
    _, _, sub = _phone()
    client.post("/api/push/subscribe", json={"subscription": sub})
    sess = _patch_session(monkeypatch)
    r = push.run_checks("test", daily=False)
    titles = sorted(a["title"] for a in r["new"])
    assert titles == ["Big spend: ₹12,500", "SIP debited"]
    assert r["pushed"] == 2 and len(sess.calls) == 2
    # A second run finds nothing new.
    assert push.run_checks("test", daily=False)["new"] == []
    hist = client.get("/api/push/status").json()["history"]
    assert {h["kind"] for h in hist} == {"big_spend", "sip"}


def test_daily_schedule_window():
    from datetime import datetime

    assert push.daily_due({}, datetime(2026, 12, 13, 9, 5)) is True
    assert push.daily_due({}, datetime(2026, 12, 13, 8, 59)) is False
    assert push.daily_due({"last_daily": "2026-12-13"}, datetime(2026, 12, 13, 15, 0)) is False
    assert push.daily_due({}, datetime(2026, 12, 13, 23, 0)) is False


def test_inr_grouping():
    assert push.inr(1234567) == "₹12,34,567" and push.inr(999) == "₹999" and push.inr(-1500) == "-₹1,500"


def test_undelivered_alerts_are_retried(client, monkeypatch):
    today = push.now_ist().date()
    with SessionLocal() as db:
        db.add(m.InboxItem(message_id="z", kind="card_spend", amount=20000, txn_date=today, card_last4="2222",
                           counterparty="Croma", status="booked"))
        db.commit()
    _, _, sub = _phone()
    client.post("/api/push/subscribe", json={"subscription": sub})
    _patch_session(monkeypatch, code=500)  # push service down
    r = push.run_checks("test", daily=False)
    assert r["pushed"] == 0 and len(r["new"]) == 1
    monkeypatch.undo()
    _patch_session(monkeypatch, code=201)
    r = push.run_checks("test", daily=False)
    assert r["pushed"] == 1 and len(r["new"]) == 1
