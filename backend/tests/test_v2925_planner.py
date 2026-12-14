"""v29.25 planner: goals (pause/reopen, home loan, travel, unknown amounts),
retirement and insurance adequacy, plus the month focus for Overview and Ask."""
from datetime import date

import pytest

from app import assistant, planner
from app import models as m
from app.analytics import add_months, month_key, month_start
from app.database import SessionLocal


@pytest.fixture()
def c(client):
    with SessionLocal() as db:
        db.query(m.Setting).filter(m.Setting.key.in_(["planner", "salary"])).delete()
        db.commit()
    return client


def _plan(c):
    r = c.get("/api/planner")
    assert r.status_code == 200, r.text
    return r.json()


def test_emi_and_sinking_fund_maths():
    # ₹50 lakh at 8.5% for 20 years: the standard EMI is about ₹43,391.
    assert round(planner.emi(5_000_000, 8.5, 20)) == 43391
    assert planner.emi(120_000, 0, 1) == 10_000
    # No growth: save the gap evenly.
    assert planner.monthly_saving_needed(120_000, 0, 12, 0) == 10_000
    assert planner.monthly_saving_needed(100, 200, 12, 7) == 0


def test_unknown_amount_is_asked_not_guessed(c):
    c.post("/api/goals", json={"name": "My marriage", "kind": "marriage", "target_amount": 0,
                               "target_date": add_months(date.today(), 24).isoformat()})
    g = _plan(c)["goals"][0]
    assert g["missing"] == ["amount"]
    assert g["monthly_needed"] is None and g["future_cost"] is None
    # negative still refused, unknown kind refused
    assert c.post("/api/goals", json={"name": "x", "target_amount": -1}).status_code in (400, 422)
    assert c.post("/api/goals", json={"name": "x", "target_amount": 10, "kind": "yacht"}).status_code in (400, 422)


def test_home_goal_range_loan_and_emi(c):
    c.put("/api/settings/salary", json={"usual_amount": 131000})
    d = add_months(date.today(), 12)
    r = c.post("/api/goals", json={"name": "Home", "kind": "home", "target_amount": 7_000_000,
                                   "target_min_amount": 6_000_000, "target_date": d.isoformat(),
                                   "inflation_pct": 0, "extra_costs_pct": 0})
    assert r.status_code == 201, r.text
    g = _plan(c)["goals"][0]
    hi, lo = g["home_high"], g["home_low"]
    assert hi["price"] == 7_000_000 and hi["loan"] == 5_600_000 and hi["down_payment"] == 1_400_000
    assert lo["down_payment"] == 1_200_000
    assert hi["emi"] == round(planner.emi(5_600_000, 8.0, 20), 2)
    assert hi["emi_share_of_take_home"] == round(hi["emi"] / 131000 * 100, 2)
    assert g["missing"] == []
    # the low end may not be above the target
    assert c.post("/api/goals", json={"name": "y", "target_amount": 5, "target_min_amount": 6}).status_code in (400, 422)


def test_travel_recurring(c):
    c.post("/api/goals", json={"name": "International trips", "kind": "travel", "per_year": 2, "target_amount": 150000})
    c.post("/api/goals", json={"name": "Domestic trips", "kind": "travel", "per_year": 4, "target_amount": 0})
    p = _plan(c)
    intl = next(g for g in p["goals"] if g["name"] == "International trips")
    dom = next(g for g in p["goals"] if g["name"] == "Domestic trips")
    assert intl["yearly_cost"] == 300000 and intl["monthly_needed"] == 25000
    assert dom["missing"] == ["per-trip cost"] and dom["monthly_needed"] is None


def test_pause_resume_close_reopen(c):
    d = add_months(date.today(), 10).isoformat()
    gid = c.post("/api/goals", json={"name": "Bike", "kind": "vehicle", "target_amount": 500000, "target_date": d}).json()["id"]
    before = _plan(c)["totals"]["goals_monthly"]
    assert before > 0
    r = c.post(f"/api/goals/{gid}/pause").json()
    assert r["paused"] is True and r["paused_on"] == date.today().isoformat()
    p = _plan(c)
    assert p["goals"][0]["status"] == "paused" and p["totals"]["goals_monthly"] == 0 and p["totals"]["paused"] == 1
    c.post(f"/api/goals/{gid}/resume")
    assert _plan(c)["totals"]["goals_monthly"] == before
    c.patch(f"/api/goals/{gid}", json={"archived": True})
    assert _plan(c)["goals"][0]["status"] == "closed"
    assert c.post(f"/api/goals/{gid}/pause").status_code == 422  # reopen first
    c.patch(f"/api/goals/{gid}", json={"archived": False})
    assert _plan(c)["goals"][0]["status"] == "active"


def test_retirement_needs_age_then_projects(c):
    acct = c.post("/api/accounts", json={"name": "EPF", "kind": "epf", "current_balance": 300000}).json()
    assert acct["id"]
    r = _plan(c)["retirement"]
    assert "your age" in r["missing"] and "retirement age" in r["missing"]
    assert r["corpus_now"] == 300000 and "corpus_needed" not in r
    bad = c.put("/api/settings/planner", json={"current_age": 40, "retire_age": 35})
    assert bad.status_code == 422
    ok = c.put("/api/settings/planner", json={"current_age": 30, "retire_age": 50, "monthly_expense_today": 50000,
                                               "monthly_epf": 5000})
    assert ok.status_code == 200, ok.text
    r = _plan(c)["retirement"]
    assert r["years_to_retire"] == 20 and r["years_in_retirement"] == 35
    # ₹50k today at 6% for 20 years is about ₹1.6 lakh a month
    assert 160000 < r["monthly_expense_at_retirement"] < 161000
    assert r["corpus_needed"] > r["projected_corpus"] > 0
    assert r["extra_monthly_needed"] > 0
    assert r["path"][0]["age"] == 30 and r["path"][0]["balance"] == 300000
    assert c.put("/api/settings/planner", json={"nonsense": 1}).status_code == 422


