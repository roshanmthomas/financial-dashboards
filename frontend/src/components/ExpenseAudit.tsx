"use client";
/**
 * v29.20: the audit behind the monthly expense. Every row that makes up the
 * month's "Spent" figure (Overview, Expenses, Where money went all show the same
 * total), with the card, bank account or person's money it was paid with. Only
 * expenses: no income, investments, EMIs or transfers.
 */
import { useMemo, useState } from "react";
import { DataTable, type Column } from "@/components/DataTable";
import { RowActions } from "@/components/RowActions";
import { ChartCard, Segmented } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr } from "@/lib/format";

type AuditRow = {
  id: number; date: string; description: string; payee: string | null; category: string; amount: number;
  paid_with: string; paid_kind: "card" | "bank" | "others"; source: string; spent_on: string | null;
};
type Monthly = { month: string; total: number; cards_total: number; bank_total: number; others_total: number; rows: AuditRow[] };
type Filter = "all" | "card" | "bank" | "others";

export function ExpenseAudit({ month, onEdit, onDelete }: { month: string; onEdit: (id: number) => void; onDelete: (id: number) => void }) {
  const { data, loading } = useApi<Monthly>(`/api/money/monthly-expense?month=${month}`);
  const [filter, setFilter] = useState<Filter>("all");
  const [cardName, setCardName] = useState("");
  const rows = useMemo(() => (data?.rows ?? []).filter((r) =>
    (filter === "all" || r.paid_kind === filter) && (!cardName || r.paid_with === cardName)), [data, filter, cardName]);
  const cardNames = useMemo(() => Array.from(new Set((data?.rows ?? []).filter((r) => r.paid_kind === "card").map((r) => r.paid_with))).sort(), [data]);
  const shown = rows.reduce((s, r) => s + r.amount, 0);

  const cols: Column<AuditRow>[] = [
    { key: "date", header: "Date", render: (r) => <span className="nowrap">{fmtDate(r.spent_on ?? r.date, true)}</span>, sortValue: (r) => r.date },
    { key: "description", header: "Spend", render: (r) => <div><div className="cell-main">{r.description}</div>{r.payee && r.payee !== r.description ? <div className="cell-sub">{r.payee}</div> : null}</div> },
    { key: "category", header: "Category" },
    {
      key: "paid_with", header: "Paid with",
      render: (r) => <span className="chip static">{r.paid_with}</span>,
    },
    { key: "amount", header: "Amount", align: "right", render: (r) => <b className="num">{inr(r.amount)}</b>, sortValue: (r) => r.amount },
    { key: "actions", header: "", align: "right", sortable: false, render: (r) => <RowActions onEdit={() => onEdit(r.id)} onDelete={() => onDelete(r.id)} /> },
  ];

  return (
    <ChartCard
      title={`Every expense in ${fmtMonth(month, true)}`}
      subtitle="The rows behind your monthly expense, with the card or account each was paid with. Only spends: no income, investments, EMIs or transfers."
    >
      <div className="flex between wrap" style={{ gap: 10, marginBottom: 10 }}>
        <Segmented<Filter>
          options={[
            { value: "all", label: `All ${inr(data?.total ?? 0)}` },
            { value: "card", label: `Cards ${inr(data?.cards_total ?? 0)}` },
            { value: "bank", label: `Bank, UPI & cash ${inr(data?.bank_total ?? 0)}` },
            ...(data?.others_total ? [{ value: "others" as Filter, label: `Others' money ${inr(data.others_total)}` }] : []),
          ]}
          value={filter}
          onChange={(v) => { setFilter(v); if (v !== "card") setCardName(""); }}
        />
        {filter === "card" && cardNames.length > 1 && (
          <select className="input" style={{ width: "auto", height: 34 }} value={cardName} onChange={(e) => setCardName(e.target.value)} aria-label="Card">
            <option value="">All cards</option>
            {cardNames.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
      </div>
      <DataTable
        columns={cols}
        rows={rows}
        loading={loading && !data}
        dense
        pageSize={50}
        initialSort={{ key: "date", dir: "desc" }}
        empty="No expenses recorded for this month."
        card={(r) => (
          <div className="flex between" style={{ gap: 10 }}>
            <div>
              <div className="cell-main">{r.description}</div>
              <div className="cell-sub">{fmtDate(r.spent_on ?? r.date, true)} · {r.category} · {r.paid_with}</div>
            </div>
            <b className="num">{inr(r.amount)}</b>
          </div>
        )}
        footer={
          <tr>
            <td colSpan={4} className="muted small">{rows.length} expense{rows.length === 1 ? "" : "s"}{filter !== "all" || cardName ? " shown" : ", the same total as Overview and Expenses"}</td>
            <td className="num" style={{ textAlign: "right" }}><b>{inr(shown)}</b></td>
            <td />
          </tr>
        }
      />
    </ChartCard>
  );
}
