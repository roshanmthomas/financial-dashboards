"""Income-tax view for an Indian resident individual (v29.9).

From 1 April 2026 the Income-tax Act, 2025 applies: the year is called the
"tax year" and sections are renumbered (old 80C is section 123, 80D is 126,
80CCD is 124, 24(b) is 22, 87A is 156). Slabs and capital-gains rates for tax
year 2026-27 are unchanged from FY 2025-26 (Union Budget 2026).

Assumptions, shown to the user on the page:
* individual below 60, resident; surcharge (income above ₹50 lakh) not modelled
* new regime is the default; old regime only if chosen when filing
* figures come from the tax profile the user typed in plus rows in Kosh
"""
from __future__ import annotations

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models as m
from .analytics import r2
from .money import get_setting

NEW_SLABS = [(400000, 0.0), (800000, 0.05), (1200000, 0.10), (1600000, 0.15), (2000000, 0.20), (2400000, 0.25),
             (None, 0.30)]
OLD_SLABS = [(250000, 0.0), (500000, 0.05), (1000000, 0.20), (None, 0.30)]
CESS = 0.04
LTCG_EXEMPT = 125000
LIMITS = {"sec123": 150000, "nps_1b": 50000, "health_self": 25000, "health_parents": 25000,
          "health_parents_senior": 50000, "home_interest": 200000, "savings_interest": 10000, "prof_tax": 2500}
PROFILE_FIELDS = [
    "gross_salary", "other_income", "savings_interest", "hra_exemption", "home_loan_interest",
    "other_sec123", "nps_self", "employer_nps", "health_self_extra", "health_parents", "parents_senior",
    "professional_tax", "tds_paid", "advance_tax_paid", "regime",
]


def tax_year(d: date) -> tuple[date, date, str]:
    y = d.year if d.month >= 4 else d.year - 1
    return date(y, 4, 1), date(y + 1, 3, 31), f"{y}-{str(y + 1)[-2:]}"


def slab_tax(income: float, slabs) -> float:
    tax, lower = 0.0, 0.0
    for upper, rate in slabs:
        top = income if upper is None else min(income, upper)
        if top > lower:
            tax += (top - lower) * rate
        if upper is None or income <= upper:
            break
        lower = upper
    return tax


def _collect(db: Session, start: date, end: date) -> dict:
    """Deductible amounts already in Kosh for the tax year."""
    found = {"epf": 0.0, "ppf": 0.0, "elss": 0.0, "nps": 0.0, "life_premium": 0.0, "health_premium": 0.0,
             "home_principal": 0.0, "home_interest": 0.0, "salary_recorded": 0.0}
    for t in db.scalars(select(m.Transaction).where(m.Transaction.txn_date >= start, m.Transaction.txn_date <= end,
                                                    m.Transaction.status != "reversed")):
        cat = (t.category or "").lower()
        text = f"{t.description} {t.category or ''}".lower()
        if t.txn_type == "income" and cat == "salary":
            found["salary_recorded"] += t.amount
        if t.txn_type != "investment":
            continue
        if cat == "epf" or "vpf" in text:
            found["epf"] += t.amount
        elif cat == "ppf":
            found["ppf"] += t.amount
        elif cat == "nps":
            found["nps"] += t.amount
        elif "elss" in text or "tax saver" in text:
            found["elss"] += t.amount
    pols = {p.id: p for p in db.scalars(select(m.InsurancePolicy))}
    for pp in db.scalars(select(m.PremiumPayment).where(m.PremiumPayment.payment_date >= start,
                                                        m.PremiumPayment.payment_date <= end)):
        p = pols.get(pp.policy_id)
        if p is None:
            continue
        if p.policy_type == "health":
            found["health_premium"] += pp.amount
        elif p.policy_type in {"term", "ulip", "endowment", "lic"}:
            found["life_premium"] += pp.amount
    loans = {ln.id: ln for ln in db.scalars(select(m.Loan))}
    for p in db.scalars(select(m.LoanPayment).where(m.LoanPayment.status == "paid",
                                                    m.LoanPayment.payment_date >= start,
                                                    m.LoanPayment.payment_date <= end)):
        ln = loans.get(p.loan_id)
        if ln and (ln.loan_type or "").lower() in {"home", "housing", "home loan"}:
            found["home_principal"] += p.principal_component or 0
            found["home_interest"] += p.interest_component or 0
    return {k: r2(v) for k, v in found.items()}


