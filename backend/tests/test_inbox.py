"""Transactions from alert emails (v29.19).

The email texts follow the wording of real HDFC, Axis, ICICI, CRED, Jupiter and
Groww alerts, with made-up names, numbers and amounts. Temporary database only.
"""
from datetime import date, datetime, timedelta

from app import inbox, mail_alerts, mail_sync
from app import models as m
from app.database import SessionLocal

TODAY = inbox.today_ist()
D = TODAY - timedelta(days=1)  # the day the alerts are about


def ddmmyy(d):
    return d.strftime("%d-%m-%y")


# ---------------------------------------------------------------------------
# Email bodies (wording copied from the banks' templates; details invented)
# ---------------------------------------------------------------------------
def hdfc_upi_debit(amt, vpa_name, d=D, last4="1111", ref="600000000001", vpa="demo@okaxis"):
    return (f"Dear Customer, Greetings from HDFC Bank! Rs.{amt} is debited from your account ending {last4} towards VPA "
            f"{vpa} ({vpa_name}) on {ddmmyy(d)}. UPI transaction reference no.: {ref}. If you did not authorize this "
            "transaction, please report it immediately")


def hdfc_upi_credit(amt, sender, d=D, last4="1111", ref="600000000002"):
    return (f"Dear Customer, Greetings from HDFC Bank! We're writing to inform you that Rs.{amt} has been successfully "
            f"credited to your HDFC Bank account ending in {last4}. Transaction Details: a. Date: {ddmmyy(d)} b. Sender: "
            f"{sender} (VPA: ******0000@ybl) c. UPI Reference No.: {ref} Need Help?")


def hdfc_card(amt, merchant, last4="2222", d=D):
    return (f"Dear Customer, Greetings from HDFC Bank. We would like to inform you that Rs. {amt} has been debited from "
            f"your HDFC Bank Credit Card ending {last4} towards {merchant} on {d.strftime('%d %b, %Y')} at 21:35:04")


def axis_account(kind, amt, info, last4="3333", d=D):
    return f"""<html><body><table><tr><td>{d.strftime('%d-%m-%Y')}</td></tr><tr><td>Dear Customer,</td></tr>
    <tr><td>Here's the summary of your transaction:</td></tr><tr><td>Amount {kind}:</td></tr><tr><td>INR {amt}</td></tr>
    <tr><td>Account Number:</td></tr><tr><td>XX{last4}</td></tr><tr><td>Date &amp; Time:</td></tr>
    <tr><td>{ddmmyy(d)}, 18:04:09 IST</td></tr><tr><td>Transaction Info:</td></tr><tr><td>{info}</td></tr>
    <tr><td>If this transaction was not initiated by you:</td></tr></table></body></html>"""


def axis_card(amt, merchant, last4="4444", d=D):
    return (f"Here's the summary of your Axis Bank Credit Card Transaction: Transaction Amount: INR {amt} Merchant Name: "
            f"{merchant} Axis Bank Credit Card No. XX{last4} Date & Time: {d.strftime('%d-%m-%Y')}, 22:23:02 IST "
            "Available Limit*: INR 1000")


def icici_card(amt, info, last4="5555", d=D):
    return (f"Dear Customer, Your ICICI Bank Credit Card XX{last4} has been used for a transaction of INR {amt} on "
            f"{d.strftime('%b %d, %Y')} at 06:53:49. Info: {info}. The Available Credit Limit on your card is INR 1.00")


def icici_paid(amt, last4="5555", d=D):
    return (f"Greetings from ICICI Bank! We have received payment of INR {amt} on your ICICI Bank Credit Card account "
            f"4315 XXXX XXXX {last4} on {d.strftime('%d-%b-%Y')}. Looking forward")


def cred_paid(amt, last4="5555", d=D):
    return (f"Demo, here is your payment confirmation Your credit card payment was successful in 4.5 seconds ICICI Bank "
            f"•••• {last4} payment details amount paid ₹{amt} payment date {d.strftime('%b %d, %Y')} credited to card")


def jupiter_in(amt, who, last4="6666", d=D):
    return (f"₹{amt} was credited to your account You’ve received ₹{amt} in Federal Bank Savings Account ending with "
            f"{last4}. Payment from: {who} Date {d.strftime('%b %d, %Y')} View Details")


