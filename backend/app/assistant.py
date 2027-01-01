"""Ask Kosh: a private assistant that answers questions from Kosh's own figures.

How it works
- The language model never reads the database. It can only call the read-only
  tools below, each of which returns figures Kosh already computes for its pages
  (Expenses, Safe to spend, Upcoming obligations, ...). The model then explains
  those figures in plain words. Any sum it needs goes through ``calculate``.
- Provider "ollama" (default) runs a local model on this laptop through Ollama,
  so nothing leaves the machine. Provider "claude" uses Anthropic's API and is
  off until the user puts ANTHROPIC_API_KEY in kosh.env and switches it on.
- Chats are not stored by the backend.
"""
from __future__ import annotations

import ast
import json
import operator
import os
import re
import time
import urllib.error
import urllib.request
from datetime import date
from typing import Any, Callable, Iterator

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from . import analytics, money, obligations
from . import models as m
from .analytics import add_months, month_bounds, month_key, month_start

PROVIDERS = ["ollama", "claude", "off"]
DEFAULT_OLLAMA_MODEL = "qwen3:8b"
DEFAULT_CLAUDE_MODEL = "claude-opus-5-5"
MAX_TOOL_ROUNDS = 6
MAX_HISTORY = 12  # earlier turns sent back to the model


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
def ollama_url() -> str:
    return os.environ.get("KOSH_OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")


def get_config(db: Session) -> dict:
    cfg = money.get_setting(db, "assistant", {}) or {}
    provider = cfg.get("provider") or os.environ.get("KOSH_AI_PROVIDER") or "ollama"
    if provider not in PROVIDERS:
        provider = "ollama"
    return {
        "provider": provider,
        "ollama_model": cfg.get("ollama_model") or os.environ.get("KOSH_OLLAMA_MODEL") or DEFAULT_OLLAMA_MODEL,
        "claude_model": cfg.get("claude_model") or os.environ.get("KOSH_CLAUDE_MODEL") or DEFAULT_CLAUDE_MODEL,
    }


def validate_config(value: dict) -> str | None:
    bad = [k for k in value if k not in {"provider", "ollama_model", "claude_model"}]
    if bad:
        return f"Unknown fields: {', '.join(bad)}"
    if value.get("provider") not in (None, "", *PROVIDERS):
        return "provider must be ollama, claude or off"
    for k in ("ollama_model", "claude_model"):
        v = value.get(k)
        if v not in (None, "") and not (isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9._:/-]{1,80}", v)):
            return f"{k} is not a valid model name"
    return None


# ---------------------------------------------------------------------------
# Formatting helpers (Indian digit grouping, so the model can copy figures as-is)
# ---------------------------------------------------------------------------
def inr(x: float | None) -> str | None:
    if x is None:
        return None
    neg = x < 0
    n = int(round(abs(x)))
    s = str(n)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts) + "," + tail
    return ("-₹" if neg else "₹") + s


def _month_label(key: str) -> str:
    y, mo = key.split("-")
    return date(int(y), int(mo), 1).strftime("%B %Y")


def _resolve_month(value: str | None, today: date, focus: str | None = None) -> str:
    """Accept YYYY-MM, 'this'/'next'/'last' month or a month name; default the
    month picked in Kosh's header (v29.25), else this month."""
    if not value:
        return focus or month_key(today)
    v = str(value).strip().lower()
    if re.fullmatch(r"\d{4}-\d{2}", v):
        month_bounds(v)
        return v
    if "next" in v:
        return month_key(add_months(month_start(today), 1))
    if "last" in v or "previous" in v:
        return month_key(add_months(month_start(today), -1))
    if "this" in v or "current" in v:
        return month_key(today)
    names = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
    for i, n in enumerate(names):
        if v.startswith(n) or f" {n}" in v:
            yr = re.search(r"(20\d{2})", v)
            year = int(yr.group(1)) if yr else today.year
            if not yr and i + 1 < today.month - 6:  # "January" in December means next January
                year += 1
            return f"{year}-{i + 1:02d}"
    raise ValueError(f"Unknown month '{value}'. Use YYYY-MM.")


