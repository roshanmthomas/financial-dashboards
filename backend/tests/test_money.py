"""v29.9: money flow, month-end close, friend money, leaks, safe to spend, tax, statement import.

Demo figures only; these run on a temporary database.
"""
from datetime import date, timedelta

from app import tax
from app.analytics import month_key


def post(client, path, body, code=(200, 201)):
    r = client.post(f"/api/{path}", json=body)
    assert r.status_code in code, r.text
    return r.json()


def _bank(client, balance=50000.0, as_of=None):
    return post(client, "accounts", {"name": "Demo bank", "kind": "savings", "current_balance": balance,
                                     "balance_as_of": (as_of or date.today() - timedelta(days=1)).isoformat()})


def test_friend_repayment_into_bank_moves_balance_not_cash_flow(client):
    bank = _bank(client)
    p = post(client, "people", {"name": "Demo friend"})
    before = client.get("/api/analytics/month-summary").json()
    e = post(client, "person-entries", {"person_id": p["id"], "entry_date": date.today().isoformat(),
                                        "kind": "settlement_received", "amount": 2000, "account_id": bank["id"]})
    assert e["transaction_id"]
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 52000
    after = client.get("/api/analytics/month-summary").json()
    assert after["income"] == before["income"]  # a repayment is not income
    lent = post(client, "person-entries", {"person_id": p["id"], "entry_date": date.today().isoformat(),
                                           "kind": "lent", "amount": 500, "account_id": bank["id"]})
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 51500
    # Editing the amount re-applies; deleting undoes.
    client.patch(f"/api/person-entries/{lent['id']}", json={"amount": 700})
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 51300
    client.delete(f"/api/person-entries/{lent['id']}")
    client.delete(f"/api/person-entries/{e['id']}")
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 50000
    flow = client.get("/api/money/flow").json()
    assert flow["total_in"] == 0


def test_spend_for_a_friend_is_lent_not_my_spending(client):
    bank = _bank(client)
    p = post(client, "people", {"name": "Demo friend"})
    post(client, "transactions", {"txn_date": date.today().isoformat(), "description": "Movie tickets for friend",
                                  "amount": 600, "txn_type": "expense", "category": "Entertainment",
                                  "scope": "for_person", "person_id": p["id"], "account_id": bank["id"]})
    month = client.get("/api/analytics/month-summary").json()
    assert month["expenses"] == 0
    people = {x["id"]: x for x in client.get("/api/analytics/people").json()}
    assert people[p["id"]]["receivable"] == 600
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 49400
    flow = client.get("/api/money/flow").json()
    assert any(u["key"] == "ppl:paid_for" and u["amount"] == 600 for u in flow["uses"])
    r = client.post("/api/transactions", json={"txn_date": date.today().isoformat(), "description": "x", "amount": 1,
                                               "txn_type": "expense", "scope": "for_person"})
    assert r.status_code == 422


def test_month_end_close_finds_and_books_the_gap(client):
    today = date.today()
    first = today.replace(day=1)
    bank = _bank(client, 40000, as_of=first - timedelta(days=1))
    key = month_key(today)
    rec = client.get(f"/api/money/close?month={key}").json()
    assert rec["accounts"][0]["status"] == "missing"
    post(client, "transactions", {"txn_date": first.isoformat(), "description": "Salary", "amount": 100000,
                                  "txn_type": "income", "category": "Salary", "account_id": bank["id"]})
    post(client, "transactions", {"txn_date": first.isoformat(), "description": "Rent", "amount": 20000,
                                  "txn_type": "expense", "category": "Rent", "account_id": bank["id"]})
    # Opening 40,000 + 1,00,000 - 20,000 = 1,20,000 expected; the bank says 1,10,000.
    rec = post(client, "money/close/balances", {"month": key, "balances": [
        {"account_id": bank["id"], "opening": 40000, "closing": 110000}]})
    row = rec["accounts"][0]
    assert row["expected"] == 120000 and row["gap"] == 10000 and row["status"] == "untracked_out"
    assert rec["untracked_out"] == 10000
    flow = client.get(f"/api/money/flow?month={key}").json()
    assert any(u["key"] == "gap:out" and u["amount"] == 10000 for u in flow["uses"])
    bal = client.get(f"/api/accounts/{bank['id']}").json()["current_balance"]
    post(client, "money/close/book-gap", {"month": key, "account_id": bank["id"]})
    rec = client.get(f"/api/money/close?month={key}").json()
    assert rec["accounts"][0]["status"] == "ok"
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == bal  # booked row moves nothing
    checks = {c["id"]: c for c in rec["checklist"]}
    assert checks["salary"]["done"] and checks["gaps"]["done"]


def test_flow_and_buckets_add_up(client):
    bank = _bank(client)
    d = date.today().isoformat()
    for desc, amt, typ, cat in [("Salary", 100000, "income", "Salary"), ("Rent", 25000, "expense", "Rent"),
                                ("Swiggy", 3000, "expense", "Dining"), ("SIP", 10000, "investment", "Mutual fund SIP")]:
        post(client, "transactions", {"txn_date": d, "description": desc, "amount": amt, "txn_type": typ,
                                      "category": cat, "account_id": bank["id"]})
    flow = client.get("/api/money/flow").json()
    assert flow["total_in"] == 100000
    assert flow["kept"] == 62000
    assert sum(u["amount"] for u in flow["uses"]) == 100000
    b = {x["bucket"]: x for x in client.get("/api/money/buckets").json()["buckets"]}
    assert b["needs"]["amount"] == 25000 and b["wants"]["amount"] == 3000 and b["savings"]["amount"] == 10000


