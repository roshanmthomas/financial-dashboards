/** Field definitions used by the generic entry/edit forms. */
export type Option = { value: string; label: string };
export type Lookup = "accounts" | "people" | "card-groups" | "holdings" | "insurance-policies" | "loans" | "credit-cards";
export const PAYMENT_METHODS: Option[] = [
  { value: "upi", label: "UPI" },
  { value: "card", label: "Credit card" },
  { value: "cash", label: "Cash" },
  { value: "netbanking", label: "Net banking / NEFT" },
  { value: "auto_debit", label: "Auto-debit" },
  { value: "cheque", label: "Cheque" },
  { value: "other", label: "Other" },
];

export type Field = {
  name: string;
  label: string;
  type: "text" | "number" | "money" | "date" | "select" | "checkbox" | "textarea" | "day" | "percent";
  required?: boolean;
  options?: Option[];
  lookup?: Lookup;
  /** Category dropdown filtered by the transaction type in this field (or a fixed kind). */
  category?: { kindField?: string; kind?: string };
  hint?: string;
  wide?: boolean;
  showIf?: (v: Record<string, unknown>) => boolean;
  default?: unknown;
};

export type Resource = {
  path: string;
  singular: string;
  sections: { title: string; fields: Field[] }[];
};

const o = (...vals: string[]): Option[] =>
  vals.map((v) => ({ value: v, label: v.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) }));

export const POLICY_STATUSES: Option[] = [
  { value: "active", label: "Active" },
  { value: "lapsed", label: "Inactive · lapsed (premiums missed)" },
  { value: "paid_up", label: "Inactive · paid-up" },
  { value: "matured", label: "Ended · matured" },
  { value: "surrendered", label: "Ended · surrendered" },
];

export const ACCOUNT_KINDS = o("savings", "current", "cash", "wallet", "fixed_deposit", "recurring_deposit", "epf", "ppf", "nps", "other_asset");
export const TXN_TYPES: Option[] = [
  { value: "income", label: "Income" },
  { value: "expense", label: "Expense" },
  { value: "investment", label: "Investment contribution" },
  { value: "loan_payment", label: "Loan payment" },
  { value: "transfer", label: "Transfer between accounts" },
];
export const ASSET_CLASSES: Option[] = [
  { value: "stock", label: "Stock" },
  { value: "etf", label: "ETF" },
  { value: "mutual_fund", label: "Mutual fund" },
  { value: "gold", label: "Gold" },
  { value: "bond", label: "Bond" },
  { value: "other", label: "Other" },
];
export const POLICY_TYPES: Option[] = [
  { value: "term", label: "Term life" },
  { value: "health", label: "Health" },
  { value: "ulip", label: "ULIP" },
  { value: "endowment", label: "Endowment" },
  { value: "lic", label: "LIC policy" },
  { value: "vehicle", label: "Vehicle" },
  { value: "personal_accident", label: "Personal accident" },
  { value: "other", label: "Other" },
];
const FREQ = o("monthly", "quarterly", "half_yearly", "annual", "single");

