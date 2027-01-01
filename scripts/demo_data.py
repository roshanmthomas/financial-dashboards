"""Create a SEPARATE demo database with fictional sample data for UI previews.

This never touches your real finance.db. It refuses to run if the target file
already exists or is named finance.db.

    python scripts/demo_data.py demo.db
    set MYFINANCE_DB=demo.db  (Windows)   |   export MYFINANCE_DB=demo.db
    uvicorn app.main:app --port 8000      (from the backend folder)

All names and amounts below are invented for demonstration.
"""
import os
import sys
from datetime import date, timedelta
from pathlib import Path


_ORIG: dict = {}


def demo_snapshot(c, months_ago: int, snap_date):
    """Demo only: scale balances/prices to fake an earlier month, capture, then restore."""
    if not _ORIG:
        _ORIG["acc"] = {a["id"]: a["current_balance"] for a in c.get("/api/accounts").json()}
        _ORIG["hold"] = {h["id"]: h["current_price"] for h in c.get("/api/holdings").json()}
    f_acc, f_h = 1 - 0.022 * months_ago, 1 - 0.03 * months_ago
    for aid, bal in _ORIG["acc"].items():
        c.patch(f"/api/accounts/{aid}", json={"current_balance": round(bal * f_acc, 2)})
    for hid, price in _ORIG["hold"].items():
        if price is not None:
            c.patch(f"/api/holdings/{hid}", json={"current_price": round(price * f_h, 2)})
    if snap_date:
        c.post("/api/snapshots/capture", json={"snapshot_date": snap_date})


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    target = Path(sys.argv[1]).expanduser().resolve()
    if target.name.lower() == "finance.db":
        print("Refusing to write demo data into a file named finance.db")
        return 1
    if target.exists():
        print(f"Refusing to overwrite existing file: {target}")
        return 1
    os.environ["MYFINANCE_DB"] = str(target)
    os.environ.setdefault("MYFINANCE_BACKUP_DIR", str(target.parent / "demo-backups"))
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
    from fastapi.testclient import TestClient

    from app.analytics import add_months, month_start
    from app.main import app

    c = TestClient(app)

    def post(path, body):
        r = c.post(f"/api/{path}", json=body)
        r.raise_for_status()
        return r.json()

    today = date.today()
    iso = lambda d: d.isoformat()  # noqa: E731
    sal = post("accounts", {"name": "Salary Account", "kind": "savings", "institution": "Demo Bank", "current_balance": 184250, "balance_as_of": iso(today)})
    post("accounts", {"name": "Emergency Fund", "kind": "savings", "institution": "Demo Bank", "current_balance": 300000, "balance_as_of": iso(today), "is_emergency_fund": True})
    post("accounts", {"name": "EPF", "kind": "epf", "current_balance": 612400, "balance_as_of": iso(today)})
    post("accounts", {"name": "PPF", "kind": "ppf", "current_balance": 245000, "balance_as_of": iso(today)})
    wal = post("accounts", {"name": "Wallet", "kind": "wallet", "current_balance": 3200, "balance_as_of": iso(today)})

    h1 = post("holdings", {"name": "Demo Nifty 50 Index Fund", "asset_class": "mutual_fund", "sub_category": "Index", "units": 4210.5, "invested_amount": 520000, "current_price": 148.2, "price_as_of": iso(today)})
    post("holdings", {"name": "Demo Flexi Cap Fund", "asset_class": "mutual_fund", "sub_category": "Flexi cap", "units": 3120, "invested_amount": 280000, "current_price": 101.6, "price_as_of": iso(today)})
    post("holdings", {"name": "Demo Gold ETF", "asset_class": "etf", "units": 900, "invested_amount": 52000, "current_price": 68.4, "price_as_of": iso(today)})
    post("holdings", {"name": "Demo Bank Ltd", "asset_class": "stock", "symbol": "DEMOBANK", "units": 120, "invested_amount": 186000, "current_price": 1712, "price_as_of": iso(today - timedelta(days=40))})
    post("holdings", {"name": "Demo Tech Ltd", "asset_class": "stock", "symbol": "DEMOTECH", "units": 60, "invested_amount": 96000, "current_price": 1498, "price_as_of": iso(today)})
    post("sips", {"name": "Demo Nifty 50 Index Fund", "holding_id": h1["id"], "amount": 15000, "day_of_month": 5, "account_id": sal["id"]})
    post("sips", {"name": "Demo Flexi Cap Fund", "amount": 10000, "day_of_month": 12})
    post("sips", {"name": "Demo Gold ETF", "asset_class": "etf", "amount": 3000, "day_of_month": 20, "confirmed": False})

    post("loans", {"name": "Car loan", "lender": "Demo Finance", "loan_type": "car", "principal": 800000, "outstanding_principal": 512000, "interest_rate": 9.1, "emi_amount": 16650, "emi_day": 7, "start_date": "2024-06-07", "tenure_months": 60})
    g = post("card-groups", {"bank": "Demo Bank", "shared_limit": 400000})
    c1 = post("credit-cards", {"group_id": g["id"], "name": "Demo Rewards", "last4": "4321", "network": "visa", "billing_day": 18, "due_day": 6, "outstanding": 42300, "statement_due": 38900, "outstanding_as_of": iso(today)})
    post("credit-cards", {"group_id": g["id"], "name": "Demo Travel", "last4": "9876", "network": "mastercard", "billing_day": 2, "due_day": 22, "outstanding": 18400, "outstanding_as_of": iso(today)})
    g2 = post("card-groups", {"bank": "Sample Bank", "shared_limit": 150000})
    post("credit-cards", {"group_id": g2["id"], "name": "Sample Cashback", "last4": "1111", "network": "rupay", "billing_day": 25, "due_day": 14, "outstanding": 61000, "statement_due": 55000})

    post("insurance-policies", {"name": "Term Plan", "insurer": "Demo Life", "policy_type": "term", "sum_assured": 15000000, "premium_amount": 18500, "premium_frequency": "annual", "next_due_date": iso(today + timedelta(days=40))})
    post("insurance-policies", {"name": "Family Health", "insurer": "Demo Health", "policy_type": "health", "sum_assured": 1000000, "premium_amount": 26400, "premium_frequency": "annual", "next_due_date": iso(today + timedelta(days=75))})
    post("insurance-policies", {"name": "Demo ULIP", "insurer": "Demo Life", "policy_type": "ulip", "sum_assured": 1200000, "premium_amount": 60000, "premium_frequency": "annual", "next_due_date": iso(today + timedelta(days=130)), "ulip_fund_value": 238000, "fund_value_as_of": iso(today)})
    post("insurance-policies", {"name": "LIC Endowment", "insurer": "LIC", "policy_type": "lic", "sum_assured": 500000, "premium_amount": 6200, "premium_frequency": "quarterly", "next_due_date": iso(today + timedelta(days=18))})
    post("insurance-policies", {"name": "Demo Growth ULIP", "insurer": "Demo Life", "policy_type": "ulip", "status": "lapsed", "sum_assured": 600000, "premium_amount": 4000, "premium_frequency": "monthly", "ulip_fund_value": 96000, "fund_value_as_of": iso(today)})
    post("recurring-deposits", {"name": "Demo RD · Savings", "monthly_amount": 5000, "day_of_month": 5, "months_paid": 22, "months_paid_as_of": iso(today), "tenure_months": 60})
    post("recurring-deposits", {"name": "Demo RD · Short plan", "monthly_amount": 2000, "day_of_month": 15, "months_paid": 30, "months_paid_as_of": iso(today), "tenure_months": 60, "plan_close_months": 36})

    p1 = post("people", {"name": "Friend A", "relationship_label": "Friend"})
    p2 = post("people", {"name": "Cousin B", "relationship_label": "Family"})
    post("person-entries", {"person_id": p1["id"], "entry_date": iso(today - timedelta(days=90)), "kind": "lent", "amount": 50000, "description": "Medical help"})
    post("person-entries", {"person_id": p1["id"], "entry_date": iso(today - timedelta(days=30)), "kind": "settlement_received", "amount": 20000})
    post("person-entries", {"person_id": p2["id"], "entry_date": iso(today - timedelta(days=50)), "kind": "borrowed", "amount": 15000, "description": "Trip advance"})
    post("loans", {"name": "Friend A's phone EMI", "lender": "Demo Bank", "loan_type": "consumer", "principal": 60000, "outstanding_principal": 40000, "interest_rate": 15, "emi_amount": 5400, "emi_day": 6, "start_date": iso(add_months(today, -4).replace(day=6)), "tenure_months": 12, "repayment_mode": "card_emi", "card_id": c1["id"], "for_person_id": p1["id"]})
    post("repayment-plans", {"person_id": p2["id"], "direction": "pay", "instalment_amount": 5000, "next_due_date": iso(today + timedelta(days=9))})

    post("goals", {"name": "Demo flat", "kind": "home", "target_amount": 9000000, "target_min_amount": 8000000, "current_amount": 650000, "target_date": iso(add_months(today, 36)), "priority": "high", "extra_costs_pct": 7})
    post("goals", {"name": "Emergency fund (6 months)", "target_amount": 450000, "target_date": iso(add_months(today, 8)), "priority": "high", "linked_account_id": 2})
    post("goals", {"name": "Europe holiday", "kind": "travel", "per_year": 1, "target_amount": 400000, "priority": "low"})
    post("goals", {"name": "Weekend trips", "kind": "travel", "per_year": 4, "target_amount": 0, "priority": "low"})
    g = post("goals", {"name": "New car", "kind": "vehicle", "target_amount": 900000, "target_date": iso(add_months(today, 30)), "priority": "medium"})
    post(f"goals/{g['id']}/pause", {})
    post("goals", {"name": "Wedding", "kind": "marriage", "target_amount": 0, "target_date": iso(add_months(today, 24)), "priority": "high"})
    for cat, amt, scope in [("Groceries", 14000, "all"), ("Dining", 6000, "all"), ("Rent", 32000, "shared"), ("Transport", 5000, "all"), ("Shopping", 8000, "all")]:
        post("budgets", {"category": cat, "monthly_amount": amt, "scope": scope})
    post("recurring-obligations", {"name": "House rent", "kind": "rent", "amount": 32000, "frequency": "monthly", "next_due_date": iso(today.replace(day=1) + timedelta(days=31 - today.day if today.day < 28 else 5))})
    post("allocation-targets", {"bucket": "mutual_funds", "target_pct": 35})
    post("allocation-targets", {"bucket": "stocks", "target_pct": 15})
    post("allocation-targets", {"bucket": "epf", "target_pct": 20})
    post("allocation-targets", {"bucket": "bank", "target_pct": 15})

    # Six months of transactions and snapshots
    import random

    random.seed(7)
    for i in range(5, -1, -1):
        m0 = add_months(month_start(today), -i)
        last_day = (add_months(m0, 1) - timedelta(days=1))
        cap = lambda d: min(d, today) if i == 0 else d  # noqa: E731
        base = {"account_id": sal["id"]}
        post("transactions", {**base, "txn_date": iso(cap(m0.replace(day=1))), "description": "Salary (net of EPF)", "amount": 168000, "txn_type": "income", "category": "Salary"})
        post("transactions", {**base, "txn_date": iso(cap(m0.replace(day=1))), "description": "EPF employee share", "amount": 7200, "txn_type": "investment", "category": "EPF", "deducted_at_source": True})
        if i == 0 and today.day < 3:
            continue
        rows = [
            ("Rent", 32000, "expense", "Rent", "shared", 3),
            ("Groceries", random.randint(9000, 15000), "expense", "Groceries", "shared", 9),
            ("Dining out", random.randint(3000, 8000), "expense", "Dining", "personal", 14),
            ("Fuel & cabs", random.randint(3000, 6000), "expense", "Transport", "personal", 16),
            ("Electricity & internet", random.randint(2500, 4200), "expense", "Utilities", "shared", 11),
            ("Online shopping", random.randint(2000, 12000), "expense", "Shopping", "personal", 21),
            ("Index fund SIP", 15000, "investment", "Mutual fund SIP", "personal", 5),
            ("Flexi cap SIP", 10000, "investment", "Mutual fund SIP", "personal", 12),
            ("Gold ETF", 3000, "investment", "ETF", "personal", 20),
            ("Car loan EMI", 16650, "loan_payment", "Car loan EMI", "personal", 7),
        ]
        for desc, amt, typ, cat, scope, day in rows:
            d = m0.replace(day=min(day, last_day.day))
            if d > today:
                continue
            post("transactions", {**base, "txn_date": iso(d), "description": desc, "amount": amt, "txn_type": typ, "category": cat, "scope": scope})
        d = m0.replace(day=min(25, last_day.day))
        if d <= today:
            post("transactions", {**base, "txn_date": iso(d), "description": "Top up wallet", "amount": 2000, "txn_type": "transfer", "category": "Account transfer", "to_account_id": wal["id"]})
        if i > 0:
            demo_snapshot(c, i, iso(last_day))
    demo_snapshot(c, 0, None)  # restore current balances

    # v29.9 demo: repeat charges, a fee, a card statement, friend money, tax details.
    for i in range(3):
        d = add_months(month_start(today), -i).replace(day=4)
        if d <= today:
            post("transactions", {"account_id": sal["id"], "txn_date": iso(d), "description": "DEMOFLIX subscription", "payee": "Demoflix", "amount": 649, "txn_type": "expense", "category": "Subscriptions", "payment_method": "card"})
    post("transactions", {"account_id": sal["id"], "txn_date": iso(today - timedelta(days=2)), "description": "Late payment fee + GST", "amount": 1180, "txn_type": "expense", "category": "Bank charges & interest"})
    post("transactions", {"account_id": sal["id"], "txn_date": iso(today - timedelta(days=1)), "description": "Concert tickets for Friend A", "amount": 2400, "txn_type": "expense", "category": "Entertainment", "scope": "for_person", "person_id": p1["id"]})
    post("person-entries", {"person_id": p1["id"], "entry_date": iso(today - timedelta(days=1)), "kind": "settlement_received", "amount": 3000, "account_id": sal["id"], "description": "UPI from Friend A"})
    gm = post("people", {"name": "Demo Grandma", "relationship_label": "Family"})
    post("transactions", {"txn_date": iso(today - timedelta(days=1)), "description": "Vegetables and milk for home", "amount": 1850, "txn_type": "expense", "category": "Groceries", "scope": "shared", "funded_by_person_id": gm["id"]})
    stmt = "Date,Transaction Details,Amount,Type\n" + "\n".join(
        f"{(today - timedelta(days=k)).strftime('%d/%m/%Y')},{desc},{amt},Dr"
        for k, desc, amt in [(3, "DEMOMART GROCERY", 2140), (5, "SWIGGY DEMO", 640), (6, "UBER DEMO TRIP", 380), (8, "AMAZON DEMO", 2899), (9, "LOCAL SHOP 12", 450)])
    c.post("/api/import/statement", json={"text": stmt, "card_id": c1["id"], "dry_run": False}).raise_for_status()
    c.put("/api/settings/salary", json={"usual_amount": 168000, "salary_day": 1}).raise_for_status()
    c.put("/api/settings/tax_profile", json={"gross_salary": 2400000, "tds_paid": 180000, "hra_exemption": 120000}).raise_for_status()
    c.put("/api/settings/planner", json={"current_age": 32, "retire_age": 55, "monthly_epf": 7200, "health_cover_target": 2000000, "gross_annual_salary": 2400000}).raise_for_status()
    post("capital-gains", {"name": "Demo Flexi Cap Fund units", "asset_type": "equity_mf", "buy_date": "2022-05-10", "sell_date": iso(today - timedelta(days=20)), "cost": 150000, "sale_value": 232000})
    # v29.29 demo: a subscription, and autopay for SIPs, a premium and the subscription.
    post("recurring-obligations", {"name": "Demoflix", "kind": "subscription", "amount": 649, "frequency": "monthly", "next_due_date": iso(add_months(month_start(today), 1).replace(day=4)), "pay_card_id": c1["id"], "autopay": True})
    items = [{"source": "sip", "id": s["id"], "account_id": sal["id"], "autopay": True} for s in c.get("/api/sips").json()]
    items += [{"source": "insurance", "id": p["id"], "card_id": c1["id"], "autopay": True} for p in c.get("/api/insurance-policies").json() if p["name"] == "LIC Endowment"]
    c.put("/api/autopay", json={"items": items}).raise_for_status()
    print(f"Demo database created at {target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
