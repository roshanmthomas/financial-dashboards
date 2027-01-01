"""MyFinance v29 API (local only)."""
from __future__ import annotations

import asyncio
import json
import os
import re
from datetime import date, datetime, timedelta

from fastapi import Body, Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import analytics, assistant, auth, autopay, people_hub, data_io, inbox, ledger, mail_alerts, mail_sync, demo, money, obligations, planner, push, quality, relations, showcase, statements, sync, tax
from . import models as m
from .crud import day_of_month, make_router, non_negative, one_of, require, to_dict
from .database import DB_PATH, Base, SessionLocal, engine, get_db

APP_VERSION = "29.30.1"

app = FastAPI(title="MyFinance API", version=APP_VERSION)
app.middleware("http")(auth.auth_middleware)


# v29.29: figures are worked out one at a time. Python threads doing many small
# database reads together slow each other down badly (six at once took six times
# as long as one after another), so a page opening its figures queues them here.
# Waiting costs nothing: no thread or database connection is held meanwhile.
_reading = asyncio.Semaphore(int(os.environ.get("KOSH_READS_AT_ONCE", "1")))


@app.middleware("http")
async def one_read_at_a_time(request, call_next):
    if request.method != "GET" or not request.url.path.startswith("/api/") \
            or request.url.path.startswith("/api/assistant/"):  # waits for the local AI, not for the database
        return await call_next(request)
    async with _reading:
        return await call_next(request)


app.include_router(auth.router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get(
        "MYFINANCE_CORS", "http://localhost:3000,http://127.0.0.1:3000"
    ).split(","),
    allow_methods=["*"],
    allow_headers=["*"],
    allow_credentials=True,
)
# v29.20: compress responses (JSON and the web app) — much faster over mobile data.
app.add_middleware(GZipMiddleware, minimum_size=1000)

DEFAULT_CATEGORIES = {
    "income": ["Salary", "Bonus", "Interest", "Dividend", "Rental income", "Refund", "Untracked money in", "Other income"],
    "expense": [
        "Groceries", "Rent", "Utilities", "Dining", "Transport", "Fuel", "Shopping", "Health",
        "Education", "Entertainment", "Travel", "Household", "Personal care", "Gifts",
        "Subscriptions", "Insurance premium", "Taxes", "Bank charges & interest", "Family support",
        "Untracked spending", "Other expense",
    ],
    "investment": ["Mutual fund SIP", "ETF", "Stocks", "EPF", "PPF", "NPS", "Fixed deposit", "Gold", "Other investment"],
    "loan_payment": ["Home loan EMI", "Car loan EMI", "Personal loan EMI", "Education loan EMI", "Other loan"],
    "transfer": ["Account transfer", "Credit card bill payment", "Cash withdrawal"],
}


def migrate_schema() -> list[str]:
    """Bring an older database up to date: new tables and new nullable columns.

    A safety backup is written first whenever columns need adding.
    """
    from .database import add_missing_columns, missing_columns

    if missing_columns():
        path = data_io.make_backup("pre-upgrade")
        print(f"[myfinance] upgrading database schema; safety backup: {path.name}")
    added = add_missing_columns()
    Base.metadata.create_all(engine)
    return added


def init_db() -> None:
    """Create missing tables/columns and default categories. Never alters existing rows."""
    migrate_schema()
    with SessionLocal() as db:
        if db.query(m.Category).count() == 0:
            for kind, names in DEFAULT_CATEGORIES.items():
                for n in names:
                    db.add(m.Category(name=n, kind=kind))
            db.commit()
        # v29.9 categories: add only the names that are missing.
        have = {(c.name, c.kind) for c in db.scalars(select(m.Category))}
        for kind, names in NEW_CATEGORIES.items():
            for n in names:
                if (n, kind) not in have:
                    db.add(m.Category(name=n, kind=kind))
        db.commit()


NEW_CATEGORIES = {
    "expense": ["Bank charges & interest", "Family support", "Untracked spending"],
    "income": ["Untracked money in"],
}


if os.environ.get("MYFINANCE_REQUIRE_PASSWORD") == "1" and not auth.enabled():
    # Cloud images set this so the app never starts open to the internet.
    raise RuntimeError("MYFINANCE_PASSWORD must be set (MYFINANCE_REQUIRE_PASSWORD=1).")

demo.check_safe()
init_db()
if os.environ.get("MYFINANCE_DISABLE_AUTO_BACKUP") != "1" and not demo.enabled():
    data_io.start_auto_backup_thread()
if not demo.enabled():
    # Showcase mode never reads a real mailbox.
    mail_sync.start_scheduler()
    # v29.23: phone alerts (only does anything once a phone has turned alerts on).
    push.start_scheduler()
    # v29.29: autopays on their day, and dues with people set off once a month.
    autopay.start_scheduler()


# ---------------------------------------------------------------------------
# Validators
# ---------------------------------------------------------------------------
def v_account(d, db, obj):
    one_of(d.get("kind"), m.ACCOUNT_KINDS, "kind")


def v_transaction(d, db, obj):
    require(d.get("amount") is None or d["amount"] > 0, "amount must be greater than zero")
    one_of(d.get("txn_type"), m.TRANSACTION_TYPES, "txn_type")
    one_of(d.get("status"), m.TRANSACTION_STATUSES, "status")
    one_of(d.get("scope"), m.TRANSACTION_SCOPES, "scope")
    one_of(d.get("payment_method"), m.PAYMENT_METHODS, "payment_method")
    if d.get("funded_by_person_id"):
        require(db.get(m.Person, d["funded_by_person_id"]) is not None, "Unknown person")
        require((d.get("txn_type") or (obj and obj.txn_type)) in ("expense", "investment"),
                "Only a spend or an investment can be paid with someone else's money")
        require(d.get("scope") != "for_person", "A spend can't be both paid by someone and paid for someone")
    if d.get("scope") == "for_person":
        require(d.get("person_id") or (obj and obj.person_id), "Pick the person this was paid for")
        require((d.get("txn_type") or (obj and obj.txn_type)) == "expense",
                "Only a spend can be paid on someone else's behalf")
    if d.get("txn_type") == "transfer":
        require(
            d.get("to_account_id") or d.get("card_id"),
            "A transfer needs a destination account or card so it is not counted as income or expense",
        )
        require(
            not d.get("to_account_id") or d.get("to_account_id") != d.get("account_id"),
            "Transfer source and destination must differ",
        )


def v_holding(d, db, obj):
    one_of(d.get("asset_class"), m.ASSET_CLASSES, "asset_class")
    non_negative(d, "units", "invested_amount", "current_price", "current_value_manual", "fx_rate")
    cur = (d.get("currency") or "INR").upper()
    require(len(cur) == 3 and cur.isalpha(), "currency must be a 3-letter code such as USD")
    if cur != "INR" and d.get("current_price") is not None:
        require(d.get("fx_rate") and d["fx_rate"] > 0, f"Give the {cur} to INR rate used for this price")


def v_sip(d, db, obj):
    one_of(d.get("frequency"), ["monthly", "quarterly"], "frequency")
    require(d.get("amount") is None or d["amount"] > 0, "amount must be greater than zero")
    day_of_month(d, "day_of_month")


def v_commitment(d, db, obj):
    one_of(d.get("direction"), ["i_owe", "they_owe"], "direction")
    one_of(d.get("category"), m.COMMITMENT_CATEGORIES, "category")
    require(d.get("amount") is None or d["amount"] > 0, "amount must be greater than zero")
    day_of_month(d, "day_of_month")


def v_rd(d, db, obj):
    require(d.get("monthly_amount") is None or d["monthly_amount"] > 0, "monthly amount must be greater than zero")
    day_of_month(d, "day_of_month")
    require(d.get("tenure_months") is None or 1 <= d["tenure_months"] <= 120, "tenure must be 1-120 months")
    require(d.get("plan_close_months") is None or 1 <= d["plan_close_months"] <= (d.get("tenure_months") or 60),
            "planned closing month must be within the tenure")
    require((d.get("months_paid") or 0) >= 0, "months paid cannot be negative")
    require(d.get("start_date") or not d.get("months_paid") or d.get("months_paid_as_of"),
            "Give a start date, or the months paid and the date that count is as of")
    one_of(d.get("status"), ["active", "closed"], "status")


def v_loan(d, db, obj):
    if d.get("interest_only"):
        require(d.get("repayment_mode") != "card_emi", "An interest-only loan can't be a card EMI")
    non_negative(d, "principal", "outstanding_principal", "interest_rate", "emi_amount", "friend_share")
    day_of_month(d, "emi_day")
    one_of(d.get("status"), ["active", "closed"], "status")
    one_of(d.get("repayment_mode"), m.REPAYMENT_MODES, "repayment_mode")
    require(d.get("tenure_months") is None or d["tenure_months"] > 0, "tenure_months must be at least 1")
    if d.get("repayment_mode") == "card_emi":
        require(d.get("card_id"), "Pick the credit card this EMI is on")
    if d.get("card_id"):
        require(db.get(m.CreditCard, d["card_id"]) is not None, "Unknown credit card")
    if d.get("for_person_id"):
        require(db.get(m.Person, d["for_person_id"]) is not None, "Unknown person")
        require(d.get("tenure_months") and d.get("start_date"),
                "A loan for someone needs the tenure and remaining months (or start date) so their EMIs can be scheduled")