# ---------------------------------------------------------------------------
# Tools: every figure comes from Kosh's own calculations
# ---------------------------------------------------------------------------
def t_snapshot(db: Session, today: date, **_) -> dict:
    ov = analytics.overview(db, today)
    k, s = ov["kpis"], ov["secondary"]
    safe = money.safe_to_spend(db, today)
    sav = money.month_savings(db, month_key(today), today)
    return {
        "as_of": today.isoformat(),
        "net_worth": inr(k["net_worth"]["value"]),
        "total_assets": inr(k["total_assets"]["value"]),
        "total_liabilities": inr(k["total_liabilities"]["value"]),
        "total_investments": inr(k["total_investments"]["value"]),
        "this_month": {
            "month": _month_label(ov["month"]),
            "income_so_far": inr(k["monthly_income"]["value"]),
            "spent_so_far": inr(k["monthly_expenses"]["value"]),
            "spent_same_days_last_month": inr((k["monthly_expenses"].get("comparison") or {}).get("previous")),
            "left_after_all_commitments": inr(s.get("left_this_month")),
            "commitments_still_due": inr(s.get("still_due")),
            "saved_so_far": inr(sav.get("saved")),
            "savings_rate_pct": sav.get("rate"),
        },
        "safe_to_spend_until_salary": {
            "amount": inr(safe["safe"]),
            "per_day": inr(safe["per_day"]),
            "next_salary": safe["next_salary"],
            "days_left": safe["days_left"],
            "cash_in_bank_and_wallet": inr(safe["spendable"]),
            "unpaid_card_bills": inr(safe["card_bills_total"]),
            "card_swipes_on_later_bills": inr(safe["card_later_total"]),
            "other_payments_due_before_salary": inr(safe["other_total"]),
            "balances_not_updated_this_week": safe["stale_balances"],
        },
        "emergency_fund": inr(s.get("emergency_fund")),
        "loans_outstanding": inr(s.get("loan_outstanding")),
        "others_owe_you": inr(s.get("receivables")),
    }


def t_spending(db: Session, today: date, focus_month: str | None = None, month: str | None = None, **_) -> dict:
    key = _resolve_month(month, today, focus_month)
    r = money.expenses_report(db, key, today)
    out = {
        "month": _month_label(key),
        "total_spent": inr(r.get("total")),
        "partial_month": r.get("partial_month"),
        "previous_month_total": inr(r.get("previous_total")),
        "change_vs_previous_pct": r.get("change_pct"),
        "pct_of_income": r.get("pct_of_income"),
        "number_of_spends": r.get("count"),
        "by_category": [{"category": c["category"], "spent": inr(c["amount"]),
                         "previous_month": inr(c.get("previous"))} for c in (r.get("categories") or [])[:12]],
    }
    if r.get("partial_month"):
        out["same_days_last_month"] = inr(r.get("previous_same_period"))
        out["projected_month_total_estimate"] = inr(r.get("projected"))
    return out


def t_transactions(db: Session, today: date, focus_month: str | None = None, text: str | None = None, category: str | None = None,
                   month: str | None = None, kind: str | None = None, **_) -> dict:
    stmt = select(m.Transaction).where(m.Transaction.status != "reversed")
    label = []
    if month:
        key = _resolve_month(month, today, focus_month)
        start, end = month_bounds(key)
        stmt = stmt.where(m.Transaction.txn_date >= start, m.Transaction.txn_date <= end)
        label.append(_month_label(key))
    if text:
        like = f"%{text.strip()}%"
        stmt = stmt.where(or_(m.Transaction.description.ilike(like), m.Transaction.payee.ilike(like),
                              m.Transaction.notes.ilike(like), m.Transaction.category.ilike(like)))
        label.append(f"matching '{text}'")
    if category:
        stmt = stmt.where(m.Transaction.category.ilike(f"%{category.strip()}%"))
        label.append(f"category '{category}'")
    if kind in m.TRANSACTION_TYPES:
        stmt = stmt.where(m.Transaction.txn_type == kind)
    rows = db.scalars(stmt.order_by(m.Transaction.txn_date.desc()).limit(400)).all()
    total_by_type: dict[str, float] = {}
    for t in rows:
        total_by_type[t.txn_type] = total_by_type.get(t.txn_type, 0) + t.amount
    return {
        "filter": ", ".join(label) or "all",
        "found": len(rows),
        "totals_by_type": {k: inr(v) for k, v in total_by_type.items()},
        "latest": [{"date": t.txn_date.isoformat(), "description": t.description, "amount": inr(t.amount),
                    "type": t.txn_type, "category": t.category} for t in rows[:15]],
    }


def t_upcoming(db: Session, today: date, days: int = 30, **_) -> dict:
    days = max(1, min(int(days or 30), 120))
    items = [o for o in obligations.generate(db, days, today) if o["status"] != "paid"]
    return {
        "next_days": days,
        "total_due": inr(sum(o["amount"] or 0 for o in items)),
        "overdue_total": inr(sum(o["amount"] or 0 for o in items if o["status"] == "overdue")),
        "items": [{"due": o["due_date"], "what": o["description"], "kind": o["kind"], "amount": inr(o["amount"]),
                   "status": o["status"], "estimated": o.get("estimated") or None} for o in items[:25]],
    }


