"""Smoke-test every analytics, obligation and data endpoint with mixed data."""
from datetime import date, timedelta


def seed(c):
    d = date.today().isoformat()
    a = c.post("/api/accounts", json={"name": "Bank", "kind": "savings", "current_balance": 50000, "is_emergency_fund": True}).json()
    c.post("/api/holdings", json={"name": "Fund", "asset_class": "mutual_fund", "invested_amount": 1000})
    c.post("/api/sips", json={"name": "Fund SIP", "amount": 1000, "frequency": "quarterly", "start_date": d})
    c.post("/api/goals", json={"name": "Car", "target_amount": 100000, "target_date": (date.today() + timedelta(days=400)).isoformat()})
    c.post("/api/budgets", json={"category": "Groceries", "monthly_amount": 5000})
    c.post("/api/allocation-targets", json={"bucket": "bank", "target_pct": 50})
    c.post("/api/recurring-obligations", json={"name": "Rent", "amount": 1000, "next_due_date": d})
    c.post("/api/transactions", json={"txn_date": d, "description": "Food", "amount": 300, "txn_type": "expense", "category": "Groceries", "account_id": a["id"]})
    return a


ENDPOINTS = [
    "/api/health", "/api/meta", "/api/analytics/overview", "/api/analytics/position", "/api/analytics/networth-history",
    "/api/analytics/cashflow?months=6", "/api/analytics/month-summary", "/api/analytics/investment-contributions",
    "/api/analytics/portfolio", "/api/analytics/sips", "/api/analytics/credit", "/api/analytics/loans", "/api/analytics/people",
    "/api/analytics/budgets", "/api/analytics/allocation-review", "/api/analytics/forecast?monthly_savings=1000",
    "/api/analytics/expense-report", "/api/analytics/quality", "/api/obligations/upcoming?days=120", "/api/data/info",
    "/api/data/history", "/api/data/backups",
]


def test_all_endpoints_respond(client):
    seed(client)
    for ep in ENDPOINTS + ["/api/auth/status"]:
        r = client.get(ep)
        assert r.status_code == 200, (ep, r.text)


def test_holding_without_price_is_flagged_and_valued_at_cost(client):
    seed(client)
    pf = client.get("/api/analytics/portfolio").json()
    assert pf["holdings"][0]["valued_at_cost"] is True
    assert any(q["title"] == "Holdings valued at cost" for q in client.get("/api/analytics/quality").json())


def test_budget_actuals_and_allocation_drift(client):
    seed(client)
    b = client.get("/api/analytics/budgets").json()["rows"][0]
    assert b["actual"] == 300 and b["remaining"] == 4700
    rows = {r["bucket"]: r for r in client.get("/api/analytics/allocation-review").json()["rows"]}
    assert rows["bank"]["target_pct"] == 50 and rows["bank"]["actual_pct"] is not None


def test_validation_rejects_bad_values(client):
    assert client.post("/api/accounts", json={"name": "X", "kind": "crypto"}).status_code == 422
    assert client.post("/api/holdings", json={"name": "X", "invested_amount": -5}).status_code == 422
    assert client.post("/api/sips", json={"name": "X", "amount": 100, "day_of_month": 40}).status_code == 422
    assert client.post("/api/transactions", json={"txn_date": "2026-01-01", "description": "x", "amount": 0, "txn_type": "expense"}).status_code == 422
    assert client.post("/api/accounts", json={"name": "X", "unknown_field": 1}).status_code == 422


def test_forecast_without_history_is_not_invented(client):
    r = client.get("/api/analytics/forecast").json()
    assert r["available"] is False