def v_person_entry(d, db, obj):
    one_of(d.get("kind"), m.PERSON_ENTRY_KINDS, "kind")
    if d.get("account_id"):
        require(db.get(m.Account, d["account_id"]) is not None, "Unknown bank account")
    require(d.get("amount") is None or d["amount"] > 0, "amount must be greater than zero")


def v_card_group(d, db, obj):
    require(d.get("shared_limit") is None or d["shared_limit"] >= 0, "shared_limit cannot be negative")


def v_card(d, db, obj):
    require(not d.get("also_last4") or re.fullmatch(r"\s*\d{2,4}(\s*,\s*\d{2,4})*\s*", d["also_last4"]),
            "Other card endings must be digits, separated by commas")
    day_of_month(d, "billing_day", "due_day")
    non_negative(d, "statement_due")
    if obj is None or d.get("outstanding") != obj.outstanding:  # an overpaid card stays editable
        non_negative(d, "outstanding")
    if d.get("group_id"):
        require(db.get(m.CardGroup, d["group_id"]) is not None, "Unknown bank group")


def v_policy(d, db, obj):
    one_of(d.get("policy_type"), m.POLICY_TYPES, "policy_type")
    one_of(d.get("premium_frequency"), ["monthly", "quarterly", "half_yearly", "annual", "single"], "premium_frequency")
    one_of(d.get("status"), ["active", "lapsed", "matured", "surrendered", "paid_up"], "status")
    non_negative(d, "sum_assured", "premium_amount", "ulip_fund_value")


def v_goal(d, db, obj):
    # v29.25: 0 means "amount not decided yet"; the planner asks for it.
    require(d.get("target_amount") is None or d["target_amount"] >= 0, "target_amount cannot be negative")
    non_negative(d, "current_amount", "target_min_amount", "per_year", "inflation_pct", "expected_return_pct",
                 "loan_pct", "loan_rate_pct", "loan_tenure_years", "extra_costs_pct")
    one_of(d.get("kind"), m.GOAL_KINDS, "kind")
    require(d.get("loan_pct") is None or d["loan_pct"] <= 100, "loan share must be 0-100%")
    lo, hi = d.get("target_min_amount"), d.get("target_amount")
    require(not (d.get("asap") and d.get("target_date")), "Pick either a target date or 'as soon as I can afford it'")
    require(not (lo and hi) or lo <= hi, "the low end of the range must not be above the target amount")


def v_budget(d, db, obj):
    require(d.get("monthly_amount") is None or d["monthly_amount"] >= 0, "monthly_amount cannot be negative")
    one_of(d.get("scope"), ["all", "personal", "shared"], "scope")


def v_recurring(d, db, obj):
    one_of(d.get("frequency"), ["monthly", "quarterly", "half_yearly", "annual", "single"], "frequency")
    require(d.get("amount") is None or d["amount"] > 0, "amount must be greater than zero")


def v_category(d, db, obj):
    one_of(d.get("kind"), m.TRANSACTION_TYPES, "kind")


def v_rule(d, db, obj):
    require(len((d.get("pattern") or "").strip()) >= 2, "pattern needs at least 2 characters")
    one_of(d.get("txn_type"), m.TRANSACTION_TYPES, "txn_type")


def v_gain(d, db, obj):
    one_of(d.get("asset_type"), m.CG_ASSET_TYPES, "asset_type")
    non_negative(d, "cost", "sale_value", "expenses")
    require(not (d.get("buy_date") and d.get("sell_date")) or d["sell_date"] >= d["buy_date"],
            "sell date must be on or after the buy date")


def v_target(d, db, obj):
    require(d.get("target_pct") is None or 0 <= d["target_pct"] <= 100, "target_pct must be 0-100")
    one_of(d.get("bucket"), list(analytics.ALLOCATION_LABELS), "bucket")


ROUTERS = [
    (m.Account, "accounts", m.Account.name, v_account),
    (m.AccountSnapshot, "account-snapshots", m.AccountSnapshot.snapshot_date.desc(), None),
    (m.NetWorthSnapshot, "networth-snapshots", m.NetWorthSnapshot.snapshot_date.desc(), None),
    (m.Category, "categories", m.Category.name, v_category),
    (m.Transaction, "transactions", (m.Transaction.txn_date.desc(), m.Transaction.id.desc()), v_transaction),
    (m.Holding, "holdings", m.Holding.name, v_holding),
    (m.Sip, "sips", m.Sip.name, v_sip),
    (m.AllocationTarget, "allocation-targets", m.AllocationTarget.bucket, v_target),
    (m.Loan, "loans", m.Loan.name, v_loan),
    (m.LoanPayment, "loan-payments", m.LoanPayment.payment_date.desc(), None),
    (m.Person, "people", m.Person.name, None),
    (m.PersonEntry, "person-entries", m.PersonEntry.entry_date.desc(), v_person_entry),
    (m.RepaymentPlan, "repayment-plans", m.RepaymentPlan.id, None),
    (m.PersonCommitment, "person-commitments", m.PersonCommitment.name, v_commitment),
    (m.RecurringDeposit, "recurring-deposits", m.RecurringDeposit.name, v_rd),
    (m.CardGroup, "card-groups", m.CardGroup.bank, v_card_group),
    (m.CreditCard, "credit-cards", m.CreditCard.name, v_card),
    (m.InsurancePolicy, "insurance-policies", m.InsurancePolicy.name, v_policy),
    (m.PremiumPayment, "premium-payments", m.PremiumPayment.payment_date.desc(), None),
    (m.Goal, "goals", m.Goal.name, v_goal),
    (m.Budget, "budgets", m.Budget.category, v_budget),
    (m.RecurringObligation, "recurring-obligations", m.RecurringObligation.next_due_date, v_recurring),
    (m.CategoryRule, "category-rules", m.CategoryRule.pattern, v_rule),
    (m.CapitalGain, "capital-gains", m.CapitalGain.sell_date.desc(), v_gain),
]

# Custom endpoints first so that e.g. /api/loans/summary is not shadowed by /{item_id}.
# (They are registered below on the app itself before include_router calls.)


# ---------------------------------------------------------------------------
# Health & meta
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health():
    # Public endpoint: reveals no financial data.
    return {"status": "ok", "version": APP_VERSION, "demo": demo.enabled()}


@app.post("/api/demo/reset")
def demo_reset():
    # Exists only in showcase mode, which never runs on a real finance.db.
    if not demo.enabled():
        raise HTTPException(404, "Not found")
    try:
        demo.reset()
    except FileNotFoundError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"ok": True}


@app.get("/api/meta")
def meta():
    return {
        "version": APP_VERSION,
        "account_kinds": m.ACCOUNT_KINDS,
        "transaction_types": m.TRANSACTION_TYPES,
        "asset_classes": m.ASSET_CLASSES,
        "policy_types": m.POLICY_TYPES,
        "person_entry_kinds": m.PERSON_ENTRY_KINDS,
        "allocation_buckets": analytics.ALLOCATION_LABELS,
    }


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------
@app.get("/api/analytics/overview")
def a_overview(month: str | None = Query(None, pattern=r"^\d{4}-\d{2}$"), db: Session = Depends(get_db)):
    return analytics.overview(db, month=month)


@app.get("/api/planner")
def planner_get(db: Session = Depends(get_db)):
    """v29.25: retirement, life goals (home loan, recurring travel...) and insurance adequacy."""
    return planner.plan(db)


@app.post("/api/goals/{goal_id}/pause")
def goal_pause(goal_id: int, db: Session = Depends(get_db)):
    """Pause a goal: kept with its savings, left out of what goals need each month."""
    g = db.get(m.Goal, goal_id)
    if g is None:
        raise HTTPException(404, "Goal not found")
    require(not g.archived, "Reopen the goal before pausing it")
    g.paused, g.paused_on = True, date.today()
    db.commit()
    return to_dict(g)


@app.post("/api/goals/{goal_id}/resume")
def goal_resume(goal_id: int, db: Session = Depends(get_db)):
    g = db.get(m.Goal, goal_id)
    if g is None:
        raise HTTPException(404, "Goal not found")
    g.paused, g.paused_on = False, None
    db.commit()
    return to_dict(g)


@app.get("/api/analytics/position")
def a_position(db: Session = Depends(get_db)):
    return analytics.position(db)


@app.get("/api/analytics/networth-history")
def a_history(db: Session = Depends(get_db)):
    return analytics.networth_history(db)


