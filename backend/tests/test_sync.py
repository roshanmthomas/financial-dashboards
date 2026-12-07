"""One change, every view: a mutation must show up on every page that depends on it.

Each test makes one change through the API and then reads every analytics
endpoint that a page uses, checking they all moved together (and back on undo).
Demo figures only; these run on a temporary database.
"""
from datetime import date, timedelta

from app import loan_schedule as ls


def post(client, path, body):
    r = client.post(f"/api/{path}", json=body)
    assert r.status_code in (200, 201), r.text
    return r.json()


def views(client):
    """The figures each page shows, read the way the pages read them."""
    pos = client.get("/api/analytics/position").json()
    ov = client.get("/api/analytics/overview").json()
    credit = client.get("/api/analytics/credit").json()
    month = client.get("/api/analytics/month-summary").json()
    cf = client.get("/api/analytics/cashflow?months=1").json()[-1]
    accounts = {a["id"]: a for a in client.get("/api/accounts").json()}
    obs = client.get("/api/obligations/upcoming?days=60").json()
    people = {p["id"]: p for p in client.get("/api/analytics/people").json()}
    loans = {r["id"]: r for r in client.get("/api/analytics/loans").json()}
    # The dashboard and the Accounts page must agree with each other.
    assert ov["position"]["net_worth"] == pos["net_worth"] == ov["kpis"]["net_worth"]["value"]
    assert pos["card_outstanding"] == credit["totals"]["outstanding"]
    assert pos["loan_outstanding"] == round(sum(r["outstanding_principal"] for r in loans.values() if r["status"] == "active"), 2)
    assert cf["expenses"] == month["expenses"] == ov["kpis"]["monthly_expenses"]["value"]
    assert cf["savings"] == month["savings"] == ov["secondary"]["monthly_savings"]
    return dict(pos=pos, credit=credit, month=month, accounts=accounts, obs=obs, people=people, loans=loans)


def _bank(client, balance=100000):
    return post(client, "accounts", {"name": "HDFC savings", "kind": "savings", "current_balance": balance,
                                     "balance_as_of": (date.today() - timedelta(days=1)).isoformat()})


def _card(client, outstanding=20000, statement=15000, due_in=5):
    g = post(client, "card-groups", {"bank": "HDFC", "shared_limit": 200000})
    due = date.today() + timedelta(days=due_in)
    return post(client, "credit-cards", {
        "group_id": g["id"], "name": "Millennia", "outstanding": outstanding, "statement_due": statement,
        "due_day": due.day, "outstanding_as_of": (date.today() - timedelta(days=1)).isoformat()})


def test_card_bill_payment_updates_card_bank_networth_and_obligations(client):
    bank, card = _bank(client), _card(client)
    before = views(client)
    ob = next(o for o in before["obs"] if o["source"] == "card")
    assert ob["amount"] == 15000 and ob["status"] != "paid"

    r = client.post(f"/api/credit-cards/{card['id']}/bill-paid", json={
        "due_date": ob["due_date"], "amount": 15000, "from_account_id": bank["id"]})
    assert r.status_code == 200, r.text
    after = views(client)
    assert after["credit"]["totals"]["outstanding"] == 5000          # Credit cards page
    assert after["accounts"][bank["id"]]["current_balance"] == 85000  # Accounts page
    assert after["pos"]["net_worth"] == before["pos"]["net_worth"]   # asset and debt both fell
    assert after["pos"]["total_liabilities"] == before["pos"]["total_liabilities"] - 15000
    assert after["month"]["expenses"] == before["month"]["expenses"]  # a transfer is not spending
    paid = next(o for o in after["obs"] if o["source"] == "card")
    assert paid["status"] == "paid" and paid["amount"] == 15000      # Obligations page

    # Undo puts every figure back.
    r = client.post("/api/obligations/mark", json={"source": "card", "source_id": card["id"],
                                                  "due_date": ob["due_date"], "status": "unpaid"})
    assert r.status_code == 200, r.text
    back = views(client)
    assert back["credit"]["totals"]["outstanding"] == 20000
    assert back["accounts"][bank["id"]]["current_balance"] == 100000
    assert next(o for o in back["obs"] if o["source"] == "card")["amount"] == 15000