def t_month_plan(db: Session, today: date, focus_month: str | None = None, month: str | None = None, **_) -> dict:
    key = _resolve_month(month, today, focus_month)
    p = money.month_plan(db, key, today)
    return {
        "month": _month_label(key),
        "income_received": inr(p["income"]),
        "salary_expected_not_yet_received": inr(p.get("expected_salary")),
        "spent_by_day_of_spending": inr(p["spent"]),
        "card_bills_due_this_month": inr(p["pay"]["cards_total"]),
        "card_bills_unpaid": inr(p["pay"]["cards_unpaid"]),
        "paid_from_bank_upi_cash": inr(p["pay"]["bank_spent"]),
        "basis": "Left = income minus card bills due this month (mostly last month's swipes) minus what leaves the bank",
        "commitments_total": inr(p["commitments_total"]),
        "commitments_still_due": inr(p["still_due"]),
        "friends_repay_for_emis": inr(p.get("friends_cover")),
        "left_now": inr(p["left"]),
        "left_once_salary_arrives": inr(p.get("left_if_salary")),
        "commitments_by_group": [{"group": g["group"], "total": inr(g["total"]), "still_due": inr(g["due"])}
                                 for g in p["groups"]],
    }


FIXED_CATEGORIES = {"rent", "insurance premium"}


def typical_spending(db: Session, today: date, months: int = 3) -> tuple[float | None, list[str]]:
    """Average day-to-day spending of the last complete months, leaving out rent
    and premiums (those are already counted as commitments in the month plan)."""
    totals, used = [], []
    for i in range(1, months + 1):
        key = month_key(add_months(month_start(today), -i))
        start, end = month_bounds(key)
        txns = analytics.counted_transactions(db, start, end)
        exp = [t for t in txns if t.txn_type == "expense"]
        if not exp:
            continue
        totals.append(sum(t.amount for t in exp if (t.category or "").lower() not in FIXED_CATEGORIES))
        used.append(_month_label(key))
    if not totals:
        return None, []
    return sum(totals) / len(totals), used


def t_afford(db: Session, today: date, amount: float | str | None = None, month: str | None = None, **_) -> dict:
    amt = _num(amount)
    if amt is None or amt <= 0:
        return {"error": "Give the amount as a number, e.g. 45000"}
    key = _resolve_month(month, today)
    if key == month_key(today):
        safe = money.safe_to_spend(db, today)
        room = safe["safe"]
        usual, used = typical_spending(db, today)
        daily_need = (usual or 0) / 30 * max(safe["days_left"], 0)
        after = room - amt
        if after < 0:
            verdict = "does not fit: it is more than what is safe to spend before salary"
        elif after - daily_need >= 0:
            verdict = "fits, even after your usual day-to-day spending until salary"
        else:
            verdict = (f"tight: it fits, but leaves {inr(after)} for {safe['days_left']} days while you usually "
                       f"spend about {inr(daily_need)} in that time")
        return {
            "question": f"Spend {inr(amt)} before the next salary ({safe['next_salary']})",
            "safe_to_spend_now": inr(room),
            "after_this_purchase": inr(after),
            "usual_day_to_day_spending_until_salary_estimate": inr(daily_need) if usual else None,
            "verdict": verdict,
            "basis": (f"Safe to spend = cash in bank and wallet {inr(safe['spendable'])} minus unpaid card bills "
                      f"{inr(safe['card_bills_total'])}, card swipes on later bills {inr(safe['card_later_total'])} and other "
                      f"payments due before salary {inr(safe['other_total'])}. Usual spending is the average of {', '.join(used) or 'no'} "
                      "months without rent and premiums."),
            "balances_not_updated_this_week": safe["stale_balances"],
        }
    if key < month_key(today):
        return {"error": "That month is over. Ask about this month or a future month."}
    p = money.month_plan(db, key, today)
    income = (p["income"] or 0) + (p.get("expected_salary") or 0)
    if not income:
        return {"error": "No salary is set for that month. Set your usual salary in Month-end Close → Salary."}
    usual, used = typical_spending(db, today)
    free_before_daily = p.get("left_if_salary") if p.get("left_if_salary") is not None else p["left"]
    after_daily = free_before_daily - (usual or 0)
    return {
        "question": f"Spend {inr(amt)} in {_month_label(key)}",
        "expected_income": inr(income),
        "commitments_that_month": inr(p["commitments_total"]),
        "already_spent_that_month": inr(p["spent"]),
        "left_after_commitments": inr(free_before_daily),
        "typical_day_to_day_spending": inr(usual),
        "typical_based_on": used,
        "left_after_typical_spending_estimate": inr(after_daily),
        "after_this_purchase_estimate": inr(after_daily - amt),
        "verdict": ("fits, even after your usual day-to-day spending" if after_daily - amt >= 0 else
                    f"tight: fits only if you spend about {inr(amt - after_daily)} less than usual that month"
                    if free_before_daily - amt >= 0 else "does not fit: it is more than what is left after commitments"),
        "basis": ("Estimate: expected salary minus SIPs, RDs, EMIs, premiums, bills and repayments due that month, "
                  "minus anything already spent that month (cards included, on the day spent), minus your average day-to-day spending "
                  "(rent and premiums left out of the average as they are commitments)."),
    }


