from datetime import date, timedelta

from app import models as m
from app import sip_schedule as ss
from app.analytics import add_months


def _sip(client, **kw):
    body = {"name": "Parag Parikh Flexi Cap", "asset_class": "mutual_fund", "amount": 5000, "day_of_month": 3}
    body.update(kw)
    return client.post("/api/sips", json=body).json()


def _sip_dues(client, sid, days=200):
    items = client.get(f"/api/obligations/upcoming?days={days}").json()
    return [date.fromisoformat(i["due_date"]) for i in items if i["source"] == "sip" and i["source_id"] == sid
            and date.fromisoformat(i["due_date"]) >= date.today()]


def test_schedule_helpers_pure():
    s = m.Sip(name="x", amount=1000, frequency="monthly", day_of_month=2, active=True)
    start, end = date(2027, 1, 1), date(2027, 6, 30)
    assert len(list(ss.due_dates(s, start, end))) == 6
    ss.set_skipped(s, {date(2027, 2, 2)})
    s.paused_from, s.paused_until = date(2027, 4, 2), date(2027, 5, 2)
    assert list(ss.due_dates(s, start, end)) == [date(2027, 1, 2), date(2027, 3, 2), date(2027, 6, 2)]
    s.paused_until = None  # until resumed
    assert list(ss.due_dates(s, start, end)) == [date(2027, 1, 2), date(2027, 3, 2)]
    s.active = False
    assert list(ss.due_dates(s, start, end)) == []


def test_skip_next_and_unskip(client):
    s = _sip(client)
    before = _sip_dues(client, s["id"])
    r = client.post(f"/api/sips/{s['id']}/skip", json={}).json()
    assert r["skipped"] == [before[0].isoformat()]
    assert r["next_due"] == before[1].isoformat()
    assert _sip_dues(client, s["id"]) == before[1:]
    # A date that is not an instalment is refused.
    bad = client.post(f"/api/sips/{s['id']}/skip", json={"due_date": (before[1] + timedelta(days=1)).isoformat()})
    assert bad.status_code == 422
    client.post(f"/api/sips/{s['id']}/unskip", json={"due_date": before[0].isoformat()})
    assert _sip_dues(client, s["id"]) == before


def test_pause_resume_and_summary(client):
    a = _sip(client)
    _sip(client, name="Nippon Small Cap", day_of_month=4)
    before = _sip_dues(client, a["id"])
    r = client.post(f"/api/sips/{a['id']}/pause", json={"instalments": 2}).json()
    assert r["paused_from"] == before[0].isoformat() and r["paused_until"] == before[1].isoformat()
    assert _sip_dues(client, a["id"]) == before[2:]
    summ = client.get("/api/analytics/sips").json()
    assert summ["monthly_total"] == 10000  # a 2-instalment pause starting later is still "running" today
    r = client.post(f"/api/sips/{a['id']}/pause", json={}).json()
    assert r["paused_until"] is None and _sip_dues(client, a["id"]) == []
    r = client.post(f"/api/sips/{a['id']}/resume").json()
    assert r["status"] == "active" and _sip_dues(client, a["id"]) == before


def test_paused_today_leaves_monthly_total(client):
    s = _sip(client, day_of_month=date.today().day if date.today().day <= 28 else 1)
    with_session = client.post(f"/api/sips/{s['id']}/pause", json={}).json()
    if with_session["paused_from"] <= date.today().isoformat():
        summ = client.get("/api/analytics/sips").json()
        assert summ["monthly_total"] == 0 and summ["paused_count"] == 1


def test_stop_and_restart(client):
    s = _sip(client)
    r = client.post(f"/api/sips/{s['id']}/stop").json()
    assert r["status"] == "stopped" and r["active"] is False and r["end_date"] == date.today().isoformat()
    assert _sip_dues(client, s["id"]) == []
    assert client.get("/api/analytics/sips").json()["count"] == 0
    assert client.post(f"/api/sips/{s['id']}/skip", json={}).status_code == 422
    r = client.post(f"/api/sips/{s['id']}/restart").json()
    assert r["status"] == "active" and r["end_date"] is None
    assert len(_sip_dues(client, s["id"])) >= 5
    rows = client.get("/api/sips/schedule").json()
    assert rows[0]["next_due"] and rows[0]["status"] == "active"


def test_usd_holding_valued_in_rupees(client):
    h = client.post("/api/holdings", json={
        "name": "Schwab U.S. Large-Cap Growth ETF", "symbol": "SCHG", "asset_class": "etf",
        "units": 14.68932108, "current_price": 32.54, "currency": "USD", "fx_rate": 92.94,
        "invested_amount": 47776.74}).json()
    row = next(r for r in client.get("/api/analytics/portfolio").json()["holdings"] if r["id"] == h["id"])
    assert row["currency"] == "USD"
    assert abs(row["current_value"] - 14.68932108 * 32.54 * 92.94) < 0.01
    # A foreign price without a rate is refused.
    bad = client.post("/api/holdings", json={"name": "x", "units": 1, "current_price": 10, "currency": "USD"})
    assert bad.status_code == 422
