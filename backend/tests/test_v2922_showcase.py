"""v29.22 showcase endpoints are read-only and restate existing calculations."""
from datetime import date


def _seed(client):
    acc = client.post("/api/accounts", json={"name": "Bank", "kind": "savings", "current_balance": 50000}).json()
    today = date.today().isoformat()
    client.post("/api/transactions", json={"txn_date": today, "description": "Salary", "amount": 100000, "txn_type": "income", "category": "Salary", "account_id": acc["id"]})
    client.post("/api/transactions", json={"txn_date": today, "description": "Groceries", "amount": 12000, "txn_type": "expense", "category": "Groceries", "account_id": acc["id"]})
    client.post("/api/transactions", json={"txn_date": today, "description": "Index SIP", "amount": 20000, "txn_type": "investment", "category": "Mutual fund SIP", "account_id": acc["id"]})
    return acc


def _counts(client):
    return {r: len(client.get(f"/api/{r}").json()) for r in ("transactions", "accounts", "goals", "loans")}


def test_story_restates_monthly_expense_and_writes_nothing(client):
    _seed(client)
    before = _counts(client)
    bal = client.get("/api/accounts").json()[0]["current_balance"]
    story = client.get("/api/showcase/story").json()
    exp = client.get("/api/money/monthly-expense").json()
    text = " ".join(x["text"] for x in story["sentences"])
    assert "₹1,00,000" in text and "₹12,000" in text
    spent = [x for x in story["sentences"] if x["page"] == "/expenses"][0]
    assert spent["figures"]["Spent"] == exp["total"]
    assert _counts(client) == before
    assert client.get("/api/accounts").json()[0]["current_balance"] == bal


def test_story_for_empty_month_does_not_invent(client):
    story = client.get("/api/showcase/story?month=2020-01").json()
    assert len(story["sentences"]) == 1 and "never fills in" in story["sentences"][0]["text"]


def test_achievements_only_from_records(client):
    assert client.get("/api/showcase/achievements").json() == []
    _seed(client)
    ids = [a["id"] for a in client.get("/api/showcase/achievements").json()]
    assert "first_investment" in ids
    assert not any(i.startswith("nw_") for i in ids)  # no snapshots -> no net-worth milestones


def test_what_if_is_labelled_projection_and_read_only(client):
    _seed(client)
    before = _counts(client)
    r = client.get("/api/showcase/what-if?monthly_investment=10000&annual_return_pct=0&years=2").json()
    assert r["projection"] is True and "Projection" in r["label"]
    assert r["rows"][-1]["new_money"] == 240000
    assert r["end_value"] == round(r["start_investments"] + 240000, 2)  # 0% return: no growth
    assert _counts(client) == before
