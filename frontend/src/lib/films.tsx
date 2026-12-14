"use client";
/**
 * v29.24 cinematic view: one "film" per dashboard. Each film reads the same
 * APIs as its page and turns them into scenes (components/cinema/Cinema.tsx).
 * A scene is only added when its data exists, so an empty account never
 * shows a made-up number. Captions are computed from the data, never typed in.
 */
import type { ComponentType } from "react";
import { CinemaPlayer, DrawnLine, DueList, GrowBars, Versus, type Scene } from "@/components/cinema/Cinema";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, inrCompact, isNum } from "@/lib/format";
import { useCountUp } from "@/lib/motion";
import type { SafeToSpend } from "@/lib/money";
import type { HistoryPoint, LoanRow, Obligation, Overview, Portfolio, Row } from "@/lib/types";
import { useGlobalMonth } from "@/lib/month";

type FilmProps = { onClose: () => void };

/** A rupee figure that rolls up slowly, like a title sequence. */
export function Rolling({ value }: { value: number }) {
  const v = useCountUp(value, 1800);
  return <>{inr(typeof v === "number" ? v : value)}</>;
}

type MonthlyExpense = { month: string; total: number; categories: { category: string; amount: number }[] };

function OverviewFilm({ onClose }: FilmProps) {
  const ov = useApi<Overview>("/api/analytics/overview");
  const hist = useApi<HistoryPoint[]>("/api/analytics/networth-history");
  const safe = useApi<SafeToSpend>("/api/money/safe-to-spend");
  const obs = useApi<Obligation[]>("/api/obligations/upcoming?days=45");
  const month = ov.data?.month;
  const exp = useApi<MonthlyExpense>(month ? `/api/money/monthly-expense?month=${month}` : null);

  const scenes: Scene[] = [];
  const k = ov.data?.kpis;
  const s = ov.data?.secondary;
  const p = ov.data?.position;
  const monthName = month ? fmtMonth(month, true) : "This month";

  if (k && isNum(k.net_worth.value)) {
    const c = k.net_worth.comparison;
    const series = [...(hist.data ?? []).map((h) => h.net_worth), k.net_worth.value];
    const since = ov.data?.previous_snapshot_date ? fmtDate(ov.data.previous_snapshot_date, true) : null;
    scenes.push({
      key: "nw",
      kicker: "Net worth",
      title: <Rolling value={k.net_worth.value} />,
      sub: c && since ? `${c.change >= 0 ? "Up" : "Down"} ${inr(Math.abs(c.change))} since ${since}` : "Everything you own, minus everything you owe",
      visual: series.length > 2 ? <DrawnLine values={series} labels={[hist.data?.[0] ? fmtMonth(hist.data[0].month, true) : "", "Today"]} /> : undefined,
      caption:
        c && since
          ? `Your net worth ${c.change >= 0 ? "grew" : "fell"} ${Math.abs(c.change_pct ?? 0).toFixed(1)}% since your ${since} snapshot.`
          : "This is what you are worth today, after every loan and card is paid off.",
      tone: "gold",
      hold: 7,
    });
  }

  if (k && isNum(k.monthly_income.value) && isNum(k.monthly_expenses.value) && (k.monthly_income.value > 0 || k.monthly_expenses.value > 0)) {
    const kept = k.monthly_income.value - k.monthly_expenses.value;
    scenes.push({
      key: "inout",
      kicker: `${monthName} so far`,
      title: <Rolling value={Math.max(kept, 0)} />,
      sub: kept >= 0 ? "kept after spending, so far this month" : `spent ${inr(-kept)} more than came in`,
      visual: (
        <Versus
          left={{ label: "Came in", text: inrCompact(k.monthly_income.value), value: k.monthly_income.value }}
          right={{ label: "Went out", text: inrCompact(k.monthly_expenses.value), value: k.monthly_expenses.value }}
        />
      ),
      caption:
        k.monthly_expenses.comparison && k.monthly_expenses.compare_label
          ? `Spending is ${k.monthly_expenses.comparison.change >= 0 ? "up" : "down"} ${inr(Math.abs(k.monthly_expenses.comparison.change))} ${k.monthly_expenses.compare_label}.`
          : `You have spent ${inr(k.monthly_expenses.value)} in ${monthName} so far.`,
      tone: "teal",
    });
  }

  const cats = (exp.data?.categories ?? []).filter((c) => c.amount > 0);
  if (exp.data && cats.length) {
    const top = cats.slice(0, 5);
    const share = exp.data.total ? Math.round((top[0].amount / exp.data.total) * 100) : null;
    scenes.push({
      key: "where",
      kicker: "Where it went",
      title: top[0].category,
      sub: `${inr(top[0].amount)} of ${inr(exp.data.total)}`,
      visual: <GrowBars rows={top.map((c, n) => ({ label: c.category, value: c.amount, text: inrCompact(c.amount), accent: n === 0 }))} />,
      caption: share !== null ? `${top[0].category} took ${share}% of everything you spent this month.` : `${top[0].category} is your biggest spend this month.`,
      tone: "rose",
    });
  }

  if (safe.data && safe.data.spendable > 0) {
    const sd = safe.data;
    scenes.push({
      key: "safe",
      kicker: `Until salary on ${fmtDate(sd.next_salary, true)}`,
      title: <Rolling value={Math.max(sd.per_day, 0)} />,
      sub: `a day is safe to spend, for ${sd.days_left} days`,
      visual: (
        <GrowBars
          rows={[
            { label: "In hand", value: sd.spendable, text: inrCompact(sd.spendable) },
            { label: "Promised", value: sd.due_total, text: inrCompact(sd.due_total) },
            { label: "Free to spend", value: Math.max(sd.safe, 0), text: inrCompact(sd.safe), accent: true },
          ]}
        />
      ),
      caption:
        sd.safe >= 0
          ? `After every bill due before payday, ${inr(sd.safe)} is truly free.`
          : `Bills due before payday are ${inr(-sd.safe)} more than you have in hand.`,
      tone: "teal",
    });
  }

  const due = (obs.data ?? []).filter((o) => o.status !== "paid").slice(0, 5);
  if (due.length) {
    const late = due.filter((o) => o.status === "overdue");
    scenes.push({
      key: "due",
      kicker: "Coming up",
      title: inr(due.reduce((a, o) => a + o.amount, 0)),
      sub: `across the next ${due.length} payments`,
      visual: (
        <DueList
          rows={due.map((o) => ({ date: fmtDate(o.due_date, true), label: o.description || o.kind, amount: inr(o.amount), late: o.status === "overdue" }))}
        />
      ),
      caption: late.length ? `${late.length} ${late.length === 1 ? "payment is" : "payments are"} overdue. Clear ${late.length === 1 ? "it" : "them"} first.` : "Nothing is overdue. Every upcoming payment is on track.",
      tone: late.length ? "rose" : "violet",
    });
  }

  if (p && p.allocation.length) {
    const top = [...p.allocation].sort((a, b) => b.value - a.value).slice(0, 6);
    scenes.push({
      key: "own",
      kicker: "What you own",
      title: <Rolling value={p.total_assets} />,
      sub: p.total_liabilities > 0 ? `and you owe ${inr(p.total_liabilities)}` : "and you owe nothing",
      visual: <GrowBars rows={top.map((a, n) => ({ label: a.label, value: a.value, text: `${Math.round(a.pct ?? 0)}%`, accent: n === 0 }))} />,
      caption: `${top[0].label} is your biggest holding at ${Math.round(top[0].pct ?? 0)}% of what you own.`,
      tone: "gold",
    });
  }

  const rate = s?.savings_rate;
  const lastRate = s?.last_month_savings_rate;
  if (isNum(rate)) {
    scenes.push({
      key: "rate",
      kicker: "Savings rate",
      title: `${Math.round(rate)}%`,
      sub: isNum(lastRate) ? `last month it was ${Math.round(lastRate)}%` : "of this month's income kept so far",
      caption: `For every ₹100 that came in, you kept about ₹${Math.round(rate)}.`,
      tone: "violet",
      hold: 5.5,
    });
  }

  const loading = ov.loading || hist.loading || safe.loading || obs.loading || (!!month && exp.loading);
  return <CinemaPlayer title={`${monthName}, in numbers`} scenes={scenes} loading={loading} onClose={onClose} />;
}


