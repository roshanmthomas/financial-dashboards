"use client";
/** v29.28: ways to spend less next month. Tick what you will do; the total and your goal follow. */
import Link from "next/link";
import { Check, PiggyBank } from "lucide-react";
import { useEffect, useState } from "react";
import { mutate } from "@/lib/api";
import { fmtMonth, inr, pct } from "@/lib/format";
import { toast } from "./Toast";
import { ChartCard, EmptyState } from "./ui";
import type { MonthData } from "./MonthStatement";

type Idea = MonthData["save_more"]["ideas"][number];

export function SaveMore({ data, month }: { data: MonthData["save_more"]; month: string }) {
  const id = (i: Idea) => `${i.kind}:${i.category}:${i.title}`;
  const [off, setOff] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => setOff([]), [data.based_on]);
  const picked = data.ideas.filter((i) => !off.includes(id(i)));
  const total = picked.reduce((s, i) => s + i.save, 0);
  const src = fmtMonth(data.based_on, true);
  const setLimit = async (i: Idea) => {
    setBusy(id(i));
    try {
      if (i.budget_id) await mutate(`/api/budgets/${i.budget_id}`, "PATCH", { monthly_amount: i.target });
      else await mutate("/api/budgets", "POST", { category: i.category, monthly_amount: i.target, scope: "all" });
      toast(`${i.category} limit set to ${inr(i.target)} a month`);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <ChartCard
      title="Spend less next month"
      subtitle={`From what you spent in ${src}${data.based_on !== month ? ", the last full month" : ""}. Untick anything you don't want to change.`}
    >
      {data.ideas.length === 0 ? (
        <EmptyState compact icon={PiggyBank} title="Nothing stands out to cut" description={`No fees, unusual spending or repeat charges found in ${src}.`} />
      ) : (
        <>
          <ul className="ideas">
            {data.ideas.map((i) => {
              const on = !off.includes(id(i));
              return (
                <li key={id(i)} className={on ? "on" : ""}>
                  <button type="button" role="checkbox" aria-checked={on} aria-label={i.title} className="idea-tick" onClick={() => setOff((o) => (on ? [...o, id(i)] : o.filter((x) => x !== id(i))))}>{on && <Check size={15} aria-hidden />}</button>
                  <div className="idea-text">
                    <b>{i.title}</b>
                    <small>
                      {i.kind === "above_usual" ? <>You spent {inr(i.spent)}; your usual is {inr(i.usual)}</>
                        : i.kind === "trim" ? <>You spent {inr(i.spent)}. A 20% cut is only an example</>
                          : i.kind === "fees" ? <>{i.detail}</>
                            : <>{inr(i.spent)} every month</>}
                    </small>
                    {(i.kind === "above_usual" || i.kind === "trim") && (
                      i.budget === i.target ? <small className="pos">Limit of {inr(i.target)} is set</small>
                        : <button type="button" className="link-btn" disabled={busy !== null} onClick={() => setLimit(i)}>{i.budget ? `Change limit from ${inr(i.budget)} to ${inr(i.target)}` : `Set a ${inr(i.target)} limit`}</button>
                    )}
                  </div>
                  <b className="num idea-save">{inr(i.save)}</b>
                </li>
              );
            })}
          </ul>
          <div className="ideas-total">
            <div>
              <b>You could keep</b>
              {data.goal && total > 0 && <small>{pct(Math.min(100, (total / data.goal.remaining) * 100), 0)} of the {inr(data.goal.remaining)} still needed for <Link href="/goals">{data.goal.name}</Link></small>}
            </div>
            <b className="num stmt-big pos">{inr(total)}</b>
          </div>
        </>
      )}
    </ChartCard>
  );
}