def t_cards(db: Session, today: date, **_) -> dict:
    c = analytics.credit_summary(db)
    return {
        "total_limit": inr(c["totals"]["total_limit"]), "total_outstanding": inr(c["totals"]["outstanding"]),
        "utilisation_pct": c["totals"]["utilisation_pct"],
        "banks": [{"bank": g["bank"], "shared_limit": inr(g["shared_limit"]), "outstanding": inr(g["outstanding"]),
                   "utilisation_pct": g["utilisation_pct"],
                   "cards": [{"card": x["name"], "outstanding": inr(x["outstanding"]),
                              "current_due": inr((x.get("current_due") or {}).get("amount")),
                              "due_date": (x.get("current_due") or {}).get("due_date"),
                              "due_is": (x.get("current_due") or {}).get("basis")} for x in g["cards"]]}
                  for g in c["groups"]],
    }


def t_loans(db: Session, today: date, **_) -> dict:
    rows = [r for r in analytics.loan_rows(db, today) if r["status"] == "active"]
    return {"loans": [{
        "name": r["name"], "lender": r["lender"], "outstanding_principal": inr(r["outstanding_principal"]),
        "emi": inr(r["emi_amount"]), "next_due": r["next_due_date"], "rate_pct": r["interest_rate"],
        "months_left": r.get("remaining_months"), "ends": r.get("end_date"),
        "interest_left_estimate": inr((r.get("interest_estimate") or {}).get("interest_left")),
        "taken_for": r.get("person_name"), "overdue_dates": r.get("overdue_due_dates") or None,
    } for r in rows]}


def t_people(db: Session, today: date, **_) -> dict:
    from . import people_hub

    hub = people_hub.overview(db, today)
    return {
        "they_owe_you_now_total": inr(hub["totals"]["owed_to_you"]), "you_owe_now_total": inr(hub["totals"]["you_owe"]),
        "their_future_emis_total": inr(hub["totals"]["later"]),
        "people": [{"name": p["name"], "they_owe_you_now": inr(p["now"]) if p["now"] > 0 else None,
                    "you_owe_now": inr(-p["now"]) if p["now"] < 0 else None,
                    "future_emis": inr(p["later"]) if p["later"] else None}
                   for p in hub["people"] if p["now"] or p["later"]],
    }


def t_investments(db: Session, today: date, **_) -> dict:
    pf = analytics.portfolio(db)
    sips = analytics.sip_summary(db, today)
    pos = analytics.position(db)
    hold = sorted(pf["holdings"], key=lambda h: -(h["current_value"] or 0))
    return {
        "portfolio_invested": inr(pos.get("portfolio_invested")), "portfolio_value": inr(pos.get("portfolio_value")),
        "allocation": [{"bucket": a["label"], "value": inr(a["value"]), "pct": a["pct"]} for a in pos["allocation"]],
        "top_holdings": [{"name": h["name"], "value": inr(h["current_value"]), "invested": inr(h["invested"]),
                          "return_pct": h["return_pct"]} for h in hold[:10]],
        "sips_monthly_total": inr(sips["monthly_total"]),
        "sips": [{"name": s["name"], "amount": inr(s["amount"]), "day": s["day_of_month"], "status": s["status"],
                  "next_due": s["next_due"]} for s in sips["sips"]],
    }


def t_history(db: Session, today: date, months: int = 6, **_) -> dict:
    rows = analytics.cashflow_by_month(db, max(2, min(int(months or 6), 24)), today)
    return {"months": [{"month": _month_label(r["month"]), "income": inr(r["income"]), "spent": inr(r["expenses"]),
                        "invested": inr(r["investment"]), "emis": inr(r["loan_payment"]), "saved": inr(r["savings"]),
                        "savings_rate_pct": r["savings_rate"]} for r in rows]}