def groww_sip(name, amt):
    return (f"| SIP status | | Hello Demo, It’s done! Mutual fund units have been allocated to your portfolio. | | "
            f"SCHEME NAME | {name} | | SIP AMOUNT | ₹{amt} | | UNITS ALLOCATED | 1.000 | | ORDER ID | GME0001 |")


SENDERS = {"hdfc": "alerts@hdfcbank.bank.in", "axis": "alerts@axis.bank.in", "icici": "credit_cards@icici.bank.in",
           "cred": "protect@cred.club", "jupiter": "noreply@jupiter.money", "groww": "noreply@groww.in"}


def mail(n, who, body, subject="Alert", received=None):
    return {"message_id": f"<demo-{n}@example.test>", "sender": SENDERS[who], "subject": subject, "body": body,
            "received_at": received or datetime.combine(D, datetime.min.time()).replace(hour=19)}


def ingest(*emails):
    with SessionLocal() as db:
        got = mail_sync.ingest(db, list(emails))
        done = inbox.process(db)
    return got, done


def items(client, view="all"):
    return {i["message_id"] if "message_id" in i else i["id"]: i for i in client.get(f"/api/inbox?view={view}").json()}


def rows(client, view="all"):
    return client.get(f"/api/inbox?view={view}").json()


def post(client, path, body):
    r = client.post(f"/api/{path}", json=body)
    assert r.status_code in (200, 201), r.text
    return r.json()


def setup(client):
    as_of = (D - timedelta(days=2)).isoformat()
    hdfc = post(client, "accounts", {"name": "Demo HDFC", "kind": "savings", "account_number_last4": "1111",
                                     "current_balance": 50000, "balance_as_of": as_of, "institution": "HDFC Bank"})
    axis = post(client, "accounts", {"name": "Demo Axis", "kind": "savings", "account_number_last4": "3333",
                                     "current_balance": 40000, "balance_as_of": as_of})
    fed = post(client, "accounts", {"name": "Demo Federal", "kind": "savings", "account_number_last4": "6666",
                                    "current_balance": 1000, "balance_as_of": as_of})
    g = post(client, "card-groups", {"bank": "Demo ICICI", "shared_limit": 100000})
    icici = post(client, "credit-cards", {"group_id": g["id"], "name": "Demo Amazon card", "last4": "5555",
                                          "outstanding": 30000, "statement_due": 25000, "due_day": (TODAY + timedelta(days=4)).day,
                                          "outstanding_as_of": as_of})
    g2 = post(client, "card-groups", {"bank": "Demo HDFC cards", "shared_limit": 100000})
    hcard = post(client, "credit-cards", {"group_id": g2["id"], "name": "Demo Swiggy card", "last4": "2222",
                                          "outstanding": 0, "outstanding_as_of": as_of})
    return {"hdfc": hdfc, "axis": axis, "fed": fed, "icici": icici, "hcard": hcard}


