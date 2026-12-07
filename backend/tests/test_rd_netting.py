from datetime import date

from app import models as m
from app import rd as rdmod
from app.analytics import add_months


def test_rd_values_match_published_figures():
    # India Post / Upstox: Rs 2,000 x 60 at 6.7% ~ Rs 1,42,700; Rs 10,000 x 60 ~ Rs 7,13,700.
    assert abs(rdmod.value_after(2000, 60, 60, 6.7) - 142700) < 100
    assert abs(rdmod.value_after(10000, 60, 60, 6.7) - 713700) < 100


def test_rd_dates_from_months_paid():
    r = m.RecurringDeposit(name="x", monthly_amount=500, day_of_month=2, months_paid=28,
                           months_paid_as_of=date(2026, 12, 7), tenure_months=60, plan_close_months=36,
                           interest_rate=6.7, early_close_rate=4.0, status="active")
    row = rdmod.summary_row(r, date(2026, 12, 7))
    assert row["start_date"] == "2024-09-02"  # 28th instalment = 2 Dec 2026
    assert row["months_paid"] == 28 and row["months_left"] == 8 and row["paid_so_far"] == 14000
    assert row["plan_close_date"] == "2027-09-02" and row["maturity_date"] == "2029-09-02"
    assert row["next_due"] == "2027-01-02"
    # A month later one more instalment counts as paid.
    assert rdmod.summary_row(r, date(2027, 1, 5))["months_paid"] == 29


def _setup(client, rd_amount=10500):
    p = client.post("/api/people", json={"name": "Athira chechi amma"}).json()
    client.post("/api/person-entries", json={"person_id": p["id"], "entry_date": "2026-11-30", "kind": "lent",
                                             "amount": 103000, "description": "Opening balance"})
    client.post("/api/person-commitments", json={"person_id": p["id"], "name": "Chit", "category": "chit",
                                                 "direction": "they_owe", "amount": 2000, "day_of_month": 2})
    client.post("/api/recurring-deposits", json={"name": "PO RD", "monthly_amount": rd_amount, "months_paid": 1,
                                                 "months_paid_as_of": "2026-12-07", "plan_close_months": 36,
                                                 "paid_via_person_id": p["id"]})
    # Personal loan taken for her: EMI 5,300 from Jan 2027.
    client.post("/api/loans", json={"name": "Personal loan", "principal": 60000, "outstanding_principal": 60000,
                                    "emi_amount": 5300, "emi_day": 2, "start_date": "2026-06-02", "tenure_months": 12,
                                    "for_person_id": p["id"]})
    return p


def _bal(client, pid):
    return next(b for b in client.get("/api/analytics/people").json() if b["id"] == pid)


def test_netting_her_dues_first_then_old_balance(client):
    p = _setup(client)
    plan = client.get("/api/netting?month=2027-01").json()["people"][0]
    assert plan["i_owe_total"] == 10500 and plan["they_owe_total"] == 7300
    assert plan["older_balance"] == 103000
    assert plan["old_balance_offset"] == 3200 and plan["cash_i_pay"] == 0
    before = _bal(client, p["id"])
    st = client.post(f"/api/netting/{p['id']}/settle", json={"month": "2027-01"}).json()
    after = _bal(client, p["id"])
    assert after["payable"] == 0
    # Net moves by exactly the old-balance offset plus the EMI collected.
    # She "paid" her 5,300 EMI and 3,200 of the old balance through netting.
    assert round(before["net"] - after["net"], 2) == 5300 + 3200
    plan2 = client.get("/api/netting?month=2027-01").json()["people"][0]
    assert plan2["settled"]
    assert client.post(f"/api/netting/{p['id']}/settle", json={"month": "2027-01"}).status_code == 422
    # Old balance now 103000 - 3200; next month continues from there.
    feb = client.get("/api/netting?month=2027-02").json()["people"][0]
    assert feb["older_balance"] == 99800
    client.post(f"/api/netting/settlements/{st['id']}/undo")
    assert _bal(client, p["id"]) == before


def test_cash_when_old_balance_runs_out(client):
    p = client.post("/api/people", json={"name": "Ammachi"}).json()
    client.post("/api/person-commitments", json={"person_id": p["id"], "name": "Chit fund", "category": "chit",
                                                 "direction": "i_owe", "amount": 4000, "day_of_month": 2})
    plan = client.get("/api/netting?month=2027-01").json()["people"][0]
    assert plan["cash_i_pay"] == 4000
    obs = [o for o in client.get("/api/obligations/upcoming?days=120").json() if o["source"] == "netting"]
    assert obs and obs[0]["amount"] == 4000


def test_rd_counts_in_networth(client):
    client.post("/api/recurring-deposits", json={"name": "RD", "monthly_amount": 500, "months_paid": 28,
                                                 "months_paid_as_of": date.today().isoformat()})
    s = client.get("/api/analytics/rds").json()
    assert s["totals"]["paid_so_far"] == 14000
    pos = client.get("/api/analytics/position").json()
    assert any(a["key"] == "deposits" and a["value"] == 14000 for a in pos["allocation"])
