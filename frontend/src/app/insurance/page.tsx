"use client";
import { CalendarClock, HeartPulse, Landmark, Plus, ShieldCheck, ShieldAlert, Umbrella, Wallet } from "lucide-react";
import { useMemo } from "react";
import { SERIES, StackedBarChart } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { useNameMap } from "@/components/domain";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { Alert, ChartCard, EmptyState, PageHeader } from "@/components/ui";
import { Agenda, RankBars, SegmentBar, StatTile, ViewToggle, useViewMode } from "@/components/visuals";
import { useApi } from "@/lib/api";
import { fmtDate, inr, monthKey, parseISO, pct, shiftMonth } from "@/lib/format";
import { POLICY_STATUSES, POLICY_TYPES } from "@/lib/resources";
import type { Row } from "@/lib/types";

const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, half_yearly: 2, annual: 1, single: 0 };
/** One colour per policy type everywhere on this page. */
const TYPE_COLOR: Record<string, string> = { term: SERIES[0], health: SERIES[6], ulip: SERIES[3], lic: SERIES[1], endowment: SERIES[7], vehicle: SERIES[2], personal_accident: SERIES[4], other: SERIES[5] };
const colorOfLabel = (l: string) => TYPE_COLOR[POLICY_TYPES.find((t) => t.label === l)?.value ?? "other"] ?? SERIES[5];
const typeLabel = (t: string) => POLICY_TYPES.find((p) => p.value === t)?.label ?? t;
// A lapsed or paid-up ULIP still holds a fund value that belongs to you; matured/surrendered ones have paid out.
const ULIP_HELD = ["active", "lapsed", "paid_up"];
const STATUS_ORDER: Record<string, number> = { active: 0, lapsed: 1, paid_up: 2, matured: 3, surrendered: 4 };
const LIFE = ["term", "lic", "endowment", "ulip"];
const TYPE_TONE: Record<string, string> = { term: "teal", health: "plum", ulip: "olive", lic: "ochre", endowment: "ochre", vehicle: "slate", personal_accident: "slate", other: "ink" };
const TYPE_ICON: Record<string, typeof ShieldCheck> = { term: Umbrella, health: HeartPulse, ulip: Wallet, lic: Landmark, endowment: Landmark };

function PolicyStatus({ status }: { status: string }) {
  if (status === "active") return <span className="badge positive" style={{ whiteSpace: "nowrap" }}>Active</span>;
  const label = POLICY_STATUSES.find((s) => s.value === status)?.label ?? status;
  const tone = status === "lapsed" ? "negative" : status === "paid_up" ? "warning" : "";
  return <span className={`badge ${tone}`} title={label} style={{ whiteSpace: "nowrap" }}>{label.split(" (")[0]}</span>;
}

