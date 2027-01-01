"""Links between tabs, duplicates and their fixes (v29.26). Temporary database only."""
from datetime import date, timedelta

import pytest
from sqlalchemy import text

from app import inbox, relations
from app import models as m
from app.database import Base, SessionLocal
from tests.test_inbox import D, TODAY, hdfc_upi_debit, ingest, mail, rows

D0 = TODAY - timedelta(days=3)


def post(client, path, body, code=201):
    r = client.post(f"/api/{path}", json=body)
    assert r.status_code == code, r.text
    return r.json()


def bank(client, **kw):
    return post(client, "accounts", {"name": "Demo HDFC", "kind": "savings", "institution": "HDFC Bank",
                                     "account_number_last4": "1111", "current_balance": 50000,
                                     "balance_as_of": str(TODAY - timedelta(days=30)), **kw})


def card(client, **kw):
    g = post(client, "card-groups", {"bank": kw.pop("bank", "HDFC Bank"), "shared_limit": 100000})
    return post(client, "credit-cards", {"group_id": g["id"], "name": "Demo Card", "last4": "2222", "outstanding": 9000,
                                         "outstanding_as_of": str(TODAY - timedelta(days=30)), **kw})


def txn(client, desc, amount, typ="expense", **kw):
    return post(client, "transactions", {"txn_date": str(D0), "description": desc, "amount": amount, "txn_type": typ, **kw})


def bal(client, path, i, f):
    return client.get(f"/api/{path}/{i}").json()[f]


def found(client, prefix=""):
    return [f for f in client.get("/api/data/relations").json()["findings"] if f["key"].startswith(prefix)]


def fix(client, *fs, dry=False, choice=None):
    r = client.post("/api/data/relations/apply", json={"fixes": [{"key": f["key"], "choice": choice} for f in fs], "dry_run": dry})
    assert r.status_code == 200, r.text
    return r.json()


def test_every_foreign_key_is_on_the_map():
    have = {(t.name, c.name, fk.column.table.name) for t in Base.metadata.sorted_tables for c in t.columns for fk in c.foreign_keys}
    assert have == {r[:3] for r in relations.RELATIONS}
    assert {t for r in relations.RELATIONS for t in (r[0], r[2])} <= set(relations.TABS)


def test_clean_data_has_no_findings(client):
    a, c = bank(client), card(client)
    txn(client, "Chai", 20, account_id=a["id"], category="Dining")
    txn(client, "Chai", 20, account_id=a["id"], category="Dining", txn_date=str(D0 - timedelta(days=6)))
    txn(client, "Shirt", 900, card_id=c["id"], category="Shopping")
    assert found(client) == []


def test_marked_paid_then_emailed_is_one_payment(client):
    """The bank's email fills in the bank on the payment already marked paid."""
    a = bank(client)
    o = post(client, "recurring-obligations", {"name": "Broadband", "kind": "utilities", "amount": 999, "next_due_date": str(D)})
    client.post("/api/obligations/mark", json={"source": "recurring", "source_id": o["id"], "due_date": str(D), "status": "paid",
                                               "paid_on": str(D), "amount": 999}).raise_for_status()
    ingest(mail(1, "hdfc", hdfc_upi_debit("999.00", "DEMO FIBER SERVICES", vpa="fiber.rzp@hdfcbank"), "UPI txn"))
    ts = client.get("/api/transactions").json()
    assert len(ts) == 1 and ts[0]["account_id"] == a["id"]
    assert bal(client, "accounts", a["id"], "current_balance") == 49001
    (it,) = rows(client)
    assert it["status"] == "merged"
    client.post(f"/api/inbox/{it['id']}/undo").raise_for_status()
    assert bal(client, "accounts", a["id"], "current_balance") == 50000


