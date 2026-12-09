"use client";
import { useEffect, useState } from "react";
import { toast } from "@/components/Toast";
import { ChartCard } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import type { SalarySetting } from "@/lib/money";

/* --------------------------------------------------------------- salary */
export function SalaryCard() {
  const { data } = useApi<SalarySetting>("/api/settings/salary");
  const [amt, setAmt] = useState("");
  const [day, setDay] = useState("");
  const [nextMonth, setNextMonth] = useState(false);
  const [fromDay, setFromDay] = useState("25");
  const [cardWhenDue, setCardWhenDue] = useState(false);
  useEffect(() => {
    if (data) {
      setAmt(data.usual_amount ? String(data.usual_amount) : "");
      setDay(data.salary_day ? String(data.salary_day) : "");
      setNextMonth(!!data.counts_for_next_month);
      setFromDay(data.next_month_from_day ? String(data.next_month_from_day) : "25");
      setCardWhenDue(data.card_spends_by_bill_month === true);
    }
  }, [data]);
  const save = async () => {
    try {
      await mutate("/api/settings/salary", "PUT", {
        usual_amount: amt ? Number(amt) : null,
        salary_day: day ? Number(day) : null,
        counts_for_next_month: nextMonth,
        next_month_from_day: nextMonth ? Number(fromDay || 25) : null,
        card_spends_by_bill_month: cardWhenDue,
      });
      toast("Salary details saved");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <ChartCard title="Salary" subtitle="Your take-home changes month to month, so you add the real amount each month in Quick add. These two settings only prefill it and time “safe to spend”.">
      <div className="sheet-grid">
        <div className="field">
          <label htmlFor="sal-amt">Usual take-home (₹)</label>
          <input id="sal-amt" className="input" type="number" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="e.g. your last month's credit" />
        </div>
        <div className="field">
          <label htmlFor="sal-day">Salary day</label>
          <input id="sal-day" className="input" type="number" min={1} max={31} value={day} onChange={(e) => setDay(e.target.value)} placeholder="1–31" />
        </div>
      </div>
      <label className="check" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={nextMonth} onChange={(e) => setNextMonth(e.target.checked)} />
        <span>
          <strong>Salary paid at month-end is for next month.</strong> A salary credited on or after day{" "}
          <input className="input" type="number" min={1} max={31} value={fromDay} onChange={(e) => setFromDay(e.target.value)} style={{ width: 64, height: 28, display: "inline-block", padding: "0 6px" }} aria-label="From day" disabled={!nextMonth} />{" "}
          counts as the next month&apos;s income (e.g. 28 Dec pays for January). Your bank balance still moves on the day it arrives.
        </span>
      </label>
      <label className="check" style={{ marginTop: 10 }}>
        <input type="checkbox" checked={cardWhenDue} onChange={(e) => setCardWhenDue(e.target.checked)} />
        <span>
          <strong>Count card spends in the month their bill is due</strong> (off by default). Off: every card spend counts in your monthly expense on the day you spent it, and the card bill still follows its own due date on Credit Cards and Upcoming Obligations. On: a spend on 8 Dec on a card with statement on the 25th and due on the 13th counts in January instead.
        </span>
      </label>
      <div className="flex" style={{ marginTop: 10, gap: 8 }}>
        <button className="btn primary sm" onClick={save}>Save</button>
        <span className="muted small">Quick add → Income shows a one-tap “Salary” button with this amount.</span>
      </div>
    </ChartCard>
  );
}
