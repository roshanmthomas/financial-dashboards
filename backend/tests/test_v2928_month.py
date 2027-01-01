"""v29.28: My Month. One month read top to bottom, rows behind it, and ideas to spend less.

Demo figures only; these run on a temporary database.
"""
from datetime import date

import pytest

from app.analytics import add_months, month_key


def post(client, path, body):
    r = client.post(f"/api/{path}", json=body)
    assert r.status_code in (200, 201), r.text
    return r.json()


def spend(client, on, what, amount, category, kind="expense"):
    return post(client, "transactions", {"txn_date": on.isoformat(), "description": what, "amount": amount,
                                         "txn_type": kind, "category": category})


@pytest.fixture()
def last_month(client):
    """Four finished months; the latest has a shopping jump and a late fee."""
    first = date.today().replace(day=1)
    months = [add_months(first, -i) for i in range(4, 0, -1)]
    for d in months:
        spend(client, d.replace(day=2), "Salary", 100000, "Salary", "income")
        spend(client, d.replace(day=3), "House rent", 20000, "Rent")
        spend(client, d.replace(day=5), "Index fund SIP", 10000, "Mutual fund SIP", "investment")
        spend(client, d.replace(day=9), "Online shopping", 4000, "Shopping")
    last = months[-1]
    spend(client, last.replace(day=12), "More shopping", 6000, "Shopping")
    spend(client, last.replace(day=20), "Late payment fee", 590, "Bank charges & interest")
    return month_key(last)


def _adds_up(d):
    return round(d["income"] - d["fixed_bills"] - d["personal"] - d["invested"] - d["emis"] - d["repaid_people"]
                 - d["still_due"] - d["own_share"] + d["friends_cover"], 2)


def test_statement_adds_up_and_matches_every_other_page(client, last_month):
    d = client.get(f"/api/money/month?month={last_month}").json()
    assert d["state"] == "past" and d["has_records"]
    assert d["salary"] == d["income"] == 100000
    assert d["fixed_bills"] == 20000 and d["personal"] == 10590
    assert d["spent"] == d["fixed_bills"] + d["personal"]
    assert _adds_up(d) == d["left"] == 59410
    q = f"?month={last_month}"
    assert client.get(f"/api/money/plan{q}").json()["left"] == d["left"]
    assert client.get(f"/api/money/expenses{q}").json()["total"] == d["spent"]
    assert client.get(f"/api/money/flow{q}").json()["spent"] == d["spent"]
    s = client.get(f"/api/analytics/month-summary{q}").json()
    assert (s["income"], s["expenses"]) == (d["income"], d["spent"])
    ov = client.get(f"/api/analytics/overview{q}").json()
    assert ov["kpis"]["monthly_expenses"]["value"] == d["spent"]
    assert d["trend"][-1]["month"] == last_month and len(d["trend"]) == 6


def test_ideas_come_from_real_spends_and_never_double_count(client, last_month):
    s = client.get(f"/api/money/month?month={last_month}").json()["save_more"]
    by = {i["kind"]: i for i in s["ideas"]}
    assert s["based_on"] == last_month
    assert by["fees"]["save"] == 590
    shop = by["above_usual"]
    assert shop["category"] == "Shopping" and shop["usual"] == 4000 and shop["save"] == 6000
    cats = [i["category"] for i in s["ideas"] if i["category"]]
    assert len(cats) == len(set(cats))  # a category is offered once
    assert "Rent" not in cats  # a fixed bill is not something to trim
    assert s["total"] == sum(i["save"] for i in s["ideas"])


def test_month_rows_are_the_rows_behind_the_totals(client, last_month):
    ids = set(client.get(f"/api/money/month-rows?month={last_month}").json()["ids"])
    rows = [t for t in client.get("/api/transactions").json() if t["id"] in ids]
    assert {t["txn_date"][:7] for t in rows} == {last_month}
    d = client.get(f"/api/money/month?month={last_month}").json()
    assert sum(t["amount"] for t in rows if t["txn_type"] == "expense") == d["spent"]


def test_empty_month_says_so(client):
    d = client.get("/api/money/month?month=2020-02").json()
    assert d["has_records"] is False and d["income"] == d["spent"] == 0 and d["save_more"]["ideas"] == []


def test_paused_goal_is_not_the_one_to_save_for(client, last_month):
    post(client, "goals", {"name": "Bike", "target_amount": 50000, "priority": "high", "paused": True})
    post(client, "goals", {"name": "Trip", "target_amount": 30000, "priority": "low"})
    assert client.get(f"/api/money/month?month={last_month}").json()["save_more"]["goal"]["name"] == "Trip"


def test_finished_month_checklist_ignores_later_bills(client, last_month):
    """A bill overdue this month is not a reason the finished month is open."""
    today = date.today()
    post(client, "recurring-obligations", {"name": "School fees", "kind": "fee", "amount": 3000, "frequency": "monthly",
                                           "next_due_date": today.replace(day=1).isoformat()})
    items = {c["id"]: c for c in client.get(f"/api/money/close?month={last_month}").json()["checklist"]}
    overdue = next(c for c in items.values() if c["label"] == "Nothing overdue")
    assert overdue["done"]