def t_leaks(db: Session, today: date, **_) -> dict:
    lk = money.leaks(db, None, today)
    return {"items": [{"title": i["title"], "detail": i["detail"], "amount": inr(i.get("amount")),
                       "examples": [r.get("name") for r in (i.get("rows") or [])[:5]]} for i in lk["items"]]}


_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
        ast.Pow: operator.pow, ast.USub: operator.neg, ast.UAdd: operator.pos, ast.Mod: operator.mod}


def _num(v) -> float | None:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[₹,\s]|rs\.?|inr", "", str(v), flags=re.I)
    mult = 1
    if s.lower().endswith(("lakh", "lakhs", "l")):
        s, mult = re.sub(r"(lakhs?|l)$", "", s, flags=re.I), 100000
    elif s.lower().endswith(("k",)):
        s, mult = s[:-1], 1000
    try:
        return float(s) * mult
    except ValueError:
        return None


def calculate(expression: str) -> float:
    expr = re.sub(r"₹|,(?=\d{2,3}\b)|(?i:rs\.?)", "", str(expression or ""))
    tree = ast.parse(expr, mode="eval")

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return n.value
        if isinstance(n, ast.BinOp) and type(n.op) in _OPS:
            if isinstance(n.op, ast.Pow) and abs(ev(n.right)) > 100:
                raise ValueError("exponent too large")
            return _OPS[type(n.op)](ev(n.left), ev(n.right))
        if isinstance(n, ast.UnaryOp) and type(n.op) in _OPS:
            return _OPS[type(n.op)](ev(n.operand))
        raise ValueError("Only numbers and + - * / % ** are allowed")

    return ev(tree)


def t_goals(db: Session, today: date, **_) -> dict:
    from . import planner

    p = planner.plan(db, today)
    r = p["retirement"]
    goals = [{"goal": g["name"], "status": g["status"], "target_date": g["target_date"],
              "cost_today": inr(g["amount_today"]), "cost_when_due_estimate": inr(g["future_cost"]),
              "save_each_month": inr(g["monthly_needed"]), "inputs_missing": g["missing"] or None,
              **({"home_loan_emi_estimate": inr(g["home_high"]["emi"]),
                  "down_payment_estimate": inr(g["home_high"]["down_payment"])} if g.get("home_high") else {})}
             for g in p["goals"] if g["status"] != "closed"]
    return {
        "goals": goals,
        "goals_need_each_month": inr(p["totals"]["goals_monthly"]),
        "retirement": {"retire_age": r["inputs"]["retire_age"], "corpus_now": inr(r["corpus_now"]),
                       "corpus_needed_estimate": inr(r.get("corpus_needed")),
                       "projected_corpus_estimate": inr(r.get("projected_corpus")),
                       "extra_monthly_needed_estimate": inr(r.get("extra_monthly_needed")),
                       "inputs_missing": r["missing"] or None},
        "note": "Estimates use the inflation and return assumptions on the Plan page.",
    }


def t_calc(db: Session, today: date, expression: str = "", **_) -> dict:
    try:
        v = calculate(expression)
    except (ValueError, SyntaxError, ZeroDivisionError) as exc:
        return {"error": f"Could not calculate: {exc}"}
    return {"expression": expression, "result": round(v, 2), "as_rupees": inr(v)}


_MONTH = {"type": "string", "description": "Month as YYYY-MM (e.g. 2027-01). Leave out for the current month."}

