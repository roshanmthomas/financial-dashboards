"use client";
import { calcBd } from "@/lib/breakdowns";
import { useEffect, useState } from "react";
import { CalendarClock, Landmark, Plus, ReceiptIndianRupee, Scale, TrendingUp } from "lucide-react";
import { Insight } from "@/components/Insight";
import { Meter, StatTile } from "@/components/visuals";
import { Alert, ChartCard, EmptyState, LoadingState, PageHeader, Segmented, StatusBadge, More } from "@/components/ui";
import { useResourceEditor } from "@/components/forms";
import { toast } from "@/components/Toast";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import type { Row } from "@/lib/types";

type Ded = { code: string; label: string; claimed: number; limit: number | null; allowed: number; room_left: number | null };
type Regime = { regime: "new" | "old"; standard_deduction: number; deductions: Ded[]; deductions_total: number; taxable_income: number; slab_tax: number; rebate: number; capital_gains_tax: number; cess: number; total_tax: number };
type TaxData = {
  tax_year: string; start: string; end: string; profile: Record<string, number | string | boolean | null>;
  found_in_kosh: Record<string, number>; sec123_items: { label: string; amount: number }[];
  capital_gains: { rows: { id: number; name: string; asset_type: string; buy_date: string; sell_date: string; held_days: number; gain: number; long_term: boolean; treatment: string }[]; stcg_equity: number; ltcg_equity: number; ltcg_exempt_used: number; ltcg_exempt_left: number; ltcg_other: number; slab_gains: number; special_tax: number };
  missing: string[]; ready: boolean; assumptions: string[];
  new?: Regime; old?: Regime; better?: "new" | "old"; saving?: number; chosen?: "new" | "old"; paid?: number; remaining?: number;
  advance_tax?: { due_date: string; cumulative_pct: number; cumulative_amount: number; passed: boolean }[];
};

const FIELDS: { key: string; label: string; hint?: string; group: "income" | "deductions" | "paid" }[] = [
  { key: "gross_salary", label: "Gross salary for the year", hint: "Form 16 Part B, or gross on payslip × 12. Not take-home.", group: "income" },
  { key: "other_income", label: "Other income", hint: "FD interest, rent, freelance", group: "income" },
  { key: "savings_interest", label: "Savings account interest", group: "income" },
  { key: "hra_exemption", label: "HRA exemption", hint: "From Form 16 (old regime only)", group: "deductions" },
  { key: "home_loan_interest", label: "Home loan interest", hint: "If not tracked on Loans", group: "deductions" },
  { key: "other_sec123", label: "Other sec 123 (80C) items", hint: "Tuition fees, NSC, SSY, 5-yr FD", group: "deductions" },
  { key: "nps_self", label: "Your own NPS", hint: "Extra ₹50,000 (old 80CCD(1B))", group: "deductions" },
  { key: "employer_nps", label: "Employer NPS", hint: "Allowed in both regimes", group: "deductions" },
  { key: "health_self_extra", label: "Health premium not in Kosh", hint: "Self/family, incl. preventive check-up", group: "deductions" },
  { key: "health_parents", label: "Parents' health premium", group: "deductions" },
  { key: "professional_tax", label: "Professional tax", group: "deductions" },
  { key: "tds_paid", label: "TDS deducted so far", hint: "Payslips or Form 26AS / AIS", group: "paid" },
  { key: "advance_tax_paid", label: "Advance / self-assessment tax paid", group: "paid" },
];

const regimeBd = (r?: Regime) =>
  r
    ? calcBd(`Tax, ${r.regime} regime`, [
        { label: "Standard deduction", value: r.standard_deduction, op: "" as const, tone: "muted" as const },
        ...r.deductions.filter((d) => d.allowed > 0).map((d) => ({ label: d.code, value: d.allowed, op: "" as const, tone: "muted" as const })),
        { label: "Taxable income", value: r.taxable_income, op: "" as const },
        { label: "Slab tax", value: r.slab_tax, op: "+" as const },
        { label: "Rebate", value: r.rebate, op: "−" as const },
        { label: "Capital gains tax", value: r.capital_gains_tax, op: "+" as const },
        { label: "Health & education cess 4%", value: r.cess, op: "+" as const },
      ], { label: "Total tax", value: r.total_tax }, { noBars: true, foot: "Grey lines are taken off income before the slabs." })
    : null;