def test_leaks_find_repeat_charges_and_fees(client):
    bank = _bank(client)
    today = date.today()
    for i in range(3):
        d = (today.replace(day=1) - timedelta(days=28 * i)).replace(day=5)
        post(client, "transactions", {"txn_date": d.isoformat(), "description": "NETFLIX.COM", "amount": 649,
                                      "txn_type": "expense", "category": "Subscriptions", "account_id": bank["id"]})
    post(client, "transactions", {"txn_date": today.isoformat(), "description": "Late payment fee", "amount": 1200,
                                  "txn_type": "expense", "category": "Bank charges & interest", "account_id": bank["id"]})
    out = client.get("/api/money/leaks").json()
    kinds = {i["kind"]: i for i in out["items"]}
    assert kinds["subscriptions"]["rows"][0]["monthly"] == 649
    assert kinds["fees"]["amount"] == 1200
    assert "true_cost" in out


def test_safe_to_spend(client):
    _bank(client, 30000, as_of=date.today())
    client.put("/api/settings/salary", json={"salary_day": 28, "usual_amount": 131000})
    s = client.get("/api/money/safe-to-spend").json()
    assert s["spendable"] == 30000 and s["safe"] == 30000 - s["due_total"]
    assert s["next_salary"].endswith("-28") or int(s["next_salary"][-2:]) <= 28
    assert client.put("/api/settings/salary", json={"salary_day": 40}).status_code == 422


def test_tax_regimes():
    assert tax.slab_tax(1725000, tax.NEW_SLABS) == 145000
    assert tax.slab_tax(1200000, tax.NEW_SLABS) == 60000
    assert tax.slab_tax(1000000, tax.OLD_SLABS) == 112500


def test_tax_view_uses_profile_and_kosh_rows(client):
    r = client.get("/api/tax").json()
    assert r["ready"] is False and r["missing"]
    client.put("/api/settings/tax_profile", json={"gross_salary": 1800000, "tds_paid": 100000})
    r = client.get("/api/tax").json()
    assert r["new"]["taxable_income"] == 1725000
    assert r["new"]["total_tax"] == 150800  # 1,45,000 + 4% cess
    assert r["old"]["standard_deduction"] == 50000
    assert r["remaining"] == r[r["chosen"]]["total_tax"] - 100000
    assert client.put("/api/settings/tax_profile", json={"nope": 1}).status_code == 422
    # Rebate: up to ₹12 lakh taxable, no tax in the new regime.
    client.put("/api/settings/tax_profile", json={"gross_salary": 1275000})
    assert client.get("/api/tax").json()["new"]["total_tax"] == 0


def test_capital_gains(client):
    client.put("/api/settings/tax_profile", json={"gross_salary": 1000000})
    start, _, _ = tax.tax_year(date.today())
    sell = start + timedelta(days=10)
    post(client, "capital-gains", {"name": "Demo fund", "asset_type": "equity_mf", "buy_date": "2020-01-01",
                                   "sell_date": sell.isoformat(), "cost": 100000, "sale_value": 325000})
    cg = client.get("/api/tax").json()["capital_gains"]
    assert cg["ltcg_equity"] == 225000 and cg["special_tax"] == 12500  # (2.25L - 1.25L) x 12.5%


CARD_CSV = """Statement for card XX1234
Name,Demo
Date,Transaction Details,Amount (INR),Type
01/11/2026,SWIGGY BANGALORE,450.00,Dr
02/11/2026,NETFLIX.COM,649.00,Dr
03/11/2026,PAYMENT RECEIVED - THANK YOU,5000.00,Cr
04/11/2026,AMAZON REFUND,300.00,Cr
05/11/2026,SOME SHOP,1200.00,Dr
"""


def test_statement_import(client):
    g = post(client, "card-groups", {"bank": "Demo bank", "shared_limit": 100000})
    c = post(client, "credit-cards", {"name": "Demo card", "group_id": g["id"], "outstanding": 2000})
    dry = post(client, "import/statement", {"text": CARD_CSV, "card_id": c["id"], "dry_run": True})
    assert dry["found"] == 5 and dry["added"] == 4 and dry["skipped"] == 1
    cats = {r["description"]: r["category"] for r in dry["rows"]}
    assert cats["SWIGGY BANGALORE"] == "Dining" and cats["NETFLIX.COM"] == "Subscriptions"
    assert cats["SOME SHOP"] is None and cats["AMAZON REFUND"] == "Refund"
    post(client, "import/statement", {"text": CARD_CSV, "card_id": c["id"], "dry_run": False})
    assert client.get(f"/api/credit-cards/{c['id']}").json()["outstanding"] == 2000  # statement already had them
    again = post(client, "import/statement", {"text": CARD_CSV, "card_id": c["id"], "dry_run": True})
    assert again["added"] == 0
    spend = client.get("/api/money/card-spend?month=2026-11").json()
    assert spend["cards"][0]["total"] == 2299
    post(client, "category-rules", {"pattern": "some shop", "category": "Household", "txn_type": "expense"})
    assert client.get("/api/categorise?text=SOME SHOP 123").json()["category"] == "Household"


