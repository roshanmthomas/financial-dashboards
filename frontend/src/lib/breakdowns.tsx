/**
 * v29.18: breakdowns for hover / tap "how this adds up" cards, built only from
 * API data the page already has. Shared by every page so the same figure is
 * explained the same way everywhere.
 */
import type { Breakdown, BreakdownLine } from "@/components/Explain";
import { lines } from "@/components/Explain";
import type { CashflowMonth, Position } from "./types";

const LIAB: Record<string, string> = { loans: "Loans outstanding", credit_cards: "Credit card balances", payables: "You owe people" };
const ASSET: Record<string, string> = {
  bank: "Bank & cash", epf: "EPF", ppf: "PPF", nps: "NPS", mutual_funds: "Mutual funds", stocks: "Stocks", etfs: "ETFs",
  ulips: "ULIP fund values", deposits: "Fixed & recurring deposits", gold: "Gold", bonds: "Bonds", other: "Other investments",
};

const sorted = (rec: Record<string, number> | undefined, names: Record<string, string>, op: BreakdownLine["op"] = "+") =>
  Object.entries(rec ?? {})
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => ({ label: names[k] ?? k, value: v, op }));

export function assetsBd(p?: Position | null): Breakdown | null {
  if (!p) return null;
  return {
    title: "Total assets",
    lines: lines([...sorted(p.asset_breakdown, ASSET), { label: "Owed to you by people", value: p.receivables, op: "+" }], 12),
    total: { label: "Total assets", value: p.total_assets },
    foot: "Insurance cover is never an asset: only ULIP fund values count.",
  };
}

export function liabilitiesBd(p?: Position | null): Breakdown | null {
  if (!p) return null;
  return {
    title: "Total liabilities",
    lines: lines(sorted(p.liability_breakdown, LIAB)),
    total: { label: "Total liabilities", value: p.total_liabilities },
    foot: "Loans count outstanding principal. Card balances count each card once.",
  };
}

export function netWorthBd(p?: Position | null): Breakdown | null {
  if (!p) return null;
  return {
    title: "Net worth",
    formula: "Everything you own − everything you owe",
    lines: [
      { label: "Total assets", value: p.total_assets, op: "+" },
      { label: "Total liabilities", value: p.total_liabilities, op: "−" },
    ],
    total: { label: "Net worth", value: p.net_worth },
  };
}

export function investmentsBd(p?: Position | null): Breakdown | null {
  if (!p) return null;
  const rows = sorted(p.asset_breakdown, ASSET).filter((r) => r.label !== ASSET.bank);
  return {
    title: "Total investments",
    lines: lines(rows, 12),
    total: { label: "Total investments", value: p.total_investments },
    foot: "Everything you own except bank and cash balances and money people owe you.",
  };
}

/** One "saved" figure (29.16): invested + loan principal + kept in the bank. */
export function savedBd(m?: CashflowMonth | null, asRate = false): Breakdown | null {
  if (!m || !m.txn_count) return null;
  const rows: BreakdownLine[] = [
    { label: "Invested (SIPs, RDs, EPF/PPF, shares)", value: m.investment, op: "+" },
    { label: "Loan principal repaid", value: m.principal_repaid ?? 0, op: "+", note: "EMIs minus interest" },
    { label: "Kept in the bank", value: m.kept ?? Math.max(0, m.cash_left ?? 0), op: "+" },
  ];
  return {
    title: asRate ? "Savings rate" : "Saved this month",
    formula: asRate ? "Saved ÷ income" : "Invested + loan principal + what stayed in the bank",
    lines: rows,
    total: { label: "Saved", value: m.savings },
    foot: (
      <>
        Income {fmtInr(m.income)}
        {m.savings_rate != null ? <> · rate {m.savings_rate.toFixed(1)}%</> : null}
        {m.unexplained_out ? <> · {fmtInr(m.unexplained_out)} left the bank with no record and is not counted as saved.</> : null}
      </>
    ),
  };
}

export function cashLeftBd(m?: CashflowMonth | null): Breakdown | null {
  if (!m || !m.txn_count) return null;
  return {
    title: "Left after everything recorded",
    lines: [
      { label: "Income", value: m.income, op: "+" },
      { label: "Spending", value: m.expenses, op: "−" },
      { label: "Invested", value: m.investment, op: "−" },
      { label: "Loan EMIs", value: m.loan_payment, op: "−" },
    ],
    total: { label: "Left", value: m.cash_left ?? m.income - m.expenses - m.investment - m.loan_payment },
  };
}

export type PlanLike = {
  income: number; spent: number; invested: number; emis: number; repaid_people: number; still_due: number;
  own_share?: number; friends_cover?: number; left: number; expected_salary?: number | null;
  pay: { cards_total: number; cards_unpaid: number; bank_spent: number; invested: number; emis: number; still_due: number; cover: number };
};

/** "Left this month" (money.month_plan). */
export function leftBd(plan?: PlanLike | null, title = "Left this month"): Breakdown | null {
  if (!plan) return null;
  return {
    title,
    formula: "Money in − card bills due this month − what leaves the bank",
    lines: lines([
      { label: "Money in", value: plan.income, op: "+" },
      { label: "Card bills due this month", value: plan.pay.cards_total, op: "−", note: "last month's swipes" },
      { label: "Paid by UPI, bank or cash", value: plan.pay.bank_spent, op: "−" },
      { label: "SIPs and investments paid", value: plan.pay.invested, op: "−" },
      { label: "Loan EMIs paid", value: plan.pay.emis, op: "−" },
      { label: "Paid back to people", value: plan.repaid_people, op: "−" },
      { label: "Still to pay from the bank", value: plan.pay.still_due, op: "−", tone: "neg" },
      { label: "Your share of chits", value: plan.own_share ?? 0, op: "−" },
      { label: "People pay you back", value: plan.pay.cover, op: "+", tone: "pos" },
    ], 10),
    total: { label: title, value: plan.left },
    foot: plan.expected_salary ? `Salary not recorded yet; usual ${fmtInr(plan.expected_salary)} is not counted.` : undefined,
  };
}

/** A list of {label, amount} rows that add up to a total. */
export function listBd(title: React.ReactNode, rows: { label: React.ReactNode; amount: number; note?: React.ReactNode }[], total?: number | null, foot?: React.ReactNode, max = 9): Breakdown | null {
  if (!rows.length && total == null) return null;
  const sum = rows.reduce((s, r) => s + r.amount, 0);
  return {
    title,
    lines: lines(rows.map((r) => ({ label: r.label, value: r.amount, op: "+" as const, note: r.note })), max),
    total: { label: "Total", value: total ?? sum },
    foot,
  };
}

/** Lines with their own ops and a total. */
export function calcBd(title: React.ReactNode, rows: BreakdownLine[], total: { label: React.ReactNode; value: number | null | undefined; pct?: boolean; plain?: boolean }, opts: { formula?: React.ReactNode; foot?: React.ReactNode; noBars?: boolean } = {}): Breakdown {
  return { title, lines: lines(rows, 12), total, ...opts };
}

const fmtInr = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;
