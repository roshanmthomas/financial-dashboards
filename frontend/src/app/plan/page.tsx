"use client";
import { calcBd, listBd } from "@/lib/breakdowns";
import { Flag, HeartPulse, Home, PiggyBank, Plane, Settings2, Sunset, Target, Plus, Pause, Play } from "lucide-react";
import { Insight } from "@/components/Insight";
import { StatTile } from "@/components/visuals";
import Link from "next/link";
import { useMemo, useState } from "react";
import { DataTable } from "@/components/DataTable";
import { useResourceEditor } from "@/components/forms";
import { toast } from "@/components/Toast";
import { Alert, ChartCard, CurrencyDisplay, EmptyState, PageHeader, ProgressIndicator, StatLine, StatusBadge, Tabs, useTab, More } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, pct } from "@/lib/format";
import type { CashflowMonth, LoanRow, Row, SipSummary } from "@/lib/types";
import { CorpusPath, PlannerInputs, rangeText, shareText, type GoalPlan, type Planner } from "./PlanParts";

const KIND_LABEL: Record<string, string> = { home: "Home", vehicle: "Bike / car", marriage: "Marriage", travel: "Travel", education: "Education", emergency: "Emergency fund", other: "Goal" };
const PRIO: Record<string, number> = { high: 0, medium: 1, low: 2 };

