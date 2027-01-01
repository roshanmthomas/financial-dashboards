"""v29.29: salary pays the bills due in the month, autopay, keep-ready and one place for people.

Demo figures only; these run on a temporary database.
"""
from datetime import date

import pytest

from app import autopay, inbox, people_hub
from app import models as m
from app.database import SessionLocal


def post(client, path, body):
    r = client.post(f"/api/{path}", json=body)
    assert r.status_code in (200, 201), r.text
    return r.json()


def get(client, path):
    r = client.get(f"/api/{path}")
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture()
def w(client):
    bank = post(client, "accounts", {"name": "Demo bank", "kind": "savings", "current_balance": 50000,
                                     "account_number_last4": "1111", "balance_as_of": "2026-11-01"})
    g = post(client, "card-groups", {"bank": "Demo cards", "shared_limit": 300000})
    card = post(client, "credit-cards", {"name": "Demo card", "group_id": g["id"], "last4": "2222", "billing_day": 25,
                                         "due_day": 12, "outstanding": 0, "outstanding_as_of": "2026-11-01"})
    return {"bank": bank["id"], "card": card["id"]}


def spend(client, on, amount, **kw):
    return post(client, "transactions", {"txn_date": on, "description": kw.pop("what", "Demo spend"), "amount": amount,
                                         "txn_type": "expense", "category": "Shopping", **kw})


def plan(client, key):
    return get(client, f"money/plan?month={key}")


# ------------------------------------------------------------------ salary pays the bills due
def test_january_salary_pays_the_december_statement(client, w):
    client.put("/api/settings/salary", json={"usual_amount": 100000, "counts_for_next_month": True, "next_month_from_day": 23})
    post(client, "transactions", {"txn_date": "2026-12-23", "description": "Salary", "amount": 100000, "txn_type": "income",
                                  "category": "Salary", "account_id": w["bank"]})
    spend(client, "2026-12-08", 5000, card_id=w["card"])
    spend(client, "2026-12-28", 700, card_id=w["card"])  # after the statement: February's bill
    spend(client, "2027-01-04", 900, account_id=w["bank"])
    jan, feb = plan(client, "2027-01"), plan(client, "2027-02")
    assert jan["income"] == 100000
    assert jan["pay"]["cards_total"] == 5000 and jan["pay"]["card_bills"][0]["due_date"] == "2027-01-12"
    assert jan["left"] == 100000 - 5000 - 900
    assert feb["pay"]["cards_total"] == 700
    # "What I spent" is still counted on the day, as the user asked in December.
    assert plan(client, "2026-12")["spent"] == 5700 and jan["spent"] == 900


def test_statement_lines_add_up_and_card_items_are_not_listed_twice(client, w):
    p = post(client, "people", {"name": "Demo cousin"})
    post(client, "loans", {"name": "Demo laptop", "principal": 12000, "outstanding_principal": 12000, "emi_amount": 2000,
                           "tenure_months": 6, "start_date": "2026-12-12", "repayment_mode": "card_emi", "card_id": w["card"],
                           "for_person_id": p["id"]})
    spend(client, "2026-12-08", 300, card_id=w["card"], scope="for_person", person_id=p["id"])
    post(client, "insurance-policies", {"name": "Demo cover", "policy_type": "health", "premium_amount": 1500,
                                        "premium_frequency": "monthly", "next_due_date": "2026-12-20", "pay_card_id": w["card"]})
    jan = plan(client, "2027-01")
    y = jan["pay"]
    assert y["cards_total"] == 2000 + 300 + 1500
    assert y["still_due"] == 0 and y["emis"] == 0  # all of it is inside the card bill
    assert y["cover"] == 2300
    assert jan["left"] == -3800 + 2300


def test_bill_paid_early_counts_in_its_due_month(client, w):
    sip = post(client, "sips", {"name": "Demo fund", "amount": 1000, "day_of_month": 2, "start_date": "2026-10-01"})
    post(client, "obligations/mark", {"source": "sip", "source_id": sip["id"], "due_date": "2027-01-02",
                                      "paid_on": "2026-12-26", "account_id": w["bank"]})
    assert plan(client, "2027-01")["pay"]["invested"] == 1000
    assert plan(client, "2026-12")["pay"]["invested"] == 0


