import type { LucideIcon } from "lucide-react";
import {
  ArrowLeftRight,
  BarChart3,
  CalendarClock,
  CreditCard,
  Database,
  Flag,
  GitFork,
  Receipt,
  ListChecks,
  MailCheck,
  ReceiptIndianRupee,
  Droplets,

  Landmark,
  Sparkles,
  LayoutDashboard,
  LineChart,
  PieChart,
  PiggyBank,
  ScrollText,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon; description: string };
export type NavGroup = { label: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { href: "/", label: "Overview", icon: LayoutDashboard, description: "Your complete financial position at a glance" },
      { href: "/ask", label: "Ask Kosh", icon: Sparkles, description: "Ask about your money in plain words" },
    ],
  },
  {
    label: "Money",
    items: [
      { href: "/money-flow", label: "Where Money Went", icon: GitFork, description: "Every rupee in and where it went, month by month" },
      { href: "/inbox", label: "Email Inbox", icon: MailCheck, description: "Transactions read from your alert emails, 3 times a day" },
      { href: "/close", label: "Month-end Close", icon: ListChecks, description: "Match bank balances, find unrecorded money, import statements" },
      { href: "/expenses", label: "Expenses", icon: Receipt, description: "What you spent, by category, day and how you paid" },
      { href: "/transactions", label: "Transactions & Cash Flow", icon: ArrowLeftRight, description: "Income, spending, investments and transfers" },
      { href: "/accounts", label: "Accounts & Net Worth", icon: Wallet, description: "Balances, snapshots and net-worth history" },
      { href: "/budgets", label: "Goals & Budgets", icon: Target, description: "Financial goals and monthly spending limits" },
      { href: "/leaks", label: "Leaks & True Cost", icon: Droplets, description: "Repeat charges, fees, interest and spending spikes" },
      { href: "/tax", label: "Tax", icon: ReceiptIndianRupee, description: "Tax year 2026-27: regimes, deductions and capital gains" },
    ],
  },
  {
    label: "Wealth",
    items: [
      { href: "/investments", label: "Investments", icon: TrendingUp, description: "Holdings, SIPs and portfolio performance" },
      { href: "/allocation", label: "Investment Allocation", icon: PieChart, description: "Actual allocation against your targets" },
      { href: "/portfolio-review", label: "Portfolio Review", icon: LineChart, description: "Winners, laggards and concentration" },
      { href: "/deposits", label: "Post Office RDs", icon: PiggyBank, description: "Recurring deposits, maturity dates and values" },
      { href: "/insurance", label: "Insurance", icon: ShieldCheck, description: "Policies, premiums and ULIP fund values" },
    ],
  },
  {
    label: "Liabilities",
    items: [
      { href: "/loans", label: "Loans & EMIs", icon: Landmark, description: "Outstanding principal and repayment progress" },
      { href: "/credit-cards", label: "Credit Cards", icon: CreditCard, description: "Shared limits, balances and utilisation" },
      { href: "/people", label: "People & Settlements", icon: Users, description: "Receivables, payables and settlements" },
      { href: "/obligations", label: "Upcoming Obligations", icon: CalendarClock, description: "SIPs, EMIs, premiums and card payments" },
    ],
  },
  {
    label: "Planning",
    items: [
      { href: "/plan", label: "Plan", icon: Flag, description: "Goal funding plan from your actual savings" },
      { href: "/forecast", label: "Forecast", icon: BarChart3, description: "Forward projection from current position" },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/reports", label: "Reports & Audit", icon: ScrollText, description: "Monthly reports and data-quality checks" },
      { href: "/data", label: "Data, Import & Settings", icon: Database, description: "Backups, import, security, integrations and preferences" },
    ],
  },
];

export const ALL_PAGES: NavItem[] = NAV.flatMap((g) => g.items);

export function pageFor(pathname: string): NavItem {
  const exact = ALL_PAGES.find((p) => p.href === pathname);
  if (exact) return exact;
  const pre = ALL_PAGES.filter((p) => p.href !== "/" && pathname.startsWith(p.href)).sort((a, b) => b.href.length - a.href.length)[0];
  return pre ?? ALL_PAGES[0];
}


/** The sidebar group a page belongs to (used for header breadcrumbs and page heroes). */
export function groupFor(pathname: string): string {
  const href = pageFor(pathname).href;
  return NAV.find((g) => g.items.some((i) => i.href === href))?.label ?? "Overview";
}

/** Pages that follow the one global month (header month picker shows on these). */
export const MONTH_PAGES = new Set(["/", "/ask", "/money-flow", "/close", "/expenses", "/transactions", "/budgets", "/leaks", "/reports"]);