TOOLS: list[dict[str, Any]] = [
    {"name": "get_snapshot", "label": "Today's position", "fn": t_snapshot,
     "description": "Net worth, this month's income/spending/left after commitments, safe-to-spend until next salary, "
                    "emergency fund, loans and money others owe. Start here for general questions.",
     "params": {}},
    {"name": "get_spending", "label": "Expenses", "fn": t_spending,
     "description": "How much was spent in a month, by category, compared with the previous month.",
     "params": {"month": _MONTH}},
    {"name": "find_transactions", "label": "Transactions", "fn": t_transactions,
     "description": "Search recorded transactions by text (shop, person, description), category, month or type. "
                    "Returns count, totals and the latest rows.",
     "params": {"text": {"type": "string", "description": "Words to look for, e.g. Swiggy, Amazon, petrol"},
                "category": {"type": "string", "description": "Category name, e.g. Groceries, Dining"},
                "month": _MONTH,
                "kind": {"type": "string", "enum": m.TRANSACTION_TYPES}}},
    {"name": "get_upcoming_payments", "label": "Upcoming obligations", "fn": t_upcoming,
     "description": "Unpaid SIPs, RDs, EMIs, premiums, card bills, bills and repayments due in the next N days, "
                    "including overdue ones.",
     "params": {"days": {"type": "integer", "description": "How many days ahead (default 30)"}}},
    {"name": "get_goals_plan", "label": "Goals & retirement", "fn": t_goals,
     "description": "Life goals (home, bike, marriage, car, travel...), how much to save each month for each, "
                    "home loan EMI estimate, paused goals, and the retirement plan (corpus needed vs projected).",
     "params": {}},
    {"name": "get_month_plan", "label": "Month plan", "fn": t_month_plan,
     "description": "For any month (also future months): income, every commitment due that month and what is "
                    "left after them.",
     "params": {"month": _MONTH}},
    {"name": "check_affordability", "label": "Affordability check", "fn": t_afford,
     "description": "Can the user afford a purchase of a given amount now or in a given month? Use this for every "
                    "'can I afford' or 'can I buy' question.",
     "params": {"amount": {"type": "number", "description": "Amount in rupees, e.g. 45000"}, "month": _MONTH},
     "required": ["amount"]},
    {"name": "get_credit_cards", "label": "Credit cards", "fn": t_cards,
     "description": "Card limits (shared per bank), outstanding, utilisation and the current bill due.",
     "params": {}},
    {"name": "get_loans", "label": "Loans & EMIs", "fn": t_loans,
     "description": "Active loans: outstanding principal, EMI, next due date, months left, interest left.",
     "params": {}},
    {"name": "get_people_balances", "label": "People", "fn": t_people,
     "description": "Who owes the user money and whom the user owes.", "params": {}},
    {"name": "get_investments", "label": "Investments", "fn": t_investments,
     "description": "Portfolio value, returns, allocation, top holdings and SIPs.", "params": {}},
    {"name": "get_monthly_history", "label": "Cash flow history", "fn": t_history,
     "description": "Income, spending, investing, EMIs and savings for each recent month.",
     "params": {"months": {"type": "integer", "description": "How many months (default 6)"}}},
    {"name": "get_money_leaks", "label": "Leaks", "fn": t_leaks,
     "description": "Repeat charges, fees and interest, overdue items, missed savings, lapsed insurance.",
     "params": {}},
    {"name": "calculate", "label": "Calculator", "fn": t_calc,
     "description": "Do arithmetic exactly. Use it for every sum, difference or percentage instead of doing maths "
                    "in your head.",
     "params": {"expression": {"type": "string", "description": "e.g. (187450 - 45000) / 24"}},
     "required": ["expression"]},
]
TOOL_BY_NAME = {t["name"]: t for t in TOOLS}


def _schema(t: dict) -> dict:
    return {"type": "object", "properties": t["params"], "required": t.get("required", [])}


def run_tool(db: Session, name: str, args: dict | None, today: date, focus_month: str | None = None) -> dict:
    t = TOOL_BY_NAME.get(name)
    if not t:
        return {"error": f"Unknown tool {name}"}
    args = {k: v for k, v in (args or {}).items() if k in t["params"] and v not in (None, "")}
    try:
        return t["fn"](db, today, focus_month=focus_month, **args)
    except (ValueError, TypeError) as exc:
        return {"error": str(exc)}


# ---------------------------------------------------------------------------
# Prompt
# ---------------------------------------------------------------------------
def system_prompt(today: date, focus_month: str | None = None) -> str:
    focus = ""
    if focus_month and focus_month != month_key(today):
        focus = (f"The user is looking at {_month_label(focus_month)} in Kosh. When a question about a month "
                 f"doesn't name one, it is about {_month_label(focus_month)} ({focus_month}).\n")
    return f"""You are Ask Kosh, the assistant inside Kosh, the user's personal finance dashboard in India.
Today is {today.strftime('%A %d %B %Y')}.
{focus}
Rules:
- Answer only from figures returned by your tools. Never guess or invent an amount, date, name or account.
  If the tools don't have it, say what is missing and which Kosh page to fill in.
- Call a tool for every question about the user's money, even if you think you know the answer.
- For "can I afford / can I buy" questions always call check_affordability.
- For any arithmetic call calculate. Copy rupee amounts exactly as the tools give them (₹1,23,456).
- Say "estimate" when a figure is an estimate or projection.
- Answer in 2 to 5 short sentences or a short list. Lead with the direct answer. No tables.
- Use Indian rupee formatting and words like lakh when helpful. Keep a warm, plain tone.
- You can't change any data. If the user wants to record something, tell them which page or the + button to use.
- General money guidance is fine, but don't recommend specific funds or stocks to buy.
Kosh pages: Overview, Expenses, Transactions, Where Money Went, Month-end Close, Leaks, Tax, Investments,
Post Office RDs, Insurance, Loans & EMIs, Credit Cards, People, Upcoming Obligations, Plan, Forecast."""