def test_correcting_the_due_day_keeps_what_was_marked(client, w):
    p = post(client, "people", {"name": "Demo cousin"})
    ln = post(client, "loans", {"name": "Demo laptop", "principal": 12000, "outstanding_principal": 12000, "emi_amount": 2000,
                                "tenure_months": 6, "start_date": "2026-12-12", "repayment_mode": "card_emi",
                                "card_id": w["card"], "for_person_id": p["id"]})
    post(client, f"credit-cards/{w['card']}/bill-paid", {"due_date": "2027-01-12", "paid_on": "2027-01-05", "amount": 2000,
                                                         "from_account_id": w["bank"]})
    post(client, f"loans/{ln['id']}/friend-paid", {"due_date": "2027-01-12"})
    r = client.patch(f"/api/credit-cards/{w['card']}", json={"due_day": 9})
    assert r.status_code == 200, r.text
    b = plan(client, "2027-01")["pay"]["card_bills"][0]
    assert b["due_date"] == "2027-01-09" and b["paid"]
    fr = get(client, "analytics/friend-emis")[0]
    assert "2027-01-09" not in fr["pending_due_dates"] and len(fr["pending_due_dates"]) == 5


def test_paying_a_card_bill_pays_its_emis_and_undo_takes_them_back(client, w):
    ln = post(client, "loans", {"name": "Demo phone", "principal": 6000, "outstanding_principal": 6000, "emi_amount": 1000,
                                "tenure_months": 6, "start_date": "2026-12-12", "repayment_mode": "card_emi", "card_id": w["card"]})
    r = post(client, f"credit-cards/{w['card']}/bill-paid", {"due_date": "2026-12-12", "paid_on": "2026-12-10", "amount": 1000})
    assert r["emi_payments"] == [ln["id"]]
    assert get(client, f"loans/{ln['id']}")["outstanding_principal"] == 5000
    post(client, "obligations/mark", {"source": "card", "source_id": w["card"], "due_date": "2026-12-12", "status": "unpaid"})
    assert get(client, f"loans/{ln['id']}")["outstanding_principal"] == 6000


# ------------------------------------------------------------------ autopay
def setup_autopay(client, w, today=date(2027, 1, 1)):
    sub = post(client, "recurring-obligations", {"name": "Demo films", "kind": "subscription", "amount": 199,
                                                 "frequency": "monthly", "next_due_date": "2027-01-15"})
    sip = post(client, "sips", {"name": "Demo fund", "amount": 5000, "day_of_month": 3, "start_date": "2026-10-01"})
    with SessionLocal() as db:
        autopay.save(db, [{"source": "recurring", "id": sub["id"], "card_id": w["card"], "autopay": True},
                          {"source": "sip", "id": sip["id"], "account_id": w["bank"], "autopay": True}], today)
        db.commit()
    return sub["id"], sip["id"]


def run(day):
    with SessionLocal() as db:
        out = autopay.book_due(db, day)
        db.commit()
    return out


def test_autopay_books_on_the_day_once_and_moves_the_right_balance(client, w):
    sub, sip = setup_autopay(client, w)
    assert run(date(2027, 1, 2)) == []  # nothing due yet, and December is not booked backwards
    assert [b["source_id"] for b in run(date(2027, 1, 3))] == [sip]
    assert run(date(2027, 1, 3)) == []
    assert get(client, f"accounts/{w['bank']}")["current_balance"] == 45000
    run(date(2027, 1, 20))  # the laptop was off on the 15th
    c = get(client, f"credit-cards/{w['card']}")
    assert c["outstanding"] == 199
    assert plan(client, "2027-02")["pay"]["cards_total"] == 199  # statement 25 Jan, due 12 Feb
    t = [x for x in get(client, "transactions") if x["description"] == "Demo films"]
    assert len(t) == 1 and t[0]["txn_date"] == "2027-01-15" and t[0]["category"] == "Subscriptions"


def test_not_paid_stays_not_paid_until_the_user_pays(client, w):
    _, sip = setup_autopay(client, w)
    run(date(2027, 1, 3))
    post(client, "obligations/mark", {"source": "sip", "source_id": sip, "due_date": "2027-01-03", "status": "unpaid"})
    assert get(client, f"accounts/{w['bank']}")["current_balance"] == 50000
    assert run(date(2027, 1, 4)) == []
    post(client, "obligations/mark", {"source": "sip", "source_id": sip, "due_date": "2027-01-03", "paid_on": "2027-01-05",
                                      "account_id": w["bank"]})
    assert get(client, f"accounts/{w['bank']}")["current_balance"] == 45000


def test_skipped_sip_is_not_booked(client, w):
    _, sip = setup_autopay(client, w)
    with SessionLocal() as db:
        db.get(m.Sip, sip).skipped_dates = '["2027-01-03"]'
        db.commit()
    assert run(date(2027, 1, 4)) == []


def _mail(kind, on, amount, who, **kw):
    with SessionLocal() as db:
        it = inbox.add_alert(db, f"{kind}-{on}-{amount}-{who}", "alerts@demo", "Demo alert", None,
                             {"kind": kind, "amount": amount, "date": on, "counterparty": who, **kw})
        iid = it.id
        db.commit()
        inbox.process(db, on)
        it = db.get(m.InboxItem, iid)
        return it.status, it.reason, it.transaction_id