def test_search(client):
    bank = _bank(client)
    post(client, "transactions", {"txn_date": date.today().isoformat(), "description": "Zepto groceries",
                                  "amount": 812, "txn_type": "expense", "account_id": bank["id"]})
    res = client.get("/api/search?q=zepto").json()
    assert res and res[0]["type"] == "transaction"
    assert any(r["type"] == "account" for r in client.get("/api/search?q=demo").json())


def test_spend_paid_with_someones_money(client):
    bank = _bank(client)
    amma = post(client, "people", {"name": "Demo grandma"})
    t = post(client, "transactions", {"txn_date": date.today().isoformat(), "description": "Groceries for home",
                                      "amount": 1500, "txn_type": "expense", "category": "Groceries",
                                      "funded_by_person_id": amma["id"], "account_id": bank["id"]})
    # My spending, but my bank did not move, and I owe her 1,500.
    assert client.get("/api/analytics/month-summary").json()["expenses"] == 1500
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 50000
    people = {x["id"]: x for x in client.get("/api/analytics/people").json()}
    assert people[amma["id"]]["payable"] == 1500
    client.patch(f"/api/transactions/{t['id']}", json={"amount": 2000})
    people = {x["id"]: x for x in client.get("/api/analytics/people").json()}
    assert people[amma["id"]]["payable"] == 2000
    client.delete(f"/api/transactions/{t['id']}")
    people = {x["id"]: x for x in client.get("/api/analytics/people").json()}
    assert people[amma["id"]]["payable"] == 0
    exp = client.get("/api/money/expenses").json()
    assert exp["total"] == 0


def test_month_plan_subtracts_commitments_without_entering_them(client):
    bank = _bank(client)
    today = date.today()
    post(client, "transactions", {"txn_date": today.replace(day=1).isoformat(), "description": "Salary",
                                  "amount": 131000, "txn_type": "income", "category": "Salary", "account_id": bank["id"]})
    post(client, "transactions", {"txn_date": today.replace(day=1).isoformat(), "description": "Groceries",
                                  "amount": 6000, "txn_type": "expense", "category": "Groceries", "account_id": bank["id"]})
    post(client, "sips", {"name": "Demo index fund", "amount": 5000, "day_of_month": 28})
    post(client, "recurring-deposits", {"name": "Demo RD", "monthly_amount": 2000, "day_of_month": 27,
                                        "months_paid": 3, "months_paid_as_of": today.isoformat(), "tenure_months": 60})
    plan = client.get("/api/money/plan").json()
    assert plan["still_due"] == 7000
    assert plan["left"] == 131000 - 6000 - 7000
    ov = client.get("/api/analytics/overview").json()
    assert ov["secondary"]["left_this_month"] == plan["left"]
    # A SIP instalment recorded by hand is not counted twice.
    post(client, "transactions", {"txn_date": today.replace(day=1).isoformat(), "description": "Index fund SIP",
                                  "amount": 5000, "txn_type": "investment", "category": "Mutual fund SIP", "account_id": bank["id"]})
    plan = client.get("/api/money/plan").json()
    assert plan["still_due"] == 2000 and plan["left"] == 131000 - 6000 - 5000 - 2000
    flow = client.get("/api/money/flow").json()
    assert any(u["key"] == "due" and u["amount"] == 2000 for u in flow["uses"])
    assert flow["kept"] == plan["left"]


def test_close_card_removes_it_and_its_bank_limit(client):
    g = post(client, "card-groups", {"bank": "Demo closing bank", "shared_limit": 50000})
    c = post(client, "credit-cards", {"name": "Demo old card", "group_id": g["id"], "outstanding": 500})
    g2 = post(client, "card-groups", {"bank": "Demo kept bank", "shared_limit": 100000})
    post(client, "credit-cards", {"name": "Demo kept card", "group_id": g2["id"], "outstanding": 0})
    assert client.post(f"/api/credit-cards/{c['id']}/close", json={}).status_code == 422  # still owes 500
    client.patch(f"/api/credit-cards/{c['id']}", json={"outstanding": 0})
    r = client.post(f"/api/credit-cards/{c['id']}/close", json={})
    assert r.status_code == 200 and r.json()["archived"] is True
    cs = client.get("/api/analytics/credit").json()
    assert cs["totals"]["total_limit"] == 100000 and cs["totals"]["card_count"] == 1
    assert cs["closed_cards"][0]["name"] == "Demo old card"
    client.post(f"/api/credit-cards/{c['id']}/reopen", json={})
    assert client.get("/api/analytics/credit").json()["totals"]["total_limit"] == 150000