export default function TaxPage() {
  const { data, loading, error } = useApi<TaxData>("/api/tax");
  const gains = useResourceEditor("capital-gains", (r) => String(r.name));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (data && !data.ready) setEditing(true);
  }, [data]);
  const chosen = data?.chosen && data[data.chosen];
  return (
    <>
      <PageHeader
        title="Tax"
        description={data ? `Tax year ${data.tax_year} (${fmtDate(data.start, true)} to ${fmtDate(data.end, true)}) under the Income-tax Act, 2025. An estimate to plan with, not a filing.` : "Your income tax for the year, both regimes side by side."}
        actions={<button className="btn sm" onClick={() => setEditing((e) => !e)}>{editing ? "Hide tax details" : "Edit tax details"}</button>}
      />
      {error && <Alert tone="error">{error}</Alert>}
      {loading && !data ? (
        <LoadingState height={300} />
      ) : data ? (
        <>
          {data.new && data.old && chosen ? (
            <Insight
              icon={Scale}
              eyebrow={`Tax year ${data.tax_year}`}
              headline={
                <>
                  The <b>{data.better} regime</b> costs less: <b>{inr(data[data.better!]!.total_tax)}</b> against {inr(data[data.better === "new" ? "old" : "new"]!.total_tax)}, a saving of <b className="pos">{inr(data.saving)}</b>.
                  {data.remaining! > 0 ? <> After TDS and tax paid, about <b className="neg">{inr(data.remaining)}</b> is still due.</> : <> TDS so far already covers it{data.remaining! < 0 ? <>, with about <b className="pos">{inr(-data.remaining!)}</b> to come back as a refund</> : null}.</>}
                </>
              }
              facts={[
                { label: "Taxable income", value: inr(chosen.taxable_income) },
                { label: "Sec 123 (80C) room left", value: inr(data.old.deductions.find((d) => d.code.startsWith("Sec 123"))?.room_left ?? 0) },
                data.capital_gains.rows.length > 0 && { label: "Tax on capital gains", value: inr(data.capital_gains.special_tax) },
              ]}
            />
          ) : (
            <Insight icon={ReceiptIndianRupee} eyebrow={`Tax year ${data.tax_year}`} tone="warn" headline={<>Add your gross salary below to compare the new and old regimes. Kosh already found {inr(Object.entries(data.found_in_kosh).filter(([k]) => k !== "salary_recorded").reduce((s, [, v]) => s + v, 0))} of deductible payments in your records.</>} />
          )}

          {editing && <Profile data={data} onSaved={() => setEditing(false)} />}

          {data.new && data.old && (
            <>
              <div className="grid g-4 section">
                <StatTile breakdown={regimeBd(data[data.better!])} icon={Scale} tone="teal" label={`Tax, ${data.better} regime`} value={inr(data[data.better!]!.total_tax)} sub="Cheaper of the two" badge={<StatusBadge label="Lower" tone="positive" />} />
                <StatTile breakdown={regimeBd(data[data.better === "new" ? "old" : "new"])} icon={Scale} tone="slate" label={`Tax, ${data.better === "new" ? "old" : "new"} regime`} value={inr(data[data.better === "new" ? "old" : "new"]!.total_tax)} sub={`${inr(data.saving)} more`} />
                <StatTile breakdown={calcBd("Paid so far", [{ label: "TDS deducted", value: Number(data.profile.tds_paid ?? 0), op: "+" }, { label: "Advance / self-assessment", value: Number(data.profile.advance_tax_paid ?? 0), op: "+" }], { label: "Paid", value: data.paid ?? 0 })} icon={Landmark} tone="olive" label="Paid so far" value={inr(data.paid)} sub="TDS + advance tax" meter={{ value: chosen && chosen.total_tax ? Math.min(100, (100 * (data.paid ?? 0)) / chosen.total_tax) : 0, label: "Share of tax paid" }} />
                <StatTile breakdown={chosen ? calcBd(data.remaining! >= 0 ? "Still to pay" : "Likely refund", [{ label: `Tax, ${data.chosen} regime`, value: chosen.total_tax, op: "" }, { label: "Paid so far", value: data.paid ?? 0, op: "−" }], { label: data.remaining! >= 0 ? "Still to pay" : "Refund", value: Math.abs(data.remaining ?? 0) }) : null} icon={CalendarClock} tone={data.remaining! > 0 ? "neg" : "teal"} label={data.remaining! >= 0 ? "Still to pay" : "Likely refund"} value={inr(Math.abs(data.remaining ?? 0))} sub={`on the ${data.chosen} regime`} />
              </div>
            </>
          )}

          {data.advance_tax && data.advance_tax.length > 0 && (
            <div className="section">
              <ChartCard title="Advance tax dates" subtitle="Due when tax after TDS is ₹10,000 or more. Amounts are cumulative, less what's already paid.">
                <div className="grid g-4">
                  {data.advance_tax.map((a) => (
                    <div key={a.due_date} className={`card card-pad ${a.passed ? "muted" : ""}`}>
                      <div className="eyebrow">{fmtDate(a.due_date)}</div>
                      <div className="serif" style={{ fontSize: 20 }}>{inr(Math.max(a.cumulative_amount, 0))}</div>
                      <div className="small muted">{a.cumulative_pct}% of the year&apos;s tax{a.passed ? " · date passed" : ""}</div>
                    </div>
                  ))}
                </div>
              </ChartCard>
            </div>
          )}

          <div className="grid g-2 section">
            <ChartCard title="Deductions you've used (old regime)" subtitle="Found in Kosh from EPF, PPF, ELSS, insurance premiums and home-loan payments, plus what you typed in. The new regime allows almost none of these.">
              <div className="ded-list">
                {(data.old?.deductions ?? []).map((d, i) => (
                  <div key={i} className="ded-row">
                    <div className="flex between">
                      <span><b>{d.code}</b> <span className="muted small">{d.label}</span></span>
                      <span className="num">{inr(d.claimed)}{d.limit ? <span className="muted"> / {inr(d.limit)}</span> : null}</span>
                    </div>
                    {d.limit ? <Meter value={Math.min(100, (100 * d.claimed) / d.limit)} tone={d.claimed >= d.limit ? "teal" : "ochre"} label={`${d.code} used`} /> : null}
                    {d.room_left ? <div className="small muted">{inr(d.room_left)} of room left</div> : null}
                  </div>
                ))}
                {!data.old && (
                  <ul className="small">
                    {data.sec123_items.map((s) => <li key={s.label}>{s.label}: <b>{inr(s.amount)}</b></li>)}
                  </ul>
                )}
              </div>
            </ChartCard>
            <ChartCard
              title="Capital gains"
              subtitle="Record each sale of shares, mutual funds or gold. Equity held over 12 months: 12.5% above ₹1.25 lakh a year. Under 12 months: 20%."
              action={<button className="btn sm" onClick={() => gains.create()}><Plus size={14} /> Add a sale</button>}
            >
              {data.capital_gains.rows.length === 0 ? (
                <EmptyState compact icon={TrendingUp} title="No sales recorded this tax year" description={`You can book up to ${inr(125000)} of long-term equity gains this year tax-free (“tax-gain harvesting”).`} />
              ) : (
                <>
                  <div className="flex wrap" style={{ gap: 14, marginBottom: 8 }}>
                    <span className="small">Long-term equity <b className="num">{inr(data.capital_gains.ltcg_equity)}</b></span>
                    <span className="small">Short-term equity <b className="num">{inr(data.capital_gains.stcg_equity)}</b></span>
                    <span className="small">Tax-free limit left <b className="num pos">{inr(data.capital_gains.ltcg_exempt_left)}</b></span>
                  </div>
                  <CapitalGainsTable rows={data.capital_gains.rows} />
                </>
              )}
              {gains.element}
            </ChartCard>
          </div>

          {data.missing.length > 0 && (
            <div className="section"><Alert tone="warning">Still needed: {data.missing.join(" · ")}</Alert></div>
          )}
          {data.new && data.old && (
            <More title="How the tax is worked out" hint="Both regimes, line by line">
              <div className="grid g-2 section">
                {(["new", "old"] as const).map((k) => <RegimeCard key={k} r={data[k]!} best={data.better === k} />)}
              </div>
            </More>
          )}
          <More title="What this estimate assumes" hint="Rules and rates used">
            <p className="small" style={{ margin: 0 }}>{data.assumptions.join(" ")}</p>
          </More>
        </>
      ) : null}
    </>
  );
}

