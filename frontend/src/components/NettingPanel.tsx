"use client";
import { ChevronLeft, ChevronRight, Plus, Scale, Undo2 } from "lucide-react";
import { useState } from "react";
import { DataTable } from "@/components/DataTable";
import { ConfirmationDialog, useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { toast } from "@/components/Toast";
import { ChartCard, EmptyState, StatusBadge } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { fmtMonth, inr, monthKey, shiftMonth, titleCase } from "@/lib/format";
import type { Row } from "@/lib/types";

type Item = { source: string; id: number; name: string; category: string; amount: number; due_date: string };
type Plan = {
  person_id: number;
  person_name: string;
  month: string;
  i_owe: Item[];
  they_owe: Item[];
  i_owe_total: number;
  they_owe_total: number;
  matched: number;
  older_balance: number;
  old_balance_offset: number;
  older_balance_after: number;
  cash_i_pay: number;
  cash_they_pay: number;
  settled: boolean;
  settlement_id: number | null;
  settled_on: string | null;
};
type Netting = { month: string; people: Plan[]; totals: { cash_i_pay: number; cash_they_pay: number; old_balance_offset: number } };

const SRC: Record<string, string> = { rd: "Post Office RD", loan: "Loan EMI", commitment: "Monthly item" };

function ItemList({ title, items, total, tone }: { title: string; items: Item[]; total: number; tone: "neg" | "pos" }) {
  return (
    <div style={{ flex: 1, minWidth: 220 }}>
      <div className="cell-sub" style={{ textTransform: "uppercase", letterSpacing: ".04em" }}>{title}</div>
      {items.length === 0 && <div className="muted" style={{ fontSize: 13 }}>Nothing this month</div>}
      {items.map((it) => (
        <div key={`${it.source}-${it.id}`} className="flex" style={{ justifyContent: "space-between", fontSize: 13.5, padding: "3px 0" }}>
          <span>
            {it.name} <span className="muted">· {SRC[it.source] ?? titleCase(it.category)}</span>
          </span>
          <span className="num">{inr(it.amount)}</span>
        </div>
      ))}
      <div className="flex" style={{ justifyContent: "space-between", fontWeight: 600, borderTop: "1px solid var(--border)", marginTop: 4, paddingTop: 4 }}>
        <span>Total</span>
        <span className={`num ${tone}`}>{inr(total)}</span>
      </div>
    </div>
  );
}

export function NettingPanel() {
  const [month, setMonth] = useState(monthKey());
  const n = useApi<Netting>(`/api/netting?month=${month}`);
  const items = useApi<Row[]>("/api/person-commitments");
  const names = useApi<Row[]>("/api/people");
  const cEd = useResourceEditor("person-commitments", (r) => String(r.name));
  const [settling, setSettling] = useState<Plan | null>(null);
  const nameOf = (id: unknown) => String((names.data ?? []).find((p) => p.id === Number(id))?.name ?? "—");

  return (
    <>
      <ChartCard
        title="Monthly netting"
        subtitle="What you owe each person is set against what they owe you. Their dues come off first; anything you still owe comes off their older balance. Only the rest is paid in cash."
        action={
          <div className="flex" style={{ gap: 6, alignItems: "center" }}>
            <button className="btn ghost icon sm" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={15} /></button>
            <strong className="nowrap" style={{ minWidth: 80, textAlign: "center" }}>{fmtMonth(month, true)}</strong>
            <button className="btn ghost icon sm" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={15} /></button>
          </div>
        }
      >
        {n.data && n.data.people.length === 0 && (
          <EmptyState icon={Scale} title="Nothing to net this month" description="Add monthly items (chits, rent…), RDs paid through someone, or loans taken for someone, and they show up here." compact />
        )}
        <div style={{ display: "grid", gap: 14 }}>
          {(n.data?.people ?? []).map((p) => (
            <div key={p.person_id} className="card" style={{ padding: 14 }}>
              <div className="flex wrap" style={{ justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                <strong style={{ fontSize: 15 }}>{p.person_name}</strong>
                {p.settled ? <StatusBadge label={`Settled ${p.settled_on ?? ""}`} tone="info" /> : <StatusBadge label="Not settled" tone="warning" />}
              </div>
              <div className="flex wrap" style={{ gap: 24, marginTop: 10 }}>
                <ItemList title="You owe them" items={p.i_owe} total={p.i_owe_total} tone="neg" />
                <ItemList title="They owe you" items={p.they_owe} total={p.they_owe_total} tone="pos" />
              </div>
              <div className="flex wrap" style={{ gap: 18, marginTop: 12, fontSize: 13.5 }}>
                <span className="muted">Netted <strong className="num">{inr(p.matched)}</strong></span>
                <span className="muted">
                  Off their older balance <strong className="num">{inr(p.old_balance_offset)}</strong> ({inr(p.older_balance)} → {inr(p.older_balance_after)})
                </span>
                {p.cash_i_pay > 0 && <span>You pay in cash <strong className="num neg">{inr(p.cash_i_pay)}</strong></span>}
                {p.cash_they_pay > 0 && <span>They pay you <strong className="num pos">{inr(p.cash_they_pay)}</strong></span>}
                {p.cash_i_pay <= 0 && p.cash_they_pay <= 0 && <span className="pos">No cash changes hands</span>}
              </div>
              <div className="flex" style={{ justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
                {p.settled && p.settlement_id ? (
                  <button
                    className="btn sm"
                    onClick={async () => {
                      try {
                        await mutate(`/api/netting/settlements/${p.settlement_id}/undo`, "POST");
                        toast("Settlement undone");
                      } catch (e) {
                        toast((e as Error).message, "error");
                      }
                    }}
                  >
                    <Undo2 size={13} /> Undo
                  </button>
                ) : (
                  <button className="btn sm primary" onClick={() => setSettling(p)}>
                    Settle {fmtMonth(p.month)}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </ChartCard>

      <div className="section">
        <ChartCard
          title="Monthly items with people"
          subtitle="Chits, rent and other fixed monthly amounts. RDs paid through someone and loans taken for someone are added automatically."
          action={<button className="btn sm" onClick={() => cEd.create()}><Plus size={13} /> Add item</button>}
        >
          <DataTable
            rows={items.data}
            loading={items.loading}
            empty={<EmptyState title="No monthly items" compact />}
            columns={[
              { key: "person_id", header: "Person", render: (r) => nameOf(r.person_id) },
              { key: "name", header: "Item", render: (r) => <div><div className="cell-main">{String(r.name)}</div><div className="cell-sub">{titleCase(String(r.category))} · day {String(r.day_of_month)}</div></div> },
              { key: "direction", header: "Who pays", render: (r) => (r.direction === "i_owe" ? "You pay them" : "They pay you") },
              { key: "amount", header: "Monthly", align: "right", render: (r) => inr(Number(r.amount)) },
              { key: "active", header: "Status", render: (r) => (r.active ? <StatusBadge status="active" /> : <StatusBadge label="Inactive" tone="" />) },
              { key: "actions", header: "", align: "right", render: (r) => <RowActions onEdit={() => cEd.edit(r)} onDelete={() => cEd.remove(r)} /> },
            ]}
          />
        </ChartCard>
      </div>
      {cEd.element}
      {settling && (
        <ConfirmationDialog
          title={`Settle ${fmtMonth(settling.month, true)} with ${settling.person_name}`}
          confirmLabel="Settle"
          message={
            <>
              Kosh records what you owe ({inr(settling.i_owe_total)}) and what they owe ({inr(settling.they_owe_total)}), marks their loan EMIs as paid by netting, and takes{" "}
              <strong>{inr(settling.old_balance_offset)}</strong> off their older balance.
              {settling.cash_i_pay > 0 && <> You paid them <strong>{inr(settling.cash_i_pay)}</strong> in cash.</>}
              {settling.cash_they_pay > 0 && <> They still owe you <strong>{inr(settling.cash_they_pay)}</strong>; record it when they pay.</>} You can undo this.
            </>
          }
          onConfirm={async () => {
            await mutate(`/api/netting/${settling.person_id}/settle`, "POST", { month: settling.month });
            toast("Month settled");
          }}
          onClose={() => setSettling(null)}
        />
      )}
    </>
  );
}