def test_duplicate_payment_is_merged_and_balance_moves_once(client):
    a = bank(client)
    o = post(client, "recurring-obligations", {"name": "Broadband", "kind": "utilities", "amount": 999, "next_due_date": str(D0)})
    client.post("/api/obligations/mark", json={"source": "recurring", "source_id": o["id"], "due_date": str(D0), "status": "paid",
                                               "paid_on": str(D0), "amount": 999}).raise_for_status()
    dup = txn(client, "DEMO FIBER", 999, account_id=a["id"], source="gmail", payee="DEMO FIBER", category="Utilities")
    (f,) = found(client, "txn:")
    assert f["confidence"] == "likely"
    assert [(r["role"], r["id"] == dup["id"]) for r in f["records"]] == [("keep", False), ("remove", True)]
    pre = fix(client, f, dry=True)
    assert len(client.get("/api/transactions").json()) == 2  # the preview changed nothing
    done = fix(client, f)
    assert done["figures"] == pre["figures"] and done["safety_backup"]
    assert any(x["label"].endswith("expense") and x["before"] - x["after"] == 999 for x in done["figures"])
    (t,) = client.get("/api/transactions").json()
    assert t["account_id"] == a["id"] and t["payee"] == "DEMO FIBER"
    assert bal(client, "accounts", a["id"], "current_balance") == 49001
    client.delete(f"/api/transactions/{t['id']}").raise_for_status()
    assert bal(client, "accounts", a["id"], "current_balance") == 50000
    assert found(client) == []


def test_same_side_moved_twice_is_put_back_once(client):
    a = bank(client)
    txn(client, "Demo Mart", 500, account_id=a["id"], category="Groceries", reference="600000000009")
    txn(client, "UPI DEMO", 500, account_id=a["id"], category="Groceries", reference="600000000009", source="gmail")
    assert bal(client, "accounts", a["id"], "current_balance") == 49000
    (f,) = found(client, "txn:")
    assert f["confidence"] == "sure"
    fix(client, f)
    assert bal(client, "accounts", a["id"], "current_balance") == 49500


def test_balance_typed_in_later_is_never_moved(client):
    a = bank(client)
    for s in ("manual", "gmail"):
        txn(client, "Demo Mart", 500, account_id=a["id"], category="Groceries", reference="600000000009", source=s)
    client.patch(f"/api/accounts/{a['id']}", json={"current_balance": 49500}).raise_for_status()  # as of today
    fix(client, *found(client, "txn:"))
    assert bal(client, "accounts", a["id"], "current_balance") == 49500


def test_card_bill_also_booked_as_spend(client):
    a, c = bank(client), card(client)
    txn(client, "Demo Card bill payment", 9000, "transfer", card_id=c["id"], category="Credit card bill payment", source="card_bill_paid")
    txn(client, "CRED Club", 9000, account_id=a["id"], source="gmail")
    (f,) = found(client, "txn:")
    fix(client, f)
    (t,) = client.get("/api/transactions").json()
    assert (t["txn_type"], t["card_id"], t["account_id"]) == ("transfer", c["id"], a["id"])
    assert bal(client, "accounts", a["id"], "current_balance") == 41000
    assert bal(client, "credit-cards", c["id"], "outstanding") == 0


def test_equal_sips_pair_one_to_one_and_linked_rows_are_never_duplicates(client):
    a = bank(client)
    for n in ("Alpha Midcap", "Beta Flexi", "Gamma Bluechip"):
        s = post(client, "sips", {"name": n, "amount": 5000, "day_of_month": D0.day, "asset_class": "mutual_fund"})
        client.post("/api/obligations/mark", json={"source": "sip", "source_id": s["id"], "due_date": str(D0), "status": "paid",
                                                   "paid_on": str(D0), "amount": 5000}).raise_for_status()
    assert found(client, "txn:") == []
    for n in ("GROWW A", "GROWW B"):
        txn(client, n, 5000, account_id=a["id"], source="gmail")
    fs = found(client, "txn:")
    assert len(fs) == 2
    fix(client, *fs)
    assert len(client.get("/api/transactions").json()) == 3
    assert bal(client, "accounts", a["id"], "current_balance") == 40000