def capital_gains(db: Session, start: date, end: date) -> dict:
    rows = []
    stcg_eq = ltcg_eq = slab_gains = ltcg_other = 0.0
    for g in db.scalars(select(m.CapitalGain).where(m.CapitalGain.sell_date >= start, m.CapitalGain.sell_date <= end)
                        .order_by(m.CapitalGain.sell_date)):
        gain = (g.sale_value or 0) - (g.cost or 0) - (g.expenses or 0)
        held = (g.sell_date - g.buy_date).days
        if g.asset_type in {"equity", "equity_mf"}:
            long = held > 365
            if long:
                ltcg_eq += gain
            else:
                stcg_eq += gain
            treat = "LTCG 12.5%" if long else "STCG 20%"
        elif g.asset_type == "debt_mf":
            long, treat = False, "Slab rate"
            slab_gains += gain
        else:
            long = held > 730
            if long:
                ltcg_other += gain
                treat = "LTCG 12.5%"
            else:
                slab_gains += gain
                treat = "Slab rate"
        rows.append({"id": g.id, "name": g.name, "asset_type": g.asset_type, "buy_date": g.buy_date.isoformat(),
                     "sell_date": g.sell_date.isoformat(), "held_days": held, "gain": r2(gain), "long_term": long,
                     "treatment": treat})
    taxable_ltcg_eq = max(ltcg_eq - LTCG_EXEMPT, 0.0)
    special_tax = max(stcg_eq, 0) * 0.20 + taxable_ltcg_eq * 0.125 + max(ltcg_other, 0) * 0.125
    return {
        "rows": rows, "stcg_equity": r2(stcg_eq), "ltcg_equity": r2(ltcg_eq),
        "ltcg_exempt_used": r2(min(max(ltcg_eq, 0), LTCG_EXEMPT)), "ltcg_exempt_left": r2(max(LTCG_EXEMPT - max(ltcg_eq, 0), 0)),
        "ltcg_other": r2(ltcg_other), "slab_gains": r2(slab_gains), "special_tax": r2(special_tax),
    }


def _regime(name: str, gross: float, other: float, slab_gains: float, special_tax: float, deductions: list[dict]) -> dict:
    std = 75000 if name == "new" else 50000
    ded_total = sum(d["allowed"] for d in deductions)
    taxable = max(gross - min(std, gross) + other + slab_gains - ded_total, 0.0)
    tax = slab_tax(taxable, NEW_SLABS if name == "new" else OLD_SLABS)
    rebate = 0.0
    if name == "new":
        if taxable <= 1200000:
            rebate = tax
        else:  # marginal relief: tax cannot exceed the income above ₹12 lakh
            rebate = max(tax - (taxable - 1200000), 0.0)
    elif taxable <= 500000:
        rebate = min(tax, 12500)
    normal = tax - rebate
    total = (normal + special_tax) * (1 + CESS)
    return {
        "regime": name, "standard_deduction": std, "deductions": deductions, "deductions_total": r2(ded_total),
        "taxable_income": r2(taxable), "slab_tax": r2(tax), "rebate": r2(rebate), "capital_gains_tax": r2(special_tax),
        "cess": r2((normal + special_tax) * CESS), "total_tax": r2(total),
    }