def test_premium_charged_to_card_counts_once_and_lands_on_the_card(client):
    bank = _bank(client)
    today = date.today()
    g = post(client, "card-groups", {"bank": "Demo card bank", "shared_limit": 100000})
    card = post(client, "credit-cards", {"name": "Demo shopping card", "group_id": g["id"], "outstanding": 1000})
    pol = post(client, "insurance-policies", {"name": "Demo health cover", "policy_type": "health",
                                              "premium_amount": 1500, "premium_frequency": "monthly",
                                              "next_due_date": today.isoformat(), "pay_card_id": card["id"]})
    lic = post(client, "insurance-policies", {"name": "Demo LIC", "policy_type": "lic", "premium_amount": 3000,
                                              "premium_frequency": "annual", "next_due_date": today.isoformat()})
    obs = client.get("/api/obligations/upcoming?days=5").json()
    mine = next(o for o in obs if o["source"] == "insurance" and o["source_id"] == pol["id"])
    assert mine["pay_card_id"] == card["id"] and "Demo shopping card" in mine["note"]
    # Both premiums are already part of this month's commitments, without entering anything.
    plan = client.get("/api/money/plan").json()
    assert plan["still_due"] == 4500
    # Marking it paid with no account picked puts it on the card it is charged to.
    post(client, "obligations/mark", {"source": "insurance", "source_id": pol["id"], "due_date": today.isoformat()})
    assert client.get(f"/api/credit-cards/{card['id']}").json()["outstanding"] == 2500
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 50000
    plan = client.get("/api/money/plan").json()
    assert plan["still_due"] == 3000 and plan["spent"] >= 1500  # counted once: as a spend, no longer due
    # The LIC premium paid from the bank lowers the bank instead.
    post(client, "obligations/mark", {"source": "insurance", "source_id": lic["id"], "due_date": today.isoformat(),
                                      "account_id": bank["id"]})
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 47000
    assert client.get("/api/money/plan").json()["still_due"] == 0


def test_skipped_or_paused_sip_is_not_due_or_invested(client):
    today = date.today()
    sip = post(client, "sips", {"name": "Demo flexi fund", "amount": 4000, "day_of_month": today.day,
                                "start_date": today.replace(day=1).isoformat()})
    plan = client.get("/api/money/plan").json()
    assert plan["still_due"] == 4000 and plan["left"] == -4000
    # Skipping this month's instalment takes it out of what is still due.
    post(client, f"sips/{sip['id']}/skip", {"due_date": today.isoformat()})
    plan = client.get("/api/money/plan").json()
    assert plan["still_due"] == 0 and plan["left"] == 0 and plan["invested"] == 0
    assert not any(o["source"] == "sip" and o["due_date"] == today.isoformat()
                   for o in client.get("/api/obligations/upcoming?days=5").json())
    post(client, f"sips/{sip['id']}/unskip", {"due_date": today.isoformat()})
    assert client.get("/api/money/plan").json()["still_due"] == 4000
    # A missed instalment from earlier in the last month can be skipped too.
    past = today - timedelta(days=10)
    old = post(client, "sips", {"name": "Demo older SIP", "amount": 1000, "day_of_month": past.day,
                                "start_date": (past - timedelta(days=40)).isoformat()})
    post(client, f"sips/{old['id']}/skip", {"due_date": past.isoformat()})
    rows = {r["id"]: r for r in client.get("/api/sips/schedule").json()}
    assert past.isoformat() in rows[old["id"]]["skipped"]
    assert not any(o["source"] == "sip" and o["source_id"] == old["id"] and o["due_date"] == past.isoformat()
                   for o in client.get("/api/obligations/upcoming?days=5").json())
    client.delete(f"/api/sips/{old['id']}")
    # Pausing leaves the paused instalments out too.
    post(client, f"sips/{sip['id']}/pause", {"instalments": 1})
    assert client.get("/api/money/plan").json()["still_due"] == 0


def test_month_end_salary_can_count_for_next_month(client):
    bank = _bank(client, as_of=date(2026, 11, 1))
    r = client.put("/api/settings/salary", json={"usual_amount": 131000, "salary_day": 28,
                                                 "counts_for_next_month": True, "next_month_from_day": 25})
    assert r.status_code == 200, r.text
    post(client, "transactions", {"txn_date": "2026-11-28", "description": "Salary", "amount": 131000,
                                  "txn_type": "income", "category": "Salary", "account_id": bank["id"]})
    post(client, "transactions", {"txn_date": "2026-11-10", "description": "Bonus", "amount": 5000,
                                  "txn_type": "income", "category": "Bonus", "account_id": bank["id"]})
    nov = client.get("/api/money/plan?month=2026-11").json()
    dec = client.get("/api/money/plan?month=2026-12").json()
    assert nov["income"] == 5000          # the 28 Nov salary pays for December
    assert dec["income"] == 131000
    # The bank balance still moved on the day the money arrived.
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 50000 + 131000 + 5000
    # Turning it off puts the salary back in November.
    client.put("/api/settings/salary", json={"usual_amount": 131000, "salary_day": 28})
    assert client.get("/api/money/plan?month=2026-11").json()["income"] == 136000


def test_data_quality_flags_missed_payments_and_settled_plans(client):
    today = date.today()
    if today.day == 1:
        return  # needs an earlier day in this month
    past = today.replace(day=1)
    post(client, "sips", {"name": "Demo missed SIP", "amount": 2000, "day_of_month": past.day,
                          "start_date": (past - timedelta(days=60)).isoformat()})
    checks = client.get("/api/analytics/quality").json()
    rows = checks if isinstance(checks, list) else checks["checks"]
    assert any(c["area"] == "Payments" and "Demo missed SIP" in c["detail"] for c in rows)


