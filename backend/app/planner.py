"""v29.25 Planner: retirement, life goals and insurance adequacy.

Everything here is a projection from the user's own figures plus a few stated
assumptions (inflation, returns, loan rate). Every assumption is a setting the
user can change, and every result says which inputs are still missing instead
of guessing them. Nothing here writes to the database.
"""
from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m
from .analytics import add_months, month_key, month_start, position, r2, sip_summary

# Assumptions used when the user has not set their own (all editable on Plan).
DEFAULTS = {
    "life_expectancy": 85,
    "inflation_pct": 6.0,          # long-run Indian CPI assumption
    "return_before_pct": 10.0,     # equity-heavy portfolio before retirement
    "return_after_pct": 7.0,       # safer mix after retirement
    "sip_step_up_pct": 0.0,        # yearly increase of today's SIPs
    "goal_return_pct": 7.0,        # where money for a goal is parked meanwhile
    "home_loan_pct": 80.0,         # RBI LTV cap for loans of ₹30-75 lakh
    "home_loan_rate_pct": 8.0,     # typical bank rate, check your bank's offer
    "home_loan_tenure_years": 20,
    "life_cover_multiple": 10,     # life cover rule of thumb: 10x yearly income + loans
    "corpus_buckets": ["epf", "ppf", "nps", "mutual_funds", "stocks", "etfs", "ulips"],
}
SETTING_FIELDS = {
    "current_age", "retire_age", "life_expectancy", "monthly_expense_today", "inflation_pct",
    "return_before_pct", "return_after_pct", "sip_step_up_pct", "monthly_epf", "corpus_buckets",
    "take_home", "gross_annual_salary", "life_cover_multiple", "health_cover_target", "goal_return_pct",
}
LIFE_TYPES = ("term", "ulip", "endowment", "lic")


def settings(db: Session) -> dict:
    from .money import get_setting

    s = get_setting(db, "planner", {}) or {}
    return {**{k: v for k, v in DEFAULTS.items()}, **{k: v for k, v in s.items() if v not in (None, "")}}


def months_between(today: date, d: date) -> int:
    return (d.year - today.year) * 12 + (d.month - today.month)


def emi(principal: float, rate_pct: float, years: float) -> float:
    n = round(years * 12)
    r = rate_pct / 1200
    if n <= 0:
        return principal
    if r == 0:
        return principal / n
    return principal * r * (1 + r) ** n / ((1 + r) ** n - 1)


def monthly_saving_needed(future: float, have: float, months: int, rate_pct: float) -> float:
    """Monthly amount that, invested at rate_pct, grows (with what is already
    saved) to `future` in `months` months."""
    r = rate_pct / 1200
    gap = future - have * (1 + r) ** months
    if gap <= 0:
        return 0.0
    if months <= 0:
        return gap
    factor = months if r == 0 else ((1 + r) ** months - 1) / r
    return gap / factor


def _take_home(db: Session, s: dict) -> tuple[float | None, str]:
    from .money import get_setting

    if s.get("take_home"):
        return float(s["take_home"]), "your take-home on Plan"
    sal = get_setting(db, "salary", {}) or {}
    if sal.get("usual_amount"):
        return float(sal["usual_amount"]), "your usual salary (Month-end close)"
    return None, ""


def _avg_expense(db: Session, today: date, months: int = 3) -> tuple[float | None, list[str]]:
    from .money import monthly_expense

    vals, used = [], []
    for i in range(1, months + 1):
        key = month_key(add_months(month_start(today), -i))
        total = monthly_expense(db, key, today).get("total") or 0
        if total > 0:
            vals.append(total)
            used.append(key)
    return (sum(vals) / len(vals), used) if vals else (None, [])