def test_insurance_adequacy_uses_active_policies(c):
    c.put("/api/settings/salary", json={"usual_amount": 100000})
    c.post("/api/insurance-policies", json={"name": "Term", "policy_type": "term", "sum_assured": 5_000_000, "status": "active"})
    c.post("/api/insurance-policies", json={"name": "Old term", "policy_type": "term", "sum_assured": 9_000_000, "status": "lapsed"})
    c.post("/api/insurance-policies", json={"name": "Health", "policy_type": "health", "sum_assured": 1_000_000, "status": "active"})
    ins = _plan(c)["insurance"]
    assert ins["life"]["have"] == 5_000_000 and ins["life"]["term_have"] == 5_000_000
    assert ins["life"]["need"] == 100000 * 12 * 10  # no loans
    assert ins["health"]["have"] == 1_000_000 and ins["health"]["gap"] is None
    assert "gross yearly salary" in ins["missing"]


def test_overview_past_month(c):
    last = month_key(add_months(month_start(date.today()), -1))
    r = c.get(f"/api/analytics/overview?month={last}").json()
    assert r["month"] == last and r["is_past_month"] is True and r["position_basis"] == "today"
    now = c.get("/api/analytics/overview").json()
    assert now["month"] == month_key(date.today()) and now["is_past_month"] is False
    assert c.get("/api/analytics/overview?month=bad").status_code == 422


def test_ask_focus_month():
    today = date(2026, 12, 14)
    assert assistant._resolve_month(None, today, "2026-10") == "2026-10"
    assert assistant._resolve_month("this month", today, "2026-10") == "2026-12"
    assert "October 2026" in assistant.system_prompt(today, "2026-10")
    assert "looking at" not in assistant.system_prompt(today, "2026-12")
    assert "get_goals_plan" in assistant.TOOL_BY_NAME


def test_asap_goals_get_earliest_dates_in_turn(c, monkeypatch):
    # what you put away: ₹50,000 a month (no transactions needed for this unit)
    monkeypatch.setattr(planner, "saving_capacity", lambda db, today: (50000.0, ["2026-11"]))
    c.post("/api/goals", json={"name": "Bike", "kind": "vehicle", "priority": "high", "target_amount": 500000,
                               "asap": True, "inflation_pct": 0, "expected_return_pct": 0})
    c.post("/api/goals", json={"name": "Car", "kind": "vehicle", "priority": "low", "target_amount": 300000,
                               "asap": True, "inflation_pct": 0, "expected_return_pct": 0})
    c.post("/api/goals", json={"name": "Marriage", "kind": "marriage", "target_amount": 0, "asap": True})
    dated = add_months(date.today(), 20).isoformat()
    c.post("/api/goals", json={"name": "Trip fund", "kind": "other", "target_amount": 200000, "target_date": dated,
                               "inflation_pct": 0, "expected_return_pct": 0})
    p = _plan(c)
    g = {x["name"]: x for x in p["goals"]}
    # dated goal takes ₹10,000 a month first, leaving ₹40,000
    assert g["Trip fund"]["monthly_needed"] == 10000
    assert g["Bike"]["suggested_months"] == 13  # 5,00,000 / 40,000 = 12.5 -> 13 months
    assert g["Bike"]["missing"] == [] and g["Bike"]["suggested_date"]
    # the car starts once the bike is bought: 3,00,000 / 40,000 = 7.5 -> 8 more months
    assert g["Car"]["starts_in_months"] == 13 and g["Car"]["suggested_months"] == 21
    assert g["Marriage"]["missing"] == ["amount"]
    # only the goal being saved for now counts in this month's need
    assert p["totals"]["goals_monthly"] == round(10000 + g["Bike"]["monthly_needed"], 2)
    assert c.post("/api/goals", json={"name": "x", "target_amount": 1, "asap": True, "target_date": dated}).status_code == 422


def test_gold_loan_interest_only_renewal(c):
    renew = add_months(date.today(), 1)
    r = c.post("/api/loans", json={"name": "Gold loan", "loan_type": "gold", "principal": 200000,
                                   "outstanding_principal": 200000, "interest_rate": 4, "emi_amount": 0,
                                   "interest_only": True, "renewal_date": renew.isoformat()})
    assert r.status_code == 201, r.text
    lid = r.json()["id"]
    items = [i for i in c.get("/api/obligations/upcoming?days=60").json() if i["source"] == "loan" and i["source_id"] == lid]
    assert len(items) == 1 and items[0]["amount"] == 8000 and items[0]["due_date"] == renew.isoformat()
    row = next(x for x in c.get("/api/analytics/loans").json() if x["id"] == lid)
    assert row["interest_only"] and row["yearly_interest"] == 8000 and row["next_due_date"] == renew.isoformat()
    # still a liability
    assert c.get("/api/analytics/position").json()["loan_outstanding"] == 200000
    # pay the interest plus ₹20,000 to close part of it, via Upcoming obligations
    res = c.post("/api/obligations/mark", json={"source": "loan", "source_id": lid, "due_date": renew.isoformat(),
                                                 "status": "paid", "amount": 28000})
    assert res.status_code == 200, res.text
    assert res.json()["outstanding_principal"] == 180000
    row = next(x for x in c.get("/api/analytics/loans").json() if x["id"] == lid)
    assert row["next_due_date"] == add_months(renew, 12).isoformat() and row["yearly_interest"] == 7200
