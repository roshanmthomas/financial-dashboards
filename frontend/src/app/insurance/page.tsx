"use client";
import { Plus, ShieldCheck } from "lucide-react";
import { useMemo } from "react";
import { DataTable } from "@/components/DataTable";
import { useNameMap } from "@/components/domain";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { Alert, ChartCard, EmptyState, MiniKPI, PageHeader, StatusBadge } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, inr, parseISO } from "@/lib/format";
import { POLICY_TYPES } from "@/lib/resources";
import type { Row } from "@/lib/types";

const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, half_yearly: 2, annual: 1, single: 0 };
const typeLabel = (t: string) => POLICY_TYPES.find((p) => p.value === t)?.label ?? t;

export default function InsurancePage() {
  const policies = useApi<Row[]>("/api/insurance-policies");
  const premiums = useApi<Row[]>("/api/premium-payments");
  const names = useNameMap("/api/insurance-policies");
  const ed = useResourceEditor("insurance-policies");
  const pEd = useResourceEditor("premium-payments", (p) => `Premium of ${inr(Number(p.amount))}`);
  const list = policies.data ?? [];
  const active = list.filter((p) => p.status === "active");

  const stats = useMemo(() => {
    const annual = active.reduce((s, p) => s + Number(p.premium_amount) * (PER_YEAR[String(p.premium_frequency)] ?? 1), 0);
    const life = active.filter((p) => ["term", "lic", "endowment", "ulip"].includes(String(p.policy_type))).reduce((s, p) => s + Number(p.sum_assured ?? 0), 0);
    const health = active.filter((p) => p.policy_type === "health").reduce((s, p) => s + Number(p.sum_assured ?? 0), 0);
    const ulip = active.filter((p) => p.policy_type === "ulip").reduce((s, p) => s + Number(p.ulip_fund_value ?? 0), 0);
    return { annual, life, health, ulip };
  }, [active]);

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
        <MiniKPI label="Active policies" value={String(active.length)} sub={`${list.length - active.length} inactive`} />
        <MiniKPI label="Annual premium outgo" value={inr(stats.annual)} sub="Excludes single-premium policies" />
        <MiniKPI label="Life cover (not an asset)" value={inr(stats.life)} sub={`Health cover ${inr(stats.health)}`} />
        <MiniKPI label="ULIP fund value (asset)" value={inr(stats.ulip)} sub="Included in net worth" />
      </div>

      <div className="grid g-main section">
        <section className="card">
          <div className="card-head" style={{ paddingBottom: 12 }}>
            <div>
              <h3>Policies</h3>
              <p>Coverage, premium and status</p>
            </div>
          </div>
          <DataTable
            rows={list}
            loading={policies.loading}
            empty={<EmptyState icon={ShieldCheck} title="No policies recorded" description="Add term, health, LIC, ULIP and other policies." action={<button className="btn sm primary" onClick={() => ed.create()}>Add policy</button>} />}
            columns={[
              { key: "name", header: "Policy", render: (p) => <div><div className="cell-main">{String(p.name)}</div><div className="cell-sub">{[p.insurer, p.policy_number].filter(Boolean).join(" · ")}</div></div> },
              { key: "policy_type", header: "Type", render: (p) => typeLabel(String(p.policy_type)) },
              { key: "sum_assured", header: "Cover", align: "right", render: (p) => inr(p.sum_assured as number | null) },
              { key: "premium_amount", header: "Premium", align: "right", render: (p) => <div>{inr(Number(p.premium_amount))}<div className="cell-sub">{String(p.premium_frequency).replace("_", "-")}</div></div> },
              { key: "next_due_date", header: "Next due", render: (p) => <span className="nowrap">{fmtDate(p.next_due_date as string | null)}</span> },
              { key: "ulip_fund_value", header: "Fund value", align: "right", render: (p) => (p.policy_type === "ulip" ? (p.ulip_fund_value != null ? inr(Number(p.ulip_fund_value)) : <span className="badge warning">Missing</span>) : <span className="muted">n/a</span>) },
              { key: "status", header: "Status", render: (p) => <StatusBadge status={String(p.status)} /> },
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