@app.get("/api/analytics/cashflow")
def a_cashflow(months: int = Query(12, ge=1, le=60), db: Session = Depends(get_db)):
    return analytics.cashflow_by_month(db, months)


@app.get("/api/analytics/month-summary")
def a_month(month: str | None = None, db: Session = Depends(get_db)):
    key = month or analytics.month_key(date.today())
    try:
        analytics.month_bounds(key)
    except ValueError as exc:
        raise HTTPException(400, "month must be YYYY-MM") from exc
    return analytics.month_summary(db, key)


@app.get("/api/analytics/investment-contributions")
def a_contrib(months: int = Query(12, ge=1, le=60), db: Session = Depends(get_db)):
    return analytics.investment_contributions(db, months)


@app.get("/api/analytics/portfolio")
def a_portfolio(db: Session = Depends(get_db)):
    return analytics.portfolio(db)


@app.get("/api/analytics/sips")
def a_sips(db: Session = Depends(get_db)):
    return analytics.sip_summary(db)


@app.get("/api/analytics/credit")
def a_credit(db: Session = Depends(get_db)):
    return analytics.credit_summary(db)


@app.get("/api/analytics/loans")
def a_loans(db: Session = Depends(get_db)):
    return analytics.loan_rows(db)


@app.get("/api/analytics/people")
def a_people(db: Session = Depends(get_db)):
    return analytics.people_balances(db)


@app.get("/api/analytics/budgets")
def a_budgets(month: str | None = None, db: Session = Depends(get_db)):
    return analytics.budget_report(db, month or analytics.month_key(date.today()))


@app.get("/api/analytics/allocation-review")
def a_alloc(db: Session = Depends(get_db)):
    pos = analytics.position(db)
    targets = {t.bucket: t.target_pct for t in db.scalars(select(m.AllocationTarget))}
    actual = {a["key"]: a for a in pos["allocation"]}
    keys = list(dict.fromkeys(list(targets) + list(actual)))
    tracked = pos["tracked_assets"] or 0
    rows = []
    for k in keys:
        cur = actual.get(k, {"value": 0.0, "pct": 0.0 if tracked else None})
        tgt = targets.get(k)
        target_value = tracked * tgt / 100 if tgt is not None and tracked else None
        rows.append({
            "bucket": k, "label": analytics.ALLOCATION_LABELS.get(k, k), "value": cur["value"],
            "actual_pct": cur["pct"], "target_pct": tgt,
            "drift_pct": analytics.r2(cur["pct"] - tgt) if tgt is not None and cur["pct"] is not None else None,
            "rebalance_amount": analytics.r2(target_value - cur["value"]) if target_value is not None else None,
        })
    return {"tracked_assets": pos["tracked_assets"], "rows": rows,
            "targets_total": analytics.r2(sum(targets.values())) if targets else None}


@app.get("/api/analytics/forecast")
def a_forecast(months: int = Query(60, ge=6, le=360), annual_return_pct: float = Query(8.0, ge=-20, le=30),
               monthly_savings: float | None = None, db: Session = Depends(get_db)):
    """Forward projection (clearly labelled as a projection, not history)."""
    pos = analytics.position(db)
    cf = analytics.cashflow_by_month(db, 4)
    complete = [r for r in cf[:-1] if r["txn_count"] > 0]
    basis = "user_input"
    if monthly_savings is None:
        if not complete:
            return {"available": False, "reason": "Record at least one full month of transactions or enter a monthly savings amount."}
        monthly_savings = sum(r["savings"] for r in complete) / len(complete)
        basis = (f"average of last {len(complete)} complete month(s) saved: investments, loan principal and "
                 "money kept in the bank (money that left unrecorded is not counted)")
    rate = (1 + annual_return_pct / 100) ** (1 / 12) - 1
    invest = pos["total_investments"] or 0.0
    other = (pos["net_worth"] or 0.0) - invest
    rows = []
    today = date.today()
    for i in range(1, months + 1):
        invest = invest * (1 + rate) + monthly_savings
        if i % 3 == 0 or i == months:
            rows.append({"month": analytics.month_key(analytics.add_months(today, i)),
                         "projected_investments": analytics.r2(invest),
                         "projected_net_worth": analytics.r2(invest + other)})
    return {"available": True, "start_net_worth": pos["net_worth"], "monthly_savings": analytics.r2(monthly_savings),
            "basis": basis, "annual_return_pct": annual_return_pct, "rows": rows}


@app.get("/api/analytics/expense-report")
def a_expense_report(months: int = Query(12, ge=1, le=60), db: Session = Depends(get_db)):
    today = date.today()
    first = analytics.add_months(analytics.month_start(today), -(months - 1))
    cats: dict[str, dict] = {}
    for t in analytics.counted_transactions(db, first, None):
        if t.txn_type != "expense":
            continue
        c = cats.setdefault(t.category or "Uncategorised", {"category": t.category or "Uncategorised", "total": 0.0, "count": 0})
        c["total"] += t.amount
        c["count"] += 1
    total = sum(c["total"] for c in cats.values())
    rows = sorted(cats.values(), key=lambda c: -c["total"])
    for c in rows:
        c["total"] = analytics.r2(c["total"])
        c["share_pct"] = analytics.pct(c["total"], total)
        c["monthly_avg"] = analytics.r2(c["total"] / months)
    return {"months": months, "from": first.isoformat(), "total": analytics.r2(total), "rows": rows}


@app.get("/api/analytics/quality")
def a_quality(db: Session = Depends(get_db)):
    return quality.run_checks(db)


# ---------------------------------------------------------------------------
# Obligations
# ---------------------------------------------------------------------------
@app.get("/api/obligations/upcoming")
def ob_upcoming(days: int = Query(45, ge=1, le=400), db: Session = Depends(get_db)):
    return obligations.generate(db, days)


@app.post("/api/obligations/mark")
def ob_mark(source: str = Body(...), source_id: int = Body(...), due_date: date = Body(...),
            status: str = Body("paid"), paid_on: date | None = Body(None), amount: float | None = Body(None),
            account_id: int | None = Body(None), interest_component: float | None = Body(None),
            card_id: int | None = Body(None), db: Session = Depends(get_db)):
    """Mark a scheduled item paid (or undo it) and record what that payment changes.

    Insurance: a premium payment, an expense in cash flow, the next due date.
    Recurring bills: an expense in cash flow. Repayments: a settlement in People.
    Cards: use /api/credit-cards/{id}/bill-paid to also lower the outstanding.
    With ``account_id`` the paying account's balance goes down too.
    """
    one_of(status, ["paid", "unpaid", "not_matched"], "status")
    one_of(source, ["loan", "sip", "insurance", "card", "repayment", "recurring", "rd", "netting"], "source")
    if status == "not_matched":
        # "Not this payment": a recorded row was matched to this instalment by
        # amount and date, but it was something else. Keep the instalment unpaid.
        mk = db.scalar(select(m.ObligationMark).where(
            m.ObligationMark.source == source, m.ObligationMark.source_id == source_id,
            m.ObligationMark.due_date == due_date))
        require(mk is None or mk.status != "paid", "This instalment is marked paid; undo that first")
        if mk is None:
            mk = m.ObligationMark(source=source, source_id=source_id, due_date=due_date)
            db.add(mk)
        mk.status = "not_matched"
        db.commit()
        return to_dict(mk)
    try:
        if source == "loan":
            return _mark_loan(db, source_id, due_date, status, paid_on or date.today(), amount,
                              interest_component, account_id)
        if status == "unpaid":
            sync.mark_unpaid(db, source, source_id, due_date)
            db.commit()
            return {"status": "unpaid"}
        mk = sync.mark_paid(db, source, source_id, due_date, paid_on or date.today(), amount, account_id, card_id)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return to_dict(mk)


def _mark_loan(db: Session, loan_id: int, due: date, status: str, paid_on: date, amount: float | None,
               interest: float | None, account_id: int | None) -> dict:
    """An EMI marked from Upcoming obligations: the same path as the Loans page."""
    ln = db.get(m.Loan, loan_id)
    if not ln:
        raise HTTPException(404, "Loan not found")
    if status == "unpaid":
        p = db.scalar(select(m.LoanPayment).where(
            m.LoanPayment.loan_id == ln.id, m.LoanPayment.due_date == due, m.LoanPayment.status == "paid"))
        require(p is not None, "No payment is recorded for this EMI")
        return loan_reverse(p.id, db)
    if ln.interest_only:
        # Renewal of an interest-only loan: the year's interest; anything paid
        # above it closes part of the loan.
        yearly = obligations.yearly_interest(ln)
        amt = amount if amount is not None else yearly
        if interest is None:
            interest = yearly
    else:
        amt = amount if amount is not None else ln.emi_amount
    if interest is None:  # estimate from the rate; the statement figure can be entered instead
        interest = round((ln.outstanding_principal or 0) * (ln.interest_rate or 0) / 1200, 2)
    interest = round(min(max(interest, 0.0), amt), 2)
    principal = round(min(amt - interest, ln.outstanding_principal or 0), 2)
    interest = round(amt - principal, 2)
    p = _pay_loan(db, ln, paid_on, amt, principal, interest, due, True, account_id, "Marked from Upcoming obligations")
    db.commit()
    return {"payment": to_dict(p), "outstanding_principal": ln.outstanding_principal}