# ---------------------------------------------------------------------------
# Parsers
# ---------------------------------------------------------------------------
def test_parsers_read_each_format():
    p = mail_alerts.parse
    a = p(SENDERS["hdfc"], "You have done a UPI txn", hdfc_upi_debit("1640.50", "DEMO SHOP"))
    assert (a["kind"], a["amount"], a["account_last4"], a["counterparty"], a["date"], a["ref"]) == \
        ("account_debit", 1640.5, "1111", "DEMO SHOP", D, "600000000001")
    a = p(SENDERS["hdfc"], "Account update", hdfc_upi_credit("16000.00", "DEMO PERSON"))
    assert (a["kind"], a["amount"], a["counterparty"]) == ("account_credit", 16000.0, "DEMO PERSON")
    a = p(SENDERS["hdfc"], "New Deposit Alert", "You have received a credit in your HDFC Bank account. Details of the "
          "transaction: Amount received: INR 1,23456.00 Account: XX1111 Date: 27-NOV-2026 Reference Details: NEFT "
          "Cr-DEMO0000001-DEMO EMPLOYER Need Help?")
    assert (a["kind"], a["amount"], a["date"]) == ("account_credit", 123456.0, date(2026, 11, 27))
    assert "NEFT" in a["info"]
    a = p(SENDERS["hdfc"], "A payment was made using your Credit Card", hdfc_card("520.00", "DEMO STORE"))
    assert (a["kind"], a["card_last4"], a["counterparty"], a["date"]) == ("card_spend", "2222", "DEMO STORE", D)
    a = p(SENDERS["hdfc"], "Account update", "Dear Card Holder, Thank you for using your HDFC Bank Debit Card ending "
          "9999 for ATM withdrawal for Rs 2000.00 in DEMO TOWN at DEMO ATM on 13-11-2026 18:26:19. After")
    assert (a["kind"], a["amount"], a["date"]) == ("atm_withdrawal", 2000.0, date(2026, 11, 13))
    a = p(SENDERS["axis"], "INR 25587.91 was debited", axis_account("Debited", "25587.91", "UPI/P2M/600000000003/CRED Club"))
    assert (a["kind"], a["amount"], a["account_last4"], a["counterparty"], a["p2p"]) == \
        ("account_debit", 25587.91, "3333", "CRED Club", False)
    a = p(SENDERS["axis"], "credited", axis_account("Credited", "16400.00", "UPI/P2A/600000000004/DEMO M /HDFC/Paid"))
    assert (a["kind"], a["counterparty"], a["p2p"], a["ref"]) == ("account_credit", "DEMO M", True, "600000000004")
    a = p(SENDERS["axis"], "INR 341 spent", axis_card("341", "DEMO RES"))
    assert (a["kind"], a["amount"], a["card_last4"], a["counterparty"]) == ("card_spend", 341.0, "4444", "DEMO RES")
    a = p(SENDERS["icici"], "Transaction alert", icici_card("160.00", "UPI-600000000005-DEMO CAFE"))
    assert (a["kind"], a["card_last4"], a["counterparty"], a["date"]) == ("card_spend", "5555", "DEMO CAFE", D)
    a = p(SENDERS["icici"], "Payment received", icici_paid("25,587.91"))
    assert (a["kind"], a["amount"], a["card_last4"]) == ("card_payment", 25587.91, "5555")
    a = p(SENDERS["cred"], "your credit card bill payment was successful", cred_paid("25,587.91"))
    assert (a["kind"], a["amount"], a["card_last4"], a["date"]) == ("card_payment", 25587.91, "5555", D)
    a = p(SENDERS["jupiter"], "Money credited", jupiter_in("7000.0", "DEMO SELF"))
    assert (a["kind"], a["amount"], a["account_last4"], a["counterparty"]) == ("account_credit", 7000.0, "6666", "DEMO SELF")
    a = p(SENDERS["groww"], "SIP: Units allocated", groww_sip("Demo Midcap Fund Direct Growth", "4,999.75"), D)
    assert (a["kind"], a["amount"], a["counterparty"], a["date"]) == ("sip_allotment", 4999.75, "Demo Midcap Fund Direct Growth", D)
    # Not transactions: reminders, statements, offers.
    assert p(SENDERS["groww"], "SIP: Instalment due in 2 days", "SIP AMOUNT ₹5,000") is None
    assert p("statements@demo-bank.test", "Your statement for November", "Total amount due Rs 100 debited") is None
    # Unknown sender that reads like a transaction: kept for review, never guessed further.
    a = p("alerts@demo-bank.test", "Transaction alert", "Rs 450.00 debited from your a/c ending 7777 at DEMO", D)
    assert (a["kind"], a["amount"], a["last4"]) == ("unparsed", 450.0, "7777")


# ---------------------------------------------------------------------------
# Matching and booking
# ---------------------------------------------------------------------------
def test_card_spend_with_known_merchant_is_booked_and_moves_card(client):
    s = setup(client)
    got, _ = ingest(mail(1, "hdfc", hdfc_card("520.00", "SWIGGY BANGALORE"), "A payment was made using your Credit Card"))
    assert got["new"] == 1
    (it,) = rows(client)
    assert it["status"] == "booked" and "Dining" in it["reason"]
    t = client.get(f"/api/transactions/{it['transaction_id']}").json()
    assert (t["txn_type"], t["category"], t["card_id"], t["amount"], t["source"]) == ("expense", "Dining", s["hcard"]["id"], 520.0, "gmail")
    card = client.get(f"/api/credit-cards/{s['hcard']['id']}").json()
    assert card["outstanding"] == 520.0
    # The same email fetched again (next run looks 2 days back) adds nothing.
    got, _ = ingest(mail(1, "hdfc", hdfc_card("520.00", "SWIGGY BANGALORE"), "A payment was made using your Credit Card"))
    assert got["already_seen"] == 1 and len(rows(client)) == 1