def tax_view(db: Session, today: date | None = None, year_start: int | None = None) -> dict:
    today = today or date.today()
    start, end, label = tax_year(date(year_start, 4, 1) if year_start else today)
    prof = get_setting(db, "tax_profile", {}) or {}
    num = lambda k: float(prof.get(k) or 0)  # noqa: E731
    found = _collect(db, start, end)
    cg = capital_gains(db, start, end)
    gross = num("gross_salary")
    other = num("other_income") + num("savings_interest")

    sec123_items = [
        ("EPF (your share)", found["epf"]), ("PPF", found["ppf"]), ("ELSS funds", found["elss"]),
        ("Life insurance premiums", found["life_premium"]), ("Home loan principal", found["home_principal"]),
        ("Other (tuition, NSC, SSY...)", num("other_sec123")),
    ]
    sec123 = sum(v for _, v in sec123_items)
    health_self = found["health_premium"] + num("health_self_extra")
    parents_cap = LIMITS["health_parents_senior"] if prof.get("parents_senior") else LIMITS["health_parents"]
    home_int = max(found["home_interest"], num("home_loan_interest"))

    def d(code, label_, claimed, cap):
        return {"code": code, "label": label_, "claimed": r2(claimed), "limit": cap,
                "allowed": r2(min(claimed, cap) if cap is not None else claimed),
                "room_left": r2(max(cap - claimed, 0)) if cap is not None else None}

    old_ded = [
        d("Sec 123 (old 80C)", "EPF, PPF, ELSS, life premiums, home principal", sec123, LIMITS["sec123"]),
        d("Sec 124 (old 80CCD(1B))", "Your own NPS, over and above sec 123", num("nps_self") or found["nps"], LIMITS["nps_1b"]),
        d("Sec 126 (old 80D)", "Health insurance: you and family", health_self, LIMITS["health_self"]),
        d("Sec 126 (old 80D)", "Health insurance: parents", num("health_parents"), parents_cap),
        d("Sec 22 (old 24(b))", "Home loan interest (self-occupied)", home_int, LIMITS["home_interest"]),
        d("HRA exemption", "From your Form 16 / rent paid", num("hra_exemption"), None),
        d("Sec 153 (old 80TTA)", "Savings account interest", num("savings_interest"), LIMITS["savings_interest"]),
        d("Professional tax", "Deducted by employer", num("professional_tax"), LIMITS["prof_tax"]),
        d("Employer NPS", "Up to 10% of basic (old regime)", num("employer_nps"), None),
    ]
    old_ded = [x for x in old_ded if x["claimed"] or x["code"].startswith("Sec 123")]
    new_ded = [x for x in [d("Employer NPS", "Up to 14% of basic, allowed in the new regime too", num("employer_nps"), None)]
               if x["claimed"]]

    missing = []
    if not gross:
        missing.append("Gross salary for the year (Form 16, or your payslip's gross × 12). Take-home is not enough "
                       "because tax is worked out on gross pay.")
    if not prof.get("tds_paid"):
        missing.append("TDS deducted so far (payslip or Form 26AS / AIS)")
    out = {
        "tax_year": label, "start": start.isoformat(), "end": end.isoformat(), "profile": prof,
        "found_in_kosh": found, "sec123_items": [{"label": k, "amount": r2(v)} for k, v in sec123_items],
        "capital_gains": cg, "missing": missing, "ready": bool(gross),
        "assumptions": [
            "Resident individual below 60; surcharge above ₹50 lakh income not included.",
            "Income-tax Act 2025 from 1 April 2026: section numbers are the new ones, with the old number in brackets.",
            "Slabs and capital-gains rates for 2026-27 are unchanged by Union Budget 2026.",
            "Equity LTCG: 12.5% above ₹1.25 lakh a year; equity STCG 20%; debt funds bought after 1 April 2023 at slab rate.",
        ],
    }
    if not gross and not other and not cg["rows"]:
        return out
    new = _regime("new", gross, other, cg["slab_gains"], cg["special_tax"], new_ded)
    old = _regime("old", gross, other, cg["slab_gains"], cg["special_tax"], old_ded)
    best = "new" if new["total_tax"] <= old["total_tax"] else "old"
    paid = num("tds_paid") + num("advance_tax_paid")
    chosen = new if (prof.get("regime") or best) == "new" else old
    remaining = chosen["total_tax"] - paid
    schedule = []
    if remaining >= 10000:
        for mo, day, pct in ((6, 15, 15), (9, 15, 45), (12, 15, 75), (3, 15, 100)):
            y = start.year if mo >= 4 else start.year + 1
            due = date(y, mo, day)
            schedule.append({"due_date": due.isoformat(), "cumulative_pct": pct,
                             "cumulative_amount": r2(chosen["total_tax"] * pct / 100 - paid if pct else 0),
                             "passed": due < today})
    out.update({
        "new": new, "old": old, "better": best, "saving": r2(abs(new["total_tax"] - old["total_tax"])),
        "chosen": chosen["regime"], "paid": r2(paid), "remaining": r2(remaining), "advance_tax": schedule,
    })
    return out