@app.post("/api/insurance-policies/{policy_id}/pay")
def policy_pay(policy_id: int, due_date: date | None = Body(None), paid_on: date | None = Body(None),
               amount: float | None = Body(None), account_id: int | None = Body(None),
               card_id: int | None = Body(None), db: Session = Depends(get_db)):
    """Pay a premium (the next one due by default)."""
    pol = db.get(m.InsurancePolicy, policy_id)
    if not pol:
        raise HTTPException(404, "Policy not found")
    due = due_date or pol.next_due_date
    require(due is not None, "This policy has no due date; enter the premium's due date")
    try:
        pp = sync.pay_premium(db, pol, due, paid_on or date.today(), amount, account_id, card_id)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return {"payment": to_dict(pp), "next_due_date": pol.next_due_date.isoformat() if pol.next_due_date else None}


# ---------------------------------------------------------------------------
# Loans: mark paid / reverse
# ---------------------------------------------------------------------------
def _pay_loan(db: Session, ln: m.Loan, payment_date: date, amount: float, principal_component: float,
              interest_component: float, due_date: date | None, record_transaction: bool,
              account_id: int | None, notes: str | None) -> m.LoanPayment:
    from .loan_schedule import friend_share

    require(amount > 0, "amount must be greater than zero")
    require(principal_component >= 0 and interest_component >= 0, "components cannot be negative")
    require(abs(principal_component + interest_component - amount) < 0.01,
            "principal + interest must equal the payment amount")
    require(principal_component <= ln.outstanding_principal + 0.005,
            "principal component exceeds the outstanding principal")
    if due_date:
        dup = db.scalar(select(m.LoanPayment).where(
            m.LoanPayment.loan_id == ln.id, m.LoanPayment.due_date == due_date, m.LoanPayment.status == "paid"))
        require(dup is None, f"The EMI due on {due_date.isoformat()} is already marked paid")
    txn_id = None
    # For a loan taken for someone, only the user's own part is their spending;
    # the part the other person repays is money lent, tracked in People.
    own = amount - (min(friend_share(ln), amount) if ln.for_person_id else 0.0)
    if record_transaction and own > 0.005:
        on_card = ln.repayment_mode == "card_emi" and ln.card_id
        t = m.Transaction(txn_date=payment_date, description=f"{ln.name} EMI", amount=round(own, 2),
                          txn_type="loan_payment", category="Other loan" if not ln.loan_type else f"{ln.loan_type.capitalize()} loan EMI",
                          account_id=None if on_card and not account_id else (account_id or ln.account_id),
                          card_id=ln.card_id if on_card else None, source="loan_mark_paid")
        ledger.record(db, t)  # lowers the paying account's balance
        txn_id = t.id
    p = m.LoanPayment(loan_id=ln.id, payment_date=payment_date, due_date=due_date, amount=amount,
                      principal_component=principal_component, interest_component=interest_component,
                      transaction_id=txn_id, notes=notes)
    ln.outstanding_principal = round(ln.outstanding_principal - principal_component, 2)
    db.add(p)
    return p


@app.post("/api/loans/{loan_id}/pay")
def loan_pay(loan_id: int, payment_date: date = Body(...), amount: float = Body(...),
             principal_component: float = Body(...), interest_component: float = Body(0.0),
             due_date: date | None = Body(None), record_transaction: bool = Body(True),
             account_id: int | None = Body(None), notes: str | None = Body(None),
             friend_paid: bool = Body(False), db: Session = Depends(get_db)):
    ln = db.get(m.Loan, loan_id)
    if not ln:
        raise HTTPException(404, "Loan not found")
    try:
        p = _pay_loan(db, ln, payment_date, amount, principal_component, interest_component, due_date,
                      record_transaction, account_id, notes)
        if friend_paid:
            _record_friend_payment(db, ln, due_date, payment_date, None)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return {"payment": to_dict(p), "outstanding_principal": ln.outstanding_principal}


def _record_friend_payment(db: Session, ln: m.Loan, due: date | None, paid_on: date, amount: float | None,
                           account_id: int | None = None) -> m.PersonEntry:
    from .loan_schedule import friend_rows, friend_share

    require(ln.for_person_id is not None, "This loan is not linked to a person")
    row = next((r for r in friend_rows(db) if r["loan_id"] == ln.id), None)
    pending = [date.fromisoformat(x) for x in (row["pending_due_dates"] if row else [])]
    if due is None:
        require(bool(pending), "Every EMI of this loan is already marked as paid by them")
        due = pending[0]
    else:
        dup = db.scalar(select(m.PersonEntry).where(
            m.PersonEntry.loan_id == ln.id, m.PersonEntry.due_date == due,
            m.PersonEntry.kind == "settlement_received"))
        require(dup is None, f"Their payment for the EMI due {due.isoformat()} is already recorded")
    amt = amount if amount is not None else friend_share(ln)
    require(amt > 0, "amount must be greater than zero")
    e = m.PersonEntry(person_id=ln.for_person_id, entry_date=paid_on, kind="settlement_received",
                      amount=round(amt, 2), loan_id=ln.id, due_date=due,
                      description=f"{ln.name}: EMI due {due.strftime('%d %b %Y')}")
    if account_id:
        require(db.get(m.Account, account_id) is not None, "Unknown bank account")
        e.account_id = account_id
    db.add(e)
    db.flush()
    sync.link_person_entry(db, e)  # the money lands in that bank account
    return e


@app.post("/api/loans/{loan_id}/link-payment")
def loan_link_payment(loan_id: int, due_date: date = Body(...), transaction_id: int = Body(...),
                      db: Session = Depends(get_db)):
    """Link an EMI row the user already recorded (by hand or from a statement) to
    its instalment: outstanding principal goes down; no second transaction."""
    ln = db.get(m.Loan, loan_id)
    if not ln:
        raise HTTPException(404, "Loan not found")
    t = db.get(m.Transaction, transaction_id)
    try:
        p = link_loan_row(db, ln, due_date, t)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return {"payment": to_dict(p), "outstanding_principal": ln.outstanding_principal}


def link_loan_row(db: Session, ln: m.Loan, due_date: date, t: m.Transaction | None) -> m.LoanPayment:
    """Tie a recorded EMI row to its instalment. Caller commits."""
    require(t is not None and t.txn_type == "loan_payment", "That row is not a loan payment")
    taken = db.scalar(select(m.LoanPayment).where(m.LoanPayment.transaction_id == t.id, m.LoanPayment.status == "paid"))
    require(taken is None, "That row is already linked to an EMI")
    amt = round(t.amount, 2)
    interest = round((ln.outstanding_principal or 0) * (ln.interest_rate or 0) / 1200, 2)
    interest = round(min(max(interest, 0.0), amt), 2)
    principal = round(min(amt - interest, ln.outstanding_principal or 0), 2)
    interest = round(amt - principal, 2)
    p = _pay_loan(db, ln, t.txn_date, amt, principal, interest, due_date, False, None, "Linked to a recorded row")
    p.transaction_id = t.id
    return p


@app.post("/api/loans/{loan_id}/friend-paid")
def loan_friend_paid(loan_id: int, due_date: date | None = Body(None), paid_on: date | None = Body(None),
                     amount: float | None = Body(None), account_id: int | None = Body(None),
                     db: Session = Depends(get_db)):
    """The person this loan was taken for repaid one EMI (oldest pending by default)."""
    ln = db.get(m.Loan, loan_id)
    if not ln:
        raise HTTPException(404, "Loan not found")
    e = _record_friend_payment(db, ln, due_date, paid_on or date.today(), amount, account_id)
    db.commit()
    return to_dict(e)


@app.get("/api/analytics/friend-emis")
def a_friend_emis(db: Session = Depends(get_db)):
    from .loan_schedule import friend_rows

    return friend_rows(db)


# v29.29: money with people, recorded once
@app.get("/api/people-now")
def people_now(db: Session = Depends(get_db)):
    """One line per person: what is owed now, with future EMIs apart."""
    return people_hub.overview(db)


@app.post("/api/people/{person_id}/money")
def people_money(person_id: int, direction: str = Body(...), amount: float = Body(...), on: date | None = Body(None),
                 account_id: int | None = Body(None), note: str | None = Body(None), db: Session = Depends(get_db)):
    """Money came ``in`` from a person or went ``out`` to them; Kosh works out what it settles."""
    p = db.get(m.Person, person_id)
    if not p:
        raise HTTPException(404, "Person not found")
    one_of(direction, ["in", "out"], "direction")
    require(amount > 0, "amount must be greater than zero")
    require(account_id is None or db.get(m.Account, account_id) is not None, "Unknown bank account")
    try:
        r = (people_hub.receive if direction == "in" else people_hub.pay)(db, p, amount, on or date.today(), account_id, note)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return {**r, "person": people_hub.person_now(db, p, date.today())}


