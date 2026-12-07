from datetime import date

from app import loan_schedule as ls
from app import models as m


def test_start_date_from_remaining_months():
    # EMI day 15; on 7 Dec the December EMI is still due -> it is one of the remaining.
    assert ls.start_from_remaining(60, 23, 15, date(2026, 12, 7)) == date(2023, 11, 15)
    # On 20 Dec the December EMI has passed, so the next one is January.
    assert ls.start_from_remaining(6, 6, 15, date(2026, 12, 20)) == date(2027, 1, 15)
    # Day clamped to month end.
    assert ls.start_from_remaining(3, 3, 31, date(2027, 2, 1)) == date(2027, 2, 28)


def test_schedule_end_and_remaining():
    ln = m.Loan(name="x", principal=1, outstanding_principal=1, emi_day=15,
                start_date=date(2024, 1, 15), tenure_months=60)
    sched = ls.schedule(ln)
    assert sched[-1] == date(2028, 12, 15)
    extras = ls.loan_extras(ln, None, date(2026, 12, 7))
    assert extras["remaining_months"] == 25 and extras["end_date"] == "2028-12-15"


def _setup_card_friend_loan(client, months_left=6):
    g = client.post("/api/card-groups", json={"bank": "HDFC", "shared_limit": 300000}).json()
    card = client.post("/api/credit-cards", json={"group_id": g["id"], "name": "Millennia", "due_day": 15}).json()
    vivek = client.post("/api/people", json={"name": "Vivek"}).json()
    start = ls.start_from_remaining(12, months_left, 15, date.today())
    nxt = ls.next_due_from_today(15, date.today())
    loan = client.post("/api/loans", json={
        "name": "Laptop", "principal": 60000, "outstanding_principal": 30000, "emi_amount": 5000,
        "tenure_months": 12, "start_date": start.isoformat(), "repayment_mode": "card_emi",
        "card_id": card["id"], "for_person_id": vivek["id"], "friend_from_date": nxt.isoformat(),
    })
    assert loan.status_code == 201, loan.text
    return card, vivek, loan.json(), nxt


def test_friend_loan_shows_in_people_and_reduces_when_paid(client):
    card, vivek, loan, nxt = _setup_card_friend_loan(client)
    row = next(p for p in client.get("/api/analytics/people").json() if p["id"] == vivek["id"])
    assert row["receivable"] == 30000 and row["lent_via_loans"] == 30000
    lr = next(r for r in client.get("/api/analytics/loans").json() if r["id"] == loan["id"])
    assert lr["remaining_months"] == 6 and lr["emi_day"] == 15 and lr["person_name"] == "Vivek"
    assert lr["friend"]["next_due_date"] == nxt.isoformat()

    r = client.post(f"/api/loans/{loan['id']}/friend-paid", json={})
    assert r.status_code == 200, r.text
    row = next(p for p in client.get("/api/analytics/people").json() if p["id"] == vivek["id"])
    assert row["receivable"] == 25000
    # Same EMI cannot be recorded twice.
    assert client.post(f"/api/loans/{loan['id']}/friend-paid", json={"due_date": nxt.isoformat()}).status_code == 422


def test_card_bill_paid_marks_linked_friends(client):
    card, vivek, loan, nxt = _setup_card_friend_loan(client)
    items = client.get(f"/api/credit-cards/{card['id']}/bill-items", params={"due_date": nxt.isoformat()}).json()
    assert len(items) == 1 and items[0]["person_name"] == "Vivek" and items[0]["friend_due_date"] == nxt.isoformat()
    r = client.post(f"/api/credit-cards/{card['id']}/bill-paid", json={
        "due_date": nxt.isoformat(), "friend_loan_ids": [loan["id"]],
        "emi_payments": [{"loan_id": loan["id"], "interest_component": 500}]})
    assert r.status_code == 200, r.text
    row = next(p for p in client.get("/api/analytics/people").json() if p["id"] == vivek["id"])
    assert row["receivable"] == 25000
    lr = client.get(f"/api/loans/{loan['id']}").json()
    assert lr["outstanding_principal"] == 25500
    # Friend repays the full EMI, so nothing lands in the user's own spending.
    assert not [t for t in client.get("/api/transactions").json() if t["source"] == "loan_mark_paid"]
    # Card EMIs are noted on the card bill, not listed as separate obligations.
    obs = client.get("/api/obligations/upcoming?days=60").json()
    assert not [o for o in obs if o["source"] == "loan"]


def test_bill_paid_is_all_or_nothing(client):
    card, vivek, loan, nxt = _setup_card_friend_loan(client)
    r = client.post(f"/api/credit-cards/{card['id']}/bill-paid", json={
        "due_date": nxt.isoformat(), "friend_loan_ids": [loan["id"], 99999]})
    assert r.status_code == 422
    assert not client.get("/api/person-entries").json()


def test_loan_validation(client):
    assert client.post("/api/loans", json={"name": "x", "principal": 1, "outstanding_principal": 1,
                                            "repayment_mode": "card_emi"}).status_code == 422
    p = client.post("/api/people", json={"name": "A"}).json()
    assert client.post("/api/loans", json={"name": "x", "principal": 1, "outstanding_principal": 1,
                                            "for_person_id": p["id"]}).status_code == 422


def test_partial_share_records_only_own_part(client):
    p = client.post("/api/people", json={"name": "B"}).json()
    loan = client.post("/api/loans", json={
        "name": "Phone", "principal": 20000, "outstanding_principal": 20000, "emi_amount": 4000, "emi_day": 5,
        "tenure_months": 5, "start_date": date.today().replace(day=5).isoformat(), "repayment_mode": "manual",
        "for_person_id": p["id"], "friend_share": 1500}).json()
    r = client.post(f"/api/loans/{loan['id']}/pay", json={
        "payment_date": date.today().isoformat(), "amount": 4000, "principal_component": 4000,
        "interest_component": 0, "friend_paid": True,
        "due_date": date.today().replace(day=5).isoformat()})
    assert r.status_code == 200, r.text
    tx = [t for t in client.get("/api/transactions").json() if t["source"] == "loan_mark_paid"]
    assert len(tx) == 1 and tx[0]["amount"] == 2500
    row = next(x for x in client.get("/api/analytics/people").json() if x["id"] == p["id"])
    assert row["receivable"] == 1500 * 5 - 1500