def saving_capacity(db: Session, today: date) -> tuple[float | None, list[str]]:
    """What the user has been putting away a month: average "saved" of the last
    complete months that have records (same figure as Plan's tile)."""
    from .analytics import cashflow_by_month

    rows = [r for r in cashflow_by_month(db, 4, today)[:-1] if r["txn_count"] > 0]
    if not rows:
        return None, []
    return sum(r["savings"] for r in rows) / len(rows), [r["month"] for r in rows]


def earliest_months(future_at, saved: float, rate_pct: float, room: float, limit: int = 240) -> int | None:
    """Fewest months n such that saving `room` a month reaches the cost at month n."""
    if room <= 0:
        return None
    for n in range(1, limit + 1):
        if monthly_saving_needed(future_at(n), saved, n, rate_pct) <= room:
            return n
    return None


# ---------------------------------------------------------------------------
# Goals
# ---------------------------------------------------------------------------
def goal_status(g: m.Goal) -> str:
    if g.archived:
        return "closed"
    if g.paused:
        return "paused"
    return "active"


def goal_plan(db: Session, g: m.Goal, s: dict, today: date, take_home: float | None,
              balances: dict[int, float]) -> dict:
    kind = g.kind or "other"
    infl = g.inflation_pct if g.inflation_pct is not None else s["inflation_pct"]
    ret = g.expected_return_pct if g.expected_return_pct is not None else s["goal_return_pct"]
    saved = balances.get(g.linked_account_id) if g.linked_account_id else (g.current_amount or 0.0)
    saved = saved or 0.0
    amount = g.target_amount or 0.0
    months = months_between(today, g.target_date) if g.target_date else None
    years = max(months or 0, 0) / 12
    missing: list[str] = []
    if amount <= 0:
        missing.append("per-trip cost" if kind == "travel" else "amount")
    if not g.target_date and kind != "travel" and not g.asap:
        missing.append("target date")
    out: dict = {
        "id": g.id, "name": g.name, "kind": kind, "priority": g.priority, "status": goal_status(g),
        "asap": bool(g.asap) and not g.target_date, "suggested_date": None, "suggested_months": None,
        "paused_on": g.paused_on.isoformat() if g.paused_on else None,
        "target_date": g.target_date.isoformat() if g.target_date else None,
        "months_left": months, "saved": r2(saved), "amount_today": r2(amount) if amount > 0 else None,
        "amount_min_today": r2(g.target_min_amount) if g.target_min_amount else None,
        "inflation_pct": infl, "return_pct": ret, "missing": missing, "notes": g.notes,
        "future_cost": None, "future_cost_min": None, "monthly_needed": None, "monthly_needed_min": None,
    }

    if kind == "travel":
        per_year = g.per_year or 0
        out["per_year"] = per_year
        if not per_year:
            missing.append("trips a year")
        if amount > 0 and per_year:
            yearly = amount * per_year
            out["yearly_cost"] = r2(yearly)
            out["monthly_needed"] = r2(yearly / 12)
        return out

    def fut(x: float) -> float:
        return x * (1 + infl / 100) ** years

    if kind == "home":
        loan_pct = g.loan_pct if g.loan_pct is not None else s["home_loan_pct"]
        rate = g.loan_rate_pct if g.loan_rate_pct is not None else s["home_loan_rate_pct"]
        tenure = g.loan_tenure_years or s["home_loan_tenure_years"]
        extra = g.extra_costs_pct or 0.0
        out["loan"] = {"loan_pct": loan_pct, "rate_pct": rate, "tenure_years": tenure, "extra_costs_pct": extra,
                       "extra_costs_set": g.extra_costs_pct is not None}

        def home(price_today: float) -> dict:
            price = fut(price_today)
            loan = price * loan_pct / 100
            down = price - loan + price * extra / 100
            e = emi(loan, rate, tenure)
            return {"price": r2(price), "loan": r2(loan), "down_payment": r2(down), "emi": r2(e),
                    "total_interest": r2(e * round(tenure * 12) - loan),
                    "emi_share_of_take_home": r2(e / take_home * 100) if take_home else None,
                    "monthly_needed": r2(monthly_saving_needed(down, saved, months, ret)) if months is not None else None}

        if amount > 0:
            hi = home(amount)
            out["home_high"] = hi
            out["future_cost"] = hi["price"]
            out["monthly_needed"] = hi["monthly_needed"]
            if g.target_min_amount:
                lo = home(g.target_min_amount)
                out["home_low"] = lo
                out["future_cost_min"] = lo["price"]
                out["monthly_needed_min"] = lo["monthly_needed"]
        if extra == 0 and g.extra_costs_pct is None:
            missing.append("stamp duty & registration %")
        return out

    if amount > 0:
        out["future_cost"] = r2(fut(amount))
        if g.target_min_amount:
            out["future_cost_min"] = r2(fut(g.target_min_amount))
        if months is not None:
            out["monthly_needed"] = r2(monthly_saving_needed(fut(amount), saved, months, ret))
            if g.target_min_amount:
                out["monthly_needed_min"] = r2(monthly_saving_needed(fut(g.target_min_amount), saved, months, ret))
    return out


