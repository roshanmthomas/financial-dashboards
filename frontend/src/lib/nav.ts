import type { LucideIcon } from "lucide-react";
import {
  ArrowLeftRight, BarChart3, CalendarCheck, CalendarClock, CalendarDays, CreditCard, Database, Droplets, Flag, GitFork, HandCoins,
  Landmark, LayoutDashboard, LineChart, ListChecks, MailCheck, MoreHorizontal, PieChart, PiggyBank, Receipt, ReceiptIndianRupee,
  Repeat, ScrollText, ShieldCheck, Sparkles, Target, TrendingUp, Users, Wallet,
} from "lucide-react";

export type NavItem = { href: string; label: string; tab: string; icon: LucideIcon; description: string };
/**
 * v29.28: seven sections in the sidebar; the pages of a section are tabs across
 * the top. `scope` is the rule the whole app follows:
 *   month = every figure on every tab is for the month picked in the month bar
 *   today = figures as they stand today; picking a month never changes them
 */
export type Hub = { key: string; label: string; hint: string; icon: LucideIcon; scope: "month" | "today" | "none"; items: NavItem[] };

export const HUBS: Hub[] = [
  {
    key: "home", label: "Home", hint: "Where you stand today", icon: LayoutDashboard, scope: "none",
    items: [{ href: "/", label: "Home", tab: "Home", icon: LayoutDashboard, description: "Where you stand today, and what is coming up" }],
  },
  {
    key: "month", label: "My Month", hint: "Pick a month, see everything", icon: CalendarDays, scope: "month",
    items: [
      { href: "/month", label: "Month Summary", tab: "Summary", icon: CalendarCheck, description: "Money in, money out and what was left" },
      { href: "/expenses", label: "Expenses", tab: "Spending", icon: Receipt, description: "What you spent, by category, day and how you paid" },
      { href: "/money-flow", label: "Where Money Went", tab: "Where it went", icon: GitFork, description: "Every rupee in and where it went" },
      { href: "/transactions", label: "Transactions", tab: "Transactions", icon: ArrowLeftRight, description: "Every entry: income, spending, investments and transfers" },
      { href: "/bills", label: "Bills of the Month", tab: "Bills", icon: CalendarClock, description: "SIPs, EMIs, premiums, card bills and settling with people" },
      { href: "/budgets", label: "Budgets", tab: "Budgets", icon: Target, description: "Monthly spending limits and how much is left" },
      { href: "/close", label: "Month-end Close", tab: "Month-end check", icon: ListChecks, description: "Match bank balances, find unrecorded money, import statements" },
    ],
  },
  {
    key: "have", label: "What I Have", hint: "Bank, investments, insurance", icon: Wallet, scope: "today",
    items: [
      { href: "/accounts", label: "Accounts & Net Worth", tab: "Bank & net worth", icon: Wallet, description: "Balances, snapshots and net-worth history" },
      { href: "/investments", label: "Investments", tab: "Investments", icon: TrendingUp, description: "Holdings, SIPs and portfolio performance" },
      { href: "/deposits", label: "Post Office RDs", tab: "Post Office RDs", icon: PiggyBank, description: "Recurring deposits, maturity dates and values" },
      { href: "/insurance", label: "Insurance", tab: "Insurance", icon: ShieldCheck, description: "Policies, premiums and ULIP fund values" },
      { href: "/allocation", label: "Investment Allocation", tab: "Allocation", icon: PieChart, description: "Actual allocation against your targets" },
      { href: "/portfolio-review", label: "Portfolio Review", tab: "Portfolio review", icon: LineChart, description: "Winners, laggards and concentration" },
    ],
  },
  {
    key: "owe", label: "What I Owe", hint: "Upcoming bills, loans, cards", icon: HandCoins, scope: "today",
    items: [
      { href: "/obligations", label: "Upcoming Obligations", tab: "Upcoming bills", icon: CalendarClock, description: "SIPs, EMIs, premiums and card payments still to pay" },
      { href: "/autopay", label: "Autopay & Subscriptions", tab: "Autopay", icon: Repeat, description: "What is paid by itself, from which card or bank, and card dates" },
      { href: "/loans", label: "Loans & EMIs", tab: "Loans & EMIs", icon: Landmark, description: "Outstanding principal and repayment progress" },
      { href: "/credit-cards", label: "Credit Cards", tab: "Credit cards", icon: CreditCard, description: "Shared limits, balances and utilisation" },
      { href: "/people", label: "People & Settlements", tab: "People", icon: Users, description: "Who owes you, whom you owe, and marking money as received or paid" },
    ],
  },
  {
    key: "plan", label: "Plan Ahead", hint: "Goals, retirement, tax", icon: Flag, scope: "today",
    items: [
      { href: "/goals", label: "Goals", tab: "Goals", icon: Target, description: "What you are saving for and how far you are" },
      { href: "/plan", label: "Plan", tab: "Retirement & plan", icon: Flag, description: "Goal funding plan from your actual savings" },
      { href: "/forecast", label: "Forecast", tab: "Forecast", icon: BarChart3, description: "Forward projection from current position" },
      { href: "/tax", label: "Tax", tab: "Tax", icon: ReceiptIndianRupee, description: "Tax year 2026-27: regimes, deductions and capital gains" },
      { href: "/leaks", label: "Leaks & True Cost", tab: "Leaks to fix", icon: Droplets, description: "Repeat charges, fees, interest and spending spikes" },
    ],
  },
  {
    key: "ask", label: "Ask Kosh", hint: "Ask in plain words", icon: Sparkles, scope: "none",
    items: [{ href: "/ask", label: "Ask Kosh", tab: "Ask Kosh", icon: Sparkles, description: "Ask about your money in plain words" }],
  },
  {
    key: "more", label: "More", hint: "Email, reports, settings", icon: MoreHorizontal, scope: "none",
    items: [
      { href: "/inbox", label: "Email Inbox", tab: "Email inbox", icon: MailCheck, description: "Transactions read from your alert emails, 3 times a day" },
      { href: "/reports", label: "Reports & Audit", tab: "Reports", icon: ScrollText, description: "Printable reports and data-quality checks" },
      { href: "/data", label: "Data, Import & Settings", tab: "Settings & data", icon: Database, description: "Backups, import, security, integrations and preferences" },
    ],
  },
];

/** v29.29: each page of a section has its own colour, the same on its tab and in the sidebar. */
const TINTS = ["var(--c1)", "var(--c3)", "var(--c2)", "var(--c7)", "var(--c5)", "var(--c6)", "var(--c8)"];
export const tintOf = (index: number) => TINTS[index % TINTS.length];

export const ALL_PAGES: NavItem[] = HUBS.flatMap((h) => h.items);

export function pageFor(pathname: string): NavItem {
  const exact = ALL_PAGES.find((p) => p.href === pathname);
  if (exact) return exact;
  const pre = ALL_PAGES.filter((p) => p.href !== "/" && pathname.startsWith(p.href)).sort((a, b) => b.href.length - a.href.length)[0];
  return pre ?? ALL_PAGES[0];
}

export function hubFor(pathname: string): Hub {
  const href = pageFor(pathname).href;
  return HUBS.find((h) => h.items.some((i) => i.href === href)) ?? HUBS[0];
}

/** The sidebar section a page belongs to (used for header breadcrumbs and page heroes). */
export function groupFor(pathname: string): string {
  return hubFor(pathname).label;
}

/** Pages where every figure follows the picked month (the month bar shows on exactly these). */
export const MONTH_PAGES = new Set(HUBS.filter((h) => h.scope === "month").flatMap((h) => h.items.map((i) => i.href)));