def test_uncertain_items_go_to_review_and_are_booked_your_way(client, monkeypatch):
    monkeypatch.setenv("KOSH_MAIL_ASK_CATEGORY", "on")  # strict mode: ask about shops with no category
    s = setup(client)
    ingest(mail(1, "hdfc", hdfc_card("75.00", "DEMO TEA STALL"), "Card"),
           mail(2, "icici", icici_card("90.00", "UPI-600000000009-DEMO"), "Card", ) | {"body": icici_card("90.00", "UPI-1-DEMO", last4="9999")},
           mail(3, "hdfc", hdfc_upi_credit("2000.00", "DEMO FRIEND"), "Account update"))
    by = {r["counterparty"]: r for r in rows(client)}
    assert by["DEMO TEA STALL"]["status"] == "review" and by["DEMO TEA STALL"]["suggestion"]["mode"] == "spend"
    assert by["DEMO"]["status"] == "review" and "9999 is not in Kosh" in by["DEMO"]["reason"]
    assert by["DEMO FRIEND"]["suggestion"]["mode"] == "person"
    assert client.get("/api/transactions").json() == []  # nothing guessed

    # Book the tea stall spend, and remember the category for next time.
    r = post(client, f"inbox/{by['DEMO TEA STALL']['id']}/accept",
             {"mode": "spend", "card_id": s["hcard"]["id"], "category": "Dining", "remember": True})
    assert r["status"] == "booked"
    assert any(rule["pattern"] == "demo tea stall" for rule in client.get("/api/category-rules").json())
    # Money from a friend: a repayment, recorded on People and moving the bank, not income.
    r = post(client, f"inbox/{by['DEMO FRIEND']['id']}/accept",
             {"mode": "person", "person_kind": "settlement_received", "new_person": "Demo Friend",
              "account_id": s["hdfc"]["id"]})
    assert r["status"] == "booked"
    t = client.get(f"/api/transactions/{r['transaction_id']}").json()
    assert t["txn_type"] == "transfer"
    assert client.get(f"/api/accounts/{s['hdfc']['id']}").json()["current_balance"] == 52000.0
    month = client.get("/api/analytics/month-summary").json()
    assert month["income"] == 0
    # Undo takes it all back and leaves it waiting.
    r = post(client, f"inbox/{by['DEMO FRIEND']['id']}/undo", {})
    assert r["status"] == "review"
    assert client.get(f"/api/accounts/{s['hdfc']['id']}").json()["current_balance"] == 50000.0
    assert client.get("/api/person-entries").json() == []
    # Ignore the unknown card's email.
    assert post(client, f"inbox/{by['DEMO']['id']}/ignore", {})["status"] == "ignored"


def test_transfer_between_own_accounts_is_paired_and_kept_out_of_cash_flow(client):
    s = setup(client)
    ingest(mail(1, "hdfc", hdfc_upi_debit("16400.00", "DEMO SELF", ref="600000000010"), "UPI txn"),
           mail(2, "axis", axis_account("Credited", "16400.00", "UPI/P2A/600000000010/DEMO SELF/HDFC/Paid"), "credited"),
           mail(3, "hdfc", hdfc_upi_debit("7000.00", "DEMO SELF", ref="600000000011"), "UPI txn"),
           mail(4, "jupiter", jupiter_in("7000.0", "DEMO SELF"), "Money credited"))
    st = sorted(r["status"] for r in rows(client))
    assert st == ["booked", "booked", "merged", "merged"]  # one of each pair books it, the other is its other half
    txns = client.get("/api/transactions").json()
    assert len(txns) == 2 and all(t["txn_type"] == "transfer" for t in txns)
    acc = {a["id"]: a["current_balance"] for a in client.get("/api/accounts").json()}
    assert acc[s["hdfc"]["id"]] == 50000 - 16400 - 7000
    assert acc[s["axis"]["id"]] == 56400 and acc[s["fed"]["id"]] == 8000
    month = client.get("/api/analytics/month-summary").json()
    assert month["income"] == 0 and month["expenses"] == 0


