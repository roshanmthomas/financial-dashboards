"use client";
import Link from "next/link";
import { Droplets, GitFork } from "lucide-react";
import { useApi } from "@/lib/api";
import { inr, monthKey, pct } from "@/lib/format";
import type { LeaksData, MoneyFlow } from "@/lib/money";
import { SafeToSpendTile } from "./SafeToSpend";
import { StatTile } from "./visuals";
import { lines } from "./Explain";

/** Overview row (v29.9): safe to spend, how much of the month is explained, leaks. */
export function EveryRupeeRow() {
  const m = monthKey();
  const flow = useApi<MoneyFlow>(`/api/money/flow?month=${m}`).data;
  const leaks = useApi<LeaksData>(`/api/money/leaks?month=${m}`).data;
  const gap = flow?.uses.find((u) => u.key === "gap:out")?.amount ?? 0;
  const urgent = leaks?.items.filter((i) => i.severity !== "info").length ?? 0;
  return (
    <div className="grid g-3 section">
      <SafeToSpendTile />
      <StatTile
        icon={GitFork}
        tone={gap > 0 ? "neg" : "olive"}
        label="This month, explained"
        value={flow?.tracked_pct != null ? pct(flow.tracked_pct, 0) : flow ? (flow.salary_recorded ? "Add balances" : "Add salary") : "…"}
        sub={
          <>
            {gap > 0 ? <>{inr(gap)} left the bank unrecorded · </> : flow && !flow.salary_recorded ? "Salary not recorded yet · " : null}
            <Link href="/money-flow">Where money went</Link>
          </>
        }
        meter={flow?.tracked_pct != null ? { value: flow.tracked_pct, label: "Money out explained" } : undefined}
        breakdown={flow ? {
          title: "Money out, explained",
          formula: "Recorded money out ÷ (recorded + unrecorded)",
          lines: lines(flow.uses.filter((u) => u.key !== "kept" && u.key !== "due").map((u) => ({ label: u.label, value: u.amount, op: "" as const, tone: u.key === "gap:out" ? ("neg" as const) : undefined })), 10),
          total: flow.tracked_pct != null ? { label: "Explained", value: flow.tracked_pct, pct: true } : undefined,
          foot: "Unrecorded = bank balances fell by more than the rows say (Month-end close).",
        } : null}
      />
      <StatTile
        icon={Droplets}
        tone={urgent ? "warn" : "teal"}
        label="Leaks to fix"
        value={leaks ? String(leaks.items.length) : "…"}
        breakdown={leaks?.items.length ? { title: "Leaks found this month", lines: leaks.items.map((i) => ({ label: i.title, value: i.amount, op: "" as const, tone: i.severity === "error" ? ("neg" as const) : undefined })) } : null}
        sub={
          <>
            {leaks?.items.slice(0, 2).map((i) => i.title).join(", ") || "None found"} · <Link href="/leaks">See all</Link>
          </>
        }
      />
    </div>
  );
}