def test_two_equal_spends_from_emails_or_banks_stay(client):
    a, b = bank(client), bank(client, name="Demo Axis", institution="Axis Bank", account_number_last4="3333")
    txn(client, "Bus", 50, account_id=a["id"], source="gmail", category="Transport", reference="600000000001")
    txn(client, "Bus", 50, account_id=a["id"], source="gmail", category="Transport", reference="600000000002")
    txn(client, "Bus", 50, account_id=b["id"], category="Transport")
    assert all(len({r["id"] for r in f["records"]}) == 2 for f in found(client, "txn:"))
    assert len(found(client, "txn:")) <= 1  # only the typed row could match an email, never the two emails
    assert not [f for f in found(client, "txn:") if any("Axis" in r["sub"] for r in f["records"])]


def test_own_transfer_booked_as_spend_and_income(client):
    a, b = bank(client), bank(client, name="Demo Axis", institution="Axis Bank", account_number_last4="3333")
    txn(client, "To Axis", 7000, account_id=a["id"], category="Other expense")
    txn(client, "From HDFC", 7000, "income", account_id=b["id"], category="Other income")
    (f,) = found(client, "own:")
    fix(client, f)
    (t,) = client.get("/api/transactions").json()
    assert (t["txn_type"], t["account_id"], t["to_account_id"]) == ("transfer", a["id"], b["id"])
    assert (bal(client, "accounts", a["id"], "current_balance"), bal(client, "accounts", b["id"], "current_balance")) == (43000, 57000)
    client.delete(f"/api/transactions/{t['id']}").raise_for_status()
    assert (bal(client, "accounts", a["id"], "current_balance"), bal(client, "accounts", b["id"], "current_balance")) == (50000, 50000)


def test_same_person_twice_is_joined(client):
    a = bank(client)
    p, q = post(client, "people", {"name": "Demo Friend"}), post(client, "people", {"name": "demo  friend"})
    post(client, "person-entries", {"person_id": p["id"], "entry_date": str(D0), "kind": "lent", "amount": 300, "account_id": a["id"]})
    post(client, "person-entries", {"person_id": q["id"], "entry_date": str(D0 - timedelta(days=20)), "kind": "lent", "amount": 200})
    (f,) = found(client, "people:")
    fix(client, f)
    (row,) = client.get("/api/analytics/people").json()["people"] if isinstance(client.get("/api/analytics/people").json(), dict) \
        else client.get("/api/analytics/people").json()
    assert row["net"] == 500


def test_joined_accounts_keep_latest_balance_and_undo_still_works(client):
    a = bank(client)
    b = bank(client, name="HDFC Savings", current_balance=61000, balance_as_of=str(D0 - timedelta(days=1)))
    t = txn(client, "Shoes", 1000, account_id=b["id"], category="Shopping")
    (f,) = found(client, "accounts:")
    assert f["confidence"] == "sure"
    fix(client, f)
    (acc,) = client.get("/api/accounts").json()
    assert acc["current_balance"] == 60000
    client.delete(f"/api/transactions/{t['id']}").raise_for_status()
    assert bal(client, "accounts", acc["id"], "current_balance") == 61000


def test_bill_and_policy_for_the_same_premium(client):
    post(client, "insurance-policies", {"name": "LIC Jeevan Demo", "policy_type": "lic", "premium_amount": 4891,
                                        "premium_frequency": "quarterly", "next_due_date": str(TODAY + timedelta(days=5))})
    post(client, "recurring-obligations", {"name": "LIC", "kind": "lic", "amount": 4891, "frequency": "quarterly",
                                           "next_due_date": str(TODAY + timedelta(days=5))})
    due = lambda: [o for o in client.get("/api/obligations/upcoming?days=10").json() if o["amount"] == 4891]
    assert len(due()) == 2
    fix(client, *found(client, "bill:"))
    assert len(due()) == 1


def test_recorded_payment_is_tied_to_its_due_date(client):
    a = bank(client)
    pol = post(client, "insurance-policies", {"name": "Demo Life", "policy_type": "term", "premium_amount": 3018,
                                              "premium_frequency": "monthly", "next_due_date": str(D0)})
    t = txn(client, "Demo Life premium", 3018, account_id=a["id"], category="Insurance premium")
    (f,) = found(client, "match:insurance:")
    fix(client, f)
    (pp,) = client.get("/api/premium-payments").json()
    assert pp["transaction_id"] == t["id"] and pp["due_date"] == str(D0)
    assert client.get(f"/api/insurance-policies/{pol['id']}").json()["next_due_date"] > str(D0)
    assert len(client.get("/api/transactions").json()) == 1 and found(client, "match:") == []