export const RESOURCES: Record<string, Resource> = {
  accounts: {
    path: "accounts",
    singular: "account",
    sections: [
      {
        title: "Account",
        fields: [
          { name: "name", label: "Account name", type: "text", required: true },
          { name: "kind", label: "Type", type: "select", options: ACCOUNT_KINDS, default: "savings", required: true },
          { name: "institution", label: "Bank / institution", type: "text" },
          { name: "account_number_last4", label: "Last 4 digits", type: "text" },
        ],
      },
      {
        title: "Balance",
        fields: [
          { name: "current_balance", label: "Current balance", type: "money", required: true, default: 0 },
          { name: "balance_as_of", label: "Balance as of", type: "date", default: "today" },
          { name: "is_emergency_fund", label: "This is my emergency fund", type: "checkbox", default: false },
          { name: "include_in_networth", label: "Include in net worth", type: "checkbox", default: true },
          { name: "archived", label: "Archived", type: "checkbox", default: false },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  transactions: {
    path: "transactions",
    singular: "transaction",
    sections: [
      {
        title: "Transaction",
        fields: [
          { name: "txn_date", label: "Date", type: "date", required: true, default: "today" },
          { name: "txn_type", label: "Type", type: "select", options: TXN_TYPES, required: true, default: "expense" },
          { name: "description", label: "Description", type: "text", required: true, wide: true },
          { name: "amount", label: "Amount (₹)", type: "money", required: true, hint: "Always positive; the type sets the direction." },
          { name: "category", label: "Category", type: "select", category: { kindField: "txn_type" } },
          {
            name: "scope",
            label: "Whose spend",
            type: "select",
            options: [
              { value: "personal", label: "My spending" },
              { value: "for_person", label: "Paid for someone else (they owe me)" },
            ],
            default: "personal",
            showIf: (v) => v.txn_type === "expense",
            hint: "“Paid for someone else” is counted as money lent to the person below, not as your spending.",
          },
          { name: "payee", label: "Paid to / received from", type: "text", hint: "Shop, app or person. Used to spot repeat charges." },
          { name: "payment_method", label: "Paid by", type: "select", options: PAYMENT_METHODS },
          { name: "status", label: "Status", type: "select", options: o("cleared", "pending", "reversed"), default: "cleared" },
        ],
      },
      {
        title: "Accounts",
        fields: [
          { name: "account_id", label: "From / paid via account", type: "select", lookup: "accounts" },
          {
            name: "to_account_id",
            label: "To account",
            type: "select",
            lookup: "accounts",
            showIf: (v) => v.txn_type === "transfer",
            hint: "Transfers are excluded from income and expenses.",
          },
          { name: "card_id", label: "Credit card", type: "select", lookup: "credit-cards", hint: "For a spend on a card, pick the card and leave the account empty." },
          { name: "person_id", label: "Person (optional)", type: "select", lookup: "people" },
          {
            name: "funded_by_person_id",
            label: "Paid with this person's money",
            type: "select",
            lookup: "people",
            showIf: (v) => v.txn_type === "expense" || v.txn_type === "investment",
            hint: "e.g. Ammachi paid for groceries. Still your spending; no account of yours moves; you owe them this amount on People.",
          },
          {
            name: "deducted_at_source",
            label: "Already deducted from salary (e.g. EPF)",
            type: "checkbox",
            default: false,
            showIf: (v) => v.txn_type === "investment",
            hint: "Kept for records but not deducted again from cash flow.",
          },
          { name: "reference", label: "Reference", type: "text" },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  holdings: {
    path: "holdings",
    singular: "holding",
    sections: [
      {
        title: "Holding",
        fields: [
          { name: "name", label: "Name", type: "text", required: true, wide: true },
          { name: "asset_class", label: "Asset class", type: "select", options: ASSET_CLASSES, default: "mutual_fund", required: true },
          { name: "symbol", label: "Symbol / scheme code", type: "text" },
          { name: "sub_category", label: "Sub-category", type: "text", hint: "e.g. Large cap, Flexi cap, Index" },
          { name: "broker_or_amc", label: "Broker / AMC", type: "text" },
          { name: "folio", label: "Folio / DP ID", type: "text" },
        ],
      },
      {
        title: "Value",
        fields: [
          { name: "units", label: "Units / quantity", type: "number" },
          { name: "invested_amount", label: "Invested amount (₹)", type: "money", required: true, default: 0 },
          { name: "current_price", label: "Current price / NAV", type: "number", hint: "In the currency below (₹ unless set)." },
          { name: "currency", label: "Price currency", type: "select", options: [{ value: "INR", label: "₹ INR" }, { value: "USD", label: "$ USD" }], default: "INR" },
          { name: "fx_rate", label: "Rate (₹ per unit of currency)", type: "number", hint: "Only for a foreign price, e.g. USD→INR on the price date." },
          { name: "current_value_manual", label: "Current value (₹)", type: "money", hint: "Use when you track a statement value instead of units × price." },
          { name: "price_as_of", label: "Price as of", type: "date", default: "today" },
          { name: "archived", label: "Archived (sold)", type: "checkbox", default: false },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  sips: {
    path: "sips",
    singular: "SIP",
    sections: [
      {
        title: "SIP",
        fields: [
          { name: "name", label: "Scheme", type: "text", required: true, wide: true },
          {
            name: "asset_class",
            label: "Type",
            type: "select",
            options: [
              { value: "mutual_fund", label: "Mutual fund SIP" },
              { value: "etf", label: "ETF SIP" },
              { value: "stock", label: "Stock SIP" },
              { value: "gold", label: "Gold ETF SIP" },
            ],
            default: "mutual_fund",
          },
          { name: "holding_id", label: "Linked holding", type: "select", lookup: "holdings" },
          { name: "amount", label: "Instalment (₹)", type: "money", required: true },
          { name: "frequency", label: "Frequency", type: "select", options: o("monthly", "quarterly"), default: "monthly" },
          { name: "day_of_month", label: "Debit day", type: "day", default: 5 },
          { name: "account_id", label: "Debit account", type: "select", lookup: "accounts" },
          { name: "start_date", label: "Start date", type: "date" },
          { name: "end_date", label: "End date", type: "date" },
          { name: "active", label: "Running (untick = stopped)", type: "checkbox", default: true },
          { name: "confirmed", label: "Schedule confirmed with AMC/broker", type: "checkbox", default: true },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  loans: {
    path: "loans",
    singular: "loan",
    sections: [
      {
        title: "Loan",
        fields: [
          { name: "name", label: "Loan name", type: "text", required: true },
          { name: "lender", label: "Lender", type: "text" },
          { name: "loan_type", label: "Type", type: "select", options: o("home", "car", "personal", "education", "gold", "other"), default: "personal" },
          { name: "status", label: "Status", type: "select", options: o("active", "closed"), default: "active" },
          { name: "principal", label: "Original principal (₹)", type: "money", required: true },
          { name: "outstanding_principal", label: "Outstanding principal (₹)", type: "money", required: true },
          { name: "interest_rate", label: "Interest rate (% p.a.)", type: "percent" },
          { name: "emi_amount", label: "EMI (₹)", type: "money", default: 0 },
          { name: "emi_day", label: "EMI day", type: "day", default: 5 },
          { name: "tenure_months", label: "Tenure (months)", type: "number" },
          { name: "start_date", label: "Start date", type: "date" },
          { name: "account_id", label: "EMI debit account", type: "select", lookup: "accounts" },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  people: {
    path: "people",
    singular: "person",
    sections: [
      {
        title: "Person",
        fields: [
          { name: "name", label: "Name", type: "text", required: true },
          { name: "relationship_label", label: "Relationship", type: "text" },
          { name: "contact", label: "Contact", type: "text" },
          { name: "archived", label: "Archived", type: "checkbox", default: false },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "person-entries": {
    path: "person-entries",
    singular: "entry",
    sections: [
      {
        title: "Entry",
        fields: [
          { name: "person_id", label: "Person", type: "select", lookup: "people", required: true },
          { name: "entry_date", label: "Date", type: "date", required: true, default: "today" },
          {
            name: "kind",
            label: "Type",
            type: "select",
            required: true,
            default: "lent",
            options: [
              { value: "lent", label: "I lent money / paid for them (they owe me)" },
              { value: "borrowed", label: "I owe them (borrowed, or they paid for me)" },
              { value: "settlement_received", label: "Settlement received from them" },
              { value: "settlement_paid", label: "Settlement paid by me" },
              { value: "offset", label: "Offset (cancel what we owe each other)" },
            ],
          },
          { name: "amount", label: "Amount (₹)", type: "money", required: true },
          {
            name: "account_id",
            label: "Bank account",
            type: "select",
            lookup: "accounts",
            showIf: (v) => v.kind !== "offset",
            hint: "Where the money came in or went out. Its balance moves; it is not counted as income or spending.",
          },
          { name: "description", label: "Description", type: "text", wide: true },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "person-commitments": {
    path: "person-commitments",
    singular: "monthly item",
    sections: [
      {
        title: "Monthly item with a person",
        fields: [
          { name: "person_id", label: "Person", type: "select", lookup: "people", required: true },
          { name: "name", label: "What is it", type: "text", required: true, hint: "e.g. Chit, Rent, Old loan instalment" },
          {
            name: "direction",
            label: "Who pays",
            type: "select",
            options: [
              { value: "they_owe", label: "They owe me this every month" },
              { value: "i_owe", label: "I owe them this every month" },
            ],
            default: "they_owe",
          },
          { name: "category", label: "Type", type: "select", options: [{ value: "chit", label: "Chit" }, { value: "rd", label: "RD" }, { value: "loan", label: "Loan" }, { value: "rent", label: "Rent" }, { value: "other", label: "Other" }], default: "other" },
          { name: "amount", label: "Amount a month (₹)", type: "money", required: true },
          { name: "day_of_month", label: "Day of month", type: "day", default: 2 },
          { name: "start_date", label: "From", type: "date" },
          { name: "end_date", label: "Until", type: "date" },
          { name: "active", label: "Active", type: "checkbox", default: true },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "recurring-deposits": {
    path: "recurring-deposits",
    singular: "RD",
    sections: [
      {
        title: "Recurring deposit",
        fields: [
          { name: "name", label: "Name", type: "text", required: true, hint: "e.g. PO RD ₹500 #1" },
          { name: "account_number", label: "Account number", type: "text" },
          { name: "institution", label: "Where", type: "text", default: "India Post" },
          { name: "monthly_amount", label: "Monthly amount (₹)", type: "money", required: true },
          { name: "day_of_month", label: "Paid on day", type: "day", default: 2 },
          { name: "paid_via_person_id", label: "Paid through (person)", type: "select", lookup: "people", hint: "Instalments then go into monthly netting with them." },
        ],
      },
      {
        title: "Progress",
        fields: [
          { name: "months_paid", label: "Instalments paid", type: "number", required: true, default: 0 },
          { name: "months_paid_as_of", label: "Count as of", type: "date", default: "today" },
          { name: "start_date", label: "Start date (if known)", type: "date", hint: "Leave empty and Kosh works it out from the count." },
          { name: "plan_close_months", label: "Close after (months)", type: "number", default: 36, hint: "36 = close at 3 years. Empty = run the full 5 years." },
          { name: "tenure_months", label: "Full tenure (months)", type: "number", default: 60 },
          { name: "interest_rate", label: "RD rate (% a year)", type: "percent", default: 6.7 },
          { name: "early_close_rate", label: "Rate if closed early (%)", type: "percent", default: 4 },
          { name: "status", label: "Status", type: "select", options: o("active", "closed"), default: "active" },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "repayment-plans": {
    path: "repayment-plans",
    singular: "repayment plan",
    sections: [
      {
        title: "Repayment plan",
        fields: [
          { name: "person_id", label: "Person", type: "select", lookup: "people", required: true },
          {
            name: "direction",
            label: "Direction",
            type: "select",
            options: [
              { value: "receive", label: "They repay me" },
              { value: "pay", label: "I repay them" },
            ],
            default: "receive",
          },
          { name: "instalment_amount", label: "Instalment (₹)", type: "money", required: true },
          { name: "frequency", label: "Frequency", type: "select", options: o("monthly", "quarterly"), default: "monthly" },
          { name: "next_due_date", label: "Next due date", type: "date" },
          { name: "active", label: "Running (untick = stopped)", type: "checkbox", default: true },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "card-groups": {
    path: "card-groups",
    singular: "bank credit limit",
    sections: [
      {
        title: "Bank limit",
        fields: [
          { name: "bank", label: "Bank", type: "text", required: true },
          { name: "shared_limit", label: "Shared credit limit (₹)", type: "money", required: true, hint: "One limit per bank, shared by all its cards." },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "credit-cards": {
    path: "credit-cards",
    singular: "credit card",
    sections: [
      {
        title: "Card",
        fields: [
          { name: "group_id", label: "Bank (shared limit)", type: "select", lookup: "card-groups", required: true },
          { name: "name", label: "Card name", type: "text", required: true },
          { name: "last4", label: "Last 4 digits", type: "text" },
          { name: "also_last4", label: "Other numbers of this card (last 4, comma separated)", type: "text" },
          { name: "network", label: "Network", type: "select", options: o("visa", "mastercard", "rupay", "amex", "diners") },
          { name: "billing_day", label: "Statement day", type: "day" },
          { name: "due_day", label: "Payment due day", type: "day" },
          { name: "outstanding", label: "Current outstanding (₹)", type: "money", default: 0 },
          { name: "statement_due", label: "Last statement amount due (₹)", type: "money" },
          { name: "outstanding_as_of", label: "Outstanding as of", type: "date", default: "today" },
          { name: "archived", label: "Archived", type: "checkbox", default: false },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "insurance-policies": {
    path: "insurance-policies",
    singular: "policy",
    sections: [
      {
        title: "Policy",
        fields: [
          { name: "name", label: "Policy name", type: "text", required: true },
          { name: "insurer", label: "Insurer", type: "text" },
          { name: "policy_type", label: "Type", type: "select", options: POLICY_TYPES, default: "term", required: true },
          { name: "policy_number", label: "Policy number", type: "text" },
          { name: "status", label: "Status", type: "select", options: POLICY_STATUSES, default: "active", hint: "Inactive (lapsed): premiums missed. A ULIP's fund value still counts as an asset until it is surrendered." },
          { name: "sum_assured", label: "Sum assured / cover (₹)", type: "money", hint: "Cover is never counted as an asset." },
          { name: "nominee", label: "Nominee", type: "text" },
        ],
      },
      {
        title: "Premium & value",
        fields: [
          { name: "premium_amount", label: "Premium (₹)", type: "money", default: 0 },
          { name: "premium_frequency", label: "Premium frequency", type: "select", options: FREQ, default: "annual" },
          { name: "next_due_date", label: "Next premium due", type: "date" },
          { name: "pay_card_id", label: "Charged to credit card", type: "select", lookup: "credit-cards", hint: "If the premium is auto-charged to a card (e.g. via Policy Bazaar), pick it. Marking the premium paid then adds it to that card, and the card bill later pays it, so it is counted once." },
          { name: "start_date", label: "Start date", type: "date" },
          { name: "maturity_date", label: "Maturity date", type: "date" },
          {
            name: "ulip_fund_value",
            label: "ULIP fund value (₹)",
            type: "money",
            showIf: (v) => v.policy_type === "ulip",
            hint: "Only this value is counted as an asset.",
          },
          { name: "fund_value_as_of", label: "Fund value as of", type: "date", showIf: (v) => v.policy_type === "ulip" },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "premium-payments": {
    path: "premium-payments",
    singular: "premium payment",
    sections: [
      {
        title: "Premium payment",
        fields: [
          { name: "policy_id", label: "Policy", type: "select", lookup: "insurance-policies", required: true },
          { name: "payment_date", label: "Paid on", type: "date", required: true, default: "today" },
          { name: "amount", label: "Amount (₹)", type: "money", required: true },
          { name: "account_id", label: "Paid from account", type: "select", lookup: "accounts", hint: "Its balance goes down by this amount. The premium is added to cash flow either way." },
          { name: "card_id", label: "Or charged to credit card", type: "select", lookup: "credit-cards", hint: "Adds it to the card's outstanding instead of lowering a bank balance." },
          { name: "due_date", label: "Premium due on", type: "date", hint: "Leave empty to match the policy's next due date. That due date then moves on by one period." },
          { name: "period_label", label: "Period", type: "text", hint: "e.g. FY 2026-27" },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  goals: {
    path: "goals",
    singular: "goal",
    sections: [
      {
        title: "Goal",
        fields: [
          { name: "name", label: "Goal", type: "text", required: true },
          { name: "kind", label: "Type", type: "select", default: "other", options: [
            { value: "home", label: "Home (with a home loan)" }, { value: "vehicle", label: "Bike or car" },
            { value: "marriage", label: "Marriage" }, { value: "travel", label: "Travel (repeats every year)" },
            { value: "education", label: "Education" }, { value: "emergency", label: "Emergency fund" }, { value: "other", label: "Other" }] },
          { name: "priority", label: "Priority", type: "select", options: o("high", "medium", "low"), default: "medium" },
          { name: "target_amount", label: "Cost in today's money (₹)", type: "money", required: true, hint: "For travel: one trip. Not decided yet? Enter 0 and Plan will ask for it." },
          { name: "per_year", label: "Trips a year", type: "number", showIf: (v) => v.kind === "travel" },
          { name: "target_min_amount", label: "Low end of the range (₹, optional)", type: "money", hint: "For a range like 60–70 lakh: 60 lakh here, 70 lakh above.", showIf: (v) => v.kind !== "travel" },
          { name: "current_amount", label: "Saved so far (₹)", type: "money", default: 0 },
          { name: "asap", label: "As soon as I can afford it (Plan suggests the date)", type: "checkbox", default: false, showIf: (v) => v.kind !== "travel" },
          { name: "target_date", label: "Target date", type: "date", showIf: (v) => v.kind !== "travel" && !v.asap },
          { name: "linked_account_id", label: "Linked account", type: "select", lookup: "accounts", hint: "When linked, progress uses this account's balance." },
          { name: "archived", label: "Closed", type: "checkbox", default: false },
          { name: "loan_pct", label: "Share on a loan (%)", type: "percent", hint: "Blank = 80% (RBI cap for ₹30–75 lakh loans)", showIf: (v) => v.kind === "home" },
          { name: "loan_rate_pct", label: "Loan interest (% a year)", type: "percent", hint: "Blank = 8%; use your bank's offer", showIf: (v) => v.kind === "home" },
          { name: "loan_tenure_years", label: "Loan tenure (years)", type: "number", hint: "Blank = 20", showIf: (v) => v.kind === "home" },
          { name: "extra_costs_pct", label: "Stamp duty, registration etc. (% of price)", type: "percent", hint: "Paid from your pocket on top of the down payment; check your state's rates", showIf: (v) => v.kind === "home" },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
      {
        title: "Assumptions (optional)",
        fields: [
          { name: "inflation_pct", label: "Price rise a year (%)", type: "percent", hint: "Blank = the Plan page's inflation" },
          { name: "expected_return_pct", label: "Return on money saved for it (%)", type: "percent", hint: "Blank = the Plan page's goal return" },
        ],
      },
    ],
  },
  budgets: {
    path: "budgets",
    singular: "budget",
    sections: [
      {
        title: "Budget",
        fields: [
          { name: "category", label: "Expense category", type: "select", category: { kind: "expense" }, required: true },
          { name: "monthly_amount", label: "Monthly budget (₹)", type: "money", required: true },
          { name: "active", label: "Running (untick = stopped)", type: "checkbox", default: true },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "recurring-obligations": {
    path: "recurring-obligations",
    singular: "recurring obligation",
    sections: [
      {
        title: "Obligation",
        fields: [
          { name: "name", label: "Description", type: "text", required: true, wide: true },
          { name: "kind", label: "Kind", type: "select", options: o("lic", "rent", "school_fees", "subscription", "tax", "utility", "other"), default: "other" },
          { name: "amount", label: "Amount (₹)", type: "money", required: true },
          { name: "frequency", label: "Frequency", type: "select", options: FREQ, default: "monthly" },
          { name: "next_due_date", label: "Next due date", type: "date", required: true },
          { name: "pay_card_id", label: "Charged to credit card", type: "select", lookup: "credit-cards", hint: "If this bill is auto-charged to a card, pick it. Marking it paid then adds it to that card." },
          { name: "pay_account_id", label: "Or paid from bank", type: "select", lookup: "accounts" },
          { name: "autopay", label: "Autopay: paid by itself on its date", type: "checkbox", default: false },
          { name: "confirmed", label: "Confirmed schedule", type: "checkbox", default: true },
          { name: "is_estimate", label: "Amount is an estimate", type: "checkbox", default: false },
          { name: "active", label: "Running (untick = stopped)", type: "checkbox", default: true },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  categories: {
    path: "categories",
    singular: "category",
    sections: [
      {
        title: "Category",
        fields: [
          { name: "name", label: "Name", type: "text", required: true },
          { name: "kind", label: "Type", type: "select", options: TXN_TYPES, required: true, default: "expense" },
          { name: "archived", label: "Archived", type: "checkbox", default: false },
        ],
      },
    ],
  },
  "allocation-targets": {
    path: "allocation-targets",
    singular: "allocation target",
    sections: [
      {
        title: "Target",
        fields: [
          {
            name: "bucket",
            label: "Bucket",
            type: "select",
            required: true,
            options: [
              { value: "stocks", label: "Stocks" },
              { value: "mutual_funds", label: "Mutual funds" },
              { value: "etfs", label: "ETFs" },
              { value: "ulips", label: "ULIPs" },
              { value: "epf", label: "EPF" },
              { value: "ppf", label: "PPF" },
              { value: "nps", label: "NPS" },
              { value: "deposits", label: "Fixed & recurring deposits" },
              { value: "bank", label: "Bank & cash balances" },
              { value: "gold", label: "Gold" },
              { value: "bonds", label: "Bonds" },
              { value: "other", label: "Other investments" },
            ],
          },
          { name: "target_pct", label: "Target %", type: "percent", required: true },
        ],
      },
    ],
  },
  "capital-gains": {
    path: "capital-gains",
    singular: "sale",
    sections: [
      {
        title: "Sale",
        fields: [
          { name: "name", label: "What you sold", type: "text", required: true, wide: true, hint: "e.g. Parag Parikh Flexi Cap units, Infosys shares" },
          {
            name: "asset_type",
            label: "Type",
            type: "select",
            required: true,
            default: "equity_mf",
            options: [
              { value: "equity", label: "Listed shares / equity ETF" },
              { value: "equity_mf", label: "Equity mutual fund" },
              { value: "debt_mf", label: "Debt mutual fund (bought after Mar 2023)" },
              { value: "gold", label: "Gold / gold ETF / SGB" },
              { value: "property", label: "Property" },
              { value: "other", label: "Other" },
            ],
          },
          { name: "buy_date", label: "Bought on", type: "date", required: true },
          { name: "sell_date", label: "Sold on", type: "date", required: true, default: "today" },
          { name: "cost", label: "Purchase cost (₹)", type: "money", required: true },
          { name: "sale_value", label: "Sale value (₹)", type: "money", required: true },
          { name: "expenses", label: "Brokerage & charges (₹)", type: "money", default: 0 },
          { name: "notes", label: "Notes", type: "textarea", wide: true },
        ],
      },
    ],
  },
  "category-rules": {
    path: "category-rules",
    singular: "rule",
    sections: [
      {
        title: "Auto-category rule",
        fields: [
          { name: "pattern", label: "When the description contains", type: "text", required: true, hint: "Not case sensitive, e.g. “bescom” or “gym”" },
          { name: "txn_type", label: "Type", type: "select", options: TXN_TYPES, default: "expense", required: true },
          { name: "category", label: "Use category", type: "select", category: { kindField: "txn_type" }, required: true },
          { name: "active", label: "Active", type: "checkbox", default: true },
        ],
      },
    ],
  },
};