def test_card_bill_with_friend_emi_updates_people_and_loan(client):
    bank = _bank(client)
    g = post(client, "card-groups", {"bank": "HDFC", "shared_limit": 300000})
    card = post(client, "credit-cards", {"group_id": g["id"], "name": "Millennia", "due_day": 15,
                                         "outstanding": 5000, "statement_due": 5000})
    vivek = post(client, "people", {"name": "Vivek"})
    start = ls.start_from_remaining(12, 6, 15, date.today())
    nxt = ls.next_due_from_today(15, date.today())
    loan = post(client, "loans", {
        "name": "Laptop", "principal": 60000, "outstanding_principal": 30000, "emi_amount": 5000,
        "tenure_months": 12, "start_date": start.isoformat(), "repayment_mode": "card_emi",
        "card_id": card["id"], "for_person_id": vivek["id"], "friend_from_date": nxt.isoformat()})
    before = views(client)
    r = client.post(f"/api/credit-cards/{card['id']}/bill-paid", json={
        "due_date": nxt.isoformat(), "amount": 5000, "from_account_id": bank["id"],
        "friend_loan_ids": [loan["id"]], "emi_payments": [{"loan_id": loan["id"], "interest_component": 0}]})
    assert r.status_code == 200, r.text
    after = views(client)
    assert after["people"][vivek["id"]]["receivable"] == before["people"][vivek["id"]]["receivable"] - 5000
    assert after["loans"][loan["id"]]["outstanding_principal"] == 25000
    assert after["credit"]["totals"]["outstanding"] == 0   # EMI was in the bill; paying it once
    assert after["accounts"][bank["id"]]["current_balance"] == 95000


def test_loan_emi_updates_loan_bank_cashflow_and_obligations(client):
    bank = _bank(client)
    due = date.today() + timedelta(days=3)
    loan = post(client, "loans", {"name": "Car", "principal": 500000, "outstanding_principal": 300000,
                                  "emi_amount": 10000, "emi_day": due.day, "account_id": bank["id"]})
    before = views(client)
    r = client.post(f"/api/loans/{loan['id']}/pay", json={
        "payment_date": date.today().isoformat(), "amount": 10000, "principal_component": 8000,
        "interest_component": 2000, "due_date": due.isoformat()})
    assert r.status_code == 200, r.text
    after = views(client)
    assert after["loans"][loan["id"]]["outstanding_principal"] == 292000
    assert after["accounts"][bank["id"]]["current_balance"] == 90000
    assert after["month"]["loan_payment"] == before["month"]["loan_payment"] + 10000
    assert after["pos"]["net_worth"] == before["pos"]["net_worth"] - 2000  # only interest is a cost
    assert next(o for o in after["obs"] if o["source"] == "loan" and o["due_date"] == due.isoformat())["status"] == "paid"

    pay_id = r.json()["payment"]["id"]
    assert client.post(f"/api/loan-payments/{pay_id}/reverse").status_code == 200
    back = views(client)
    assert back["accounts"][bank["id"]]["current_balance"] == 100000
    assert back["loans"][loan["id"]]["outstanding_principal"] == 300000
    assert back["month"]["loan_payment"] == before["month"]["loan_payment"]


def test_insurance_premium_updates_cashflow_bank_due_date_and_obligations(client):
    bank = _bank(client)
    due = date.today() + timedelta(days=10)
    pol = post(client, "insurance-policies", {"name": "Health", "policy_type": "health", "premium_amount": 12000,
                                              "premium_frequency": "annual", "next_due_date": due.isoformat(),
                                              "sum_assured": 1000000})
    before = views(client)
    r = client.post("/api/obligations/mark", json={"source": "insurance", "source_id": pol["id"],
                                                  "due_date": due.isoformat(), "account_id": bank["id"]})
    assert r.status_code == 200, r.text
    after = views(client)
    assert after["month"]["expenses"] == before["month"]["expenses"] + 12000
    assert after["accounts"][bank["id"]]["current_balance"] == 88000
    assert after["pos"]["net_worth"] == before["pos"]["net_worth"] - 12000   # cover is never an asset
    policy = client.get(f"/api/insurance-policies/{pol['id']}").json()
    assert policy["next_due_date"] == due.replace(year=due.year + 1).isoformat()
    assert len(client.get("/api/premium-payments").json()) == 1            # Insurance page history
    assert next(o for o in after["obs"] if o["source"] == "insurance" and o["due_date"] == due.isoformat())["status"] == "paid"

    client.post("/api/obligations/mark", json={"source": "insurance", "source_id": pol["id"],
                                              "due_date": due.isoformat(), "status": "unpaid"})
    back = views(client)
    assert back["month"]["expenses"] == before["month"]["expenses"]
    assert back["accounts"][bank["id"]]["current_balance"] == 100000
    assert client.get(f"/api/insurance-policies/{pol['id']}").json()["next_due_date"] == due.isoformat()
    assert client.get("/api/premium-payments").json() == []


def test_premium_recorded_on_insurance_page_moves_schedule(client):
    bank = _bank(client)
    due = date.today() + timedelta(days=5)
    pol = post(client, "insurance-policies", {"name": "LIC", "policy_type": "lic", "premium_amount": 6000,
                                              "premium_frequency": "quarterly", "next_due_date": due.isoformat()})
    pp = post(client, "premium-payments", {"policy_id": pol["id"], "payment_date": date.today().isoformat(),
                                           "amount": 6000, "account_id": bank["id"]})
    assert pp["due_date"] == due.isoformat()
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 94000
    assert views(client)["month"]["expenses"] == 6000
    assert client.delete(f"/api/premium-payments/{pp['id']}").status_code == 200
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 100000
    assert views(client)["month"]["expenses"] == 0
    assert client.get(f"/api/insurance-policies/{pol['id']}").json()["next_due_date"] == due.isoformat()