const CLASS_LABEL: Record<string, string> = { mutual_fund: "Mutual funds", stock: "Stocks", etf: "ETFs", bond: "Bonds", gold: "Gold", crypto: "Crypto", other: "Other" };
const label = (k: string) => CLASS_LABEL[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

type Budgets = { month: string; rows: { category: string; budget: number; actual: number; remaining: number; utilisation_pct: number | null }[]; totals: { budget: number; actual: number; remaining: number; utilisation_pct: number | null } };

function ExpensesFilm({ onClose }: FilmProps) {
  const [month] = useGlobalMonth();
  const exp = useApi<MonthlyExpense & { cards_total: number; bank_total: number; others_total: number; count: number }>(`/api/money/monthly-expense?month=${month}`);
  const bud = useApi<Budgets>(`/api/analytics/budgets?month=${month}`);
  const scenes: Scene[] = [];
  const e = exp.data;
  const name = fmtMonth(month, true);
  if (e && e.total > 0) {
    scenes.push({ key: "total", kicker: `Spent in ${name}`, title: <Rolling value={e.total} />, sub: `across ${e.count} entries`, caption: `This is every rupee spent in ${name}, counted on the day it was spent.`, tone: "rose" });
    const paid = [
      { label: "Cards", how: "went on cards", value: e.cards_total },
      { label: "Bank and UPI", how: "went through bank and UPI", value: e.bank_total },
      { label: "Paid by others", how: "was paid by others for you", value: e.others_total },
    ].filter((r) => r.value > 0);
    if (paid.length > 1) {
      const top = [...paid].sort((a, b) => b.value - a.value)[0];
      scenes.push({ key: "how", kicker: "How you paid", title: top.label, sub: `${inr(top.value)} of it`, visual: <GrowBars rows={paid.map((r) => ({ label: r.label, value: r.value, text: inrCompact(r.value), accent: r === top }))} />, caption: `${Math.round((top.value / e.total) * 100)}% of this month's spending ${top.how}.`, tone: "teal" });
    }
    const cats = e.categories.filter((c) => c.amount > 0).slice(0, 6);
    if (cats.length) scenes.push({ key: "cats", kicker: "Where it went", title: cats[0].category, sub: `${inr(cats[0].amount)}, the biggest share`, visual: <GrowBars rows={cats.map((c, n) => ({ label: c.category, value: c.amount, text: inrCompact(c.amount), accent: n === 0 }))} />, caption: `${cats[0].category} took ${Math.round((cats[0].amount / e.total) * 100)}% of the month.`, tone: "gold" });
  }
  const b = bud.data;
  if (b && b.rows.length && b.totals.budget > 0) {
    const over = b.rows.filter((r) => r.remaining < 0);
    scenes.push({ key: "budget", kicker: "Against your budgets", title: `${Math.round(b.totals.utilisation_pct ?? 0)}%`, sub: `of ${inr(b.totals.budget)} used`, visual: <GrowBars rows={[...b.rows].sort((x, y) => (y.utilisation_pct ?? 0) - (x.utilisation_pct ?? 0)).slice(0, 6).map((r) => ({ label: r.category, value: Math.min(r.utilisation_pct ?? 0, 150), text: `${Math.round(r.utilisation_pct ?? 0)}%`, accent: r.remaining < 0 }))} />, caption: over.length ? `${over.map((r) => r.category).join(" and ")} ${over.length === 1 ? "has" : "have"} gone over budget.` : `Every budget is within its limit, with ${inr(b.totals.remaining)} left.`, tone: over.length ? "rose" : "teal" });
  }
  return <CinemaPlayer title={`Spending in ${name}`} scenes={scenes} loading={exp.loading || bud.loading} onClose={onClose} />;
}

type CreditGroup = { bank: string; shared_limit: number; outstanding: number; available: number; utilisation_pct: number | null; cards: { name: string; last4?: string | null; outstanding: number; current_due?: { amount: number; due_date: string } | null }[] };

function CardsFilm({ onClose }: FilmProps) {
  const cr = useApi<{ groups: CreditGroup[] }>("/api/analytics/credit");
  const scenes: Scene[] = [];
  const g = cr.data?.groups ?? [];
  if (g.length) {
    const out = g.reduce((a, x) => a + x.outstanding, 0);
    const lim = g.reduce((a, x) => a + x.shared_limit, 0);
    scenes.push({ key: "out", kicker: "On your cards today", title: <Rolling value={out} />, sub: lim ? `${Math.round((out / lim) * 100)}% of ${inr(lim)} in limits` : undefined, caption: "Shared limits are counted once per bank, so this is your real headroom.", tone: "violet" });
    scenes.push({ key: "banks", kicker: "Used, bank by bank", title: `${Math.round(Math.max(...g.map((x) => x.utilisation_pct ?? 0)))}%`, sub: "highest utilisation", visual: <GrowBars rows={g.map((x) => ({ label: x.bank, value: x.utilisation_pct ?? 0, text: `${Math.round(x.utilisation_pct ?? 0)}%`, accent: (x.utilisation_pct ?? 0) > 30 }))} />, caption: g.some((x) => (x.utilisation_pct ?? 0) > 30) ? "Above 30% can weigh on your credit score. Paying early brings it down." : "Every bank is under 30% used, which is healthy.", tone: "gold" });
    const dues = g.flatMap((x) => x.cards).filter((c) => c.current_due && c.current_due.amount > 0).sort((a, b) => (a.current_due!.due_date < b.current_due!.due_date ? -1 : 1));
    if (dues.length) scenes.push({ key: "due", kicker: "Bills to pay", title: inr(dues.reduce((a, c) => a + c.current_due!.amount, 0)), sub: `across ${dues.length} ${dues.length === 1 ? "card" : "cards"}`, visual: <DueList rows={dues.map((c) => ({ date: fmtDate(c.current_due!.due_date, true), label: c.last4 ? `${c.name} ·${c.last4}` : c.name, amount: inr(c.current_due!.amount) }))} />, caption: `Next up: ${dues[0].name} on ${fmtDate(dues[0].current_due!.due_date, true)}.`, tone: "rose" });
  }
  return <CinemaPlayer title="Your cards" scenes={scenes} loading={cr.loading} onClose={onClose} />;
}

function InvestmentsFilm({ onClose }: FilmProps) {
  const pf = useApi<Portfolio>("/api/analytics/portfolio");
  const sips = useApi<{ sips: { name: string; monthly_equivalent: number; status: string }[]; monthly_total: number; count: number }>("/api/analytics/sips");
  const scenes: Scene[] = [];
  const t = pf.data?.totals;
  if (t && t.current_value > 0) {
    scenes.push({ key: "value", kicker: "Your portfolio", title: <Rolling value={t.current_value} />, sub: `${t.gain >= 0 ? "up" : "down"} ${inr(Math.abs(t.gain))} on ${inr(t.invested)} invested`, caption: `Overall return so far: ${(t.return_pct ?? 0).toFixed(1)}%.`, tone: t.gain >= 0 ? "teal" : "rose" });
    const cls = pf.data!.by_class.filter((c) => c.current_value > 0);
    if (cls.length) {
      const best = [...cls].sort((a, b) => (b.return_pct ?? 0) - (a.return_pct ?? 0))[0];
      scenes.push({ key: "class", kicker: "What it's made of", title: label(cls[0].asset_class), sub: `${inr(cls[0].current_value)}, your biggest block`, visual: <GrowBars rows={cls.map((c, n) => ({ label: label(c.asset_class), value: c.current_value, text: `${(c.return_pct ?? 0).toFixed(1)}%`, accent: n === 0 }))} />, caption: `${label(best.asset_class)} has done best, at ${(best.return_pct ?? 0).toFixed(1)}% return.`, tone: "gold" });
    }
    const hs = [...(pf.data!.holdings ?? [])].filter((h) => h.return_pct != null).sort((a, b) => (b.return_pct ?? 0) - (a.return_pct ?? 0));
    if (hs.length > 1) scenes.push({ key: "stars", kicker: "Best and worst", title: `${(hs[0].return_pct ?? 0).toFixed(1)}%`, sub: hs[0].name, visual: <GrowBars rows={hs.slice(0, 5).map((h, n) => ({ label: h.name, value: Math.max(h.current_value ?? 0, 0), text: `${(h.return_pct ?? 0) >= 0 ? "+" : ""}${(h.return_pct ?? 0).toFixed(1)}%`, accent: n === 0 }))} />, caption: `${hs[hs.length - 1].name} is the weakest, at ${(hs[hs.length - 1].return_pct ?? 0).toFixed(1)}%.`, tone: "violet" });
  }
  if (sips.data && sips.data.count > 0) {
    const act = sips.data.sips.filter((x) => x.status === "active");
    scenes.push({ key: "sips", kicker: "Every month, on autopilot", title: <Rolling value={sips.data.monthly_total} />, sub: `through ${act.length} SIPs`, visual: <GrowBars rows={act.slice(0, 5).map((x, n) => ({ label: x.name, value: x.monthly_equivalent, text: inrCompact(x.monthly_equivalent), accent: n === 0 }))} />, caption: `That is ${inr(sips.data.monthly_total * 12)} invested a year without lifting a finger.`, tone: "teal" });
  }
  return <CinemaPlayer title="Your investments" scenes={scenes} loading={pf.loading || sips.loading} onClose={onClose} />;
}

function LoansFilm({ onClose }: FilmProps) {
  const ln = useApi<LoanRow[]>("/api/analytics/loans");
  const scenes: Scene[] = [];
  const act = (ln.data ?? []).filter((l) => l.status === "active");
  if (act.length) {
    const outst = act.reduce((a, l) => a + Number(l.outstanding_principal ?? 0), 0);
    const emi = act.reduce((a, l) => a + Number(l.emi_amount ?? 0), 0);
    scenes.push({ key: "owe", kicker: "Left to repay", title: <Rolling value={outst} />, sub: `${inr(emi)} a month in EMIs`, caption: `${act.length} active ${act.length === 1 ? "loan" : "loans"}. Each EMI moves you closer to zero.`, tone: "rose" });
    scenes.push({ key: "progress", kicker: "How far you've come", title: `${Math.round(Math.max(...act.map((l) => Number(l.progress_pct ?? 0))))}%`, sub: "repaid on your most advanced loan", visual: <GrowBars rows={act.map((l) => ({ label: String(l.name), value: Number(l.progress_pct ?? 0), text: `${Math.round(Number(l.progress_pct ?? 0))}%`, accent: false }))} />, caption: "Bars show how much of each loan's principal is already paid back.", tone: "teal" });
    const ends = act.filter((l) => l.end_date).sort((a, b) => String(a.end_date).localeCompare(String(b.end_date)));
    if (ends.length) scenes.push({ key: "free", kicker: "Debt-free dates", title: fmtMonth(String(ends[ends.length - 1].end_date).slice(0, 7), true), sub: "when the last EMI ends", visual: <DueList rows={ends.map((l) => ({ date: fmtMonth(String(l.end_date).slice(0, 7)), label: String(l.name), amount: inr(Number(l.emi_amount ?? 0)) }))} />, caption: `${ends[0].name} is the first to finish, in ${fmtMonth(String(ends[0].end_date).slice(0, 7), true)}.`, tone: "gold" });
  }
  return <CinemaPlayer title="Your loans" scenes={scenes} loading={ln.loading} onClose={onClose} />;
}

type Person = { name: string; receivable: number; payable: number; archived: boolean };

function PeopleFilm({ onClose }: FilmProps) {
  const pp = useApi<Person[]>("/api/analytics/people");
  const scenes: Scene[] = [];
  const list = (pp.data ?? []).filter((p) => !p.archived);
  const rec = list.filter((p) => p.receivable > 0).sort((a, b) => b.receivable - a.receivable);
  const pay = list.filter((p) => p.payable > 0).sort((a, b) => b.payable - a.payable);
  if (rec.length) scenes.push({ key: "rec", kicker: "Owed to you", title: <Rolling value={rec.reduce((a, p) => a + p.receivable, 0)} />, sub: `by ${rec.length} ${rec.length === 1 ? "person" : "people"}`, visual: <GrowBars rows={rec.slice(0, 5).map((p, n) => ({ label: p.name, value: p.receivable, text: inrCompact(p.receivable), accent: n === 0 }))} />, caption: `${rec[0].name} owes the most.`, tone: "teal" });
  if (pay.length) scenes.push({ key: "pay", kicker: "You owe", title: <Rolling value={pay.reduce((a, p) => a + p.payable, 0)} />, sub: `to ${pay.length} ${pay.length === 1 ? "person" : "people"}`, visual: <GrowBars rows={pay.slice(0, 5).map((p, n) => ({ label: p.name, value: p.payable, text: inrCompact(p.payable), accent: n === 0 }))} />, caption: "Settling these keeps every relationship clean.", tone: "rose" });
  return <CinemaPlayer title="You and your people" scenes={scenes} loading={pp.loading} onClose={onClose} />;
}

const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, half_yearly: 2, annual: 1, single: 0 };
const LIFE = ["term", "lic", "endowment", "ulip"];

