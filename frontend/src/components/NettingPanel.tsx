"use client";
import Link from "next/link";
import { Scale } from "lucide-react";
import { ChartCard, EmptyState, StatusBadge } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtMonth, inr, titleCase } from "@/lib/format";
import { useGlobalMonth } from "@/lib/month";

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
  const [month] = useGlobalMonth();
  const n = useApi<Netting>(`/api/netting?month=${month}`);

  return (
    <>
      <ChartCard
        title={`${fmtMonth(month, true)} with people`}
        subtitle="What you owe each person is set against what they owe you. Their dues come off first; anything you still owe comes off their older balance. Only the rest is paid in cash."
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
            </div>
          ))}
        </div>
      </ChartCard>

      <p className="muted small">To mark money received or paid, open <Link href="/people">People</Link>.</p>
    </>
  );
}