# ---------------------------------------------------------------------------
# Retirement
# ---------------------------------------------------------------------------
def retirement(db: Session, s: dict, today: date, pos: dict, sips_total: float) -> dict:
    missing: list[str] = []
    age = s.get("current_age")
    ret_age = s.get("retire_age")
    if not age:
        missing.append("your age")
    if not ret_age:
        missing.append("retirement age")
    expense = s.get("monthly_expense_today")
    expense_src = "your figure on Plan"
    if not expense:
        expense, used = _avg_expense(db, today)
        expense_src = f"average monthly expense of {len(used)} recent month(s)" if expense else ""
    if not expense:
        missing.append("monthly expense today")

    buckets = s["corpus_buckets"]
    parts = [{"key": a["key"], "label": a["label"], "value": a["value"]}
             for a in pos["allocation"] if a["key"] in buckets]
    corpus_now = sum(p["value"] for p in parts)
    epf_monthly = float(s.get("monthly_epf") or 0)
    if not s.get("monthly_epf"):
        missing.append("monthly EPF contribution")
    monthly_in = sips_total + epf_monthly

    out = {
        "inputs": {
            "current_age": age, "retire_age": ret_age, "life_expectancy": s["life_expectancy"],
            "monthly_expense_today": r2(expense) if expense else None, "expense_source": expense_src,
            "inflation_pct": s["inflation_pct"], "return_before_pct": s["return_before_pct"],
            "return_after_pct": s["return_after_pct"], "sip_step_up_pct": s["sip_step_up_pct"],
            "monthly_epf": s.get("monthly_epf"), "corpus_buckets": buckets,
        },
        "corpus_now": r2(corpus_now), "corpus_parts": parts,
        "monthly_sips": r2(sips_total), "monthly_contribution": r2(monthly_in),
        "missing": missing,
    }
    if not (age and ret_age and expense) or ret_age <= age:
        if age and ret_age and ret_age <= age:
            missing.append("a retirement age above your age")
        return out

    years = ret_age - age
    n_ret = max(s["life_expectancy"] - ret_age, 1)
    i, rb, ra = s["inflation_pct"] / 100, s["return_before_pct"] / 100, s["return_after_pct"] / 100
    step = s["sip_step_up_pct"] / 100
    yearly_at_ret = expense * 12 * (1 + i) ** years
    # Present value at retirement of yearly withdrawals that rise with inflation,
    # taken at the start of each year.
    if abs(ra - i) < 1e-9:
        need = yearly_at_ret * n_ret
    else:
        need = yearly_at_ret * (1 - ((1 + i) / (1 + ra)) ** n_ret) / (ra - i) * (1 + ra)
    rm = (1 + rb) ** (1 / 12) - 1

    def sip_fv(monthly: float) -> float:
        total = 0.0
        for y in range(years):
            amt = monthly * (1 + step) ** y
            months_left = (years - y) * 12
            # 12 payments in year y, each growing until retirement
            for k in range(12):
                total += amt * (1 + rm) ** (months_left - k)
        return total

    fv_now = corpus_now * (1 + rb) ** years
    fv_sips = sip_fv(monthly_in)
    projected = fv_now + fv_sips
    gap = need - projected
    unit = sip_fv(1.0)
    extra = max(gap, 0) / unit if unit else None
    # Year by year path for the chart: corpus with today's SIPs until retirement,
    # then drawdown at the post-retirement return.
    path, bal = [], corpus_now
    for y in range(years + n_ret + 1):
        a = age + y
        path.append({"age": a, "balance": r2(max(bal, 0)), "phase": "build" if a < ret_age else "draw"})
        if a < ret_age:
            sip_year = monthly_in * (1 + step) ** y
            bal = bal * (1 + rb) + sum(sip_year * (1 + rm) ** (12 - k) for k in range(12))
        else:
            draw = yearly_at_ret * (1 + i) ** (a - ret_age)
            bal = (bal - draw) * (1 + ra)
    runs_out = next((p["age"] for p in path if p["phase"] == "draw" and p["balance"] <= 0), None)
    out.update({
        "years_to_retire": years, "years_in_retirement": n_ret, "retire_year": today.year + years,
        "monthly_expense_at_retirement": r2(yearly_at_ret / 12), "corpus_needed": r2(need),
        "corpus_now_grows_to": r2(fv_now), "sips_grow_to": r2(fv_sips), "projected_corpus": r2(projected),
        "gap": r2(gap), "on_track_pct": r2(min(projected / need * 100, 999)) if need else None,
        "extra_monthly_needed": r2(extra) if extra is not None else None,
        "money_lasts_until_age": runs_out, "path": path,
    })
    return out