def test_the_alert_for_an_autopay_confirms_it_instead_of_adding(client, w):
    setup_autopay(client, w)
    run(date(2027, 1, 15))
    st, why, _ = _mail("card_spend", date(2027, 1, 16), 199, "DEMO FILMS COM", card_last4="2222")
    assert st == "duplicate" and "Autopay confirmed" in why
    st, _, _ = _mail("account_debit", date(2027, 1, 4), 5000, "GROWW", account_last4="1111", direction="debit")
    assert st == "duplicate"
    rows = [t for t in get(client, "transactions") if t["status"] != "reversed"]
    assert len(rows) == 2 and {t["txn_date"] for t in rows} == {"2027-01-16", "2027-01-04"}
    assert get(client, f"credit-cards/{w['card']}")["outstanding"] == 199
    assert get(client, f"accounts/{w['bank']}")["current_balance"] == 45000
    # A second charge of the same amount is a new spend, not the autopay again.
    st, _, _ = _mail("card_spend", date(2027, 1, 18), 199, "OTHER SHOP", card_last4="2222")
    assert st == "booked" and get(client, f"credit-cards/{w['card']}")["outstanding"] == 398


def test_statement_row_for_an_autopay_is_not_added_again(client, w):
    setup_autopay(client, w)
    run(date(2027, 1, 15))
    text = "Date,Description,Amount\n18/01/2027,DEMO FILMS,199\n"
    r = post(client, "import/statement", {"text": text, "card_id": w["card"], "dry_run": False})
    assert r["added"] == 0 and "autopay" in r["skipped_rows"][0]["reason"]


def test_keep_ready_and_alerts(client, w):
    setup_autopay(client, w)
    client.patch(f"/api/accounts/{w['bank']}", json={"current_balance": 3000})
    with SessionLocal() as db:
        k = autopay.keep_ready(db, date(2027, 1, 1))
        assert [(r["account"], r["need"], r["by"], r["short"]) for r in k] == [("Demo bank", 5000, "2027-01-03", 2000)]
        early = autopay.balance_alerts(db, date(2026, 12, 31), 3)
        late = autopay.balance_alerts(db, date(2027, 1, 2), 3)
    assert early[0]["title"] == "Keep ₹5,000 in Demo bank"
    assert late[0]["title"] == "Add ₹2,000 to Demo bank today"


def test_autopay_needs_a_payer(client, w):
    sip = post(client, "sips", {"name": "Demo fund", "amount": 5000, "day_of_month": 28})
    r = client.put("/api/autopay", json={"items": [{"source": "sip", "id": sip["id"], "autopay": True}]})
    assert r.status_code == 422
    r = client.put("/api/autopay", json={"items": [{"source": "sip", "id": sip["id"], "card_id": w["card"], "autopay": True}]})
    assert r.status_code == 422


# ------------------------------------------------------------------ people
def _cousin(client, w):
    p = post(client, "people", {"name": "Kiran Demo"})["id"]
    post(client, "loans", {"name": "Demo laptop", "principal": 12000, "outstanding_principal": 12000, "emi_amount": 2000,
                           "tenure_months": 6, "start_date": "2026-12-12", "repayment_mode": "card_emi", "card_id": w["card"],
                           "for_person_id": p})
    return p


def _now(pid, day):
    with SessionLocal() as db:
        return people_hub.person_now(db, db.get(m.Person, pid), day)


def test_only_what_is_due_is_owed_now(client, w):
    p = _cousin(client, w)
    st = _now(p, date(2026, 12, 10))
    assert st["now"] == 2000 and st["later"] == 10000 and st["later_emis"] == 5
    assert st["now"] + st["later"] == st["net"]


def test_money_from_a_person_closes_their_oldest_emi_once(client, w):
    p = _cousin(client, w)
    r = post(client, f"people/{p}/money", {"direction": "in", "amount": 4000, "on": "2027-01-05", "account_id": w["bank"]})
    assert len(r["entries"]) == 2  # December and January
    st = _now(p, date(2027, 1, 5))
    assert st["now"] == 0 and st["later"] == 8000
    credits = [t for t in get(client, "transactions") if t["to_account_id"] == w["bank"]]
    assert [t["amount"] for t in credits] == [4000]  # one bank entry, as the bank shows it
    assert get(client, f"accounts/{w['bank']}")["current_balance"] == 54000
    # Taking one of the two back leaves the other.
    client.delete(f"/api/person-entries/{r['entries'][0]}")
    assert get(client, f"accounts/{w['bank']}")["current_balance"] == 52000
    assert _now(p, date(2027, 1, 5))["now"] == 2000