def test_own_share_of_pooled_chit_comes_off_left_this_month(client):
    today = date.today()
    first = today.replace(day=1).isoformat()
    names = ["Demo chit holder", "Demo parent", "Demo sister", "Demo aunt"]
    ids = [post(client, "people", {"name": n})["id"] for n in names]
    post(client, "person-commitments", {"person_id": ids[0], "name": "Chit", "category": "chit", "direction": "i_owe",
                                        "amount": 16000, "day_of_month": 5, "start_date": first})
    for pid, amt in zip(ids[1:], (8000, 2000, 2000)):
        post(client, "person-commitments", {"person_id": pid, "name": "Chit", "category": "chit",
                                            "direction": "they_owe", "amount": amt, "day_of_month": 5, "start_date": first})
    plan = client.get("/api/money/plan").json()
    assert plan["own_share"] == 4000 and plan["left"] == -4000
    assert any(i["description"] == "Your share of Chit" and i["amount"] == 4000 for i in plan["items"])
    flow = client.get("/api/money/flow").json()
    assert any(u["key"] == "own_share" and u["amount"] == 4000 for u in flow["uses"])
    assert client.get("/api/analytics/overview").json()["secondary"]["left_this_month"] == -4000


def _billing_card(client, name="Demo pay card"):
    g = post(client, "card-groups", {"bank": f"{name} bank", "shared_limit": 200000})
    return post(client, "credit-cards", {"name": name, "group_id": g["id"], "billing_day": 25, "due_day": 13,
                                         "outstanding": 0})


def test_card_spends_count_on_the_day_spent_unless_bill_month_is_on(client):
    from app.analytics import card_bill_due
    assert card_bill_due(date(2026, 12, 8), 25, 13) == date(2027, 1, 13)
    assert card_bill_due(date(2026, 12, 27), 25, 13) == date(2027, 2, 13)
    assert card_bill_due(date(2026, 12, 3), 5, 20) == date(2026, 12, 20)  # due after statement, same month
    card = _billing_card(client)
    for d, amt in (("2026-12-08", 1200), ("2026-12-27", 800)):
        post(client, "transactions", {"txn_date": d, "description": "Demo online order", "amount": amt,
                                      "txn_type": "expense", "category": "Shopping", "card_id": card["id"]})
    # Default (v29.20): every page counts a card spend on the day it was made,
    # even for users who had the old v29.15 setting saved as on.
    client.put("/api/settings/salary", json={"card_spends_when_due": True})
    for path in ("money/plan", "money/expenses", "analytics/month-summary"):
        r = client.get(f"/api/{path}?month=2026-12").json()
        assert r.get("spent", r.get("total", r.get("expenses"))) == 2000, path
    assert client.get("/api/money/budget?month=2026-12").json()["expense"]["total"] == 2000
    # Switched on: spends count in the month their bill is due.
    client.put("/api/settings/salary", json={"card_spends_by_bill_month": True})
    spent = {k: client.get(f"/api/money/plan?month={k}").json()["spent"] for k in ("2026-12", "2027-01", "2027-02")}
    assert spent == {"2026-12": 0, "2027-01": 1200, "2027-02": 800}
    assert client.get("/api/money/expenses?month=2027-01").json()["total"] == 1200


def test_card_spend_for_someone_is_netted_in_the_bill_month(client):
    card = _billing_card(client)
    p = post(client, "people", {"name": "Demo cousin"})
    post(client, "person-commitments", {"person_id": p["id"], "name": "Chit", "category": "chit", "direction": "i_owe",
                                        "amount": 4000, "day_of_month": 2, "start_date": "2026-12-01"})
    post(client, "transactions", {"txn_date": "2026-12-08", "description": "Phone for cousin", "amount": 3000,
                                  "txn_type": "expense", "category": "Shopping", "card_id": card["id"],
                                  "scope": "for_person", "person_id": p["id"]})
    dec = next(x for x in client.get("/api/netting?month=2026-12").json()["people"] if x["person_id"] == p["id"])
    assert dec["they_owe_total"] == 0 and dec["older_balance"] == 0 and dec["cash_i_pay"] == 4000
    jan = next(x for x in client.get("/api/netting?month=2027-01").json()["people"] if x["person_id"] == p["id"])
    assert jan["they_owe_total"] == 3000 and jan["cash_i_pay"] == 1000
    client.post(f"/api/netting/{p['id']}/settle", json={"month": "2027-01"})
    bal = next(x for x in client.get("/api/analytics/people").json() if x["id"] == p["id"])
    assert bal["net"] == 0  # the card spend was netted once, not added again


