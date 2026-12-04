"use client";
import { AlertTriangle, CreditCard, Plus } from "lucide-react";
import { DataTable } from "@/components/DataTable";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { Alert, EmptyState, MiniKPI, PageHeader, ProgressIndicator, SectionTitle, StatLine, StatusBadge } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, inr, pct } from "@/lib/format";
import type { CreditSummary, Row } from "@/lib/types";

const LEVEL = { healthy: "Healthy", elevated: "Elevated", high: "High", none: "No limit" } as Record<string, string>;
const toneFor = (l: string) => (l === "high" ? "negative" : l === "elevated" ? "warning" : "teal") as "negative" | "warning" | "teal";

export default function CreditCardsPage() {
  const cs = useApi<CreditSummary>("/api/analytics/credit");
  const groups = useApi<Row[]>("/api/card-groups");
  const cards = useApi<Row[]>("/api/credit-cards");
  const gEd = useResourceEditor("card-groups", (g) => String(g.bank));
  const cEd = useResourceEditor("credit-cards");
  const t = cs.data?.totals;
  const rawGroup = (id: number) => (groups.data ?? []).find((g) => g.id === id);
  const rawCard = (id: number) => (cards.data ?? []).find((c) => c.id === id);
  const warn = (cs.data?.groups ?? []).filter((g) => g.level === "high" || g.level === "elevated");

  return (
    <>
      <PageHeader
        title="Credit Cards"
        description="Cards from the same bank share one credit limit, so each bank's limit is counted once. Utilisation = outstanding ÷ shared limit."
        actions={
          <>
            <button className="btn" onClick={() => gEd.create()}><Plus size={15} /> Add bank limit</button>
            <button className="btn primary" onClick={() => cEd.create()} disabled={!(groups.data ?? []).length} title={!(groups.data ?? []).length ? "Add a bank limit first" : undefined}>
              <Plus size={15} /> Add card
            </button>
          </>
        }
      />
      <div className="grid g-4">
        <MiniKPI label="Total credit limit" value={inr(t?.total_limit)} sub={`${t?.bank_count ?? 0} bank(s), counted once each`} />
        <MiniKPI label="Outstanding" value={inr(t?.outstanding)} sub={`${t?.card_count ?? 0} card(s)`} />
        <MiniKPI label="Available" value={inr(t?.available)} />
        <MiniKPI label="Overall utilisation" value={pct(t?.utilisation_pct)} sub={t ? LEVEL[t.level] : undefined} />
      </div>
      {warn.length > 0 && (
        <div className="section">
          <Alert tone="warning">
            <strong>Utilisation warning:</strong> {warn.map((g) => `${g.bank} at ${pct(g.utilisation_pct, 0)}`).join(", ")}. Keeping utilisation under 30% is generally healthier for your credit score.
          </Alert>
        </div>
      )}
      {!cs.loading && !(cs.data?.groups ?? []).length && (
        <div className="card section">
          <EmptyState icon={CreditCard} title="No credit cards yet" description="First add a bank with its shared credit limit, then add each card under it." action={<button className="btn sm primary" onClick={() => gEd.create()}>Add bank limit</button>} />
        </div>
      )}
      {(cs.data?.groups ?? []).map((g) => (
        <div key={g.id}>
          <SectionTitle
            title={g.bank}
            eyebrow="Shared limit"
            action={
              <div className="flex">
                <StatusBadge label={`${LEVEL[g.level]} · ${pct(g.utilisation_pct, 0)}`} tone={g.level === "high" ? "negative" : g.level === "elevated" ? "warning" : "positive"} />
                {rawGroup(g.id) && <RowActions onEdit={() => gEd.edit(rawGroup(g.id)!)} onDelete={() => gEd.remove(rawGroup(g.id)!)} />}
              </div>
            }
          />
          <div className="grid g-main-r">
            <div className="card card-pad">
              <div className="stat-list">
                <StatLine label="Shared limit" value={inr(g.shared_limit)} />
                <StatLine label="Outstanding (all cards)" value={inr(g.outstanding)} />
                <StatLine label="Available" value={inr(g.available)} />
              </div>
              <div className="mt-1">
                <ProgressIndicator value={g.utilisation_pct} tone={toneFor(g.level)} label={`${g.bank} utilisation`} />
                <div className="flex between small muted" style={{ marginTop: 4 }}>
                  <span>Utilisation {pct(g.utilisation_pct)}</span>
                  {g.level === "high" && <span className="neg flex" style={{ gap: 4 }}><AlertTriangle size={12} /> Above 50%</span>}
                </div>
              </div>
            </div>
            <div className="card">
              <DataTable
                rows={g.cards}
                empty={<EmptyState title="No cards under this bank" compact action={<button className="btn sm" onClick={() => cEd.create({ group_id: String(g.id) })}>Add card</button>} />}
                columns={[
                  { key: "name", header: "Card", render: (c) => <div><div className="cell-main">{c.name}</div><div className="cell-sub">{[c.network?.toUpperCase(), c.last4 ? `•••• ${c.last4}` : null].filter(Boolean).join(" · ")}</div></div> },
                  { key: "billing_day", header: "Statement", align: "right", render: (c) => (c.billing_day ? `Day ${c.billing_day}` : "—") },
                  { key: "due_day", header: "Due", align: "right", render: (c) => (c.due_day ? `Day ${c.due_day}` : "—") },
                  { key: "statement_due", header: "Statement due", align: "right", render: (c) => (c.statement_due != null ? inr(c.statement_due) : "—") },
                  { key: "outstanding", header: "Outstanding", align: "right", render: (c) => inr(c.outstanding) },
                  { key: "share_of_group_pct", header: "Share", align: "right", render: (c) => pct(c.share_of_group_pct, 0) },
                  { key: "outstanding_as_of", header: "As of", render: (c) => <span className="muted nowrap">{fmtDate(c.outstanding_as_of, true)}</span> },
                  { key: "actions", header: "", align: "right", render: (c) => (rawCard(c.id) ? <RowActions onEdit={() => cEd.edit(rawCard(c.id)!)} onDelete={() => cEd.remove(rawCard(c.id)!)} /> : null) },
                ]}
              />
            </div>
          </div>
        </div>
      ))}
      {gEd.element}
      {cEd.element}
    </>
  );
}