def test_card_bill_paid_through_cred_is_one_payment_and_marks_the_bill(client):
    s = setup(client)
    ingest(mail(1, "axis", axis_account("Debited", "25000.00", "UPI/P2M/600000000020/CRED Club"), "debited"),
           mail(2, "cred", cred_paid("25,000.00"), "your credit card bill payment was successful"),
           mail(3, "icici", icici_paid("25,000.00"), "Payment received on your ICICI Bank Credit Card."))
    st = sorted(r["status"] for r in rows(client))
    assert st == ["booked", "merged", "merged"]
    txns = client.get("/api/transactions").json()
    assert len(txns) == 1
    t = txns[0]
    assert (t["txn_type"], t["card_id"], t["account_id"], t["amount"]) == ("transfer", s["icici"]["id"], s["axis"]["id"], 25000.0)
    card = client.get(f"/api/credit-cards/{s['icici']['id']}").json()
    assert card["outstanding"] == 5000.0 and card["statement_due"] is None
    assert client.get(f"/api/accounts/{s['axis']['id']}").json()["current_balance"] == 15000.0
    ob = [o for o in client.get("/api/obligations/upcoming?days=30").json() if o["source"] == "card"
          and o["source_id"] == s["icici"]["id"]]
    assert ob == [] or all(o.get("status") == "paid" or o.get("paid_on") for o in ob)
    # Undo puts the bill back and the other emails wait again.
    booked = next(r for r in rows(client) if r["status"] == "booked")
    post(client, f"inbox/{booked['id']}/undo", {})
    assert client.get(f"/api/credit-cards/{s['icici']['id']}").json()["outstanding"] == 30000.0
    assert client.get(f"/api/accounts/{s['axis']['id']}").json()["current_balance"] == 40000.0


def test_bank_debit_to_cred_waits_for_the_card_email(client):
    s = setup(client)
    ingest(mail(1, "axis", axis_account("Debited", "3000.00", "UPI/P2M/600000000021/CRED Club"), "debited"))
    (it,) = rows(client)
    assert it["status"] == "pending" and "waiting" in it["reason"]
    ingest(mail(2, "icici", icici_paid("3,000.00"), "Payment received"))
    st = sorted(r["status"] for r in rows(client))
    assert st == ["booked", "merged"]
    assert client.get(f"/api/accounts/{s['axis']['id']}").json()["current_balance"] == 37000.0


def test_sip_email_marks_the_instalment_paid_from_the_sip_account(client):
    s = setup(client)
    sip = post(client, "sips", {"name": "Demo Midcap Fund", "asset_class": "mutual_fund", "amount": 5000,
                                "day_of_month": D.day, "account_id": s["hdfc"]["id"],
                                "start_date": (D - timedelta(days=90)).isoformat()})
    ingest(mail(1, "groww", groww_sip("Demo Midcap Fund Direct Growth", "4,999.75"), "SIP: Units allocated"))
    (it,) = rows(client)
    assert it["status"] == "booked" and "Marked paid" in it["reason"]
    with SessionLocal() as db:
        mk = db.query(m.ObligationMark).filter_by(source="sip", source_id=sip["id"]).one()
        assert mk.status == "paid" and mk.transaction_id == it["transaction_id"]
    t = client.get(f"/api/transactions/{it['transaction_id']}").json()
    assert (t["txn_type"], t["amount"], t["account_id"]) == ("investment", 4999.75, s["hdfc"]["id"])
    # The bank's own debit email for the same SIP is not counted again.
    ingest(mail(2, "hdfc", hdfc_upi_debit("4999.75", "Demo Clearing Corp", ref="600000000030"), "UPI txn"))
    assert sorted(r["status"] for r in rows(client)) == ["booked", "duplicate"]
    assert len(client.get("/api/transactions").json()) == 1


def test_loan_emi_debit_records_the_emi(client):
    s = setup(client)
    loan = post(client, "loans", {"name": "Demo Jumbo Loan", "principal": 100000, "outstanding_principal": 80000,
                                  "interest_rate": 12, "emi_amount": 4500, "emi_day": D.day,
                                  "start_date": (D - timedelta(days=200)).isoformat(), "tenure_months": 24})
    ingest(mail(1, "axis", axis_account("Debited", "4500.00", "ACH-DR/DEMOBANK LOAN/000123"), "debited"))
    (it,) = rows(client)
    assert it["status"] == "booked", it
    ln = client.get(f"/api/loans/{loan['id']}").json()
    assert ln["outstanding_principal"] < 80000
    pay = client.get("/api/loan-payments").json()
    assert len(pay) == 1 and pay[0]["amount"] == 4500
    post(client, f"inbox/{it['id']}/undo", {})
    assert client.get(f"/api/loans/{loan['id']}").json()["outstanding_principal"] == 80000