def test_card_emis_are_monthly_commitments_and_friends_shares_come_back(client):
    card = _billing_card(client)
    post(client, "loans", {"name": "Demo phone", "principal": 60000, "outstanding_principal": 30000, "emi_amount": 5000,
                           "tenure_months": 12, "start_date": "2026-10-01", "repayment_mode": "card_emi",
                           "card_id": card["id"]})
    friend = post(client, "people", {"name": "Demo friend"})
    post(client, "loans", {"name": "Demo friend loan", "principal": 24000, "outstanding_principal": 20000,
                           "emi_amount": 2000, "emi_day": 10, "tenure_months": 12, "start_date": "2026-10-01",
                           "for_person_id": friend["id"], "friend_from_date": "2026-10-10"})
    plan = client.get("/api/money/plan?month=2027-01").json()
    card_rows = [i for i in plan["items"] if i["source"] == "card_emi"]
    assert len(card_rows) == 1 and card_rows[0]["amount"] == 5000 and card_rows[0]["due_date"] == "2027-01-13"
    assert plan["still_due"] == 7000 and plan["friends_cover"] == 2000
    assert plan["left"] == -5000


def test_card_bill_for_a_future_month_shows_cycle_spends_and_commitments(client):
    from app.money import card_cycle_for_bill
    assert card_cycle_for_bill(25, 13, 2027, 1) == (date(2026, 11, 26), date(2026, 12, 25), date(2027, 1, 13))
    card = _billing_card(client)
    post(client, "transactions", {"txn_date": "2026-12-08", "description": "Demo groceries", "amount": 1500,
                                  "txn_type": "expense", "category": "Groceries", "card_id": card["id"]})
    post(client, "loans", {"name": "Demo TV", "principal": 36000, "outstanding_principal": 30000, "emi_amount": 3000,
                           "tenure_months": 12, "start_date": "2026-10-01", "repayment_mode": "card_emi",
                           "card_id": card["id"]})
    post(client, "insurance-policies", {"name": "Demo health", "policy_type": "health", "premium_amount": 1200,
                                        "premium_frequency": "monthly", "next_due_date": "2026-12-20",
                                        "pay_card_id": card["id"]})
    bill = client.get("/api/money/card-spend?month=2027-01").json()["cards"][0]
    assert bill["statement_date"] == "2026-12-25" and bill["due_date"] == "2027-01-13"
    assert bill["spends"] == 1500 and bill["emi_total"] == 3000 and bill["scheduled_total"] == 1200
    assert bill["total"] == 5700
    feb = client.get("/api/money/card-spend?month=2027-02").json()["cards"][0]
    assert feb["spends"] == 0 and feb["emi_total"] == 3000 and feb["scheduled_total"] == 1200


def test_paid_card_bill_moves_to_last_paid_and_current_due_is_next_bill(client):
    card = _billing_card(client, "Demo status card")
    client.patch(f"/api/credit-cards/{card['id']}", json={"statement_due": 2500, "outstanding": 2500})
    row = next(c for g in client.get("/api/analytics/credit").json()["groups"] for c in g["cards"] if c["id"] == card["id"])
    assert row["current_due"]["amount"] == 2500 and row["current_due"]["basis"] == "statement"
    due = row["current_due"]["due_date"]
    bank = _bank(client)
    r = client.post(f"/api/credit-cards/{card['id']}/bill-paid", json={"due_date": due, "paid_on": date.today().isoformat(),
                                                                         "amount": 2500, "from_account_id": bank["id"]})
    assert r.status_code == 200, r.text
    row = next(c for g in client.get("/api/analytics/credit").json()["groups"] for c in g["cards"] if c["id"] == card["id"])
    assert row["last_paid"]["amount"] == 2500 and row["last_paid"]["due_date"] == due
    assert row["current_due"]["due_date"] > due and row["current_due"]["basis"] == "cycle_so_far"


# ---------------------------------------------------------------------------
# v29.16: recorded rows count as paid everywhere; one "saved"; same-day compare
# ---------------------------------------------------------------------------
def test_recorded_emi_and_rent_count_as_paid_on_every_page(client):
    bank = _bank(client, 200000)
    today = date.today()
    emi_day = today.day  # due today, so it is listed until matched
    start = date(today.year - 1, today.month, 1).isoformat()
    loan = post(client, "loans", {"name": "Demo car loan", "principal": 500000, "outstanding_principal": 400000,
                                  "interest_rate": 9.0, "emi_amount": 10400, "emi_day": emi_day,
                                  "start_date": start, "tenure_months": 60, "account_id": bank["id"]})
    post(client, "recurring-obligations", {"name": "Demo rent", "kind": "rent", "amount": 20000,
                                           "next_due_date": today.replace(day=min(28, max(today.day, 1))).isoformat()})
    obs = client.get("/api/obligations/upcoming?days=40").json()
    due_now = [o for o in obs if o["source"] == "loan" and o["due_date"] == today.isoformat()]
    assert due_now and due_now[0]["status"] != "paid"
    # Recorded by hand (not through Mark paid): EMI and rent.
    emi = post(client, "transactions", {"txn_date": today.isoformat(), "description": "Car EMI", "amount": 10400,
                                        "txn_type": "loan_payment", "account_id": bank["id"]})
    post(client, "transactions", {"txn_date": today.replace(day=1).isoformat(), "description": "Rent", "amount": 20000,
                                  "txn_type": "expense", "category": "Rent", "account_id": bank["id"]})
    obs = client.get("/api/obligations/upcoming?days=40").json()
    this = {(o["source"], o["due_date"]): o for o in obs}
    assert (("loan", today.isoformat()) not in this) or this[("loan", today.isoformat())]["status"] == "paid"
    rent = [o for o in obs if o["source"] == "recurring" and o["due_date"][:7] == today.isoformat()[:7]]
    assert rent and rent[0]["status"] == "paid" and rent[0]["matched"]
    safe = client.get("/api/money/safe-to-spend").json()
    assert not any("Demo rent" == d["description"] and d["due_date"][:7] == today.isoformat()[:7] for d in safe["dues"])
    # Loans page: the EMI is not overdue / next; it waits to be linked.
    lr = next(r for r in client.get("/api/analytics/loans").json() if r["id"] == loan["id"])
    assert lr["next_due_date"] != today.isoformat()
    assert lr["recorded_emis"] and lr["recorded_emis"][0]["transaction_id"] == emi["id"]
    before = client.get(f"/api/accounts/{bank['id']}").json()["current_balance"]
    out = post(client, f"loans/{loan['id']}/link-payment", {"due_date": today.isoformat(), "transaction_id": emi["id"]})
    assert out["outstanding_principal"] < 400000
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == before  # nothing recorded twice
    lr = next(r for r in client.get("/api/analytics/loans").json() if r["id"] == loan["id"])
    assert lr["payments_count"] == 1 and not lr["recorded_emis"]
    assert lr["interest_estimate"]["interest_to_date"] > 0
    # "Not this payment" keeps the rent due.
    post(client, "obligations/mark", {"source": "recurring", "source_id": rent[0]["source_id"],
                                      "due_date": rent[0]["due_date"], "status": "not_matched"})
    obs = client.get("/api/obligations/upcoming?days=40").json()
    rent = [o for o in obs if o["source"] == "recurring" and o["due_date"][:7] == today.isoformat()[:7]]
    assert rent and rent[0]["status"] != "paid"