export default function PlanPage() {
  const pl = useApi<Planner>("/api/planner");
  const goalsRaw = useApi<Row[]>("/api/goals");
  const cf = useApi<CashflowMonth[]>("/api/analytics/cashflow?months=4");
  const sips = useApi<SipSummary>("/api/analytics/sips");
  const loans = useApi<LoanRow[]>("/api/analytics/loans");
  const gEd = useResourceEditor("goals");
  const [inputs, setInputs] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);

  const complete = (cf.data ?? []).slice(0, -1).filter((m) => m.txn_count > 0);
  const capacity = complete.length ? complete.reduce((s, m) => s + m.savings, 0) / complete.length : null;
  const emis = (loans.data ?? []).filter((l) => l.status === "active").reduce((s, l) => s + l.emi_amount, 0);

  const p = pl.data;
  const r = p?.retirement;
  const ins = p?.insurance;
  const goals = p?.goals ?? [];
  const rowOf = (id: number) => (goalsRaw.data ?? []).find((g) => g.id === id);

  /** Fund active goals in priority, then date order, from what you put away. */
  const ordered = useMemo(() => {
    const act = goals.filter((g) => g.status === "active").sort((a, b) => (PRIO[a.priority] ?? 3) - (PRIO[b.priority] ?? 3) || String(a.target_date ?? "9").localeCompare(String(b.target_date ?? "9")));
    let running = 0;
    const withStatus = act.map((g) => {
      if (g.asap && g.suggested_date) return { ...g, cumulative: running, fstatus: (g.starts_in_months ?? 0) > 0 ? "queued" : "on_track" };
      running += g.monthly_needed ?? 0;
      const reached = g.amount_today != null && g.kind !== "travel" && g.saved >= (g.future_cost ?? g.amount_today);
      const status = g.missing.length ? "needs" : reached ? "reached" : g.months_left != null && g.months_left <= 0 ? "past" : capacity == null ? "unknown" : running <= capacity ? "on_track" : "shortfall";
      return { ...g, cumulative: running, fstatus: status };
    });
    const rest = goals.filter((g) => g.status !== "active").map((g) => ({ ...g, cumulative: 0, fstatus: g.status }));
    return [...withStatus, ...rest];
  }, [goals, capacity]);
  const shown = ordered.filter((g) => showClosed || g.status !== "closed");
  const closedCount = goals.filter((g) => g.status === "closed").length;
  const homes = goals.filter((g) => g.status === "active" && g.home_high);
  const travel = goals.filter((g) => g.status === "active" && g.kind === "travel");
  const needTotal = p?.totals.goals_monthly ?? 0;
  const withRet = needTotal + (r?.extra_monthly_needed ?? 0);
  const missing = [
    ...(r?.missing ?? []).map((m) => ({ what: m, where: "Retirement" })),
    ...goals.filter((g) => g.status === "active").flatMap((g) => g.missing.map((m) => ({ what: m, where: g.name, goal: g.id }))),
    ...(ins?.missing ?? []).map((m) => ({ what: m, where: "Insurance" })),
  ];

  const act = async (g: GoalPlan, what: "pause" | "resume" | "close" | "reopen") => {
    if (what === "pause" || what === "resume") await mutate(`/api/goals/${g.id}/${what}`, "POST");
    else await mutate(`/api/goals/${g.id}`, "PATCH", { archived: what === "close" });
    toast(`${g.name} ${({ pause: "paused", resume: "resumed", close: "closed", reopen: "reopened" })[what]}`);
  };
  const inputFor = (what: string): string | undefined =>
    ({ "your age": "current_age", "retirement age": "retire_age", "monthly expense today": "monthly_expense_today", "monthly EPF contribution": "monthly_epf", "gross yearly salary": "gross_annual_salary", "health cover you want": "health_cover_target" } as Record<string, string>)[what];

  const [tab, setTab] = useTab(["retirement", "goals", "cover"] as const);

  return (
    <>
      <PageHeader
        title="Retirement & plan"
        description="Retirement, life goals and insurance, worked out from your own figures. Every assumption is yours to change."
        actions={
          <div className="flex">
            <button className="btn" onClick={() => setInputs("")}><Settings2 size={15} /> Planning inputs</button>
            <button className="btn primary" onClick={() => gEd.create({ kind: "other", priority: "medium" })}><Plus size={15} /> Add goal</button>
          </div>
        }
      />
      <Insight
        loading={pl.loading && !pl.data}
        icon={Target}
        tone={capacity != null && withRet > capacity ? "warn" : "teal"}
        eyebrow="Your plan in one line"
        headline={
          !p ? null : r?.projected_corpus != null && r.corpus_needed ? (
            <>
              To retire at <b>{r.inputs.retire_age}</b> in {r.retire_year} you need about <b>{inr(r.corpus_needed)}</b>; today&apos;s savings and SIPs reach{" "}
              <b className={r.gap! > 0 ? "neg" : "pos"}>{inr(r.projected_corpus)}</b>
              {r.gap! > 0 ? <>, so add about <b>{inr(r.extra_monthly_needed)}</b> a month</> : <>, which is enough</>}. Your goals need <b>{inr(needTotal)}</b> a month on top
              {capacity != null && <> and you have been putting away <b>{inr(capacity)}</b></>}.
            </>
          ) : (
            <>
              Your active goals need <b>{inr(needTotal)}</b> a month
              {capacity != null && <> against <b>{inr(capacity)}</b> you have been putting away</>}. Add {missing.slice(0, 3).map((m) => m.what).join(", ")} to complete the plan.
            </>
          )
        }
        facts={[
          p?.totals.paused ? { label: "Paused goals", value: String(p.totals.paused) } : false,
          missing.length > 0 && { label: "Inputs still needed", value: String(missing.length), tone: "warn" },
          p?.totals.home_emi ? { label: "Home loan EMI (estimate)", value: `${inr(p.totals.home_emi)}/mo` } : false,
          emis > 0 && { label: "EMIs already running", value: `${inr(emis)}/mo` },
        ]}
      />

      <div className="grid g-4">
        <StatTile breakdown={capacity != null ? calcBd("What you can put away", complete.map((m) => ({ label: fmtMonth(m.month), value: m.savings, op: "" as const })), { label: `Average of ${complete.length}`, value: capacity }, { formula: "Saved = invested + loan principal + kept in the bank" }) : null}
          icon={PiggyBank} tone="olive" label="What you put away" value={<CurrencyDisplay value={capacity} colored />} sub={complete.length ? `Average of the last ${complete.length} month(s)` : "Needs a full month of records"} />
        <StatTile breakdown={listBd("Goals: save each month", goals.filter((g) => g.status === "active" && (g.monthly_needed ?? 0) > 0 && !(g.starts_in_months ?? 0)).map((g) => ({ label: g.name, amount: g.monthly_needed ?? 0, note: g.kind === "travel" ? `${g.per_year} trip(s) a year` : `${g.months_left} month(s) left` })), needTotal, "Paused goals and goals still missing an amount or date are left out.")}
          icon={Flag} tone={capacity != null && needTotal > capacity ? "warn" : "teal"} label="Goals need" value={inr(needTotal)} sub="each month, active goals" />
        <StatTile icon={Sunset} tone="plum" label={`Retire at ${r?.inputs.retire_age ?? "—"}`}
          value={r?.extra_monthly_needed != null ? inr(r.extra_monthly_needed) : "—"}
          sub={r?.extra_monthly_needed != null ? (r.extra_monthly_needed > 0 ? "more a month to stay on track" : "on track with today's SIPs") : `Needs ${r?.missing.join(", ") || "inputs"}`}
          ring={r?.on_track_pct != null ? { value: Math.min(r.on_track_pct, 100), label: "Projected corpus as a share of what is needed" } : undefined} />
        <StatTile icon={Home} tone="ochre" label="Home loan EMI" value={p?.totals.home_emi ? inr(p.totals.home_emi) : "—"}
          sub={homes[0]?.home_high?.emi_share_of_take_home != null ? `${shareText(homes[0].home_high!.emi_share_of_take_home)} (estimate)` : homes.length ? "Estimate" : "No home goal"} />
      </div>

      {missing.length > 0 && (
        <div className="section">
          <Alert tone="info">
            <b>To finish your plan, add:</b>{" "}
            {missing.map((m, i) => {
              const field = inputFor(m.what);
              const raw = "goal" in m && m.goal ? rowOf(m.goal as number) : undefined;
              return (
                <span key={i}>
                  {i > 0 && " · "}
                  <button className="link-btn" onClick={() => (field ? setInputs(field) : raw ? gEd.edit(raw) : setInputs(""))}>{m.what}</button>
                  <span className="muted"> ({m.where})</span>
                </span>
              );
            })}
          </Alert>
        </div>
      )}

      <div className="section">
        <Tabs tabs={[{ value: "retirement", label: "Retirement" }, { value: "goals", label: "Goals, home & travel" }, { value: "cover", label: "Insurance cover" }]} value={tab} onChange={setTab} />
      </div>
      {tab === "retirement" && (
        <>
      <div className="section">
        <ChartCard title="Retirement" subtitle={r?.years_to_retire != null ? `${r.years_to_retire} years to go, then ${r.years_in_retirement} years of spending (to age ${r.inputs.life_expectancy})` : "Add your age and retirement age to see the plan"}
          action={<button className="btn sm" onClick={() => setInputs(r?.inputs.current_age ? "" : "current_age")}>Edit inputs</button>}>
          {r?.path && r.corpus_needed ? (
            <>
              <div className="corpus-wide"><CorpusPath path={r.path} need={r.corpus_needed} retireAge={r.inputs.retire_age!} /></div>
              <p className="muted small" style={{ margin: "6px 0 0" }}>
                {r.money_lasts_until_age ? <>With only today&apos;s SIPs the money runs out around age <b>{r.money_lasts_until_age}</b>.</> : <>With today&apos;s SIPs the money lasts to {r.inputs.life_expectancy}.</>} Estimates, at {pct(r.inputs.inflation_pct, 0)} price rise, {pct(r.inputs.return_before_pct, 0)} return before and {pct(r.inputs.return_after_pct, 0)} after retiring.
              </p>
            </>
          ) : (
            <EmptyState icon={Sunset} title="Retirement plan needs a few figures" description={`Missing: ${r?.missing.join(", ") ?? "…"}`} action={<button className="btn sm primary" onClick={() => setInputs("current_age")}>Add them</button>} compact />
          )}
        </ChartCard>
      </div>
      <More title="Retirement in numbers" hint="How the amount you need is worked out">
        <ChartCard title="Retirement in numbers" subtitle="Today's money grown to the year you retire">
          <div className="stat-list">
            <StatLine label="Monthly expense today" value={inr(r?.inputs.monthly_expense_today)} sub={r?.inputs.expense_source} />
            {r?.monthly_expense_at_retirement != null && <StatLine label={`Same life in ${r.retire_year}`} value={`${inr(r.monthly_expense_at_retirement)}/mo`} />}
            {r?.corpus_needed != null && <StatLine total label="Corpus needed" value={inr(r.corpus_needed)} />}
            <StatLine label="Retirement savings today" value={inr(r?.corpus_now)} sub={r?.corpus_parts.map((c) => c.label).join(", ") || "EPF, PPF, NPS, funds, stocks, ETFs, ULIPs"} />
            {r?.corpus_now_grows_to != null && <StatLine label="…grows to" value={inr(r.corpus_now_grows_to)} />}
            <StatLine label="Going in each month" value={inr(r?.monthly_contribution)} sub={`SIPs ${inr(r?.monthly_sips)}${r?.inputs.monthly_epf ? ` + EPF ${inr(r.inputs.monthly_epf)}` : " (EPF not set)"}`} />
            {r?.sips_grow_to != null && <StatLine label="…grows to" value={inr(r.sips_grow_to)} />}
            {r?.gap != null && <StatLine total label={r.gap > 0 ? "Gap" : "Surplus"} value={<span className={r.gap > 0 ? "neg" : "pos"}>{inr(Math.abs(r.gap))}</span>} />}
          </div>
        </ChartCard>
      </More>
      <More title="Already going out every month" hint="SIPs and EMIs you are committed to">
        <ChartCard title="Committed monthly outflows" subtitle="Fixed commitments already scheduled">
          <div className="stat-list">
            <StatLine label="SIP commitments" value={inr(sips.data?.monthly_total)} />
            <StatLine label="Loan EMIs" value={inr(emis)} />
            <StatLine total label="Total commitments" value={inr((sips.data?.monthly_total ?? 0) + emis)} />
          </div>
          {complete.length > 0 && <p className="muted small" style={{ marginBottom: 0 }}>What you put away is based on {complete.map((m) => fmtMonth(m.month)).join(", ")}.</p>}
          <p className="muted small" style={{ marginBottom: 0 }}>Goals also show on <Link href="/goals">Goals</Link>.</p>
        </ChartCard>
      </More>
        </>
      )}
      {tab === "goals" && (
        <>
      <section className="card plan-goals">
        <div className="card-head" style={{ paddingBottom: 12 }}>
          <div><h3>Life goals</h3><p>Cost grows with prices until the date; save each month is what to set aside from now. Dated goals come first; &quot;as soon as possible&quot; goals then get what is left, one after another in priority order.</p></div>
          {closedCount > 0 && <button className="btn sm ghost" onClick={() => setShowClosed((v) => !v)}>{showClosed ? "Hide" : "Show"} {closedCount} closed</button>}
        </div>
        <DataTable
          rows={shown}
          loading={pl.loading && !pl.data}
          empty={<EmptyState icon={Flag} title="No goals yet" description="Add a home, a bike, a wedding, travel or anything you are saving for." action={<button className="btn sm primary" onClick={() => gEd.create({ kind: "other" })}>Add a goal</button>} />}
          columns={[
            { key: "name", header: "Goal", render: (g) => <div><div className="cell-main">{g.name}</div><div className="cell-sub">{KIND_LABEL[g.kind] ?? "Goal"} · {g.priority} priority · {g.kind === "travel" ? `${g.per_year ?? "?"} trip(s) a year` : g.target_date ? fmtDate(g.target_date) : g.asap ? "as soon as possible" : "no date yet"}</div>
              {g.asap && g.suggested_date && <div className="cell-sub pos">Earliest: around {fmtMonth(g.suggested_date.slice(0, 7), true)}{g.starts_in_months ? ` (saving starts in ${g.starts_in_months} mo)` : ""}</div>}
              {g.asap && g.blocked_by && <div className="cell-sub neg">Can't date it yet: {g.blocked_by}</div>}</div> },
            { key: "today", header: "Cost today", align: "right", render: (g) => (g.amount_today == null ? <span className="muted">not set</span> : <>{rangeText(g.amount_min_today, g.amount_today)}{g.kind === "travel" && <div className="cell-sub">per trip</div>}</>) },
            { key: "future", header: "When due (est.)", align: "right", render: (g) => (g.kind === "travel" ? (g.yearly_cost != null ? <>{inr(g.yearly_cost)}<div className="cell-sub">a year</div></> : "—") : rangeText(g.future_cost_min, g.future_cost)) },
            { key: "progress", header: "Saved", width: 120, render: (g) => <div style={{ minWidth: 90 }}><div className="num">{inr(g.saved)}</div>{g.future_cost ? <ProgressIndicator value={(g.saved / (g.home_high?.down_payment ?? g.future_cost)) * 100} tone="gold" /> : null}</div> },
            { key: "monthly", header: "Save each month", align: "right", render: (g) => (g.monthly_needed == null ? "—" : <>{g.monthly_needed_min != null && g.monthly_needed_min !== g.monthly_needed ? `${inr(g.monthly_needed_min)} – ${inr(g.monthly_needed)}` : inr(g.monthly_needed)}{g.home_high && <div className="cell-sub">for the down payment</div>}</>) },
            {
              key: "status",
              header: "Status",
              render: (g) =>
                ({
                  needs: <StatusBadge label={`Needs ${g.missing.join(", ")}`} tone="warning" />,
                  reached: <StatusBadge label="Reached" tone="positive" />,
                  on_track: <StatusBadge label="Fundable" tone="positive" />,
                  queued: <StatusBadge label="Next in line" tone="info" />,
                  shortfall: <StatusBadge label="Shortfall" tone="negative" />,
                  past: <StatusBadge label="Date passed" tone="warning" />,
                  unknown: <StatusBadge label="Needs a month of records" tone="" />,
                  paused: <StatusBadge label={`Paused${g.paused_on ? ` since ${fmtDate(g.paused_on, true)}` : ""}`} tone="" />,
                  closed: <StatusBadge label="Closed" tone="" />,
                } as Record<string, React.ReactNode>)[g.fstatus],
            },
            {
              key: "actions",
              header: "",
              render: (g) => (
                <div className="flex" style={{ gap: 6, justifyContent: "flex-end" }}>
                  {rowOf(g.id) && <button className="btn sm ghost" onClick={() => gEd.edit(rowOf(g.id)!)}>Edit</button>}
                  {g.status === "active" && <button className="btn sm ghost" title="Keep the goal, stop counting it for now" onClick={() => act(g, "pause")}><Pause size={13} /> Pause</button>}
                  {g.status === "paused" && <button className="btn sm" onClick={() => act(g, "resume")}><Play size={13} /> Resume</button>}
                  {g.status !== "closed" ? <button className="btn sm ghost" onClick={() => act(g, "close")}>Close</button> : <button className="btn sm" onClick={() => act(g, "reopen")}>Reopen</button>}
                </div>
              ),
            },
          ]}
        />
      </section>

      {(homes.length > 0 || travel.length > 0) && (
        <div className="grid g-2 section">
          {homes.map((g) => (
            <ChartCard key={g.id} title={`${g.name}: home loan`} subtitle={`${g.target_date ? `Buying around ${fmtDate(g.target_date)}` : g.suggested_date ? `Earliest around ${fmtMonth(g.suggested_date.slice(0, 7), true)}` : "No date yet"} · ${g.loan!.loan_pct}% on a loan at ${g.loan!.rate_pct}% for ${g.loan!.tenure_years} years`}
              action={rowOf(g.id) ? <button className="btn sm" onClick={() => gEd.edit(rowOf(g.id)!)}>Change</button> : undefined}>
              <div className="stat-list">
                <StatLine label="Price when you buy (est.)" value={rangeText(g.home_low?.price, g.home_high!.price)} sub={`${pct(g.inflation_pct, 0)} a year price rise`} />
                <StatLine label="Down payment from your pocket" value={rangeText(g.home_low?.down_payment, g.home_high!.down_payment)} sub={g.loan!.extra_costs_set ? `Includes ${g.loan!.extra_costs_pct}% stamp duty & registration` : "Stamp duty & registration not added yet"} />
                <StatLine label="Home loan" value={rangeText(g.home_low?.loan, g.home_high!.loan)} />
                <StatLine total label="EMI (estimate)" value={rangeText(g.home_low?.emi, g.home_high!.emi)} sub={g.home_high!.emi_share_of_take_home != null ? `${shareText(g.home_low?.emi_share_of_take_home ?? g.home_high!.emi_share_of_take_home)}${g.home_low ? ` to ${pct(g.home_high!.emi_share_of_take_home, 0)}` : ""}${p?.take_home ? ` of ${inr(p.take_home)}` : ""}` : "Add your take-home to see the share"} />
                <StatLine label="Interest over the loan" value={rangeText(g.home_low?.total_interest, g.home_high!.total_interest)} />
                <StatLine label="Save each month for the down payment" value={g.monthly_needed == null ? "Add a date" : rangeText(g.monthly_needed_min, g.monthly_needed)} />
              </div>
              {emis > 0 && <p className="muted small" style={{ marginBottom: 0 }}>You already pay {inr(emis)} a month in EMIs; banks usually want all EMIs together under about half of take-home.</p>}
            </ChartCard>
          ))}
          {travel.length > 0 && (
            <ChartCard title="Travel each year" subtitle="Repeats every year: set aside a twelfth each month">
              <div className="stat-list">
                {travel.map((g) => (
                  <StatLine key={g.id} label={<><Plane size={13} style={{ verticalAlign: -2 }} /> {g.name}</>} value={g.yearly_cost != null ? `${inr(g.yearly_cost)}/yr` : <button className="link-btn" onClick={() => rowOf(g.id) && gEd.edit(rowOf(g.id)!)}>Add cost per trip</button>}
                    sub={`${g.per_year ?? "?"} trip(s) a year${g.amount_today ? ` × ${inr(g.amount_today)}` : ""}${g.monthly_needed != null ? ` · ${inr(g.monthly_needed)} a month` : ""}`} />
                ))}
                <StatLine total label="Travel, each month" value={inr(travel.reduce((t, g) => t + (g.monthly_needed ?? 0), 0))} />
              </div>
            </ChartCard>
          )}
        </div>
      )}

        </>
      )}
      {tab === "cover" && (
      <div className="section">
        <ChartCard title="Insurance: is the cover enough?" subtitle="Active policies only. Rules of thumb, not advice."
          action={<button className="btn sm" onClick={() => setInputs(ins?.missing.includes("gross yearly salary") ? "gross_annual_salary" : "health_cover_target")}>Edit inputs</button>}>
          <div className="grid g-2" style={{ gap: 16 }}>
            <div>
              <div className="flex" style={{ gap: 6, marginBottom: 6 }}><HeartPulse size={15} /> <b>Life cover</b></div>
              <div className="stat-list">
                <StatLine label="You have" value={inr(ins?.life.have)} sub={ins?.life.policies.map((x) => x.name).join(", ") || "No active life policy with a sum assured"} />
                {ins?.life.need != null && <StatLine label="Suggested" value={inr(ins.life.need)} sub={`${ins.life.multiple} × ${inr(ins.life.yearly_income)} (${ins.life.income_basis})${ins.life.loans ? ` + loans ${inr(ins.life.loans)}` : ""}${ins.life.planned_home_loan ? ` + planned home loan ${inr(ins.life.planned_home_loan)}` : ""}`} />}
                {ins?.life.gap != null && <StatLine total label={ins.life.gap > 0 ? "Short by" : "Covered"} value={<span className={ins.life.gap > 0 ? "neg" : "pos"}>{inr(Math.abs(ins.life.gap))}</span>} sub={ins.life.term_have === 0 ? "No term plan: term cover is the cheapest way to close this" : undefined} />}
              </div>
            </div>
            <div>
              <div className="flex" style={{ gap: 6, marginBottom: 6 }}><HeartPulse size={15} /> <b>Health cover</b></div>
              <div className="stat-list">
                <StatLine label="You have" value={inr(ins?.health.have)} sub={ins?.health.policies.map((x) => x.name).join(", ") || "No active health policy"} />
                <StatLine label="You want" value={ins?.health.target ? inr(ins.health.target) : <button className="link-btn" onClick={() => setInputs("health_cover_target")}>Set it</button>} />
                {ins?.health.gap != null && <StatLine total label={ins.health.gap > 0 ? "Short by" : "Covered"} value={<span className={ins.health.gap > 0 ? "neg" : "pos"}>{inr(Math.abs(ins.health.gap))}</span>} />}
              </div>
              <p className="muted small">Includes family floaters and super top-ups as listed on Insurance; a top-up pays only above its deductible.</p>
            </div>
          </div>
        </ChartCard>
      </div>
      )}
      {gEd.element}
      {inputs !== null && <PlannerInputs focus={inputs || undefined} onClose={() => setInputs(null)} />}
    </>
  );
}