def test_bank_alert_from_a_known_person_settles_by_itself(client, w):
    p = _cousin(client, w)
    st, why, _ = _mail("account_credit", date(2026, 12, 11), 2000, "KIRAN D", account_last4="1111", direction="credit")
    assert st == "booked" and "Kiran Demo paid you" in why
    assert _now(p, date(2026, 12, 11))["now"] == 0
    # An amount that fits nothing waits for the user, with the person already picked.
    st, _, _ = _mail("account_credit", date(2026, 12, 14), 777, "KIRAN D", account_last4="1111", direction="credit")
    assert st == "review"


def test_more_than_owed_becomes_what_you_owe(client, w):
    p = post(client, "people", {"name": "Demo friend"})["id"]
    post(client, "person-entries", {"person_id": p, "entry_date": "2027-01-01", "kind": "lent", "amount": 500})
    post(client, f"people/{p}/money", {"direction": "in", "amount": 800, "on": "2027-01-05"})
    assert _now(p, date(2027, 1, 5))["now"] == -300
    post(client, f"people/{p}/money", {"direction": "out", "amount": 1000, "on": "2027-01-06"})
    assert _now(p, date(2027, 1, 6))["now"] == 700


def test_monthly_set_off_by_itself_leaves_only_the_cash(client, w):
    p = _cousin(client, w)
    post(client, "person-commitments", {"person_id": p, "name": "Chit", "category": "chit", "direction": "i_owe",
                                        "amount": 16000, "day_of_month": 2, "start_date": "2027-01-01"})
    client.patch(f"/api/people/{p}", json={"auto_net": True})
    post(client, f"people/{p}/money", {"direction": "in", "amount": 2000, "on": "2026-12-10"})
    before = _now(p, date(2027, 1, 1))["now"]
    assert before == -14000
    with SessionLocal() as db:
        assert people_hub.auto_net(db, date(2027, 1, 1)) == []  # not due yet
        assert people_hub.auto_net(db, date(2027, 1, 2)) == ["Kiran Demo"]
        assert people_hub.auto_net(db, date(2027, 1, 3)) == []
        db.commit()
    st = _now(p, date(2027, 1, 3))
    assert st["now"] == -14000 and not any(x["kind"] == "emi" for x in st["lines"])
    due = [o for o in get(client, "obligations/upcoming?days=30") if o["source"] == "netting"]
    assert due and due[0]["amount"] == 14000
    left = plan(client, "2027-01")["left"]
    r = post(client, f"people/{p}/money", {"direction": "out", "amount": 14000, "on": "2027-01-04", "account_id": w["bank"]})
    assert r["person"]["now"] == 0
    assert get(client, f"accounts/{w['bank']}")["current_balance"] == 36000
    assert not [o for o in get(client, "obligations/upcoming?days=30") if o["source"] == "netting" and o["due_date"] < "2027-02"]
    assert plan(client, "2027-01")["left"] == left  # the chit was already in the plan


# ------------------------------------------------------------------ free to spend
def test_free_to_spend_takes_off_every_card_rupee_and_every_due(client, w):
    from app import money

    client.put("/api/settings/salary", json={"usual_amount": 100000, "salary_day": 23})
    spend(client, "2026-12-08", 5000, card_id=w["card"])  # bill due 12 Jan
    spend(client, "2026-12-28", 700, card_id=w["card"])   # bill due 12 Feb
    post(client, "sips", {"name": "Demo fund", "amount": 1000, "day_of_month": 10, "start_date": "2027-01-01",
                          "account_id": w["bank"]})
    with SessionLocal() as db:
        s = money.safe_to_spend(db, date(2027, 1, 1))
    assert s["next_salary"] == "2027-01-23"
    assert (s["card_bills_total"], s["card_later_total"], s["other_total"]) == (5000, 700, 1000)
    assert s["safe"] == 50000 - 6700 and s["wrong_balances"] == []
    post(client, f"credit-cards/{w['card']}/bill-paid", {"due_date": "2027-01-12", "paid_on": "2027-01-01", "amount": 5000,
                                                         "from_account_id": w["bank"]})
    with SessionLocal() as db:  # paying the bill changes nothing: the money was already taken off
        assert money.safe_to_spend(db, date(2027, 1, 1))["safe"] == 50000 - 6700


def test_free_to_spend_counts_a_premium_on_a_card_once(client, w):
    from app import money

    client.put("/api/settings/salary", json={"salary_day": 23})
    post(client, "insurance-policies", {"name": "Demo cover", "policy_type": "health", "premium_amount": 1500,
                                        "premium_frequency": "annual", "next_due_date": "2027-01-15", "pay_card_id": w["card"]})
    with SessionLocal() as db:
        s = money.safe_to_spend(db, date(2027, 1, 1))
    assert s["due_total"] == 1500 and s["card_later_total"] == 1500