def test_transaction_add_edit_delete_moves_balances_everywhere(client):
    bank, card = _bank(client), _card(client)
    before = views(client)
    t = post(client, "transactions", {"txn_date": date.today().isoformat(), "description": "Groceries",
                                      "amount": 2500, "txn_type": "expense", "category": "Groceries",
                                      "account_id": bank["id"]})
    v = views(client)
    assert v["accounts"][bank["id"]]["current_balance"] == 97500
    assert v["month"]["expenses"] == before["month"]["expenses"] + 2500
    assert v["pos"]["net_worth"] == before["pos"]["net_worth"] - 2500

    # Moving it to the card: bank back up, card outstanding up.
    r = client.patch(f"/api/transactions/{t['id']}", json={"account_id": None, "card_id": card["id"], "amount": 3000})
    assert r.status_code == 200, r.text
    v = views(client)
    assert v["accounts"][bank["id"]]["current_balance"] == 100000
    assert v["credit"]["totals"]["outstanding"] == 23000
    assert v["month"]["expenses"] == before["month"]["expenses"] + 3000

    assert client.delete(f"/api/transactions/{t['id']}").status_code == 200
    v = views(client)
    assert v["credit"]["totals"]["outstanding"] == 20000
    assert v["pos"]["net_worth"] == before["pos"]["net_worth"]


def test_transfer_moves_both_accounts_not_cashflow(client):
    a = _bank(client)
    b = post(client, "accounts", {"name": "Axis", "kind": "savings", "current_balance": 0})
    before = views(client)
    post(client, "transactions", {"txn_date": date.today().isoformat(), "description": "Move", "amount": 7000,
                                  "txn_type": "transfer", "account_id": a["id"], "to_account_id": b["id"]})
    v = views(client)
    assert v["accounts"][a["id"]]["current_balance"] == 93000 and v["accounts"][b["id"]]["current_balance"] == 7000
    assert v["pos"]["net_worth"] == before["pos"]["net_worth"]
    assert v["month"]["txn_count"] == before["month"]["txn_count"]


def test_history_already_in_balance_is_not_counted_again(client):
    # A row dated before the balance's as-of date is already in that balance.
    bank = post(client, "accounts", {"name": "HDFC", "kind": "savings", "current_balance": 50000,
                                     "balance_as_of": date.today().isoformat()})
    post(client, "transactions", {"txn_date": (date.today() - timedelta(days=3)).isoformat(), "description": "Old",
                                  "amount": 1000, "txn_type": "expense", "account_id": bank["id"]})
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 50000


def test_imported_transactions_never_move_typed_balances(client):
    bank = _bank(client)
    payload = {"app": "MyFinance", "schema_version": 29, "tables": {"transactions": [{"id": 777, "txn_date": date.today().isoformat(), "description": "Imported",
                                 "amount": 999, "txn_type": "expense", "account_id": bank["id"]}]}}
    r = client.post("/api/data/import?mode=merge&dry_run=false", json=payload)
    assert r.status_code == 200, r.text
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 100000
    # Editing such a row later still leaves the balance alone.
    client.patch("/api/transactions/777", json={"description": "Imported (renamed)"})
    assert client.get(f"/api/accounts/{bank['id']}").json()["current_balance"] == 100000


def test_recurring_bill_and_repayment_marks(client):
    bank = _bank(client)
    due = date.today() + timedelta(days=4)
    rent = post(client, "recurring-obligations", {"name": "Rent", "kind": "rent", "amount": 15000,
                                                  "next_due_date": due.isoformat()})
    amma = post(client, "people", {"name": "Amma"})
    post(client, "person-entries", {"person_id": amma["id"], "entry_date": date.today().isoformat(),
                                    "kind": "borrowed", "amount": 20000})
    rp = post(client, "repayment-plans", {"person_id": amma["id"], "direction": "pay", "instalment_amount": 5000,
                                          "next_due_date": due.isoformat()})
    before = views(client)
    for src, sid in (("recurring", rent["id"]), ("repayment", rp["id"])):
        r = client.post("/api/obligations/mark", json={"source": src, "source_id": sid, "due_date": due.isoformat(),
                                                      "account_id": bank["id"]})
        assert r.status_code == 200, r.text
    v = views(client)
    assert v["month"]["expenses"] == before["month"]["expenses"] + 15000  # rent is spending
    assert v["people"][amma["id"]]["payable"] == 15000                    # repayment is not
    assert v["accounts"][bank["id"]]["current_balance"] == 80000
    for src, sid in (("recurring", rent["id"]), ("repayment", rp["id"])):
        client.post("/api/obligations/mark", json={"source": src, "source_id": sid, "due_date": due.isoformat(),
                                                  "status": "unpaid"})
    v = views(client)
    assert v["people"][amma["id"]]["payable"] == 20000
    assert v["accounts"][bank["id"]]["current_balance"] == 100000
    assert v["month"]["expenses"] == before["month"]["expenses"]