export default function InsurancePage() {
  const policies = useApi<Row[]>("/api/insurance-policies");
  const premiums = useApi<Row[]>("/api/premium-payments");
  const names = useNameMap("/api/insurance-policies");
  const ed = useResourceEditor("insurance-policies");
  const pEd = useResourceEditor("premium-payments", (p) => `Premium of ${inr(Number(p.amount))}`);
  const [view, setView] = useViewMode("insurance");
  const list = useMemo(() => policies.data ?? [], [policies.data]);
  const active = useMemo(() => list.filter((p) => p.status === "active"), [list]);
  const inactive = list.filter((p) => p.status === "lapsed" || p.status === "paid_up");
  const ended = list.length - active.length - inactive.length;
  const sorted = useMemo(
    () => [...list].sort((a, b) => (STATUS_ORDER[String(a.status)] ?? 9) - (STATUS_ORDER[String(b.status)] ?? 9)),
    [list],
  );

  const stats = useMemo(() => {
    const annual = active.reduce((s, p) => s + Number(p.premium_amount) * (PER_YEAR[String(p.premium_frequency)] ?? 1), 0);
    const life = active.filter((p) => LIFE.includes(String(p.policy_type))).reduce((s, p) => s + Number(p.sum_assured ?? 0), 0);
    const health = active.filter((p) => p.policy_type === "health").reduce((s, p) => s + Number(p.sum_assured ?? 0), 0);
    const held = list.filter((p) => p.policy_type === "ulip" && ULIP_HELD.includes(String(p.status)));
    const ulip = held.reduce((s, p) => s + Number(p.ulip_fund_value ?? 0), 0);
    const ulipInactive = held.filter((p) => p.status !== "active").reduce((s, p) => s + Number(p.ulip_fund_value ?? 0), 0);
    return { annual, life, health, ulip, ulipInactive, held };
  }, [active, list]);

  /** Premiums scheduled over the next 12 months, stepped from each active policy's next due date by its frequency. */
  const schedule = useMemo(() => {
    const start = monthKey();
    const months = Array.from({ length: 12 }, (_, i) => shiftMonth(start, i));
    const series = new Set<string>();
    const rows = months.map((m) => ({ month: m } as Record<string, string | number>));
    active.forEach((p) => {
      const per = PER_YEAR[String(p.premium_frequency)] ?? 0;
      if (!per || !p.next_due_date) return;
      const step = 12 / per;
      const first = String(p.next_due_date).slice(0, 7);
      const label = typeLabel(String(p.policy_type));
      for (let k = first; k <= months[11]; k = shiftMonth(k, step)) {
        const i = months.indexOf(k);
        if (i >= 0) {
          rows[i][label] = Number(rows[i][label] ?? 0) + Number(p.premium_amount);
          series.add(label);
        }
      }
    });
    const total = rows.reduce((s, r) => s + Array.from(series).reduce((a, k) => a + Number(r[k] ?? 0), 0), 0);
    const peak = rows.reduce<{ m: string; v: number }>(
      (best, r) => {
        const v = Array.from(series).reduce((a, k) => a + Number(r[k] ?? 0), 0);
        return v > best.v ? { m: String(r.month), v } : best;
      },
      { m: "", v: 0 },
    );
    const order = (l: string) => POLICY_TYPES.findIndex((t) => t.label === l);
    return { rows, series: Array.from(series).sort((a, b) => order(a) - order(b)), total, peak };
  }, [active]);

  const coverByType = useMemo(() => {
    const m = new Map<string, number>();
    active.forEach((p) => {
      if (p.sum_assured) m.set(String(p.policy_type), (m.get(String(p.policy_type)) ?? 0) + Number(p.sum_assured));
    });
    return Array.from(m.entries())
      .map(([k, v]) => ({ key: k, label: typeLabel(k), value: v }))
      .sort((a, b) => b.value - a.value);
  }, [active]);

  const renewals = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return active
      .filter((p) => p.next_due_date)
      .map((p) => ({ p, days: Math.round((parseISO(String(p.next_due_date)).getTime() - now.getTime()) / 86400000) }))
      .filter((x) => x.days <= 90)
      .sort((a, b) => a.days - b.days);
  }, [active]);

  const statusParts = [
    { label: "Active", value: active.length, color: SERIES[0] },
    { label: "Inactive", value: inactive.length, color: "var(--negative)", pattern: true },
    { label: "Ended", value: ended, color: "var(--c9)" },
  ];

  return (
    <>
      <PageHeader
        title="Insurance"
        description="Cover protects your wealth but is not part of it. Only a ULIP's current fund value counts as an asset; sum assured and maturity values never do."
        actions={
          <>
            <button className="btn" onClick={() => pEd.create()} disabled={!list.length}><Plus size={15} /> Record premium</button>
            <button className="btn primary" onClick={() => ed.create()}><Plus size={15} /> Add policy</button>
          </>
        }
      />
      <div className="grid g-5">
        <StatTile
          icon={ShieldCheck}
          tone={inactive.length ? "warn" : "teal"}
          label="Active policies"
          value={`${active.length} of ${list.length}`}
          sub={`${inactive.length} inactive${ended ? ` · ${ended} ended` : ""}`}
          ring={{ value: list.length ? (active.length / list.length) * 100 : null, label: "Share of policies active" }}
        />
        <StatTile icon={CalendarClock} tone="ochre" label="Annual premium outgo" value={inr(stats.annual)} sub={`≈ ${inr(stats.annual / 12)} a month · active policies`} />
        <StatTile icon={Umbrella} tone="ink" label="Life cover · not an asset" value={inr(stats.life)} sub="Sum assured of active life policies" />
        <StatTile icon={HeartPulse} tone="plum" label="Health cover" value={inr(stats.health)} sub="Sum insured of active health policies" />
        <StatTile
          icon={Wallet}
          tone="olive"
          label="ULIP fund value · asset"
          value={inr(stats.ulip)}
          sub={stats.ulipInactive ? `In net worth · ${inr(stats.ulipInactive)} sits in inactive plans` : "Included in net worth"}
          meter={stats.ulip ? { value: ((stats.ulip - stats.ulipInactive) / stats.ulip) * 100, label: "Share of fund value in active ULIPs" } : undefined}
        />
      </div>
      {inactive.length > 0 && (
        <div className="section">
          <Alert tone="warning">
            {inactive.length === 1 ? "1 policy is" : `${inactive.length} policies are`} inactive: {inactive.map((p) => String(p.name)).join(", ")}. Premiums were missed, so their cover is reduced or stopped. Pay the overdue premiums to revive them, then set the status back to Active.
          </Alert>
        </div>
      )}

      <div className="grid g-main section">
        <ChartCard
          title="Premium Outflow · next 12 months"
          subtitle="Scheduled from each active policy's next due date and frequency"
          footer={schedule.total ? <>Total {inr(schedule.total)} over 12 months · heaviest month {schedule.peak.m ? `${parseISO(`${schedule.peak.m}-01`).toLocaleString("en-IN", { month: "long", year: "numeric" })} (${inr(schedule.peak.v)})` : "—"}</> : undefined}
        >
          <StackedBarChart
            rows={schedule.rows}
            series={schedule.series}
            loading={policies.loading}
            height={250}
            colorFor={colorOfLabel}
            emptyTitle="No premiums scheduled"
            emptyDescription="Add a next due date and frequency to active policies to see when premiums fall."
          />
        </ChartCard>
        <ChartCard title="Upcoming Renewals" subtitle="Premiums due in the next 90 days">
          <Agenda
            items={renewals.map(({ p }) => ({
              key: String(p.id),
              date: String(p.next_due_date),
              title: String(p.name),
              sub: `${typeLabel(String(p.policy_type))} · ${String(p.premium_frequency).replace("_", "-")}`,
              amount: Number(p.premium_amount),
            }))}
            empty={<EmptyState title="No renewals in the next 90 days" compact />}
          />
          <p className="muted small" style={{ margin: "12px 0 0" }}>After paying a premium, record it and move the policy&apos;s next due date forward.</p>
        </ChartCard>
      </div>

      <div className="grid g-2 section">
        <ChartCard title="Protection by Type" subtitle="Sum assured of active policies. This is cover, never counted as an asset.">
          {coverByType.length ? (
            <RankBars rows={coverByType.map((c) => ({ key: c.key, label: c.label, value: c.value, color: TYPE_COLOR[c.key] ?? SERIES[5] }))} />
          ) : (
            <EmptyState title="No active cover recorded" compact />
          )}
          {list.length > 0 && (
            <div className="mt-2">
              <div className="small muted" style={{ marginBottom: 6 }}>Policy status</div>
              <SegmentBar parts={statusParts} format={(v) => String(v)} />
            </div>
          )}
        </ChartCard>
        <ChartCard title="ULIP Fund Values" subtitle="The only insurance amount included in net worth">
          {stats.held.length ? (
            <RankBars
              rows={stats.held
                .map((p) => ({ p, v: Number(p.ulip_fund_value ?? 0) }))
                .sort((a, b) => b.v - a.v)
                .map(({ p, v }) => ({
                  key: p.id,
                  label: String(p.name),
                  sub: `${p.status === "active" ? "Active" : "Inactive"}${p.fund_value_as_of ? ` · as of ${fmtDate(String(p.fund_value_as_of), true)}` : ""}`,
                  value: v,
                  color: p.status === "active" ? SERIES[3] : "var(--negative)",
                  pattern: p.status !== "active",
                  right: p.ulip_fund_value == null ? <span className="badge warning">Missing</span> : undefined,
                }))}
            />
          ) : (
            <EmptyState title="No ULIPs" description="Fund values of ULIPs you hold appear here." compact />
          )}
          {stats.ulip > 0 && (
            <p className="muted small" style={{ margin: "12px 0 0" }}>
              Striped bars are inactive plans: their fund value is still yours until surrendered ({pct((stats.ulipInactive / stats.ulip) * 100, 0)} of the total).
            </p>
          )}
        </ChartCard>
      </div>

      <section className="card section">
        <div className="card-head" style={{ paddingBottom: 14 }}>
          <div>
            <h3>Policies</h3>
            <p>Coverage, premium and status</p>
          </div>
          <ViewToggle value={view} onChange={setView} />
        </div>
        {view === "visual" ? (
          <div className="card-body" style={{ paddingTop: 0 }}>
            {!policies.loading && !list.length ? (
              <EmptyState icon={ShieldCheck} title="No policies recorded" description="Add term, health, LIC, ULIP and other policies." action={<button className="btn sm primary" onClick={() => ed.create()}>Add policy</button>} />
            ) : (
              <div className="tile-grid">
                {sorted.map((p) => {
                  const t = String(p.policy_type);
                  const Icon = TYPE_ICON[t] ?? ShieldCheck;
                  const isActive = p.status === "active";
                  const tone = isActive ? TYPE_TONE[t] ?? "teal" : p.status === "lapsed" ? "neg" : "ink";
                  const per = PER_YEAR[String(p.premium_frequency)] ?? 0;
                  return (
                    <div key={p.id} className={`tile t-${tone} ${isActive ? "" : "dim"}`}>
                      <div className="tile-head">
                        <span className="tile-icon">{isActive ? <Icon size={17} aria-hidden /> : <ShieldAlert size={17} aria-hidden />}</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="tile-title">{String(p.name)}</div>
                          <div className="tile-sub">{[typeLabel(t), p.insurer].filter(Boolean).join(" · ")}</div>
                          <div style={{ marginTop: 5 }}><PolicyStatus status={String(p.status)} /></div>
                        </div>
                      </div>
                      <div className="tile-figs">
                        <div className="tile-fig big">
                          <span>{t === "ulip" ? "Fund value" : "Cover"}</span>
                          <strong>{t === "ulip" ? (p.ulip_fund_value != null ? inr(Number(p.ulip_fund_value)) : "Missing") : inr(p.sum_assured as number | null)}</strong>
                        </div>
                        <div className="tile-fig">
                          <span>Premium</span>
                          <strong>{inr(Number(p.premium_amount))}</strong>
                          <div className="tile-sub">{String(p.premium_frequency).replace("_", "-")}{per > 1 ? ` · ${inr(Number(p.premium_amount) * per)}/yr` : ""}</div>
                        </div>
                        {t === "ulip" && (
                          <div className="tile-fig">
                            <span>Cover</span>
                            <strong>{inr(p.sum_assured as number | null)}</strong>
                          </div>
                        )}
                      </div>
                      <div className="tile-foot">
                        <span>{isActive ? (p.next_due_date ? <>Next due <strong>{fmtDate(String(p.next_due_date))}</strong></> : "No due date set") : <span className="neg">Not paying · revive to restore cover</span>}</span>
                        <RowActions onEdit={() => ed.edit(p)} onDelete={() => ed.remove(p)} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <DataTable
            rows={sorted}
            loading={policies.loading}
            empty={<EmptyState icon={ShieldCheck} title="No policies recorded" description="Add term, health, LIC, ULIP and other policies." action={<button className="btn sm primary" onClick={() => ed.create()}>Add policy</button>} />}
            columns={[
              { key: "name", header: "Policy", render: (p) => <div style={p.status === "active" ? undefined : { opacity: 0.85 }}><div className="cell-main">{String(p.name)}</div><div style={{ margin: "3px 0" }}><PolicyStatus status={String(p.status)} /></div><div className="cell-sub">{[p.insurer, p.policy_number].filter(Boolean).join(" · ")}</div></div> },
              { key: "policy_type", header: "Type", render: (p) => typeLabel(String(p.policy_type)) },
              { key: "sum_assured", header: "Cover", align: "right", render: (p) => inr(p.sum_assured as number | null) },
              { key: "premium_amount", header: "Premium", align: "right", render: (p) => <div>{inr(Number(p.premium_amount))}<div className="cell-sub">{String(p.premium_frequency).replace("_", "-")}</div></div> },
              { key: "next_due_date", header: "Next due", render: (p) => (p.status === "active" ? <span className="nowrap">{fmtDate(p.next_due_date as string | null)}</span> : <span className="muted">Not paying</span>) },
              { key: "ulip_fund_value", header: "Fund value", align: "right", render: (p) => (p.policy_type === "ulip" ? (p.ulip_fund_value != null ? inr(Number(p.ulip_fund_value)) : <span className="badge warning">Missing</span>) : <span className="muted">n/a</span>) },
              { key: "actions", header: "", align: "right", render: (p) => <RowActions onEdit={() => ed.edit(p)} onDelete={() => ed.remove(p)} /> },
            ]}
          />
        )}
      </section>

      <div className="section">
        <ChartCard title="Premium History" subtitle="Recorded premium payments">
          <DataTable
            rows={premiums.data}
            loading={premiums.loading}
            initialSort={{ key: "payment_date", dir: "desc" }}
            empty={<EmptyState title="No premium payments recorded" compact />}
            columns={[
              { key: "payment_date", header: "Paid on", render: (p) => fmtDate(String(p.payment_date)) },
              { key: "policy_id", header: "Policy", render: (p) => names.get(Number(p.policy_id)) ?? "—" },
              { key: "period_label", header: "Period", render: (p) => String(p.period_label ?? "—") },
              { key: "amount", header: "Amount", align: "right", render: (p) => inr(Number(p.amount), { decimals: true }) },
              { key: "actions", header: "", align: "right", render: (p) => <RowActions onEdit={() => pEd.edit(p)} onDelete={() => pEd.remove(p)} /> },
            ]}
          />
        </ChartCard>
      </div>
      {ed.element}
      {pEd.element}
    </>
  );
}
