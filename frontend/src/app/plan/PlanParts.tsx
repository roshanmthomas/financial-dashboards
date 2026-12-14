"use client";
/**
 * v29.25 planner pieces for the Plan page: planning inputs, retirement,
 * home loan, travel and insurance adequacy. Every figure comes from
 * /api/planner; this file only lays it out.
 */
import { useEffect, useState } from "react";
import { Modal } from "@/components/forms";
import { toast } from "@/components/Toast";
import { mutate, useApi } from "@/lib/api";
import { inr, inrCompact, pct } from "@/lib/format";

export type GoalPlan = {
  id: number;
  name: string;
  kind: string;
  priority: string;
  status: "active" | "paused" | "closed";
  asap: boolean;
  suggested_date: string | null;
  suggested_months: number | null;
  starts_in_months?: number;
  blocked_by?: string;
  paused_on: string | null;
  target_date: string | null;
  months_left: number | null;
  saved: number;
  amount_today: number | null;
  amount_min_today: number | null;
  inflation_pct: number;
  return_pct: number;
  missing: string[];
  notes: string | null;
  future_cost: number | null;
  future_cost_min: number | null;
  monthly_needed: number | null;
  monthly_needed_min: number | null;
  per_year?: number;
  yearly_cost?: number;
  loan?: { loan_pct: number; rate_pct: number; tenure_years: number; extra_costs_pct: number; extra_costs_set: boolean };
  home_high?: HomeCase;
  home_low?: HomeCase;
};
type HomeCase = { price: number; loan: number; down_payment: number; emi: number; total_interest: number; emi_share_of_take_home: number | null; monthly_needed: number | null };

export type Retirement = {
  inputs: {
    current_age: number | null; retire_age: number | null; life_expectancy: number; monthly_expense_today: number | null; expense_source: string;
    inflation_pct: number; return_before_pct: number; return_after_pct: number; sip_step_up_pct: number; monthly_epf: number | null; corpus_buckets: string[];
  };
  corpus_now: number;
  corpus_parts: { key: string; label: string; value: number }[];
  monthly_sips: number;
  monthly_contribution: number;
  missing: string[];
  years_to_retire?: number;
  years_in_retirement?: number;
  retire_year?: number;
  monthly_expense_at_retirement?: number;
  corpus_needed?: number;
  corpus_now_grows_to?: number;
  sips_grow_to?: number;
  projected_corpus?: number;
  gap?: number;
  on_track_pct?: number | null;
  extra_monthly_needed?: number | null;
  money_lasts_until_age?: number | null;
  path?: { age: number; balance: number; phase: "build" | "draw" }[];
};

export type Insurance = {
  life: { policies: { name: string; type: string; cover: number }[]; have: number; term_have: number; need: number | null; gap: number | null; income_basis: string | null; yearly_income: number | null; multiple: number; loans: number; planned_home_loan: number | null };
  health: { policies: { name: string; cover: number; notes: string | null }[]; have: number; target: number | null; gap: number | null };
  missing: string[];
};

export type Planner = {
  as_of: string;
  settings: Record<string, unknown>;
  take_home: number | null;
  take_home_source: string;
  capacity: number | null;
  goals: GoalPlan[];
  totals: { goals_monthly: number; retirement_extra: number | null; home_emi: number | null; paused: number; missing_inputs: number };
  retirement: Retirement;
  insurance: Insurance;
};

const FIELDS: { name: string; label: string; hint?: string; group: string }[] = [
  { name: "current_age", label: "Your age", group: "You" },
  { name: "retire_age", label: "Retire at age", group: "You" },
  { name: "life_expectancy", label: "Plan money to last until age", hint: "Default 85", group: "You" },
  { name: "monthly_expense_today", label: "Monthly expense today (₹)", hint: "Blank = average of your recent months", group: "You" },
  { name: "take_home", label: "Monthly take-home (₹)", hint: "Blank = usual salary from Month-end close", group: "Income" },
  { name: "gross_annual_salary", label: "Gross yearly salary (₹)", hint: "For life cover", group: "Income" },
  { name: "monthly_epf", label: "EPF going in each month (₹)", hint: "Your + employer share from the payslip", group: "Income" },
  { name: "health_cover_target", label: "Health cover you want (₹)", group: "Insurance" },
  { name: "life_cover_multiple", label: "Life cover = yearly income ×", hint: "Default 10, plus loans", group: "Insurance" },
  { name: "inflation_pct", label: "Price rise a year (%)", hint: "Default 6", group: "Assumptions" },
  { name: "return_before_pct", label: "Return before retiring (%)", hint: "Default 10", group: "Assumptions" },
  { name: "return_after_pct", label: "Return after retiring (%)", hint: "Default 7", group: "Assumptions" },
  { name: "sip_step_up_pct", label: "Raise SIPs each year by (%)", hint: "Default 0", group: "Assumptions" },
  { name: "goal_return_pct", label: "Return on money kept for goals (%)", hint: "Default 7", group: "Assumptions" },
];