def test_deleted_sip_takes_its_ticks_and_leftovers_are_found(client):
    s = post(client, "sips", {"name": "Alpha", "amount": 500, "day_of_month": D0.day})
    client.post("/api/obligations/mark", json={"source": "sip", "source_id": s["id"], "due_date": str(D0), "status": "paid",
                                               "paid_on": str(D0), "amount": 500}).raise_for_status()
    client.delete(f"/api/sips/{s['id']}").raise_for_status()
    with SessionLocal() as db:
        assert db.query(m.ObligationMark).count() == 0
        db.add(m.ObligationMark(source="sip", source_id=99999, due_date=D0, status="paid"))  # from before the upgrade
        db.commit()
    (f,) = found(client, "marks:")
    fix(client, f)
    with SessionLocal() as db:
        assert db.query(m.ObligationMark).count() == 0


def test_dead_foreign_key_and_category_spelling(client):
    t = txn(client, "Veg", 80, category="groceries ")
    with SessionLocal() as db:
        db.execute(text("PRAGMA foreign_keys=OFF"))
        db.execute(text("UPDATE transactions SET account_id=4242 WHERE id=:i"), {"i": t["id"]})
        db.commit()
        db.execute(text("PRAGMA foreign_keys=ON"))
    fs = found(client)
    assert {f["key"].split(":")[0] for f in fs} == {"fk", "cat"} and all(f["confidence"] == "sure" for f in fs)
    fix(client, *fs)
    t = client.get(f"/api/transactions/{t['id']}").json()
    assert (t["account_id"], t["category"]) == (None, "Groceries")


def test_other_card_number_gets_its_emails(client):
    c = card(client)
    with SessionLocal() as db:
        inbox.add_alert(db, "x1", "alerts@demo", "Card", None, {"kind": "card_spend", "amount": 120.0, "date": D, "card_last4": "1007",
                                                               "counterparty": "DEMO MART"})
        db.commit()
        inbox.process(db)
    (f,) = found(client, "card4:")
    assert client.post("/api/data/relations/apply", json={"fixes": [{"key": f["key"]}], "dry_run": False}).status_code == 422
    fix(client, f, choice=c["id"])
    (t,) = client.get("/api/transactions").json()
    assert t["card_id"] == c["id"] and client.get(f"/api/credit-cards/{c['id']}").json()["also_last4"] == "1007"


def test_not_a_duplicate_is_remembered(client):
    a = bank(client)
    for _ in range(2):
        txn(client, "Chai", 20, account_id=a["id"], category="Dining")
    (f,) = found(client, "txn:")
    assert f["confidence"] == "check"
    client.post("/api/data/relations/ignore", json={"key": f["key"]}).raise_for_status()
    assert found(client) == []
    client.post("/api/data/relations/ignore", json={"key": None}).raise_for_status()
    assert len(found(client)) == 1


def test_a_failing_fix_changes_nothing(client, monkeypatch):
    a = bank(client)
    for s in ("manual", "gmail"):
        txn(client, "Demo Mart", 500, account_id=a["id"], category="Groceries", reference="600000000009", source=s)
    (f,) = found(client, "txn:")
    monkeypatch.setattr(relations, "merge_txn", lambda db, k, d: (db.delete(d), db.flush(), 1 / 0))
    with pytest.raises(ZeroDivisionError):
        client.post("/api/data/relations/apply", json={"fixes": [{"key": f["key"]}], "dry_run": False})
    assert len(client.get("/api/transactions").json()) == 2