def test_manual_entry_is_not_booked_twice(client):
    s = setup(client)
    post(client, "transactions", {"txn_date": D.isoformat(), "description": "Tea", "amount": 520, "txn_type": "expense",
                                  "card_id": s["hcard"]["id"], "category": "Dining"})
    ingest(mail(1, "hdfc", hdfc_card("520.00", "SWIGGY"), "card"))
    (it,) = rows(client)
    assert it["status"] == "duplicate"
    assert len(client.get("/api/transactions").json()) == 1


def test_salary_close_to_usual_is_booked_and_a_further_one_is_asked(client):
    s = setup(client)
    client.put("/api/settings/salary", json={"usual_amount": 120000})
    body = lambda amt, n: ("Amount received: INR %s Account: XX1111 Date: %s Reference Details: NEFT Cr-DEMO000000%s-DEMO "
                           "EMPLOYER Need Help?" % (amt, D.strftime('%d-%b-%Y').upper(), n))
    ingest(mail(1, "hdfc", body("1,23456.00", 1), "New Deposit Alert"))
    (it,) = rows(client)
    assert it["status"] == "booked" and "Salary" in it["reason"]
    t = client.get(f"/api/transactions/{it['transaction_id']}").json()
    assert (t["txn_type"], t["category"], t["amount"]) == ("income", "Salary", 123456.0)
    # 20% off the usual amount: suggested, not booked.
    ingest(mail(2, "hdfc", body("96,000.00", 2), "New Deposit Alert"))
    it = next(r for r in rows(client) if r["amount"] == 96000)
    assert it["status"] == "review" and it["suggestion"]["category"] == "Salary"
    r = post(client, f"inbox/{it['id']}/accept", {"mode": "income", "category": "Salary", "account_id": s["hdfc"]["id"]})
    assert r["status"] == "booked"


def test_shop_spends_without_a_category_are_booked_without_one(client):
    s = setup(client)
    ingest(mail(1, "hdfc", hdfc_card("75.00", "DEMO TEA STALL"), "Card"),
           mail(2, "axis", axis_account("Debited", "349.00", "UPI/P2M/600000000040/DEMO HARDWARE"), "debited"),
           mail(3, "axis", axis_account("Debited", "850.00", "UPI/P2A/600000000041/DEMO FRIEND"), "debited"),
           mail(4, "hdfc", "Dear Card Holder, Thank you for using your HDFC Bank Debit Card ending 9999 for ATM "
                f"withdrawal for Rs 2000.00 in DEMO TOWN at DEMO ATM on {D.strftime('%d-%m-%Y')} 18:26:19.", "Account update"))
    by = {r["amount"]: r for r in rows(client)}
    assert by[75.0]["status"] == by[349.0]["status"] == by[2000.0]["status"] == "booked"
    assert by[850.0]["status"] == "review"  # money to a person: lent, repaid or spent? Only you know.
    t = client.get(f"/api/transactions/{by[75.0]['transaction_id']}").json()
    assert (t["txn_type"], t["category"], t["card_id"]) == ("expense", None, s["hcard"]["id"])
    exp = client.get(f"/api/money/expenses?month={D:%Y-%m}").json()  # D can be last month (run on the 1st)
    assert "Uncategorised" in str(exp)


def test_first_run_reads_from_the_start_of_the_month():
    cfg = {"first_days": 7, "start": ""}
    assert mail_sync.first_since(date(2026, 12, 9), cfg) == date(2026, 12, 1)
    assert mail_sync.first_since(date(2026, 12, 3), cfg) == date(2026, 11, 26)  # at least a week
    assert mail_sync.first_since(date(2026, 12, 9), {**cfg, "start": "2026-11-15"}) == date(2026, 11, 15)


def test_paste_endpoint_and_status(client):
    setup(client)
    r = post(client, "inbox/paste", {"sender": SENDERS["axis"], "subject": "spent",
                                     "body": axis_card("341", "DEMO RES", last4="4444"),
                                     "received_on": D.isoformat()})
    assert r["status"] == "review" and "4444 is not in Kosh" in r["reason"]
    assert client.post("/api/inbox/paste", json={"sender": SENDERS["axis"], "subject": "spent",
                                                  "body": axis_card("341", "DEMO RES", last4="4444"),
                                                  "received_on": D.isoformat()}).status_code == 422
    st = client.get("/api/inbox/status").json()
    assert st["times"] == ["08:00", "13:00", "20:00"] and st["waiting_for_you"] == 1


