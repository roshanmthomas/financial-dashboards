"use client";
import { Flag, Plus, Target } from "lucide-react";
import { Insight } from "@/components/Insight";
import { Ring } from "@/components/visuals";
import { useState } from "react";
import Link from "next/link";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { EmptyState, PageHeader, SectionTitle, StatusBadge } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { toast } from "@/components/Toast";
import { AnimeGoalCard } from "@/components/anime/Anime";
import { fmtDate, inr, pct } from "@/lib/format";
import type { Row } from "@/lib/types";

export default function GoalsPage() {
  const goals = useApi<Row[]>("/api/goals");
  const accounts = useApi<Row[]>("/api/accounts");
  const gEd = useResourceEditor("goals");
  const saved = (g: Row) => {
    if (g.linked_account_id) {
      const a = (accounts.data ?? []).find((x) => x.id === g.linked_account_id);
      if (a) return Number(a.current_balance);
    }
    return Number(g.current_amount ?? 0);
  };
  const live = (goals.data ?? []).filter((g) => !g.archived);
  const closedGoals = (goals.data ?? []).filter((g) => g.archived);
  const [showClosed, setShowClosed] = useState(false);
  // v29.25: paused goals and goals without an amount yet stay out of the totals
  const counted = live.filter((g) => !g.paused && Number(g.target_amount) > 0);
  const goalTarget = counted.reduce((t, g) => t + Number(g.target_amount), 0);
  const goalSaved = counted.reduce((t, g) => t + Math.min(saved(g), Number(g.target_amount)), 0);
  const goalPct = goalTarget > 0 ? (goalSaved / goalTarget) * 100 : null;

  return (
    <>
      <PageHeader
        title="Goals"
        description="What you are saving for, and how far you are."
        actions={
          <>
            <button className="btn primary" onClick={() => gEd.create()}><Plus size={15} /> Add goal</button>
          </>
        }
      />
      <Insight
        loading={goals.loading && !goals.data}
        icon={Target}
        headline={
          goalPct != null ? (
            <>You have saved <b>{pct(goalPct, 0)}</b> of what your {counted.length === 1 ? "goal needs" : `${counted.length} goals need`}: {inr(goalSaved)} of {inr(goalTarget)}.</>
          ) : live.length ? <>Set an amount on a goal to see how far you are.</> : null
        }
      />
      <SectionTitle
        title="Financial goals"
        eyebrow={`${live.length} active`}
        action={closedGoals.length ? <button className="btn sm ghost" onClick={() => setShowClosed((v) => !v)}>{showClosed ? "Hide" : "Show"} {closedGoals.length} closed</button> : undefined}
      />
      {!goals.loading && !live.length && (
        <div className="card">
          <EmptyState icon={Flag} title="No goals yet" description="Add goals like an emergency fund, a home down payment or education." action={<button className="btn sm primary" onClick={() => gEd.create()}>Add goal</button>} />
        </div>
      )}
      <div className="grid g-3">
        {live.map((g) => {
          const s = saved(g);
          const target = Number(g.target_amount);
          const prog = target > 0 ? (s / target) * 100 : null;
          let monthly: number | null = null;
          if (g.target_date && target > 0 && s < target) {
            const end = new Date(String(g.target_date));
            const now = new Date();
            const months = (end.getFullYear() - now.getFullYear()) * 12 + (end.getMonth() - now.getMonth());
            monthly = months > 0 ? (target - s) / months : null;
          }
          const passed = !!g.target_date && new Date(String(g.target_date)) < new Date() && s < target;
          const status = g.paused ? ["Paused", "warning"] : !(target > 0) ? ["Amount not set", "warning"] : s >= target ? ["Reached", "positive"] : passed ? ["Date passed", "negative"] : g.target_date ? ["In progress", "info"] : ["No target date", ""];
          if (g.paused) monthly = null;
          return (
            <AnimeGoalCard className="card-pad" key={g.id}>
              <div className="flex between">
                <div>
                  <div className="cell-main">{String(g.name)}</div>
                  <div className="cell-sub">Target {fmtDate(g.target_date as string | null)}</div>
                </div>
                <div className="flex" style={{ gap: 2 }}>
                  <StatusBadge label={`${String(g.priority)} priority`} tone={g.priority === "high" ? "gold" : ""} />
                  <RowActions onEdit={() => gEd.edit(g)} onDelete={() => gEd.remove(g)} />
                </div>
              </div>
              <div className="flex between mt-2" style={{ alignItems: "center", gap: 12 }}>
                <div>
                  <div className="kpi-value num" style={{ fontSize: 24 }}>{inr(s)}</div>
                  <div className="muted small">{target > 0 ? <>saved of {inr(target)}</> : "saved · amount not set yet"}</div>
                </div>
                <Ring value={prog} tone={prog != null && prog >= 100 ? "teal" : "olive"} size={64} stroke={7} label={`${g.name} progress`} center={prog != null ? `${Math.round(Math.min(prog, 999))}%` : "—"} />
              </div>
              <div className="goal-meta">
                <span>{target > 0 ? <>Remaining <b className="num">{inr(Math.max(0, target - s))}</b></> : <Link href="/plan">Set it on Plan</Link>}</span>
                <StatusBadge label={status[0]} tone={status[1]} />
              </div>
              <div className="flex between small muted" style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid var(--border)", gap: 8 }}>
                <span>
                  {g.linked_account_id ? `From ${String((accounts.data ?? []).find((x) => x.id === g.linked_account_id)?.name ?? "linked account")}` : "Updated by hand"}
                  {monthly ? <> · <b className="num">{inr(monthly)}</b>/month needed</> : null}
                </span>
                <span className="flex" style={{ gap: 10 }}>
                  {g.paused ? (
                    <button className="link-btn" onClick={async () => { await mutate(`/api/goals/${g.id}/resume`, "POST"); toast(`${String(g.name)} resumed`); }}>Resume</button>
                  ) : (
                    <button className="link-btn" title="Keep the goal and its savings, but stop counting it in what goals need each month" onClick={async () => { await mutate(`/api/goals/${g.id}/pause`, "POST"); toast(`${String(g.name)} paused`); }}>Pause</button>
                  )}
                  <button className="link-btn" onClick={async () => { await mutate(`/api/goals/${g.id}`, "PATCH", { archived: true }); toast(`${String(g.name)} closed`); }}>Close goal</button>
                </span>
              </div>
            </AnimeGoalCard>
          );
        })}
      </div>
      {showClosed && closedGoals.length > 0 && (
        <div className="card section">
          <div className="dt-cards">
            {closedGoals.map((g) => (
              <div className="dt-card flex between" key={g.id} style={{ gap: 10 }}>
                <div>
                  <div className="cell-main">{String(g.name)}</div>
                  <div className="cell-sub">Closed · target {Number(g.target_amount) > 0 ? inr(Number(g.target_amount)) : "not set"}</div>
                </div>
                <button className="btn sm" onClick={async () => { await mutate(`/api/goals/${g.id}`, "PATCH", { archived: false }); toast(`${String(g.name)} reopened`); }}>Reopen</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {gEd.element}
    </>
  );
}