function RegimeCard({ r, best }: { r: Regime; best: boolean }) {
  const rows: [string, number, string?][] = [
    ["Standard deduction", -r.standard_deduction],
    ["Other deductions", -r.deductions_total],
    ["Taxable income", r.taxable_income, "total"],
    ["Tax on slabs", r.slab_tax],
    ["Rebate (sec 156, old 87A)", -r.rebate],
    ["Tax on capital gains", r.capital_gains_tax],
    ["Health & education cess 4%", r.cess],
    ["Total tax", r.total_tax, "total"],
  ];
  return (
    <ChartCard title={r.regime === "new" ? "New regime (default)" : "Old regime"} subtitle={r.regime === "new" ? "Lower slabs, ₹75,000 standard deduction, no tax up to ₹12 lakh taxable" : "Higher slabs, ₹50,000 standard deduction, most deductions allowed"} action={best ? <StatusBadge label="Better for you" tone="positive" /> : undefined}>
      <div className="stat-lines">
        {rows.map(([label, v, cls]) => (
          <div key={label} className={`flex between ${cls === "total" ? "total" : ""}`} style={{ padding: "5px 0", borderTop: cls === "total" ? "1px solid var(--border)" : undefined, fontWeight: cls === "total" ? 700 : 400 }}>
            <span>{label}</span>
            <span className="num">{v < 0 ? `− ${inr(-v)}` : inr(v)}</span>
          </div>
        ))}
      </div>
    </ChartCard>
  );
}

