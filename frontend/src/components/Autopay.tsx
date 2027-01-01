"use client";
/** v29.29: pieces shared by Home, Upcoming bills and the Autopay page. */
import Link from "next/link";
import { CheckCircle2, PiggyBank } from "lucide-react";
import { EmptyState } from "@/components/ui";
import { toast } from "@/components/Toast";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";

export type KeepReadyRow = {
  account_id: number; account: string; need: number; by: string; until: string; days_left: number; balance: number;
  balance_unknown: boolean; short: number; items: { name: string; amount: number; due_date: string; autopay: boolean }[];
};
export type PaidRow = { source: string; source_id: number; due_date: string; name: string; amount: number; paid_on: string | null; confirmed: boolean; from: string | null };

/** How much to keep in each bank account, and by which date. */
export function KeepReady({ rows, hideEmpty }: { rows?: KeepReadyRow[]; hideEmpty?: boolean }) {
  const own = useApi<KeepReadyRow[]>(rows ? null : "/api/autopay/keep-ready").data;
  const list = rows ?? own ?? [];
  if (!list.length && hideEmpty) return null;
  return (
    <section className="card keep-card">
      <div className="card-head"><div><h3>Keep this much in your bank</h3><p>So that SIPs, EMIs and premiums go through on their date</p></div></div>
      {!list.length ? <EmptyState compact icon={PiggyBank} title="Nothing to keep ready" description="Choose which bank pays each SIP and EMI on the Autopay page." /> : (
        <ul>
          {list.map((r) => (
            <li key={r.account_id}>
              <div className="keep-top">
                <span><b>{r.account}</b><small>by {fmtDate(r.by, true)}{r.days_left <= 7 ? (r.days_left === 0 ? " (today)" : r.days_left === 1 ? " (tomorrow)" : ` (${r.days_left} days)`) : ""}</small></span>
                <b className="num">{inr(r.need)}</b>
              </div>
              {r.balance_unknown ? <p className="warn">Kosh does not have your real balance. <Link href="/accounts">Type it</Link></p>
                : r.short > 0 ? <p className="neg">You have {inr(r.balance)}. Add {inr(r.short)} more.</p>
                  : <p className="pos">You have {inr(r.balance)}, which is enough.</p>}
              <small>{r.items.map((i) => `${i.name} ${inr(i.amount)}`).join(", ")}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export async function notPaid(r: { source: string; source_id: number; due_date: string }) {
  try {
    await mutate("/api/obligations/mark", "POST", { source: r.source, source_id: r.source_id, due_date: r.due_date, status: "unpaid" });
    toast("Taken back. It now waits for you in Upcoming bills.");
  } catch (e) {
    toast((e as Error).message, "error");
  }
}

/** What autopay paid in the last weeks. */
export function AutoPaid({ rows }: { rows?: PaidRow[] }) {
  const own = useApi<{ recent: PaidRow[] }>(rows ? null : "/api/autopay").data?.recent;
  const list = rows ?? own ?? [];
  if (!list.length) return null;
  return (
    <section className="card bill-list autopaid">
      <div className="bill-head"><span>Auto paid</span><b className="num">{inr(list.reduce((s, r) => s + r.amount, 0))}</b></div>
      <ul>
        {list.map((r) => (
          <li key={`${r.source}-${r.source_id}-${r.due_date}`}>
            <CheckCircle2 size={18} className="pos" aria-hidden />
            <span><b>{r.name}</b><small>{fmtDate(r.paid_on ?? r.due_date, true)}{r.from ? ` from ${r.from}` : ""}{r.confirmed ? ", seen in your bank email or statement" : ""}</small></span>
            <b className="num">{inr(r.amount)}</b>
            <button className="btn sm" onClick={() => notPaid(r)}>Not paid</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