# ---------------------------------------------------------------------------
# Fetching and the schedule
# ---------------------------------------------------------------------------
class FakeImap:
    """Stands in for Gmail: records what was asked, serves stored messages."""

    def __init__(self, messages):
        self.messages, self.calls = messages, []

    def login(self, user, pw):
        self.calls.append(("login", user))

    def select(self, box, readonly=False):
        self.calls.append(("select", box, readonly))
        return "OK", [b"1"]

    def uid(self, cmd, *args):
        self.calls.append(("uid", cmd) + args)
        if cmd == "SEARCH":
            return "OK", [b" ".join(str(i + 1).encode() for i in range(len(self.messages)))]
        assert "PEEK" in args[1]  # never marks anything read
        out = []
        for i in args[0].split(b","):
            out.append((b"%s (UID %s BODY[] {1}" % (i, i), self.messages[int(i) - 1]))
            out.append(b")")
        return "OK", out

    def logout(self):
        pass


def raw(n, sender, subject, body, html=False):
    ctype = "text/html" if html else "text/plain"
    return (f"Message-ID: <fake-{n}@example.test>\r\nFrom: Bank <{sender}>\r\nSubject: {subject}\r\n"
            f"Date: {D.strftime('%a, %d %b %Y')} 12:00:00 +0000\r\nContent-Type: {ctype}; charset=utf-8\r\n\r\n{body}").encode()


def test_run_fetches_read_only_and_records_state(client, monkeypatch):
    setup(client)
    fake = FakeImap([raw(1, SENDERS["hdfc"], "A payment was made using your Credit Card", hdfc_card("250.00", "ZOMATO")),
                     raw(2, SENDERS["axis"], "INR 99 spent", axis_card("99", "DEMO", last4="4444"), html=True),
                     raw(3, "noreply@groww.in", "SIP: Instalment due in 2 days", "SIP AMOUNT ₹5,000")])
    cfg = {**mail_sync.config(), "address": "demo@example.test", "password": "x", "configured": True}
    r = mail_sync.run("test", imap_factory=lambda: fake, cfg=cfg)
    assert r["ok"] and r["emails"] == 3 and r["new"] == 2 and r["not_transactions"] == 1, r
    assert ("select", '"[Gmail]/All Mail"', True) in fake.calls
    search = next(c for c in fake.calls if c[:2] == ("uid", "SEARCH"))
    assert "after:" in search[3] and "alerts@hdfcbank.bank.in" in search[3]
    st = client.get("/api/inbox/status").json()
    assert st["last_success"] and st["last_error"] is None and st["last_result"]["new"] == 2
    assert sorted(x["status"] for x in rows(client)) == ["booked", "review"]


def test_run_without_gmail_set_up_says_so(client):
    r = client.post("/api/inbox/fetch").json()
    assert r["ok"] is False and "setup_gmail.bat" in r["error"]


def test_schedule_runs_each_slot_once_and_catches_up():
    times = [(8, 0), (13, 0), (20, 0)]
    cfg = {"times": times}
    now = datetime(2026, 12, 9, 13, 5)
    assert mail_sync.last_slot(now, times) == datetime(2026, 12, 9, 13, 0)
    assert mail_sync.last_slot(datetime(2026, 12, 9, 7, 0), times) == datetime(2026, 12, 8, 20, 0)
    assert mail_sync.next_slot(now, times) == datetime(2026, 12, 9, 20, 0)
    assert mail_sync.next_slot(datetime(2026, 12, 9, 21, 0), times) == datetime(2026, 12, 10, 8, 0)
    assert mail_sync.due_now({}, cfg, now)  # never run: run now
    done = {"last_slot_done": "2026-12-09T13:00:00"}
    assert not mail_sync.due_now(done, cfg, now)
    # Laptop was off from 13:00 till 21:30: the 20:00 run happens once it is back.
    assert mail_sync.due_now(done, cfg, datetime(2026, 12, 9, 21, 30))
    # After a failure, wait 15 minutes before trying again.
    failed = {"last_slot_done": "2026-12-09T08:00:00", "last_attempt": "2026-12-09T13:00:00", "last_error": "offline"}
    assert not mail_sync.due_now(failed, cfg, datetime(2026, 12, 9, 13, 10))
    assert mail_sync.due_now(failed, cfg, datetime(2026, 12, 9, 13, 16))