function CapitalGainsTable({ rows }: { rows: TaxData["capital_gains"]["rows"] }) {
  const all = useApi<Row[]>("/api/capital-gains").data ?? [];
  const ed = useResourceEditor("capital-gains", (r) => String(r.name));
  return (
    <div className="table-wrap">
      <table className="table">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} onClick={() => { const row = all.find((x) => x.id === r.id); if (row) ed.edit(row); }} style={{ cursor: "pointer" }}>
              <td><div className="cell-main">{r.name}</div><div className="cell-sub">{fmtDate(r.buy_date, true)} → {fmtDate(r.sell_date, true)} · {Math.round(r.held_days / 30)} months</div></td>
              <td><StatusBadge label={r.treatment} tone={r.long_term ? "info" : "warning"} /></td>
              <td className={`num ${r.gain < 0 ? "neg" : "pos"}`}>{inr(r.gain)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {ed.element}
    </div>
  );
}

function Profile({ data, onSaved }: { data: TaxData; onSaved: () => void }) {
  const [v, setV] = useState<Record<string, string>>({});
  const [regime, setRegime] = useState<string>(String(data.profile.regime ?? ""));
  const [senior, setSenior] = useState(Boolean(data.profile.parents_senior));
  useEffect(() => {
    const init: Record<string, string> = {};
    FIELDS.forEach((f) => (init[f.key] = data.profile[f.key] != null ? String(data.profile[f.key]) : ""));
    setV(init);
  }, [data.profile]);
  const save = async () => {
    const body: Record<string, unknown> = { parents_senior: senior, regime: regime || null };
    for (const f of FIELDS) body[f.key] = v[f.key] ? Number(v[f.key]) : null;
    try {
      await mutate("/api/settings/tax_profile", "PUT", body);
      toast("Tax details saved");
      onSaved();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const group = (g: "income" | "deductions" | "paid", title: string) => (
    <div>
      <div className="eyebrow" style={{ margin: "6px 0" }}>{title}</div>
      <div className="form-grid">
        {FIELDS.filter((f) => f.group === g).map((f) => (
          <div className="field" key={f.key}>
            <label htmlFor={`tx-${f.key}`}>{f.label} (₹)</label>
            <input id={`tx-${f.key}`} className="input" type="number" inputMode="decimal" min={0} value={v[f.key] ?? ""} onChange={(e) => setV((o) => ({ ...o, [f.key]: e.target.value }))} />
            {f.hint && <div className="hint">{f.hint}</div>}
          </div>
        ))}
      </div>
    </div>
  );
  return (
    <div className="section">
      <ChartCard title="Your tax details" subtitle="Only you can type these; they stay on your laptop. Everything else (EPF, PPF, premiums, home loan) is read from Kosh.">
        {group("income", "Income")}
        {group("deductions", "Deductions not tracked in Kosh")}
        {group("paid", "Tax already paid")}
        <div className="flex wrap" style={{ gap: 14, marginTop: 10, alignItems: "center" }}>
          <Segmented options={[{ value: "", label: "Pick the cheaper" }, { value: "new", label: "New regime" }, { value: "old", label: "Old regime" }]} value={regime} onChange={(x) => setRegime(String(x))} />
          <label className="check"><input type="checkbox" checked={senior} onChange={(e) => setSenior(e.target.checked)} /> Parents are 60 or older</label>
          <button className="btn primary sm" onClick={save}>Save</button>
        </div>
      </ChartCard>
    </div>
  );
}