# ---------------------------------------------------------------------------
# Insurance adequacy
# ---------------------------------------------------------------------------
def insurance(db: Session, s: dict, pos: dict, take_home: float | None, home_loan: float | None) -> dict:
    pols = db.scalars(select(m.InsurancePolicy).where(m.InsurancePolicy.status == "active")).all()
    life = [{"name": p.name, "type": p.policy_type, "cover": r2(p.sum_assured)} for p in pols
            if p.policy_type in LIFE_TYPES and (p.sum_assured or 0) > 0]
    health = [{"name": p.name, "cover": r2(p.sum_assured), "notes": p.notes} for p in pols
              if p.policy_type == "health" and (p.sum_assured or 0) > 0]
    life_have = sum(p["cover"] for p in life)
    term_have = sum(p["cover"] for p in life if p["type"] == "term")
    gross = s.get("gross_annual_salary")
    yearly = float(gross) if gross else (take_home * 12 if take_home else None)
    loans = pos["loan_outstanding"] or 0
    missing = [] if gross else ["gross yearly salary"]
    life_need = None
    if yearly:
        life_need = yearly * s["life_cover_multiple"] + loans + (home_loan or 0)
    target = s.get("health_cover_target")
    if not target:
        missing.append("health cover you want")
    return {
        "life": {"policies": life, "have": r2(life_have), "term_have": r2(term_have), "need": r2(life_need),
                 "gap": r2(life_need - life_have) if life_need is not None else None,
                 "income_basis": "gross salary" if gross else ("take-home × 12" if take_home else None),
                 "yearly_income": r2(yearly), "multiple": s["life_cover_multiple"], "loans": r2(loans),
                 "planned_home_loan": r2(home_loan) if home_loan else None},
        "health": {"policies": health, "have": r2(sum(p["cover"] for p in health)), "target": target,
                   "gap": r2(target - sum(p["cover"] for p in health)) if target else None},
        "missing": missing,
    }


PRIO = {"high": 0, "medium": 1, "low": 2}