# ---------------------------------------------------------------------------
# Providers
# ---------------------------------------------------------------------------
class AssistantError(Exception):
    pass


def _http_json(url: str, payload: dict | None = None, timeout: float = 240) -> dict:
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"},
                                 method="POST" if data else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:  # noqa: S310 - local Ollama URL from env
            return json.loads(res.read().decode())
    except urllib.error.HTTPError as exc:
        body = exc.read().decode(errors="replace")[:400]
        raise AssistantError(f"Ollama answered {exc.code}: {body}") from exc
    except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
        raise AssistantError("ollama_unreachable") from exc


def ollama_models() -> list[str]:
    data = _http_json(f"{ollama_url()}/api/tags", timeout=4)
    return [x.get("name") or x.get("model") for x in data.get("models", [])]


def status(db: Session) -> dict:
    cfg = get_config(db)
    out = {**cfg, "private": cfg["provider"] == "ollama", "ready": False, "message": "", "installed_models": []}
    if cfg["provider"] == "off":
        out["message"] = "Ask Kosh is switched off."
    elif cfg["provider"] == "ollama":
        try:
            names = ollama_models()
        except AssistantError:
            out["message"] = ("Ollama isn't running on this laptop. Install it and pull the model: "
                              "see docs/AI_ASSISTANT.md, or run scripts\\windows\\setup_ai.bat.")
            return out
        out["installed_models"] = names
        want = cfg["ollama_model"]
        have = any(n == want or n == f"{want}:latest" or n.split(":")[0] == want for n in names)
        out["ready"] = have
        out["message"] = (f"Running privately on this laptop with {want}." if have else
                          f"Ollama is running but the model {want} isn't downloaded. Run: ollama pull {want}")
    else:
        has_key = bool(os.environ.get("ANTHROPIC_API_KEY"))
        try:
            import anthropic  # noqa: F401
            has_sdk = True
        except ImportError:
            has_sdk = False
        out["ready"] = has_key and has_sdk
        out["message"] = (f"Using Claude ({cfg['claude_model']}) online. Your question and the figures the "
                          "assistant looks up are sent to Anthropic." if out["ready"] else
                          "Claude needs ANTHROPIC_API_KEY in kosh.env and 'pip install anthropic'. "
                          "See docs/AI_ASSISTANT.md.")
    return out


def _clean_history(history: list[dict] | None) -> list[dict]:
    out = []
    for h in (history or [])[-MAX_HISTORY:]:
        role, content = h.get("role"), h.get("content")
        if role in ("user", "assistant") and isinstance(content, str) and content.strip():
            out.append({"role": role, "content": content[:4000]})
    return out


_THINK_RE = re.compile(r"<think>.*?</think>", re.S)


def _ollama_loop(db: Session, cfg: dict, question: str, history: list[dict], today: date) -> Iterator[dict]:
    tools = [{"type": "function", "function": {"name": t["name"], "description": t["description"],
                                               "parameters": _schema(t)}} for t in TOOLS]
    msgs: list[dict] = [{"role": "system", "content": system_prompt(today, cfg.get("focus_month"))}, *history,
                        {"role": "user", "content": question}]
    think: dict = {"think": False}  # Qwen3: answer straight away; dropped for models without thinking
    for _ in range(MAX_TOOL_ROUNDS):
        body = {"model": cfg["ollama_model"], "messages": msgs, "tools": tools, "stream": False, **think,
                "keep_alive": "30m", "options": {"temperature": 0.2, "num_ctx": 8192}}
        try:
            res = _http_json(f"{ollama_url()}/api/chat", body)
        except AssistantError as exc:
            msg = str(exc).lower()
            if think and "think" in msg:
                think = {}
                body.pop("think")
                res = _http_json(f"{ollama_url()}/api/chat", body)
            elif "not found" in msg and "model" in msg:
                raise AssistantError(f"The model {cfg['ollama_model']} isn't downloaded. "
                                     f"Run: ollama pull {cfg['ollama_model']}") from exc
            elif "does not support tools" in msg:
                raise AssistantError(f"The model {cfg['ollama_model']} can't use tools, so it can't read Kosh's "
                                     "figures. Pick qwen3:8b or llama3.1:8b in Assistant settings.") from exc
            else:
                raise
        msg = res.get("message") or {}
        calls = msg.get("tool_calls") or []
        if not calls:
            yield {"type": "answer", "text": _THINK_RE.sub("", msg.get("content") or "").strip()}
            return
        msgs.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": calls})
        for c in calls:
            fn = c.get("function") or {}
            name, args = fn.get("name"), fn.get("arguments") or {}
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except ValueError:
                    args = {}
            yield _tool_event(name, args)
            result = run_tool(db, name, args, today, cfg.get("focus_month"))
            msgs.append({"role": "tool", "tool_name": name, "content": json.dumps(result, ensure_ascii=False)})
    yield {"type": "answer", "text": "I looked at several pages but couldn't finish the answer. Try asking more simply."}