function InsuranceFilm({ onClose }: FilmProps) {
  const pol = useApi<Row[]>("/api/insurance-policies");
  const scenes: Scene[] = [];
  const list = pol.data ?? [];
  const active = list.filter((p) => p.status === "active");
  if (list.length) {
    const life = active.filter((p) => LIFE.includes(String(p.policy_type))).reduce((a, p) => a + Number(p.sum_assured ?? 0), 0);
    const health = active.filter((p) => p.policy_type === "health").reduce((a, p) => a + Number(p.sum_assured ?? 0), 0);
    const annual = active.reduce((a, p) => a + Number(p.premium_amount ?? 0) * (PER_YEAR[String(p.premium_frequency)] ?? 1), 0);
    const ulip = list.filter((p) => p.policy_type === "ulip" && ["active", "lapsed", "paid_up"].includes(String(p.status))).reduce((a, p) => a + Number(p.ulip_fund_value ?? 0), 0);
    if (life > 0) scenes.push({ key: "life", kicker: "Life cover", title: <Rolling value={life} />, sub: `from ${active.filter((p) => LIFE.includes(String(p.policy_type))).length} active policies`, caption: "Cover protects your family. It is never counted as an asset.", tone: "teal" });
    if (health > 0) scenes.push({ key: "health", kicker: "Health cover", title: <Rolling value={health} />, sub: "for hospital bills", caption: "The most your health policies pay for hospital bills in a policy year.", tone: "violet" });
    if (annual > 0) scenes.push({ key: "prem", kicker: "What it costs", title: <Rolling value={annual} />, sub: `a year, about ${inr(annual / 12)} a month`, caption: "Premiums of active policies only.", tone: "gold" });
    if (ulip > 0) scenes.push({ key: "ulip", kicker: "ULIP fund value", title: <Rolling value={ulip} />, sub: "counts in your net worth", caption: "Only the fund value of a ULIP is your money today, not its cover.", tone: "gold" });
    const lapsed = list.filter((p) => p.status === "lapsed");
    if (lapsed.length) scenes.push({ key: "lapsed", kicker: "Needs attention", title: `${lapsed.length} lapsed`, sub: lapsed.map((p) => String(p.name)).join(", "), caption: "A lapsed policy has no cover. Revive or surrender it on purpose.", tone: "rose", hold: 5.5 });
  }
  return <CinemaPlayer title="Your protection" scenes={scenes} loading={pol.loading} onClose={onClose} />;
}

/** Pages that have a film. Add a page here to give it a "Watch" button. */
export const FILMS: Record<string, ComponentType<FilmProps>> = {
  "/": OverviewFilm,
  "/expenses": ExpensesFilm,
  "/budgets": ExpensesFilm,
  "/credit-cards": CardsFilm,
  "/investments": InvestmentsFilm,
  "/loans": LoansFilm,
  "/people": PeopleFilm,
  "/insurance": InsuranceFilm,
};
