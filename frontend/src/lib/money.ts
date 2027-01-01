/** Types for the v29.9 "every rupee" endpoints. */
import type { FlowRow } from "@/components/charts/MoneySankey";

export type MoneyFlow = {
  month: string;
  sources: FlowRow[];
  uses: (FlowRow & { count: number })[];
  groups: { group: string; amount: number }[];
  total_in: number;
  total_out: number;
  kept: number;
  spent?: number;
  saved?: { saved: number; rate: number | null; invested: number; principal_repaid: number; kept: number; unexplained_out: number };
  from_savings: number;
  salary_recorded: boolean;
  reconciled_accounts: number;
  accounts_needing_balances: number;
  tracked_pct: number | null;
};

export type ReconRow = {
  account_id: number; name: string; kind: string; institution: string | null;
  opening: number | null; opening_date: string | null; opening_source: string;
  closing: number | null; closing_date: string | null; closing_source: string;
  money_in: number | null; money_out: number | null; expected: number | null; gap: number | null; rows: number;
  status: "ok" | "missing" | "untracked_out" | "untracked_in";
};
export type CloseData = {
  month: string; start: string; end: string; is_current: boolean;
  accounts: ReconRow[]; untracked_out: number; untracked_in: number;
  reconciled_count: number; missing_count: number; tracked_pct: number | null;
  checklist: { id: string; label: string; done: boolean; detail: string }[];
};

export type LeakItem = { kind: string; severity: "info" | "warning" | "error"; title: string; detail: string; amount: number | null; rows: Record<string, unknown>[] };
export type LeaksData = {
  month: string; items: LeakItem[]; loan_interest_12m: number;
  true_cost: {
    loans: { id: number; name: string; emi: number; rate: number | null; for_person: boolean; interest_12m: number; principal_12m: number; payments_12m: number; est_interest_now: number | null; est_principal_now: number | null }[];
    insurance_cover_yearly: number; ulip_premium_yearly: number; fees_12m: number;
  };
};

export type SafeToSpend = {
  today: string; next_salary: string; next_salary_source: string; days_left: number; spendable: number;
  accounts: { id: number; name: string; balance: number }[];
  dues: { description: string; due_date: string; amount: number; status: string; group: "card_bill" | "card_later" | "other" }[];
  due_total: number; safe: number; per_day: number; expected_from_friends: number; stale_balances: string[]; wrong_balances: string[];
  card_bills: { card: string; due_date: string; amount: number; basis: string }[];
  card_later: { card: string; due_date: string; amount: number }[];
  card_bills_total: number; card_later_total: number; other_total: number;
};

export type Buckets = {
  month: string; income: number;
  buckets: { bucket: "needs" | "wants" | "savings" | "unsorted"; amount: number; pct_of_income: number | null; target_pct: number | null; categories: { category: string; amount: number }[] }[];
  config: { needs: string[]; wants: string[] };
};

export type SalarySetting = { usual_amount?: number | null; salary_day?: number | null; counts_for_next_month?: boolean; next_month_from_day?: number | null; card_spends_when_due?: boolean; card_spends_by_bill_month?: boolean };