# v29.29: autopay
@app.get("/api/autopay")
def autopay_get(db: Session = Depends(get_db)):
    return autopay.listing(db)


@app.put("/api/autopay")
def autopay_put(items: list[dict] = Body(..., embed=True), db: Session = Depends(get_db)):
    """Save who pays each item; anything already due this month is recorded right away."""
    try:
        autopay.save(db, items)
        booked = autopay.book_due(db, date.today())
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return {**autopay.listing(db), "booked": booked}


@app.post("/api/autopay/run")
def autopay_run():
    return autopay.run(date.today())


@app.get("/api/autopay/keep-ready")
def autopay_keep_ready(db: Session = Depends(get_db)):
    return autopay.keep_ready(db)


def _bill_items(db: Session, card: m.CreditCard, due: date) -> list[dict]:
    """EMIs on this card that belong to the bill due on ``due``."""
    from .loan_schedule import friend_rows, schedule

    friends = {r["loan_id"]: r for r in friend_rows(db)}
    paid = {(p.loan_id, p.due_date) for p in db.scalars(select(m.LoanPayment).where(m.LoanPayment.status == "paid"))}
    people = {p.id: p.name for p in db.scalars(select(m.Person))}
    out = []
    loans = db.scalars(select(m.Loan).where(m.Loan.card_id == card.id, m.Loan.status == "active").order_by(m.Loan.name))
    for ln in loans:
        emi_date = next((d for d in schedule(ln, card) if (d.year, d.month) == (due.year, due.month)), None)
        fr = friends.get(ln.id)
        friend_due = None
        if fr:
            pend = [date.fromisoformat(x) for x in fr["pending_due_dates"]]
            friend_due = next((d for d in pend if (d.year, d.month) <= (due.year, due.month)), None)
        if emi_date is None and friend_due is None:
            continue
        est_interest = round((ln.outstanding_principal or 0) * (ln.interest_rate or 0) / 1200, 2)
        out.append({
            "loan_id": ln.id,
            "loan_name": ln.name,
            "emi_amount": ln.emi_amount,
            "emi_due_date": emi_date.isoformat() if emi_date else None,
            "emi_already_paid": bool(emi_date and (ln.id, emi_date) in paid),
            "estimated_interest": min(est_interest, ln.emi_amount or 0),
            "interest_rate": ln.interest_rate,
            "outstanding_principal": ln.outstanding_principal,
            "person_id": ln.for_person_id,
            "person_name": people.get(ln.for_person_id) if ln.for_person_id else None,
            "friend_due_date": friend_due.isoformat() if friend_due else None,
            "friend_amount": fr["monthly_share"] if fr else None,
        })
    return out


@app.get("/api/credit-cards/{card_id}/bill-items")
def card_bill_items(card_id: int, due_date: date = Query(...), db: Session = Depends(get_db)):
    card = db.get(m.CreditCard, card_id)
    if not card:
        raise HTTPException(404, "Card not found")
    return _bill_items(db, card, due_date)


@app.post("/api/credit-cards/{card_id}/bill-paid")
def card_bill_paid(card_id: int, due_date: date = Body(...), paid_on: date | None = Body(None),
                   friend_loan_ids: list[int] = Body([]), emi_payments: list[dict] = Body([]),
                   amount: float | None = Body(None), from_account_id: int | None = Body(None),
                   friend_account_id: int | None = Body(None), db: Session = Depends(get_db)):
    """Mark a card bill paid, plus (optionally) the EMIs on it and friends' repayments. All or nothing."""
    card = db.get(m.CreditCard, card_id)
    if not card:
        raise HTTPException(404, "Card not found")
    paid_on = paid_on or date.today()
    items = {i["loan_id"]: i for i in _bill_items(db, card, due_date)}
    try:
        # With an amount: card outstanding and the paying account go down by it.
        sync.pay_card_bill(db, card, due_date, paid_on, amount, from_account_id)
        friends_done, emis_done = [], []
        for lid in friend_loan_ids:
            it = items.get(lid)
            require(it is not None and it["friend_due_date"], f"Nothing pending from a friend for loan {lid} on this bill")
            _record_friend_payment(db, db.get(m.Loan, lid), date.fromisoformat(it["friend_due_date"]), paid_on, None,
                                   friend_account_id)
            friends_done.append(lid)
        # v29.29: paying the bill pays the EMIs on it. ``emi_payments`` only corrects the interest part.
        interest = {}
        for ep in emi_payments:
            lid, part = int(ep.get("loan_id", 0)), float(ep.get("interest_component", 0) or 0)
            it = items.get(lid)
            require(it is not None and it["emi_due_date"] and not it["emi_already_paid"],
                    f"No unpaid EMI for loan {lid} on this bill")
            require(0 <= part <= float(it["emi_amount"]), "interest must be between 0 and the EMI")
            interest[lid] = part
        emis_done = [p.loan_id for p in sync.pay_bill_emis(db, card, due_date, paid_on, interest)]
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return {"status": "paid", "friend_payments": friends_done, "emi_payments": emis_done}


@app.post("/api/credit-cards/{card_id}/close")
def card_close(card_id: int, closed_on: date | None = Body(None, embed=True), db: Session = Depends(get_db)):
    """Close a card: it leaves every list and total, its past spends stay in history."""
    card = db.get(m.CreditCard, card_id)
    if not card:
        raise HTTPException(404, "Card not found")
    require(abs(card.outstanding or 0) < 1,
            f"{card.name} still shows ₹{card.outstanding:,.2f} outstanding. Pay it off (or correct the figure) before closing.")
    emis = db.scalars(select(m.Loan).where(m.Loan.card_id == card.id, m.Loan.status == "active")).all()
    require(not emis, "Active EMIs are on this card: " + ", ".join(ln.name for ln in emis) + ". Close or move them first.")
    when = closed_on or date.today()
    card.archived = True
    card.outstanding, card.statement_due = 0.0, 0.0
    card.notes = ((card.notes or "") + f"\nClosed on {when.isoformat()}.").strip()
    db.commit()
    return to_dict(card)


@app.post("/api/credit-cards/{card_id}/reopen")
def card_reopen(card_id: int, db: Session = Depends(get_db)):
    card = db.get(m.CreditCard, card_id)
    if not card:
        raise HTTPException(404, "Card not found")
    card.archived = False
    db.commit()
    return to_dict(card)


@app.post("/api/loan-payments/{payment_id}/reverse")
def loan_reverse(payment_id: int, db: Session = Depends(get_db)):
    p = db.get(m.LoanPayment, payment_id)
    if not p:
        raise HTTPException(404, "Payment not found")
    require(p.status == "paid", "This payment is already reversed")
    ln = db.get(m.Loan, p.loan_id)
    ln.outstanding_principal = round(ln.outstanding_principal + p.principal_component, 2)
    p.status = "reversed"
    p.reversed_at = m.utcnow()
    if p.transaction_id:
        ledger.reverse(db, db.get(m.Transaction, p.transaction_id))
    if p.due_date:
        sync.keep_failed(db, "loan", ln.id, p.due_date)
    db.commit()
    return {"payment": to_dict(p), "outstanding_principal": ln.outstanding_principal}


# ---------------------------------------------------------------------------
# Post Office RDs and monthly netting with people
# ---------------------------------------------------------------------------
@app.get("/api/analytics/rds")
def a_rds(db: Session = Depends(get_db)):
    from . import rd

    return rd.summary(db)


@app.get("/api/netting")
def netting_month(month: str | None = Query(None, pattern=r"^\d{4}-\d{2}$"), db: Session = Depends(get_db)):
    from . import netting

    return netting.all_plans(db, month)


@app.post("/api/netting/{person_id}/settle")
def netting_settle(person_id: int, month: str | None = Body(None, embed=True),
                   settled_on: date | None = Body(None, embed=True), db: Session = Depends(get_db)):
    from . import netting

    p = db.get(m.Person, person_id)
    if not p:
        raise HTTPException(404, "Person not found")
    try:
        st = netting.settle(db, p, month, settled_on or date.today())
        db.commit()
    except (ValueError, HTTPException) as exc:
        db.rollback()
        if isinstance(exc, HTTPException):
            raise
        raise HTTPException(422, str(exc)) from exc
    return to_dict(st)


@app.post("/api/netting/settlements/{settlement_id}/undo")
def netting_undo(settlement_id: int, db: Session = Depends(get_db)):
    from . import netting

    st = db.get(m.NettingSettlement, settlement_id)
    if not st:
        raise HTTPException(404, "Settlement not found")
    netting.undo(db, st)
    db.commit()
    return {"status": "undone"}


# ---------------------------------------------------------------------------
# SIPs: skip, pause, resume, stop, restart
# ---------------------------------------------------------------------------
def _sip(db: Session, sip_id: int) -> m.Sip:
    s = db.get(m.Sip, sip_id)
    if not s:
        raise HTTPException(404, "SIP not found")
    return s