def test_overdue_loan_emi_marked_from_upcoming_obligations(client):
    # The Upcoming obligations page marks an EMI through the same path as the Loans page.
    bank = _bank(client)
    due = date.today() - timedelta(days=5)
    loan = post(client, "loans", {"name": "Personal loan", "principal": 100000, "outstanding_principal": 60000,
                                  "interest_rate": 12, "emi_amount": 4925, "emi_day": due.day,
                                  "account_id": bank["id"], "start_date": (due - timedelta(days=400)).isoformat()})
    before = views(client)
    ob = next(o for o in before["obs"] if o["source"] == "loan")
    assert ob["status"] == "overdue"
    r = client.post("/api/obligations/mark", json={"source": "loan", "source_id": loan["id"],
                                                  "due_date": ob["due_date"], "account_id": bank["id"]})
    assert r.status_code == 200, r.text
    after = views(client)
    # 1% a month on 60,000 is 600 interest; the rest lowers the principal.
    assert after["loans"][loan["id"]]["outstanding_principal"] == 60000 - 4325
    assert after["accounts"][bank["id"]]["current_balance"] == 100000 - 4925
    assert after["month"]["loan_payment"] == before["month"]["loan_payment"] + 4925
    assert not any(o["source"] == "loan" and o["due_date"] == ob["due_date"] and o["status"] == "overdue"
                   for o in after["obs"])
    assert after["loans"][loan["id"]]["payments_count"] == 1      # Loans page history

    r = client.post("/api/obligations/mark", json={"source": "loan", "source_id": loan["id"],
                                                  "due_date": ob["due_date"], "status": "unpaid"})
    assert r.status_code == 200, r.text
    back = views(client)
    assert back["loans"][loan["id"]]["outstanding_principal"] == 60000
    assert back["accounts"][bank["id"]]["current_balance"] == 100000


def test_sip_instalment_marked_paid_counts_as_investment(client):
    bank = _bank(client)
    due = date.today() + timedelta(days=2)
    sip = post(client, "sips", {"name": "Flexi cap", "amount": 5000, "day_of_month": due.day})
    before = views(client)
    r = client.post("/api/obligations/mark", json={"source": "sip", "source_id": sip["id"],
                                                  "due_date": due.isoformat(), "account_id": bank["id"]})
    assert r.status_code == 200, r.text
    after = views(client)
    assert after["month"]["investment"] == before["month"]["investment"] + 5000
    assert after["month"]["expenses"] == before["month"]["expenses"]
    assert after["accounts"][bank["id"]]["current_balance"] == 95000
    client.post("/api/obligations/mark", json={"source": "sip", "source_id": sip["id"],
                                              "due_date": due.isoformat(), "status": "unpaid"})
    assert views(client)["accounts"][bank["id"]]["current_balance"] == 100000


def test_missed_month_is_the_next_emi_on_both_pages(client):
    # Last month's EMI was never marked paid: the Loans page must offer that one
    # first, so paying "the next EMI" clears the overdue row on Upcoming obligations.
    today = date.today()
    last_month = today.replace(day=1) - timedelta(days=1)
    loan = post(client, "loans", {"name": "Personal Loan - Me", "principal": 100000, "outstanding_principal": 50000,
                                  "emi_amount": 4925, "emi_day": 10, "start_date": "2025-01-10"})
    nov = date(last_month.year, last_month.month, 10)
    row = client.get("/api/analytics/loans").json()[0]
    if (today - nov).days <= 31:  # inside the window Upcoming obligations looks back over
        assert row["next_due_date"] == nov.isoformat()
        assert nov.isoformat() in row["overdue_due_dates"]
        ob = next(o for o in client.get("/api/obligations/upcoming").json() if o["due_date"] == nov.isoformat())
        assert ob["status"] == "overdue" and nov.strftime("%b %Y") in ob["description"]
        r = client.post(f"/api/loans/{loan['id']}/pay", json={
            "payment_date": today.isoformat(), "amount": 4925, "principal_component": 4925,
            "due_date": row["next_due_date"]})
        assert r.status_code == 200, r.text
        assert not [o for o in client.get("/api/obligations/upcoming").json() if o["status"] == "overdue"]
        assert client.get("/api/analytics/loans").json()[0]["overdue_due_dates"] == []
