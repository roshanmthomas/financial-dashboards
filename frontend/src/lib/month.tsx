"use client";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { fmtMonth, monthKey, shiftMonth } from "./format";

/**
 * One month for the whole app (v29.9): change it on any page and every page
 * that shows a month follows. Kept for the browser session only, so a new day
 * opens on the current month.
 */
const KEY = "kosh.month";
const EVT = "kosh:month";

function read(): string {
  try {
    const v = window.sessionStorage.getItem(KEY);
    if (v && /^\d{4}-\d{2}$/.test(v)) return v;
  } catch {
    /* storage unavailable */
  }
  return monthKey();
}

export function useGlobalMonth(): [string, (m: string) => void] {
  const [month, setLocal] = useState<string>(() => (typeof window === "undefined" ? monthKey() : read()));
  useEffect(() => {
    const on = () => setLocal(read());
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  const set = useCallback((m: string) => {
    try {
      window.sessionStorage.setItem(KEY, m);
    } catch {
      /* ignore */
    }
    setLocal(m);
    window.dispatchEvent(new Event(EVT));
  }, []);
  return [month, set];
}

/** How far ahead a month can be picked: planned bills are known, spends are not. */
export const FUTURE_MONTHS = 12;
const PAST_MONTHS = 36;

/**
 * Previous / next buttons around a month list. The list is a native <select>,
 * so phones open their own large picker.
 */
export function MonthPicker({ month, onChange, className, futureMonths = FUTURE_MONTHS }: { month: string; onChange: (m: string) => void; className?: string; futureMonths?: number }) {
  const current = monthKey();
  const last = shiftMonth(current, futureMonths);
  const options = Array.from({ length: PAST_MONTHS + futureMonths + 1 }, (_, i) => shiftMonth(last, -i));
  if (!options.includes(month)) options.push(month);
  return (
    <div className={`month-picker ${className ?? ""}`} role="group" aria-label="Month">
      <button className="month-step" onClick={() => onChange(shiftMonth(month, -1))} aria-label="Previous month"><ChevronLeft size={20} aria-hidden /></button>
      <span className="month-select">
        <select value={month} onChange={(e) => onChange(e.target.value)} aria-label="Choose a month">
          {options.map((m) => (
            <option key={m} value={m}>{fmtMonth(m, true)}{m === current ? " (this month)" : ""}</option>
          ))}
        </select>
        <strong key={month} className="month-flip" aria-hidden>{fmtMonth(month, true)}<ChevronDown size={16} /></strong>
      </span>
      <button className="month-step" onClick={() => onChange(shiftMonth(month, 1))} aria-label="Next month" disabled={month >= last}><ChevronRight size={20} aria-hidden /></button>
      {month !== current && (
        <button className="btn sm month-today" onClick={() => onChange(current)}>This month</button>
      )}
    </div>
  );
}

/** Past, running or not started yet: decides the wording around a month's figures. */
export function monthState(month: string): "past" | "current" | "future" {
  const now = monthKey();
  return month === now ? "current" : month < now ? "past" : "future";
}
