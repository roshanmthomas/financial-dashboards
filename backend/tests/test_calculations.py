"""Financial calculation rules (see docs/CALCULATIONS.md)."""
from datetime import date, timedelta

from app.analytics import add_months, month_key


def post(c, path, body):
    r = c.post(f"/api/{path}", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def test_empty_database_has_no_invented_values(client):
    ov = client.get("/api/analytics/overview").json()
    assert ov["kpis"]["net_worth"]["value"] == 0
    for k in ov["kpis"].values():
        assert k["comparison"] is None
        assert k["spark"] is None
    assert client.get("/api/analytics/networth-history").json() == []


def test_net_worth_assets_minus_liabilities(client):
    post(client, "accounts", {"name": "Savings", "kind": "savings", "current_balance": 100000})
    post(client, "accounts", {"name": "EPF", "kind": "epf", "current_balance": 250000})
    post(client, "holdings", {"name": "Index Fund", "asset_class": "mutual_fund", "units": 100,
                              "invested_amount": 10000, "current_price": 150})
    post(client, "loans", {"name": "Car", "principal": 500000, "outstanding_principal": 200000, "emi_amount": 10000})
    g = post(client, "card-groups", {"bank": "HDFC", "shared_limit": 300000})
    post(client, "credit-cards", {"group_id": g["id"], "name": "Card A", "outstanding": 5000})
    pos = client.get("/api/analytics/position").json()
    assert pos["total_assets"] == 100000 + 250000 + 15000
    assert pos["total_liabilities"] == 200000 + 5000
    assert pos["net_worth"] == pos["total_assets"] - pos["total_liabilities"]
    assert pos["total_investments"] == 250000 + 15000  # bank balance is not an investment


def test_insurance_cover_is_not_an_asset_only_ulip_fund_value(client):
    post(client, "insurance-policies", {"name": "Term", "policy_type": "term", "sum_assured": 10000000, "premium_amount": 12000})
    post(client, "insurance-policies", {"name": "LIC Jeevan", "policy_type": "lic", "sum_assured": 500000, "premium_amount": 20000})
    post(client, "insurance-policies", {"name": "ULIP", "policy_type": "ulip", "sum_assured": 1000000,
                                        "premium_amount": 50000, "ulip_fund_value": 180000})
    pos = client.get("/api/analytics/position").json()
    assert pos["total_assets"] == 180000
    assert pos["asset_breakdown"]["ulips"] == 180000


def test_shared_credit_limit_counted_once_per_bank(client):
    g = post(client, "card-groups", {"bank": "ICICI", "shared_limit": 200000})
    post(client, "credit-cards", {"group_id": g["id"], "name": "Amazon Pay", "outstanding": 30000})
    post(client, "credit-cards", {"group_id": g["id"], "name": "Coral", "outstanding": 20000})
    cs = client.get("/api/analytics/credit").json()
    assert cs["totals"]["total_limit"] == 200000
    assert cs["groups"][0]["utilisation_pct"] == 25.0
    assert cs["totals"]["available"] == 150000


def test_portfolio_gain_and_return_handle_zero_invested(client):
    post(client, "holdings", {"name": "A", "asset_class": "stock", "units": 10, "invested_amount": 1000, "current_price": 120})
    post(client, "holdings", {"name": "Bonus shares", "asset_class": "stock", "units": 5, "invested_amount": 0, "current_price": 100})
    pf = client.get("/api/analytics/portfolio").json()
    rows = {h["name"]: h for h in pf["holdings"]}
    assert rows["A"]["gain"] == 200 and rows["A"]["return_pct"] == 20.0
    assert rows["Bonus shares"]["return_pct"] is None
    assert pf["totals"]["gain"] == 700


def test_cash_flow_excludes_transfers_reversed_and_deducted_at_source(client):
    today = date.today()
    a = post(client, "accounts", {"name": "Bank", "kind": "savings"})
    b = post(client, "accounts", {"name": "Wallet", "kind": "wallet"})
    base = {"txn_date": today.isoformat(), "account_id": a["id"]}
    post(client, "transactions", {**base, "description": "Salary (net)", "amount": 100000, "txn_type": "income", "category": "Salary"})
    post(client, "transactions", {**base, "description": "EPF from salary", "amount": 3600, "txn_type": "investment",
                                  "category": "EPF", "deducted_at_source": True})
    post(client, "transactions", {**base, "description": "Rent", "amount": 25000, "txn_type": "expense", "category": "Rent", "scope": "shared"})
    post(client, "transactions", {**base, "description": "Food", "amount": 5000, "txn_type": "expense", "category": "Dining"})
    post(client, "transactions", {**base, "description": "SIP", "amount": 20000, "txn_type": "investment", "category": "Mutual fund SIP"})
    post(client, "transactions", {**base, "description": "EMI", "amount": 10000, "txn_type": "loan_payment"})
    post(client, "transactions", {**base, "description": "Move", "amount": 7000, "txn_type": "transfer", "to_account_id": b["id"]})
    post(client, "transactions", {**base, "description": "Voided", "amount": 9999, "txn_type": "expense", "status": "reversed"})
    s = client.get(f"/api/analytics/month-summary?month={month_key(today)}").json()
    assert s["income"] == 100000
    assert s["expenses"] == 30000
    assert s["investment"] == 20000  # EPF deducted at source not deducted again
    assert s["loan_payment"] == 10000
    assert s["cash_left"] == 100000 - 30000 - 20000 - 10000
    # v29.16: saved = invested + loan principal (unknown here: no loan) + kept in the bank
    assert s["savings"] == 20000 + 40000
    assert s["savings_rate"] == 60.0


def test_transfer_requires_destination(client):
    a = post(client, "accounts", {"name": "Bank", "kind": "savings"})
    r = client.post("/api/transactions", json={"txn_date": date.today().isoformat(), "description": "x", "amount": 10,
                                               "txn_type": "transfer", "account_id": a["id"]})
    assert r.status_code == 422


def test_receivables_reduced_by_settlements_not_double_counted(client):
    p = post(client, "people", {"name": "Friend"})
    d = date.today().isoformat()
    post(client, "person-entries", {"person_id": p["id"], "entry_date": d, "kind": "lent", "amount": 10000})
    post(client, "person-entries", {"person_id": p["id"], "entry_date": d, "kind": "settlement_received", "amount": 4000})
    post(client, "person-entries", {"person_id": p["id"], "entry_date": d, "kind": "borrowed", "amount": 1000})
    post(client, "person-entries", {"person_id": p["id"], "entry_date": d, "kind": "offset", "amount": 1000})
    bal = client.get("/api/analytics/people").json()[0]
    assert bal["net"] == 5000 and bal["receivable"] == 5000 and bal["payable"] == 0
    assert client.get("/api/analytics/position").json()["receivables"] == 5000


def test_loan_mark_paid_and_reverse(client):
    ln = post(client, "loans", {"name": "Home", "principal": 1000000, "outstanding_principal": 800000,
                                "emi_amount": 15000, "emi_day": 5})
    due = date.today().replace(day=5).isoformat()
    r = client.post(f"/api/loans/{ln['id']}/pay", json={"payment_date": date.today().isoformat(), "amount": 15000,
                                                         "principal_component": 9000, "interest_component": 6000, "due_date": due})
    assert r.status_code == 200, r.text
    assert r.json()["outstanding_principal"] == 791000
    dup = client.post(f"/api/loans/{ln['id']}/pay", json={"payment_date": date.today().isoformat(), "amount": 15000,
                                                           "principal_component": 9000, "interest_component": 6000, "due_date": due})
    assert dup.status_code == 422
    pid = r.json()["payment"]["id"]
    rev = client.post(f"/api/loan-payments/{pid}/reverse")
    assert rev.json()["outstanding_principal"] == 800000
    assert client.post(f"/api/loan-payments/{pid}/reverse").status_code == 422
    txns = client.get("/api/transactions").json()
    assert txns[0]["status"] == "reversed"
    assert client.delete(f"/api/loan-payments/{pid}").status_code in (404, 405)


def test_snapshot_history_is_never_synthesised(client):
    post(client, "accounts", {"name": "Bank", "kind": "savings", "current_balance": 5000})
    first = client.post("/api/snapshots/capture", json={"snapshot_date": "2026-01-31"}).json()
    assert first["status"] == "created"
    assert client.post("/api/snapshots/capture", json={"snapshot_date": "2026-01-31"}).json()["status"] == "exists"
    client.post("/api/snapshots/capture", json={"snapshot_date": "2026-04-30"})
    hist = client.get("/api/analytics/networth-history").json()
    assert [h["month"] for h in hist] == ["2026-01", "2026-04"]  # gap is not filled


def test_previous_month_comparison_only_when_snapshot_exists(client):
    post(client, "accounts", {"name": "Bank", "kind": "savings", "current_balance": 5000})
    ov = client.get("/api/analytics/overview").json()
    assert ov["kpis"]["net_worth"]["comparison"] is None
    prev = add_months(date.today().replace(day=1), -1)
    client.post("/api/snapshots/capture", json={"snapshot_date": prev.isoformat()})
    client.patch("/api/accounts/1", json={"current_balance": 6000})
    acc = client.get("/api/accounts").json()[0]
    client.patch(f"/api/accounts/{acc['id']}", json={"current_balance": 6000})
    ov = client.get("/api/analytics/overview").json()
    assert ov["kpis"]["net_worth"]["comparison"]["change"] == 1000
    assert ov["kpis"]["net_worth"]["comparison"]["change_pct"] == 20.0


def test_obligations_generated_from_confirmed_schedules(client):
    today = date.today()
    post(client, "sips", {"name": "Flexi cap", "amount": 5000, "day_of_month": (today + timedelta(days=3)).day})
    post(client, "insurance-policies", {"name": "LIC", "policy_type": "lic", "premium_amount": 12000,
                                        "premium_frequency": "annual", "next_due_date": (today + timedelta(days=10)).isoformat()})
    g = post(client, "card-groups", {"bank": "SBI", "shared_limit": 100000})
    post(client, "credit-cards", {"group_id": g["id"], "name": "SBI Card", "outstanding": 8000, "due_day": (today + timedelta(days=5)).day})
    obs = client.get("/api/obligations/upcoming?days=40").json()
    kinds = {o["kind"] for o in obs}
    assert {"Mutual fund SIP", "LIC premium", "Credit card payment"} <= kinds
    card = next(o for o in obs if o["kind"] == "Credit card payment")
    assert card["estimated"] is True  # no statement amount recorded
    lic = next(o for o in obs if o["kind"] == "LIC premium")
    client.post("/api/obligations/mark", json={"source": "insurance", "source_id": lic["source_id"], "due_date": lic["due_date"]})
    lic2 = next(o for o in client.get("/api/obligations/upcoming?days=40").json() if o["kind"] == "LIC premium")
    assert lic2["status"] == "paid"
