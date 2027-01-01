export type Comparison = { previous: number; change: number; change_pct: number | null } | null;
export type Kpi = { value: number | null; comparison: Comparison; spark: number[] | null; lower_is_better?: boolean; period?: string; compare_label?: string };

export type AllocationSlice = { key: string; label: string; value: number; pct: number | null };

export type Position = {
  total_assets: number;
  total_liabilities: number;
  net_worth: number;
  total_investments: number;
  tracked_assets: number;
  receivables: number;
  payables: number;
  emergency_fund: number | null;
  loan_outstanding: number;
  card_outstanding: number;
  allocation: AllocationSlice[];
  asset_breakdown: Record<string, number>;
  liability_breakdown: Record<string, number>;
  portfolio_invested: number;
  portfolio_value: number;
};

export type Overview = {
  as_of: string;
  month: string;
  /** v29.25: a past month picked in the header */
  is_past_month?: boolean;
  position_basis?: "today" | "snapshot";
  position_snapshot_date?: string | null;
  previous_snapshot_date: string | null;
  kpis: Record<
    "net_worth" | "total_investments" | "total_assets" | "total_liabilities" | "monthly_income" | "monthly_expenses",
    Kpi
  >;
  secondary: {
    monthly_savings: number;
    left_this_month?: number;
    still_due?: number;
    commitments_total?: number;
    savings_rate: number | null;
    last_month_savings: number | null;
    last_month_savings_rate: number | null;
    sip_commitments: number | null;
    sip_count: number;
    receivables: number;
    receivables_overdue?: number;
    loan_outstanding: number;
    emergency_fund: number | null;
  };
  position: Position;
  history_points: number;
};

export type HistoryPoint = {
  month: string;
  snapshot_date: string;
  total_assets: number;
  total_liabilities: number;
  net_worth: number;
  total_investments: number;
  invested_amount: number;
  market_value: number;
};

export type CashflowMonth = {
  month: string;
  income: number;
  investment: number;
  cash_left?: number;
  kept?: number;
  principal_repaid?: number;
  unexplained_out?: number;
  loan_payment: number;
  expenses: number;
  savings: number;
  savings_rate: number | null;
  txn_count: number;
};

export type MonthSummary = CashflowMonth & {
  categories: { category: string; amount: number }[];
  investment_categories: { category: string; amount: number }[];
};

export type HoldingRow = {
  id: number;
  name: string;
  symbol: string | null;
  asset_class: string;
  sub_category: string | null;
  broker_or_amc: string | null;
  units: number | null;
  current_price: number | null;
  currency: string;
  fx_rate: number | null;
  invested: number;
  current_value: number;
  gain: number;
  return_pct: number | null;
  valued_at_cost: boolean;
  price_as_of: string | null;
  weight_pct: number | null;
};

export type Portfolio = {
  holdings: HoldingRow[];
  by_class: { asset_class: string; invested: number; current_value: number; gain: number; return_pct: number | null; count: number }[];
  totals: { invested: number; current_value: number; gain: number; return_pct: number | null; count: number; valued_at_cost_count: number };
};

export type Obligation = {
  source: string;
  source_id: number;
  due_date: string;
  description: string;
  kind: string;
  amount: number;
  confirmed: boolean;
  estimated: boolean;
  note: string | null;
  pay_card_id?: number | null;
  pay_account_id?: number | null;
  pay_from?: string | null;
  autopay?: boolean;
  auto_paid?: boolean;
  failed?: boolean;
  status: "paid" | "overdue" | "due_today" | "due_soon" | "upcoming";
  days_remaining: number;
  paid_on?: string | null;
  linked_emis?: number;
  matched?: boolean;
  matched_txn_id?: number | null;
};