def test_statement_row_a_day_after_the_email_is_not_added_again(client):
    a = bank(client)
    txn(client, "DEMO MART", 640, account_id=a["id"], source="gmail", category="Groceries")
    csv = f"Date,Narration,Debit,Credit\n{D0 + timedelta(days=1):%d/%m/%Y},UPI DEMO MART,640,\n{D0 + timedelta(days=1):%d/%m/%Y},UPI DEMO MART,640,\n"
    r = client.post("/api/import/statement", json={"text": csv, "account_id": a["id"], "dry_run": False}).json()
    assert (r["added"], r["skipped"]) == (1, 1)  # two lines, one of them already in Kosh
    r = client.post("/api/import/statement", json={"text": csv, "account_id": a["id"], "dry_run": False}).json()
    assert r["added"] == 0


def test_emi_tied_with_or_without_lowering_the_loan(client):
    a = bank(client)
    for pick, left in ((1, 100000), (2, 89000)):  # EMI 12,000 = 1,000 interest + 11,000 principal
        ln = post(client, "loans", {"name": f"Demo Loan {pick}", "principal": 120000, "outstanding_principal": 100000, "interest_rate": 12,
                                    "emi_amount": 10000 + pick * 1000, "emi_day": D0.day, "loan_type": "personal"})
        t = txn(client, "EMI", 10000 + pick * 1000, "loan_payment", account_id=a["id"], category="Personal loan EMI")
        f = next(f for f in found(client, "match:loan:") if f["key"].endswith(f":{D0}:{t['id']}"))
        fix(client, f, choice=pick)
        assert bal(client, "loans", ln["id"], "outstanding_principal") == left


def test_people_names_exact_first_and_initials_matter(client):
    for n in ("Cousin B", "Demo Cousin", "demo cousin"):
        post(client, "people", {"name": n})
    (f,) = found(client, "people:")
    assert f["confidence"] == "likely" and {r["label"].lower() for r in f["records"]} == {"demo cousin"}


# --- Patterns found in one month of real use (rebuilt here with made-up figures) ---
def table(model):
    with SessionLocal() as db:
        return list(db.query(model))


def mark(client, source, sid, due, **kw):
    r = client.post("/api/obligations/mark", json={"source": source, "source_id": sid, "due_date": str(due), "status": "paid", **kw})
    assert r.status_code < 300, r.text


def old_bill(client, a, c):
    """What earlier versions left behind: last month ticked with no amount, the same statement paid again."""
    from app.analytics import add_months

    now = TODAY.replace(day=10)
    with SessionLocal() as db:
        db.add(m.ObligationMark(source="card", source_id=c["id"], due_date=add_months(now, -1), status="paid",
                                paid_on=add_months(now, -1)))
        db.commit()
    mark(client, "card", c["id"], now, paid_on=str(TODAY), amount=4000, account_id=a["id"])
    return now


@pytest.mark.parametrize("choice,left", [(1, 50000), (2, 46000)])
def test_last_months_bill_paid_again(client, choice, left):
    a = bank(client, balance_as_of=str(TODAY - timedelta(days=70)))
    c = card(client, due_day=10, statement_due=4000, outstanding_as_of=str(TODAY - timedelta(days=70)))
    now = old_bill(client, a, c)
    assert bal(client, "accounts", a["id"], "current_balance") == 46000
    f, = found(client, "oldbill:")
    fix(client, f, choice=choice)
    assert bal(client, "accounts", a["id"], "current_balance") == left
    assert bal(client, "credit-cards", c["id"], "outstanding") == 5000
    mk, = table(m.ObligationMark)
    assert mk.due_date < now and mk.amount == 4000 and mk.transaction_id
    assert found(client, "oldbill:") == []
    tid = mk.transaction_id  # removing it later takes back only what is still applied
    assert client.delete(f"/api/transactions/{tid}").status_code < 300
    assert bal(client, "accounts", a["id"], "current_balance") == 50000
    assert bal(client, "credit-cards", c["id"], "outstanding") == 9000


def test_ticking_a_bill_without_an_amount_settles_its_statement(client):
    c = card(client, due_day=10, statement_due=4000)
    due = TODAY.replace(day=10)
    mark(client, "card", c["id"], due, paid_on=str(TODAY))
    assert bal(client, "credit-cards", c["id"], "statement_due") is None