def _sip_out(s: m.Sip) -> dict:
    from .sip_schedule import extras

    return {**to_dict(s), **extras(s, date.today())}


@app.get("/api/sips/schedule")
def sip_schedule_list(db: Session = Depends(get_db)):
    """Every SIP with its status (active / paused / stopped / ended) and next debit."""
    return [_sip_out(s) for s in db.scalars(select(m.Sip).order_by(m.Sip.name))]


@app.post("/api/sips/{sip_id}/skip")
def sip_skip(sip_id: int, due_date: date | None = Body(None, embed=True), db: Session = Depends(get_db)):
    from .sip_schedule import next_due, scheduled_dates, set_skipped, skipped

    s = _sip(db, sip_id)
    require(s.active, "This SIP is stopped")
    today = date.today()
    d = due_date or next_due(s, today)
    require(d is not None, "No upcoming instalment to skip")
    # An instalment missed in the last month can be skipped too (e.g. money was
    # needed for daily spends), so it stops showing as overdue and as still due.
    require(d >= today - timedelta(days=31), "Only instalments from the last month or later can be skipped")
    paid = db.scalar(select(m.ObligationMark).where(m.ObligationMark.source == "sip", m.ObligationMark.source_id == s.id,
                                                    m.ObligationMark.due_date == d, m.ObligationMark.status == "paid"))
    require(paid is None, "This instalment is marked paid; undo that first")
    require(d in set(scheduled_dates(s, d, d)), f"{d.isoformat()} is not an instalment date of this SIP")
    set_skipped(s, skipped(s) | {d})
    db.commit()
    return _sip_out(s)


@app.post("/api/sips/{sip_id}/unskip")
def sip_unskip(sip_id: int, due_date: date = Body(..., embed=True), db: Session = Depends(get_db)):
    from .sip_schedule import set_skipped, skipped

    s = _sip(db, sip_id)
    set_skipped(s, skipped(s) - {due_date})
    db.commit()
    return _sip_out(s)


@app.post("/api/sips/{sip_id}/pause")
def sip_pause(sip_id: int, instalments: int | None = Body(None, embed=True), db: Session = Depends(get_db)):
    """Pause the next N instalments (1-12), or until resumed when N is empty."""
    from .sip_schedule import scheduled_dates

    s = _sip(db, sip_id)
    require(s.active, "This SIP is stopped")
    require(instalments is None or 1 <= instalments <= 12, "Pause for 1 to 12 instalments")
    today = date.today()
    upcoming = list(scheduled_dates(s, today, today + timedelta(days=31 * 12 * 3 + 31)))
    require(upcoming, "No upcoming instalment to pause")
    s.paused_from = upcoming[0]
    if instalments is None:
        s.paused_until = None
    else:
        require(len(upcoming) >= instalments, "The SIP ends before that many instalments")
        s.paused_until = upcoming[instalments - 1]
    db.commit()
    return _sip_out(s)


@app.post("/api/sips/{sip_id}/resume")
def sip_resume(sip_id: int, db: Session = Depends(get_db)):
    s = _sip(db, sip_id)
    s.paused_from = None
    s.paused_until = None
    db.commit()
    return _sip_out(s)


@app.post("/api/sips/{sip_id}/stop")
def sip_stop(sip_id: int, db: Session = Depends(get_db)):
    s = _sip(db, sip_id)
    today = date.today()
    s.active = False
    if not s.end_date or s.end_date > today:
        s.end_date = today
    s.paused_from = None
    s.paused_until = None
    db.commit()
    return _sip_out(s)


@app.post("/api/sips/{sip_id}/restart")
def sip_restart(sip_id: int, db: Session = Depends(get_db)):
    s = _sip(db, sip_id)
    s.active = True
    if s.end_date and s.end_date <= date.today():
        s.end_date = None
    s.paused_from = None
    s.paused_until = None
    db.commit()
    return _sip_out(s)


# ---------------------------------------------------------------------------
# Snapshots
# ---------------------------------------------------------------------------
@app.post("/api/snapshots/capture")
def snap_capture(snapshot_date: date | None = Body(None, embed=True), overwrite: bool = Body(False, embed=True),
                 notes: str | None = Body(None, embed=True), db: Session = Depends(get_db)):
    return analytics.capture_snapshot(db, snapshot_date or date.today(), overwrite, notes)


@app.get("/api/accounts/{account_id}/history")
def account_history(account_id: int, db: Session = Depends(get_db)):
    rows = db.scalars(select(m.AccountSnapshot).where(m.AccountSnapshot.account_id == account_id)
                      .order_by(m.AccountSnapshot.snapshot_date)).all()
    return [to_dict(r) for r in rows]