export type CreditSummary = {
  closed_cards?: { id: number; name: string; last4: string | null; notes: string | null }[];
  groups: {
    id: number;
    bank: string;
    shared_limit: number;
    outstanding: number;
    available: number;
    utilisation_pct: number | null;
    level: string;
    emi_balance?: number;
    utilisation_with_emis_pct?: number | null;
    cards: {
      id: number;
      name: string;
      last4: string | null;
      network: string | null;
      billing_day: number | null;
      due_day: number | null;
      outstanding: number;
      statement_due: number | null;
      last_paid?: { amount: number | null; paid_on: string | null; due_date: string } | null;
      current_due?: { amount: number; due_date: string; basis: "statement" | "cycle_so_far" | "month_so_far" | "estimated"; parts?: { label: string; amount: number; note?: string }[] } | null;
      emi_balance?: number;
      emi_balances?: { name: string; amount: number }[];
      outstanding_as_of: string | null;
      share_of_group_pct: number | null;
    }[];
  }[];
  totals: { total_limit: number; outstanding: number; available: number; utilisation_pct: number | null; level: string; card_count: number; bank_count: number; emi_balance?: number; utilisation_with_emis_pct?: number | null };
};

export type LoanRow = {
  id: number;
  interest_only?: boolean;
  renewal_date?: string | null;
  yearly_interest?: number | null;
  recorded_emis?: { due_date: string; transaction_id: number; paid_on: string }[];
  interest_estimate?: { interest_to_date: number; interest_left: number; interest_total: number } | null;
  name: string;
  lender: string | null;
  loan_type: string;
  principal: number;
  outstanding_principal: number;
  repaid_principal: number;
  progress_pct: number | null;
  interest_rate: number | null;
  emi_amount: number;
  emi_day: number;
  status: string;
  next_due_date: string | null;
  /** Unpaid EMIs whose date has passed (within the last month), oldest first. */
  overdue_due_dates?: string[];
  payments_count: number;
  total_paid: number;
  interest_paid: number;
  tenure_months: number | null;
  start_date: string | null;
  effective_emi_day: number;
  end_date: string | null;
  remaining_months: number | null;
  emis_done: number | null;
  repayment_mode: string | null;
  account_id: number | null;
  card_id: number | null;
  card_name: string | null;
  for_person_id: number | null;
  person_name: string | null;
  friend: FriendEmi | null;
};

export type FriendEmi = {
  loan_id: number;
  loan_name: string;
  loan_status: string;
  person_id: number;
  person_name: string | null;
  repayment_mode: string | null;
  card_id: number | null;
  card_name: string | null;
  monthly_share: number;
  instalments_total: number;
  instalments_received: number;
  instalments_pending: number;
  total_owed: number;
  received: number;
  remaining: number;
  next_due_date: string | null;
  overdue: boolean;
  pending_due_dates: string[];
  ready: boolean;
};

export type BillItem = {
  loan_id: number;
  loan_name: string;
  emi_amount: number;
  emi_due_date: string | null;
  emi_already_paid: boolean;
  estimated_interest: number;
  interest_rate: number | null;
  outstanding_principal: number;
  person_id: number | null;
  person_name: string | null;
  friend_due_date: string | null;
  friend_amount: number | null;
};

export type PersonBalance = {
  id: number;
  name: string;
  relationship_label: string | null;
  archived: boolean;
  lent: number;
  lent_via_loans: number;
  borrowed: number;
  settled_received: number;
  settled_paid: number;
  offset: number;
  net: number;
  receivable: number;
  payable: number;
  last_activity: string | null;
};

export type SipStatus = "active" | "paused" | "pause_scheduled" | "stopped" | "ended";
export type SipSummary = {
  sips: { id: number; name: string; asset_class: string; amount: number; frequency: string; monthly_equivalent: number; day_of_month: number; confirmed: boolean; status: SipStatus; next_due: string | null; pct: number | null }[];
  monthly_total: number;
  count: number;
  paused_count: number;
};
export type SipScheduleRow = {
  id: number;
  name: string;
  asset_class: string;
  amount: number;
  frequency: string;
  day_of_month: number;
  active: boolean;
  confirmed: boolean;
  end_date: string | null;
  paused_from: string | null;
  paused_until: string | null;
  status: SipStatus;
  next_due: string | null;
  skipped: string[];
  [key: string]: unknown;
};

export type QualityCheck = { severity: "info" | "warning" | "error"; area: string; title: string; detail: string; count: number | null };

// Generic record from CRUD endpoints.
export type Row = Record<string, unknown> & { id: number };