def loan(client, outstanding, left=6):
    from app.analytics import add_months

    return post(client, "loans", {"name": "Demo Phone", "lender": "Demo Bank", "loan_type": "consumer", "principal": 12000,
                                  "outstanding_principal": outstanding, "interest_rate": 12, "emi_amount": 1000, "emi_day": 5,
                                  "start_date": str(add_months(TODAY.replace(day=5), left - 11)), "tenure_months": 12,
                                  "repayment_mode": "manual"})


@pytest.mark.parametrize("before,flag", [(relations._annuity(1000, 12, 6), True), (relations._annuity(1000, 12, 7), False)])
def test_emi_taken_off_a_balance_that_already_left_it_out(client, before, flag):
    ln = loan(client, round(before, 2))
    r = client.post(f"/api/loans/{ln['id']}/pay", json={"payment_date": str(TODAY), "due_date": str(TODAY.replace(day=5)), "amount": 1000,
                                                       "principal_component": round(1000 - before * 0.01, 2),
                                                       "interest_component": round(before * 0.01, 2)})
    assert r.status_code < 300, r.text
    fs = found(client, "loanlow:")
    assert bool(fs) is flag
    if flag:
        fix(client, *fs)
        assert bal(client, "loans", ln["id"], "outstanding_principal") == round(before, 2)
        assert found(client, "loanlow:") == []


def test_old_debt_did_not_leave_the_bank_today(client):
    a = bank(client)
    p = post(client, "people", {"name": "Demo Friend"})
    post(client, "person-entries", {"person_id": p["id"], "entry_date": str(date.today()), "kind": "lent", "amount": 30000,
                                    "account_id": a["id"]})
    assert bal(client, "accounts", a["id"], "current_balance") == 20000
    f, = found(client, "olddebt:")
    fix(client, f)
    assert bal(client, "accounts", a["id"], "current_balance") == 50000
    e, = table(m.PersonEntry)
    assert e.amount == 30000 and not e.account_id and found(client) == []


def test_rds_paid_through_someone_replace_the_commitment(client):
    p = post(client, "people", {"name": "Demo Aunt"})
    for n, amt in ((1, 500), (2, 1500)):
        post(client, "recurring-deposits", {"name": f"RD {n}", "monthly_amount": amt, "day_of_month": 2, "months_paid": n + 3,
                                            "months_paid_as_of": str(TODAY)})
    post(client, "person-commitments", {"person_id": p["id"], "name": "RD", "category": "rd", "direction": "i_owe", "amount": 2000,
                                        "day_of_month": 2})
    f, = found(client, "rdvia:")
    fix(client, f)
    assert {r.paid_via_person_id for r in table(m.RecurringDeposit)} == {p["id"]}
    assert not table(m.PersonCommitment)[0].active and found(client, "rdvia:") == []


def test_relatives_with_similar_names_are_two_people(client):
    post(client, "people", {"name": "Demo Chechi"})
    post(client, "people", {"name": "Demo Chechi Amma"})
    assert found(client, "people:") == []


def test_export_with_payments_can_be_restored(client):
    a = bank(client)
    t = txn(client, "Chai", 20, account_id=a["id"])
    data = client.get("/api/data/export").json()
    assert data["tables"]["transactions"][0]["ledger_json"]
    url = "/api/data/import?mode=replace&confirm=REPLACE&dry_run=false"
    r = client.post(url, json=data).json()
    assert r["ok"], r
    client.delete(f"/api/transactions/{t['id']}")  # still undone exactly after the round trip
    assert bal(client, "accounts", a["id"], "current_balance") == 50000
    data["tables"]["transactions"][0]["ledger_json"] = '{"x": 1}'
    assert client.post(url, json=data).json()["ok"] is False


def test_typing_a_balance_dates_it_today_even_if_the_form_sends_the_old_date(client):
    a = bank(client)
    r = client.patch(f"/api/accounts/{a['id']}", json={"current_balance": 123, "balance_as_of": a["balance_as_of"]})
    assert r.json()["balance_as_of"] == str(date.today())
