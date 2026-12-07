"use client";
import { Plus, ShieldCheck } from "lucide-react";
import { useMemo } from "react";
import { DataTable } from "@/components/DataTable";
import { useNameMap } from "@/components/domain";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { Alert, ChartCard, EmptyState, MiniKPI, PageHeader } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, inr, parseISO } from "@/lib/format";
import { POLICY_STATUSES, POLICY_TYPES } from "@/lib/resources";
import type { Row } from "@/lib/types";

const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, half_yearly: 2, annual: 1, single: 0 };
const typeLabel = (t: string) => POLICY_TYPES.find((p) => p.value === t)?.label ?? t;
// A lapsed or paid-up ULIP still holds a fund value that belongs to you; matured/surrendered ones have paid out.
const ULIP_HELD = ["active", "lapsed", "paid_up"];
const STATUS_ORDER: Record<string, number> = { active: 0, lapsed: 1, paid_up: 2, matured: 3, surrendered: 4 };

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
  const list = policies.data ?? [];
  const active = list.filter((p) => p.status === "active");
  const inactive = list.filter((p) => p.status === "lapsed" || p.status === "paid_up");
  const sorted = useMemo(
    () => [...list].sort((a, b) => (STATUS_ORDER[String(a.status)] ?? 9) - (STATUS_ORDER[String(b.status)] ?? 9)),
    [list],
  );

  const stats = useMemo(() => {
    const annual = active.reduce((s, p) => s + Number(p.premium_amount) * (PER_YEAR[String(p.premium_frequency)] ?? 1), 0);
    const life = active.filter((p) => ["term", "lic", "endowment", "ulip"].includes(String(p.policy_type))).reduce((s, p) => s + Number(p.sum_assured ?? 0), 0);
    const health = active.filter((p) => p.policy_type === "health").reduce((s, p) => s + Number(p.sum_assured ?? 0), 0);
    const held = list.filter((p) => p.policy_type === "ulip" && ULIP_HELD.includes(String(p.status)));
    const ulip = held.reduce((s, p) => s + Number(p.ulip_fund_value ?? 0), 0);
    const ulipInactive = held.filter((p) => p.status !== "active").reduce((s, p) => s + Number(p.ulip_fund_value ?? 0), 0);
    return { annual, life, health, ulip, ulipInactive };
  }, [active, list]);

  const renewals = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return active
      .filter((p) => p.next_due_date)
      .map((p): Row & { days: number } => ({ ...p, days: Math.round((parseISO(String(p.next_due_date)).getTime() - now.getTime()) / 86400000) }))
      .filter((p) => p.days <= 90)
      .sort((a, b) => a.days - b.days);
  }, [active]);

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
      <div className="grid g-4">
        <MiniKPI label="Active policies" value={String(active.length)} sub={`${inactive.length} inactive${list.length - active.length - inactive.length ? ` · ${list.length - active.length - inactive.length} ended` : ""}`} />
        <MiniKPI label="Annual premium outgo" value={inr(stats.annual)} sub="Excludes single-premium policies" />
        <MiniKPI label="Life cover (not an asset)" value={inr(stats.life)} sub={`Health cover ${inr(stats.health)}`} />
        <MiniKPI label="ULIP fund value (asset)" value={inr(stats.ulip)} sub={stats.ulipInactive ? `Included in net worth · ${inr(stats.ulipInactive)} in inactive plans` : "Included in net worth"} />
      </div>
      {inactive.length > 0 && (
        <div className="section">
          <Alert tone="warning">
            {inactive.length === 1 ? "1 policy is" : `${inactive.length} policies are`} inactive: {inactive.map((p) => String(p.name)).join(", ")}. Premiums were missed, so their cover is reduced or stopped. Pay the overdue premiums to revive them, then set the status back to Active.
          </Alert>
        </div>
      )}

      <div className="grid g-main section">
        <section className="card">
          <div className="card-head" style={{ paddingBottom: 12 }}>
            <div>
              <h3>Policies</h3>
              <p>Coverage, premium and status</p>
            </div>
          </div>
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
        </section>
        <ChartCard title="Upcoming Renewals" subtitle="Premiums due in the next 90 days">
          {renewals.length ? (
            <div className="stat-list">
              {renewals.map((p) => (
                <div className="stat-line" key={p.id}>
                  <div>
                    <div className="cell-main">{String(p.name)}</div>
                    <div className="cell-sub">{fmtDate(String(p.next_due_date))}</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div className="num">{inr(Number(p.premium_amount))}</div>
                    <div className={`small ${p.days < 0 ? "neg" : "muted"}`}>{p.days < 0 ? `${-p.days}d overdue` : p.days === 0 ? "Today" : `in ${p.days} days`}</div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title="No renewals in the next 90 days" compact />
          )}
          <div className="mt-2">
            <Alert tone="info">After paying a premium, record it and move the policy&apos;s next due date forward.</Alert>
          </div>
        </ChartCard>
      </div>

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