def _claude_loop(db: Session, cfg: dict, question: str, history: list[dict], today: date) -> Iterator[dict]:
    try:
        import anthropic
    except ImportError as exc:
        raise AssistantError("The anthropic package isn't installed. Run: pip install anthropic") from exc
    client = anthropic.Anthropic()
    tools = [{"name": t["name"], "description": t["description"], "input_schema": _schema(t)} for t in TOOLS]
    msgs: list[dict] = [*history, {"role": "user", "content": question}]
    for _ in range(MAX_TOOL_ROUNDS):
        try:
            resp = client.messages.create(
                model=cfg["claude_model"], max_tokens=16000, system=system_prompt(today, cfg.get("focus_month")), tools=tools,
                messages=msgs, output_config={"effort": "low"},
            )
        except anthropic.AuthenticationError as exc:
            raise AssistantError("Anthropic rejected the API key in kosh.env.") from exc
        except anthropic.RateLimitError as exc:
            raise AssistantError("Anthropic's rate limit was reached. Try again in a minute.") from exc
        except anthropic.APIStatusError as exc:
            raise AssistantError(f"Anthropic API error {exc.status_code}.") from exc
        except anthropic.APIConnectionError as exc:
            raise AssistantError("Couldn't reach Anthropic. Check the internet connection.") from exc
        if resp.stop_reason == "refusal":
            yield {"type": "answer", "text": "Claude declined to answer that question."}
            return
        uses = [b for b in resp.content if b.type == "tool_use"]
        if resp.stop_reason != "tool_use" or not uses:
            yield {"type": "answer", "text": "".join(b.text for b in resp.content if b.type == "text").strip()}
            return
        msgs.append({"role": "assistant", "content": resp.content})
        results = []
        for b in uses:
            yield _tool_event(b.name, b.input)
            out = run_tool(db, b.name, b.input, today, cfg.get("focus_month"))
            results.append({"type": "tool_result", "tool_use_id": b.id,
                            "content": json.dumps(out, ensure_ascii=False), "is_error": "error" in out})
        msgs.append({"role": "user", "content": results})
    yield {"type": "answer", "text": "I looked at several pages but couldn't finish the answer. Try asking more simply."}


def _tool_event(name: str | None, args: dict) -> dict:
    t = TOOL_BY_NAME.get(name or "")
    shown = {k: v for k, v in (args or {}).items() if v not in (None, "")}
    return {"type": "tool", "name": name, "label": t["label"] if t else name, "args": shown}


def ask(db: Session, question: str, history: list[dict] | None = None, today: date | None = None,
        runner: Callable | None = None, month: str | None = None) -> Iterator[dict]:
    """Yield events: {"type": "tool", ...} for each page looked at, then one
    {"type": "answer"} or {"type": "error"}, then {"type": "done"}."""
    today = today or date.today()
    cfg = {**get_config(db), "focus_month": month if month and re.fullmatch(r"\d{4}-\d{2}", month) else None}
    started = time.monotonic()
    loop = runner or {"ollama": _ollama_loop, "claude": _claude_loop}.get(cfg["provider"])
    if loop is None:
        yield {"type": "error", "text": "Ask Kosh is switched off. Turn it on in Data, Import & Settings."}
        yield {"type": "done"}
        return
    try:
        for ev in loop(db, cfg, question.strip()[:2000], _clean_history(history), today):
            if ev["type"] == "answer" and not ev["text"]:
                ev = {"type": "answer", "text": "I couldn't put together an answer. Try asking another way."}
            yield ev
    except AssistantError as exc:
        text = str(exc)
        if text == "ollama_unreachable":
            text = ("Ollama isn't running on this laptop, so Ask Kosh can't answer yet. Start Ollama "
                    "(or run scripts\\windows\\setup_ai.bat) and try again.")
        yield {"type": "error", "text": text}
    yield {"type": "done", "provider": cfg["provider"],
           "model": cfg["ollama_model"] if cfg["provider"] == "ollama" else cfg["claude_model"],
           "seconds": round(time.monotonic() - started, 1)}