def test_saved_never_counts_money_that_left_unrecorded(client):
    today = date.today()
    first = today.replace(day=1)
    bank = post(client, "accounts", {"name": "Demo bank", "kind": "savings", "current_balance": 10000,
                                     "balance_as_of": (first - timedelta(days=1)).isoformat()})
    post(client, "transactions", {"txn_date": first.isoformat(), "description": "Salary", "amount": 100000,
                                  "txn_type": "income", "category": "Salary", "account_id": bank["id"]})
    post(client, "transactions", {"txn_date": first.isoformat(), "description": "SIP", "amount": 20000,
                                  "txn_type": "investment", "category": "Mutual fund SIP", "account_id": bank["id"]})
    post(client, "transactions", {"txn_date": first.isoformat(), "description": "Food", "amount": 10000,
                                  "txn_type": "expense", "category": "Dining", "account_id": bank["id"]})
    s = client.get("/api/analytics/month-summary").json()
    assert s["savings"] == 20000 + 70000 and s["savings_rate"] == 90.0
    # The bank shows only ₹30,000 more than it started with, not ₹70,000.
    post(client, "money/close/balances", {"month": month_key(today), "balances": [
        {"account_id": bank["id"], "opening": 10000, "closing": 40000}]})
    s = client.get("/api/analytics/month-summary").json()
    assert s["unexplained_out"] == 40000
    assert s["savings"] == 20000 + 30000 and s["savings_rate"] == 50.0
    assert client.get("/api/money/flow").json()["saved"]["saved"] == 50000


def test_budget_counts_every_spend_in_its_category(client):
    today = date.today()
    post(client, "budgets", {"category": "Rent", "monthly_amount": 30000, "scope": "shared"})
    post(client, "transactions", {"txn_date": today.isoformat(), "description": "Rent", "amount": 25000,
                                  "txn_type": "expense", "category": "Rent", "scope": "personal"})
    b = client.get("/api/analytics/budgets").json()
    assert b["rows"][0]["actual"] == 25000


def test_next_month_budget_counts_card_spends_when_made(client):
    """v29.19: monthly expense counts personal card spends in the month they were
    made; card bills still follow their due date elsewhere."""
    bank = _bank(client, as_of=date(2026, 11, 1))
    card = _billing_card(client)
    client.put("/api/settings/salary", json={"usual_amount": 131000, "salary_day": 28})
    p = post(client, "people", {"name": "Demo friend"})
    post(client, "transactions", {"txn_date": "2026-11-05", "description": "Groceries", "amount": 6000,
                                  "txn_type": "expense", "category": "Groceries", "account_id": bank["id"]})
    post(client, "transactions", {"txn_date": "2026-11-08", "description": "Demo online order", "amount": 12000,
                                  "txn_type": "expense", "category": "Shopping", "card_id": card["id"]})
    post(client, "transactions", {"txn_date": "2026-11-09", "description": "Gift for friend", "amount": 3000,
                                  "txn_type": "expense", "category": "Shopping", "card_id": card["id"],
                                  "scope": "for_person", "person_id": p["id"]})
    post(client, "transactions", {"txn_date": "2026-11-20", "description": "Card bill", "amount": 9000,
                                  "txn_type": "transfer", "card_id": card["id"], "account_id": bank["id"]}, code=(200, 201, 422))
    post(client, "sips", {"name": "Demo index fund", "amount": 5000, "day_of_month": 5})
    b = client.get("/api/money/budget?month=2026-11").json()
    assert b["next_month"] == "2026-12"
    exp = b["expense"]
    assert exp["total"] == 18000 and exp["card_spends"] == 12000  # friend's gift and card bill left out
    assert exp["other_pages_spent"] == 18000                     # every page agrees by default
    assert exp["card_spends_counted_later"] == 0
    assert b["income"] == 131000 and b["income_source"] == "usual salary"
    assert b["commitments_total"] == 5000
    assert b["remaining"] == 131000 - 18000 - 5000
    assert client.get("/api/money/plan?month=2026-11").json()["spent"] == 18000
    # Rent paid this month comes back next month as a commitment: counted once.
    post(client, "recurring-obligations", {"name": "Demo rent", "kind": "rent", "amount": 20000, "frequency": "monthly",
                                           "next_due_date": "2026-11-03"})
    post(client, "transactions", {"txn_date": "2026-11-03", "description": "Rent", "amount": 20000,
                                  "txn_type": "expense", "category": "Rent", "account_id": bank["id"]})
    b = client.get("/api/money/budget?month=2026-11").json()
    assert b["expense"]["total"] == 18000 and b["expense"]["fixed_bills"] == 20000
    assert b["expense"]["all_total"] == 38000 == client.get("/api/money/expenses?month=2026-11").json()["total"]
    assert b["commitments_total"] == 25000
    assert b["remaining"] == 131000 - 18000 - 25000


