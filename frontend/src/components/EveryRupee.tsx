"use client";
import Link from "next/link";
import { Droplets, GitFork } from "lucide-react";
import { useApi } from "@/lib/api";
import { inr, monthKey, pct } from "@/lib/format";
import type { LeaksData, MoneyFlow } from "@/lib/money";
import { SafeToSpendTile } from "./SafeToSpend";
import { StatTile } from "./visuals";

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
      />
      <StatTile
        icon={Droplets}
        tone={urgent ? "warn" : "teal"}
        label="Leaks to fix"
        value={leaks ? String(leaks.items.length) : "…"}
        sub={
          <>
            {leaks?.items.slice(0, 2).map((i) => i.title).join(", ") || "None found"} · <Link href="/leaks">See all</Link>
          </>
        }
      />
    </div>
  );
}