export function PlannerInputs({ onClose, focus }: { onClose: () => void; focus?: string }) {
  const stored = useApi<Record<string, unknown>>("/api/settings/planner");
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!stored.data) return;
    const v: Record<string, string> = {};
    for (const f of FIELDS) if (stored.data[f.name] != null) v[f.name] = String(stored.data[f.name]);
    setVals(v);
  }, [stored.data]);
  useEffect(() => {
    if (focus) setTimeout(() => document.getElementById(`pi-${focus}`)?.focus(), 80);
  }, [focus]);
  const save = async () => {
    setBusy(true);
    setErr(null);
    const body: Record<string, unknown> = { ...(stored.data ?? {}) };
    for (const f of FIELDS) {
      const raw = (vals[f.name] ?? "").trim().replace(/,/g, "");
      body[f.name] = raw === "" ? null : Number(raw);
      if (raw !== "" && Number.isNaN(Number(raw))) {
        setErr(`${f.label} must be a number`);
        setBusy(false);
        return;
      }
    }
    try {
      await mutate("/api/settings/planner", "PUT", body);
      toast("Planning inputs saved");
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const groups = Array.from(new Set(FIELDS.map((f) => f.group)));
  return (
    <Modal title="Planning inputs" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>Save</button></>}>
      <p className="muted small" style={{ marginTop: 0 }}>Only your own figures. Leave a box blank to use the default shown under it.</p>
      {groups.map((g) => (
        <fieldset key={g} className="form-section" style={{ border: 0, padding: 0, margin: "0 0 14px" }}>
          <legend className="small muted" style={{ fontWeight: 600, marginBottom: 6 }}>{g}</legend>
          <div className="form-grid">
            {FIELDS.filter((f) => f.group === g).map((f) => (
              <div className="field" key={f.name}>
                <label htmlFor={`pi-${f.name}`}>{f.label}</label>
                <input id={`pi-${f.name}`} className="input" inputMode="decimal" value={vals[f.name] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [f.name]: e.target.value }))} />
                {f.hint && <div className="hint">{f.hint}</div>}
              </div>
            ))}
          </div>
        </fieldset>
      ))}
      {err && <div className="field-error" role="alert">{err}</div>}
    </Modal>
  );
}

/** Corpus over the years: build-up with today's SIPs, then drawdown. */
export function CorpusPath({ path, need, retireAge }: { path: NonNullable<Retirement["path"]>; need: number; retireAge: number }) {
  const W = 640, H = 200, P = { l: 56, r: 12, t: 12, b: 24 };
  const max = Math.max(need, ...path.map((p) => p.balance)) || 1;
  const x = (i: number) => P.l + (i / Math.max(path.length - 1, 1)) * (W - P.l - P.r);
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const d = path.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join(" ");
  const ri = path.findIndex((p) => p.age === retireAge);
  const ticks = path.filter((p, i) => i === 0 || p.age % 10 === 0 || i === path.length - 1);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Retirement savings by age" style={{ display: "block" }}>
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={P.l} x2={W - P.r} y1={y(max * f)} y2={y(max * f)} stroke="var(--border)" />
          <text x={P.l - 6} y={y(max * f) + 4} textAnchor="end" fontSize="10" fill="var(--muted)">{inrCompact(max * f)}</text>
        </g>
      ))}
      {ri > 0 && <rect x={x(ri)} y={P.t} width={W - P.r - x(ri)} height={H - P.t - P.b} fill="var(--gold)" opacity={0.07} />}
      <line x1={P.l} x2={x(ri > 0 ? ri : path.length - 1)} y1={y(need)} y2={y(need)} stroke="var(--gold)" strokeDasharray="5 4" />
      <text x={P.l + 4} y={y(need) - 5} fontSize="10" fill="var(--gold)">Needed at {retireAge}: {inrCompact(need)}</text>
      <path d={d} fill="none" stroke="var(--teal)" strokeWidth={2.4} className="draw-line" />
      {ri > 0 && <circle cx={x(ri)} cy={y(path[ri].balance)} r={4} fill="var(--teal)" />}
      {ticks.map((p) => {
        const i = path.indexOf(p);
        return <text key={p.age} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--muted)">{p.age}</text>;
      })}
    </svg>
  );
}

export function rangeText(lo: number | null | undefined, hi: number | null | undefined) {
  if (hi == null) return "—";
  return lo != null && lo !== hi ? `${inr(lo)} – ${inr(hi)}` : inr(hi);
}

export function shareText(v: number | null | undefined) {
  return v == null ? "" : `${pct(v, 0)} of take-home`;
}