def test_one_monthly_expense_on_every_page(client):
    """v29.20: Overview, Expenses, Where money went, month summary, cash-flow
    chart, Left this month, Next month budget and the monthly-expense API all
    show the same figure; Credit Cards shows only the card part of it."""
    today = date.today()
    d = today.replace(day=1).isoformat()
    bank = _bank(client)
    card = _billing_card(client)
    p = post(client, "people", {"name": "Demo friend"})
    rows = [
        {"description": "Groceries", "amount": 4000, "category": "Groceries", "account_id": bank["id"]},
        {"description": "Online order", "amount": 2500, "category": "Shopping", "card_id": card["id"]},
        {"description": "Fuel", "amount": 1500, "category": "Fuel", "card_id": card["id"]},
        {"description": "Market", "amount": 700, "category": "Groceries", "funded_by_person_id": p["id"]},
        # Not my spending: bought for a friend (lent).
        {"description": "Gift for friend", "amount": 900, "category": "Gifts", "card_id": card["id"],
         "scope": "for_person", "person_id": p["id"]},
    ]
    for r in rows:
        post(client, "transactions", {"txn_date": d, "txn_type": "expense", **r})
    want = 4000 + 2500 + 1500 + 700
    key = month_key(today)
    me = client.get(f"/api/money/monthly-expense?month={key}").json()
    assert me["total"] == want and me["cards_total"] == 4000 and me["bank_total"] == 4000 and me["others_total"] == 700
    # The audit table lists exactly the rows behind the figure, with the card/account used.
    assert len(me["rows"]) == 4 and sum(r["amount"] for r in me["rows"]) == want
    assert {r["paid_with"] for r in me["rows"] if r["paid_kind"] == "card"} == {"Demo pay card"}
    assert any(r["paid_with"].startswith("Demo bank") for r in me["rows"])
    seen = {
        "overview": client.get("/api/analytics/overview").json()["kpis"]["monthly_expenses"]["value"],
        "month-summary": client.get(f"/api/analytics/month-summary?month={key}").json()["expenses"],
        "expenses": client.get(f"/api/money/expenses?month={key}").json()["total"],
        "plan": client.get(f"/api/money/plan?month={key}").json()["spent"],
        "flow": client.get(f"/api/money/flow?month={key}").json()["spent"],
        "budget": client.get(f"/api/money/budget?month={key}").json()["expense"]["all_total"],
        "cashflow": next(r for r in client.get("/api/analytics/cashflow?months=12").json() if r["month"] == key)["expenses"],
    }
    assert seen == {k: want for k in seen}, seen


def test_card_current_due_parts_and_emi_balance_shown_both_ways(client):
    """v29.21: current due shows what it is made of; card EMI balances are shown
    next to utilisation (and as 'with EMIs'), not added to it."""
    card = _billing_card(client)
    post(client, "transactions", {"txn_date": date.today().isoformat(), "description": "Demo order", "amount": 1000,
                                  "txn_type": "expense", "category": "Shopping", "card_id": card["id"]})
    post(client, "loans", {"name": "Demo phone", "lender": "Demo bank", "principal": 30000, "outstanding_principal": 20000,
                           "interest_rate": 15, "emi_amount": 2000, "emi_day": 13, "start_date": date.today().isoformat(),
                           "tenure_months": 15, "repayment_mode": "card_emi", "card_id": card["id"]})
    g = client.get("/api/analytics/credit").json()["groups"][0]
    assert g["emi_balance"] == 20000
    assert g["utilisation_with_emis_pct"] == round(100 * (g["outstanding"] + 20000) / 200000, 1) or g["utilisation_with_emis_pct"] > g["utilisation_pct"]
    c = g["cards"][0]
    assert c["emi_balances"] == [{"name": "Demo phone", "amount": 20000}]
    parts = c["current_due"]["parts"]
    assert round(sum(p["amount"] for p in parts), 2) == c["current_due"]["amount"]