def schedule_asap(db: Session, goals: list[dict], s: dict, today: date, capacity: float | None) -> None:
    """Give each "as soon as possible" goal the earliest date it can be paid for.
    Dated goals keep first call on what you put away; what is left goes to the
    ASAP goals one after another in priority order (a goal starts getting money
    once the one before it is bought). Travel and paused goals are left alone."""
    rows = {g.id: g for g in db.scalars(select(m.Goal))}
    active = [g for g in goals if g["status"] == "active"]
    asap = sorted((g for g in active if g["asap"]), key=lambda g: (PRIO.get(g["priority"], 3), g["id"]))
    committed = sum(g["monthly_needed"] or 0 for g in active if not g["asap"])
    room = (capacity or 0) - committed
    start = 0  # months from now when the next ASAP goal starts getting the money
    for g in asap:
        if g["amount_today"] is None:
            continue  # already listed as missing
        if capacity is None:
            g["missing"].append("a full month of records")
            continue
        if room <= 0:
            g["blocked_by"] = "dated goals already use all you put away"
            continue
        raw = rows[g["id"]]
        infl = g["inflation_pct"] / 100
        if g["kind"] == "home":
            lp = (raw.loan_pct if raw.loan_pct is not None else s["home_loan_pct"]) / 100
            share = 1 - lp + (raw.extra_costs_pct or 0) / 100
        else:
            share = 1.0
        n = earliest_months(lambda k: g["amount_today"] * share * (1 + infl) ** ((start + k) / 12), g["saved"],
                            g["return_pct"], room)
        if n is None:
            g["blocked_by"] = "would take over 20 years at today's pace"
            continue
        total = start + n
        g["suggested_months"] = total
        g["suggested_date"] = add_months(month_start(today), total).isoformat()
        g["months_left"] = total
        g["future_cost"] = r2(g["amount_today"] * (1 + infl) ** (total / 12))
        g["monthly_needed"] = r2(monthly_saving_needed(g["amount_today"] * share * (1 + infl) ** (total / 12), g["saved"], n, g["return_pct"]))
        g["starts_in_months"] = start
        start = total


# ---------------------------------------------------------------------------
# Everything for the Plan page
# ---------------------------------------------------------------------------
def plan(db: Session, today: date | None = None) -> dict:
    today = today or date.today()
    s = settings(db)
    pos = position(db)
    take_home, th_src = _take_home(db, s)
    balances = {a.id: a.current_balance or 0.0 for a in db.scalars(select(m.Account))}
    goals = [goal_plan(db, g, s, today, take_home, balances) for g in db.scalars(select(m.Goal).order_by(m.Goal.target_date))]
    active = [g for g in goals if g["status"] == "active"]
    capacity, cap_months = saving_capacity(db, today)
    schedule_asap(db, goals, s, today, capacity)
    home_loan = next((g["home_high"]["loan"] for g in active if g.get("home_high")), None)
    sips = sip_summary(db, today)
    ret = retirement(db, s, today, pos, sips["monthly_total"] or 0)
    ins = insurance(db, s, pos, take_home, home_loan)
    # ASAP goals are funded one after another: only the one being saved for now counts.
    goal_monthly = sum(g["monthly_needed"] or 0 for g in active
                       if not g["asap"] or g.get("starts_in_months") == 0)
    home_emi = sum(g["home_high"]["emi"] for g in active if g.get("home_high"))
    return {
        "as_of": today.isoformat(),
        "settings": {k: s.get(k) for k in sorted(SETTING_FIELDS | set(DEFAULTS))},
        "take_home": r2(take_home), "take_home_source": th_src,
        "capacity": r2(capacity), "capacity_months": cap_months,
        "goals": goals,
        "totals": {"goals_monthly": r2(goal_monthly), "retirement_extra": ret.get("extra_monthly_needed"),
                   "home_emi": r2(home_emi) if home_emi else None,
                   "paused": sum(1 for g in goals if g["status"] == "paused"),
                   "missing_inputs": sum(len(g["missing"]) for g in active)},
        "retirement": ret,
        "insurance": ins,
    }