# ---------------------------------------------------------------------------
# Data management
# ---------------------------------------------------------------------------
@app.get("/api/data/export")
def data_export(db: Session = Depends(get_db)):
    body = json.dumps(data_io.export_all(db), default=data_io.json_default, indent=1)
    fname = f"myfinance-export-{datetime.now().strftime('%Y%m%d-%H%M%S')}.json"
    return Response(body, media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{fname}"'})


@app.post("/api/data/import")
def data_import(payload: dict = Body(...), mode: str = Query("merge"), dry_run: bool = Query(True),
                confirm: str | None = Query(None), filename: str | None = Query(None),
                db: Session = Depends(get_db)):
    return data_io.import_payload(db, payload, mode, confirm, filename, dry_run)


@app.get("/api/data/backups")
def data_backups():
    return data_io.list_backups()


@app.post("/api/data/backups")
def data_backup_create(db: Session = Depends(get_db)):
    path = data_io.make_backup("manual")
    db.add(m.ImportHistory(action="backup", filename=path.name, status="success"))
    db.commit()
    return {"name": path.name}


@app.post("/api/data/restore")
def data_restore(name: str = Body(...), confirm: str = Body(...), db: Session = Depends(get_db)):
    result = data_io.restore_backup(db, name, confirm)
    migrate_schema()  # an older backup may predate the newest columns
    with SessionLocal() as s:
        s.add(m.ImportHistory(action="restore", filename=name, status="success", safety_backup=result["safety_backup"]))
        s.commit()
    return result


@app.get("/api/data/history")
def data_history(db: Session = Depends(get_db)):
    rows = db.scalars(select(m.ImportHistory).order_by(m.ImportHistory.id.desc()).limit(100)).all()
    return [to_dict(r) for r in rows]


@app.get("/api/data/info")
def data_info(db: Session = Depends(get_db)):
    size = DB_PATH.stat().st_size if DB_PATH.exists() else 0
    return {"database_path": str(DB_PATH), "database_size_bytes": size,
            "backup_dir": str(data_io.backup_dir()), "counts": data_io.counts(db), "version": APP_VERSION}


@app.get("/api/data/relations")
def data_relations(db: Session = Depends(get_db)):
    """v29.26: how every tab links, and the duplicates or broken links found. Read-only."""
    return relations.audit(db)


@app.post("/api/data/relations/apply")
def data_relations_apply(fixes: list[dict] = Body(...), dry_run: bool = Body(True), db: Session = Depends(get_db)):
    return relations.apply(db, fixes, dry_run)


@app.post("/api/data/relations/ignore")
def data_relations_ignore(key: str | None = Body(None, embed=True), db: Session = Depends(get_db)):
    relations.ignore(db, key)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# v29.9: where every rupee went
# ---------------------------------------------------------------------------
MONTH = Query(None, pattern=r"^\d{4}-\d{2}$")


@app.get("/api/money/flow")
def money_flow(month: str | None = MONTH, db: Session = Depends(get_db)):
    return money.month_flow(db, month)


@app.get("/api/money/month")
def money_month(month: str | None = MONTH, db: Session = Depends(get_db)):
    """v29.28: My Month - the month as one statement, and ways to spend less next month."""
    return money.month_overview(db, month)


@app.get("/api/money/month-rows")
def money_month_rows(month: str = Query(..., pattern=r"^\d{4}-\d{2}$"), db: Session = Depends(get_db)):
    return money.month_transactions(db, month)


@app.get("/api/money/close")
def money_close(month: str | None = MONTH, db: Session = Depends(get_db)):
    return {**money.reconcile(db, month), "checklist": money.close_checklist(db, month)}


@app.post("/api/money/close/balances")
def money_close_balances(month: str = Body(..., pattern=r"^\d{4}-\d{2}$"), balances: list[dict] = Body(...),
                         db: Session = Depends(get_db)):
    money.save_balances(db, month, balances)
    db.commit()
    return {**money.reconcile(db, month), "checklist": money.close_checklist(db, month)}


@app.post("/api/money/close/book-gap")
def money_book_gap(month: str = Body(..., pattern=r"^\d{4}-\d{2}$"), account_id: int = Body(...),
                   db: Session = Depends(get_db)):
    t = money.book_gap(db, month, account_id)
    require(t is not None, "Nothing to book: this account has no gap")
    db.commit()
    return to_dict(t)


@app.get("/api/money/leaks")
def money_leaks(month: str | None = MONTH, db: Session = Depends(get_db)):
    return {**money.leaks(db, month), "true_cost": money.true_cost(db)}


@app.get("/api/money/plan")
def money_plan(month: str | None = MONTH, db: Session = Depends(get_db)):
    return money.month_plan(db, month)


@app.get("/api/money/expenses")
def money_expenses(month: str | None = MONTH, db: Session = Depends(get_db)):
    return money.expenses_report(db, month)


@app.get("/api/money/monthly-expense")
def money_monthly_expense(month: str | None = MONTH, db: Session = Depends(get_db)):
    return money.monthly_expense(db, month)


@app.get("/api/money/budget")
def money_budget(month: str | None = MONTH, db: Session = Depends(get_db)):
    return money.next_month_budget(db, month)


@app.get("/api/money/safe-to-spend")
def money_safe(db: Session = Depends(get_db)):
    return money.safe_to_spend(db)


# ---------------------------------------------------------------------------
# v29.22 showcase: financial story, achievements, what-if (all read-only)
# ---------------------------------------------------------------------------
@app.get("/api/showcase/story")
def showcase_story(month: str | None = MONTH, db: Session = Depends(get_db)):
    return showcase.financial_story(db, month or analytics.month_key(date.today()))


@app.get("/api/showcase/achievements")
def showcase_achievements(db: Session = Depends(get_db)):
    return showcase.achievements(db)


@app.get("/api/showcase/what-if")
def showcase_what_if(monthly_investment: float = Query(0, ge=0, le=1e9), annual_return_pct: float = Query(8, ge=-20, le=30),
                     years: int = Query(10, ge=1, le=40), loan_id: int | None = None, extra_emi: float = Query(0, ge=0, le=1e9),
                     savings_rate_pct: float | None = Query(None, ge=0, le=100), db: Session = Depends(get_db)):
    """Hypothetical projection from the user's inputs. Saves nothing."""
    return showcase.what_if(db, monthly_investment, annual_return_pct, years, loan_id, extra_emi, savings_rate_pct)


@app.get("/api/money/buckets")
def money_buckets(month: str | None = MONTH, db: Session = Depends(get_db)):
    return money.spend_buckets(db, month)


@app.get("/api/money/card-spend")
def money_card_spend(month: str | None = MONTH, db: Session = Depends(get_db)):
    """Each card's bill due in the month: spends in its billing cycle, card EMIs
    and premiums/bills charged to it (future months show what is committed)."""
    return money.card_bills(db, month)


@app.post("/api/import/statement")
def import_statement(text: str = Body(...), card_id: int | None = Body(None), account_id: int | None = Body(None),
                     dry_run: bool = Body(True), db: Session = Depends(get_db)):
    require(bool(card_id) != bool(account_id), "Pick one card or one bank account")
    if card_id:
        require(db.get(m.CreditCard, card_id) is not None, "Unknown card")
    if account_id:
        require(db.get(m.Account, account_id) is not None, "Unknown account")
    require(len(text) < 2_000_000, "The file is too large")
    return statements.import_statement(db, text, card_id, account_id, dry_run)


# ---------------------------------------------------------------------------
# v29.19: transactions from alert emails (fetched 08:00, 13:00, 20:00 IST)
# ---------------------------------------------------------------------------
INBOX_VIEWS = {"open": ("review", "pending"), "review": ("review",), "pending": ("pending",),
               "done": ("booked", "duplicate", "merged", "ignored"), "all": tuple(m.INBOX_STATUSES)}


@app.get("/api/inbox")
def inbox_list(view: str = "open", limit: int = Query(200, ge=1, le=1000), db: Session = Depends(get_db)):
    one_of(view, list(INBOX_VIEWS), "view")
    rows = db.scalars(select(m.InboxItem).where(m.InboxItem.status.in_(INBOX_VIEWS[view]))
                      .order_by(m.InboxItem.txn_date.desc(), m.InboxItem.id.desc()).limit(limit))
    return [inbox.to_row(db, it) for it in rows]


@app.get("/api/inbox/status")
def inbox_status():
    return mail_sync.status()


@app.post("/api/inbox/fetch")
def inbox_fetch():
    """Fetch now instead of waiting for the next run time."""
    return mail_sync.run("manual")


@app.post("/api/inbox/process")
def inbox_process(db: Session = Depends(get_db)):
    """Try the matching again, e.g. after adding a card or an account's last 4 digits."""
    return inbox.process(db)


@app.post("/api/inbox/paste")
def inbox_paste(sender: str = Body(...), subject: str = Body(""), body: str = Body(...),
                received_on: date | None = Body(None), db: Session = Depends(get_db)):
    """Add one alert by pasting the email (for a bank Kosh doesn't fetch, or to test)."""
    import hashlib

    require(len(body) < 200_000, "The email is too long")
    facts = mail_alerts.parse(sender, subject, body, received_on or inbox.today_ist())
    require(facts is not None, "Kosh couldn't find a transaction in this email")
    mid = "paste-" + hashlib.sha256(f"{sender}|{subject}|{body}".encode()).hexdigest()[:32]
    it = inbox.add_alert(db, mid, sender, subject, datetime.combine(received_on or inbox.today_ist(), datetime.min.time()), facts)
    require(it is not None, "This email was added before")
    db.commit()
    inbox.process(db)
    db.refresh(it)
    return inbox.to_row(db, it)


def _inbox_item(db: Session, item_id: int) -> m.InboxItem:
    it = db.get(m.InboxItem, item_id)
    if it is None:
        raise HTTPException(404, "Not found")
    return it


@app.post("/api/inbox/{item_id}/accept")
def inbox_accept(item_id: int, body: dict = Body(...), db: Session = Depends(get_db)):
    it = _inbox_item(db, item_id)
    try:
        inbox.accept(db, it, body)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return inbox.to_row(db, it)


@app.post("/api/inbox/{item_id}/ignore")
def inbox_ignore(item_id: int, db: Session = Depends(get_db)):
    it = inbox.ignore(db, _inbox_item(db, item_id))
    db.commit()
    return inbox.to_row(db, it)


@app.post("/api/inbox/{item_id}/undo")
def inbox_undo(item_id: int, db: Session = Depends(get_db)):
    try:
        it = inbox.undo(db, _inbox_item(db, item_id))
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    return inbox.to_row(db, it)


@app.get("/api/categorise")
def categorise(text: str = Query(..., min_length=2), txn_type: str | None = None, db: Session = Depends(get_db)):
    cat, typ = statements.categorise(db, text, txn_type)
    return {"category": cat, "txn_type": typ}


@app.get("/api/search")
def search(q: str = Query(..., min_length=1), db: Session = Depends(get_db)):
    return money.search(db, q)


@app.get("/api/tax")
def tax_get(year: int | None = Query(None, ge=2020, le=2100), db: Session = Depends(get_db)):
    return tax.tax_view(db, year_start=year)


SETTING_KEYS = {"tax_profile", "salary", "spend_buckets", "assistant", "preferences", "planner"}

# v29.22: display preferences only (theme, anime art, motion). Never used by any
# calculation; validated so a bad value can't break the page.
PREF_CHOICES = {
    "theme": {"glass", "glass-light", "private", "midnight", "emerald", "emerald-light", "anime", "minimal"},
    "universe": {"auto", "shinobi", "voyage", "cursed", "blade", "sky", "shadow", "neon", "none"},
    "density": {"comfortable", "compact"},
    "view": {"visual", "table"},
}
PREF_BOOLS = {"characters", "animate", "parallax", "reduce_motion", "art_everywhere", "sidebar_collapsed", "glass_seen", "notify_obligations",
              "notify_premiums", "notify_emis", "notify_cards", "notify_quality"}
PREF_PERCENT = {"art_intensity", "mobile_art_intensity"}


# ---------------------------------------------------------------------------
# v29.23 phone alerts (Web Push)
# ---------------------------------------------------------------------------
@app.get("/api/push/status")
def push_status(db: Session = Depends(get_db)):
    st = push.get_state(db)
    return {
        "available": push.available(),
        "public_key": push.public_key() if push.available() else None,
        "settings": push.get_settings(db),
        "devices": [push.device_row(r) for r in db.scalars(select(m.PushSubscription).order_by(m.PushSubscription.id))],
        "history": list(reversed(st["history"][-15:])),
        "last_run": st.get("last_run"),
        "alert_time": "%02d:%02d" % push.alert_time(),
        "laptop_note": "Alerts are sent by Kosh on your laptop, so they arrive only while it is on.",
    }


@app.post("/api/push/subscribe")
def push_subscribe(subscription: dict = Body(...), device_name: str | None = Body(None), db: Session = Depends(get_db)):
    require(push.available(), "Phone alerts need the pywebpush package: run start.bat once to install it")
    try:
        row = push.subscribe(db, subscription, device_name)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return push.device_row(row)


@app.post("/api/push/unsubscribe")
def push_unsubscribe(endpoint: str | None = Body(None), id: int | None = Body(None), db: Session = Depends(get_db)):
    q = select(m.PushSubscription)
    row = db.scalar(q.where(m.PushSubscription.endpoint == endpoint)) if endpoint else db.get(m.PushSubscription, id or 0)
    if row is not None:
        db.delete(row)
        db.commit()
    return {"ok": True}


@app.put("/api/push/settings")
def push_settings(value: dict = Body(...), db: Session = Depends(get_db)):
    try:
        return push.put_settings(db, value)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/push/test")
def push_test(endpoint: str | None = Body(None, embed=True), db: Session = Depends(get_db)):
    require(push.available(), "Phone alerts need the pywebpush package: run start.bat once to install it")
    rows = list(db.scalars(select(m.PushSubscription)))
    if endpoint:
        rows = [r for r in rows if r.endpoint == endpoint] or rows
    require(rows, "No device has turned on alerts yet")
    r = push.send_to(db, rows, {"title": "Kosh alerts are on", "body": "This is a test. Bills, EMIs, big spends and budgets will show up like this.",
                                "url": "/data/?tab=notifications", "tag": "kosh-test"})
    return {**r, "devices": len(rows)}


@app.get("/api/push/preview")
def push_preview(db: Session = Depends(get_db)):
    """What a check right now would find (sent or not), without sending anything."""
    today = push.now_ist().date()
    cfg = push.get_settings(db)
    st = push.get_state(db)
    found = push.inbox_alerts(db, cfg, today) + push.due_alerts(db, cfg, today) + push.budget_alerts(db, cfg, today)
    return [{**a, "already_sent": a["key"] in st["sent"]} for a in found]


@app.post("/api/push/check")
def push_check():
    """Send any alerts that are due now (the daily check, run on demand)."""
    r = push.run_checks("manual")
    return {"ok": r.get("ok"), "new": len(r.get("new", [])), "pushed": r.get("pushed", 0), "error": r.get("error")}


@app.get("/api/settings/{key}")
def setting_get(key: str, db: Session = Depends(get_db)):
    require(key in SETTING_KEYS, "Unknown setting")
    return money.get_setting(db, key, {}) or {}


@app.put("/api/settings/{key}")
def setting_put(key: str, value: dict = Body(...), db: Session = Depends(get_db)):
    require(key in SETTING_KEYS, "Unknown setting")
    if key == "tax_profile":
        bad = [k for k in value if k not in tax.PROFILE_FIELDS]
        require(not bad, f"Unknown fields: {', '.join(bad)}")
        one_of(value.get("regime") or None, ["new", "old"], "regime")
        for k, v in value.items():
            if k not in {"regime", "parents_senior"} and v not in (None, ""):
                require(isinstance(v, (int, float)) and v >= 0, f"{k} must be a positive number")
    if key == "salary":
        day = value.get("salary_day")
        require(day in (None, "") or (isinstance(day, int) and 1 <= day <= 31), "salary_day must be 1-31")
        amt = value.get("usual_amount")
        require(amt in (None, "") or (isinstance(amt, (int, float)) and amt > 0), "usual_amount must be positive")
        nd = value.get("next_month_from_day")
        require(nd in (None, "") or (isinstance(nd, int) and 1 <= nd <= 31), "next_month_from_day must be 1-31")
        require(not value.get("counts_for_next_month") or isinstance(nd, int),
                "Give the day from which a salary counts for the next month")
    if key == "spend_buckets":
        require(isinstance(value.get("needs", []), list) and isinstance(value.get("wants", []), list),
                "needs and wants must be lists of category names")
    if key == "preferences":
        bad = [k for k in value if k not in PREF_CHOICES and k not in PREF_BOOLS and k not in PREF_PERCENT]
        require(not bad, f"Unknown preferences: {', '.join(bad)}")
        for k, allowed in PREF_CHOICES.items():
            require(k not in value or value[k] in allowed, f"{k} must be one of {', '.join(sorted(allowed))}")
        for k in PREF_BOOLS:
            require(k not in value or isinstance(value[k], bool), f"{k} must be true or false")
        for k in PREF_PERCENT:
            v = value.get(k)
            require(v is None or (isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 100), f"{k} must be 0-100")
    if key == "planner":
        bad = [k for k in value if k not in planner.SETTING_FIELDS]
        require(not bad, f"Unknown planner fields: {', '.join(bad)}")
        for k, v in value.items():
            if k == "corpus_buckets":
                require(isinstance(v, list) and all(b in analytics.ALLOCATION_LABELS for b in v), "unknown savings bucket")
            elif v not in (None, ""):
                require(isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0, f"{k} must be a positive number")
        age, ra = value.get("current_age"), value.get("retire_age")
        require(not age or 16 <= age <= 100, "age must be 16-100")
        require(not ra or 30 <= ra <= 90, "retirement age must be 30-90")
        require(not (age and ra) or ra > age, "retirement age must be above your age")
        le = value.get("life_expectancy")
        require(not le or not ra or le > ra, "life expectancy must be above the retirement age")
    if key == "assistant":
        err = assistant.validate_config(value)
        require(err is None, err or "")
    money.put_setting(db, key, value)
    db.commit()
    return value


# ---------------------------------------------------------------------------
# Ask Kosh (v29.17): answers from Kosh's own figures; local model by default
# ---------------------------------------------------------------------------
@app.get("/api/assistant/status")
def assistant_status(db: Session = Depends(get_db)):
    return assistant.status(db)


@app.post("/api/assistant/ask")
def assistant_ask(question: str = Body(..., min_length=1, max_length=2000), history: list[dict] = Body([]),
                  month: str | None = Body(None, pattern=r"^\d{4}-\d{2}$")):
    """Streams newline-delimited JSON events: tool steps, then the answer."""
    from fastapi.responses import StreamingResponse

    def events():
        with SessionLocal() as db:  # own session: lives as long as the stream
            for ev in assistant.ask(db, question, history, month=month):
                yield json.dumps(ev, ensure_ascii=False) + "\n"

    return StreamingResponse(events(), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


READ_ONLY_PATHS = {"loan-payments"}  # changed only via /pay and /reverse

# Hooks that keep linked figures in step with an edit (same commit).
HOOKS = {
    "transactions": dict(before_update=sync.txn_before_update, before_commit=sync.txn_before_commit,
                         before_delete=sync.txn_before_delete),
    "accounts": dict(before_update=sync.account_before_update),
    "credit-cards": dict(before_update=sync.card_before_update),
    "premium-payments": dict(before_commit=sync.premium_before_commit, before_delete=sync.premium_before_delete),
    "person-entries": dict(before_update=sync.person_entry_before_update,
                           before_commit=sync.person_entry_before_commit,
                           before_delete=sync.person_entry_before_delete),
    # v29.26: paid ticks belong to the scheduled item and go with it.
    "sips": dict(before_delete=sync.drop_marks("sip")),
    "loans": dict(before_delete=sync.drop_marks("loan")),
    "insurance-policies": dict(before_delete=sync.drop_marks("insurance")),
    "repayment-plans": dict(before_delete=sync.drop_marks("repayment")),
    "recurring-deposits": dict(before_delete=sync.drop_marks("rd")),
    "recurring-obligations": dict(before_delete=sync.drop_marks("recurring")),
    "people": dict(before_delete=sync.drop_marks("netting")),
}
HOOKS["credit-cards"]["before_delete"] = sync.drop_marks("card")

for model, path, order, validator in ROUTERS:
    app.include_router(make_router(model, path, order_by=order, validator=validator,
                                   read_only=path in READ_ONLY_PATHS, **HOOKS.get(path, {})))


# ---------------------------------------------------------------------------
# Serve the built web app (frontend/out) from the same origin, if present.
# ---------------------------------------------------------------------------
def _web_dir():
    from pathlib import Path

    raw = os.environ.get("MYFINANCE_WEB_DIR")
    path = Path(raw) if raw else Path(__file__).resolve().parents[2] / "frontend" / "out"
    return path if (path / "index.html").exists() else None


_WEB = _web_dir()
if _WEB is not None:
    from fastapi.staticfiles import StaticFiles

    class _WebFiles(StaticFiles):
        """v29.20: built JS/CSS under /_next/static have content hashes in their
        names, so the browser may keep them for a year instead of asking again
        on every page (slow over mobile data)."""

        async def get_response(self, path, scope):
            resp = await super().get_response(path, scope)
            if path.startswith("_next/static/") and resp.status_code == 200:
                resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            else:
                # v29.30.1: pages are asked for again each time, so an update never
                # mixes an old saved page with new files (a 304 keeps this cheap).
                resp.headers["Cache-Control"] = "no-cache"
            return resp

    app.mount("/", _WebFiles(directory=_WEB, html=True), name="web")
