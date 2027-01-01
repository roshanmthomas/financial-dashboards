"""SQLAlchemy models for MyFinance v29.

Money values are stored in INR as floats and are always rounded to 2 decimals
when reported. All tables use integer primary keys that are never re-used or
rewritten by the application.
"""
from __future__ import annotations

from datetime import date, datetime, timezone

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=utcnow, onupdate=utcnow
    )


# --------------------------------------------------------------------------
# Accounts & net worth
# --------------------------------------------------------------------------
ACCOUNT_KINDS = [
    "savings",
    "current",
    "cash",
    "wallet",
    "fixed_deposit",
    "recurring_deposit",
    "epf",
    "ppf",
    "nps",
    "other_asset",
]
# Account kinds that count as investments (not just cash balances).
INVESTMENT_ACCOUNT_KINDS = {"fixed_deposit", "recurring_deposit", "epf", "ppf", "nps"}


class Account(TimestampMixin, Base):
    __tablename__ = "accounts"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(30), default="savings")
    institution: Mapped[str | None] = mapped_column(String(120), nullable=True)
    account_number_last4: Mapped[str | None] = mapped_column(String(8), nullable=True)
    current_balance: Mapped[float] = mapped_column(Float, default=0.0)
    balance_as_of: Mapped[date | None] = mapped_column(Date, nullable=True)
    is_emergency_fund: Mapped[bool] = mapped_column(Boolean, default=False)
    include_in_networth: Mapped[bool] = mapped_column(Boolean, default=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class AccountSnapshot(TimestampMixin, Base):
    __tablename__ = "account_snapshots"
    __table_args__ = (UniqueConstraint("account_id", "snapshot_date"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"))
    snapshot_date: Mapped[date] = mapped_column(Date)
    balance: Mapped[float] = mapped_column(Float)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class NetWorthSnapshot(TimestampMixin, Base):
    """A recorded month-end position. The trend chart only plots these rows."""

    __tablename__ = "networth_snapshots"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    snapshot_date: Mapped[date] = mapped_column(Date, unique=True)
    total_assets: Mapped[float] = mapped_column(Float)
    total_liabilities: Mapped[float] = mapped_column(Float)
    net_worth: Mapped[float] = mapped_column(Float)
    total_investments: Mapped[float] = mapped_column(Float, default=0.0)
    invested_amount: Mapped[float] = mapped_column(Float, default=0.0)
    market_value: Mapped[float] = mapped_column(Float, default=0.0)
    breakdown_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    source: Mapped[str] = mapped_column(String(30), default="manual")
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


# --------------------------------------------------------------------------
# Transactions
# --------------------------------------------------------------------------
TRANSACTION_TYPES = ["income", "expense", "investment", "loan_payment", "transfer"]
TRANSACTION_STATUSES = ["cleared", "pending", "reversed"]
# personal | shared | for_person (v29.9: paid on someone else's behalf; counts as
# money lent to transaction.person_id, never as the user's own spending).
TRANSACTION_SCOPES = ["personal", "shared", "for_person"]
PAYMENT_METHODS = ["upi", "card", "cash", "netbanking", "auto_debit", "cheque", "other"]


class Category(TimestampMixin, Base):
    __tablename__ = "categories"
    __table_args__ = (UniqueConstraint("name", "kind"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(20))  # one of TRANSACTION_TYPES
    archived: Mapped[bool] = mapped_column(Boolean, default=False)


class Transaction(TimestampMixin, Base):
    __tablename__ = "transactions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    txn_date: Mapped[date] = mapped_column(Date, index=True)
    description: Mapped[str] = mapped_column(String(240))
    amount: Mapped[float] = mapped_column(Float)  # always positive; type gives direction
    txn_type: Mapped[str] = mapped_column(String(20), index=True)
    category: Mapped[str | None] = mapped_column(String(80), nullable=True)
    scope: Mapped[str] = mapped_column(String(20), default="personal")  # personal|shared
    account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True
    )
    to_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True
    )
    card_id: Mapped[int | None] = mapped_column(
        ForeignKey("credit_cards.id", ondelete="SET NULL"), nullable=True
    )
    person_id: Mapped[int | None] = mapped_column(
        ForeignKey("people.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(20), default="cleared")
    # True when the amount was already deducted before the income was recorded
    # (e.g. EPF deducted from salary while net salary is recorded as income).
    # Such rows are informational and are not deducted again from cash flow.
    deducted_at_source: Mapped[bool] = mapped_column(Boolean, default=False)
    source: Mapped[str] = mapped_column(String(40), default="manual")
    reference: Mapped[str | None] = mapped_column(String(120), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # v29.6: balance sync (see ledger.py). ``ledger_tracked`` is set on rows
    # entered in the app after the upgrade: their effect on account balances and
    # card outstanding is applied, and ``ledger_json`` records exactly what was
    # applied so an edit, delete or reversal can undo it. Imported and older rows
    # stay untracked so balances the user typed in are never moved by history.
    ledger_tracked: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    ledger_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    # v29.9: who was paid and how (UPI, card, cash...). Both optional.
    payee: Mapped[str | None] = mapped_column(String(120), nullable=True)
    payment_method: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # v29.10: paid with someone else's money (e.g. a parent paid for groceries).
    # It is still the user's spending, moves no account of theirs, and adds the
    # amount to what the user owes that person (a linked "borrowed" entry).
    funded_by_person_id: Mapped[int | None] = mapped_column(
        ForeignKey("people.id", ondelete="SET NULL"), nullable=True
    )


# --------------------------------------------------------------------------
# Investments
# --------------------------------------------------------------------------
ASSET_CLASSES = ["stock", "etf", "mutual_fund", "gold", "bond", "other"]


class Holding(TimestampMixin, Base):
    __tablename__ = "holdings"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    symbol: Mapped[str | None] = mapped_column(String(60), nullable=True)
    asset_class: Mapped[str] = mapped_column(String(30), default="stock")
    sub_category: Mapped[str | None] = mapped_column(String(80), nullable=True)
    broker_or_amc: Mapped[str | None] = mapped_column(String(120), nullable=True)
    folio: Mapped[str | None] = mapped_column(String(60), nullable=True)
    units: Mapped[float | None] = mapped_column(Float, nullable=True)
    invested_amount: Mapped[float] = mapped_column(Float, default=0.0)
    current_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Used when current_price/units are not tracked (e.g. a statement value).
    current_value_manual: Mapped[float | None] = mapped_column(Float, nullable=True)
    price_as_of: Mapped[date | None] = mapped_column(Date, nullable=True)
    # Foreign holdings (e.g. US stocks): current_price is in this currency and
    # fx_rate converts it to rupees (INR per 1 unit). Empty currency = INR.
    # invested_amount and current_value_manual are always in rupees.
    currency: Mapped[str | None] = mapped_column(String(3), nullable=True)
    fx_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class Sip(TimestampMixin, Base):
    __tablename__ = "sips"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    holding_id: Mapped[int | None] = mapped_column(
        ForeignKey("holdings.id", ondelete="SET NULL"), nullable=True
    )
    asset_class: Mapped[str] = mapped_column(String(30), default="mutual_fund")
    amount: Mapped[float] = mapped_column(Float)
    frequency: Mapped[str] = mapped_column(String(20), default="monthly")
    day_of_month: Mapped[int] = mapped_column(Integer, default=1)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True
    )
    active: Mapped[bool] = mapped_column(Boolean, default=True)  # False = stopped
    confirmed: Mapped[bool] = mapped_column(Boolean, default=True)
    # Pause: instalments from paused_from through paused_until are not due.
    # paused_until empty with paused_from set = paused until resumed.
    paused_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    paused_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    # JSON list of ISO dates of individual instalments the user skipped.
    skipped_dates: Mapped[str | None] = mapped_column(Text, nullable=True)
    # v29.29: paid by itself on its date (see autopay.py). ``autopay_since`` is the
    # first due date Kosh may book, so older ones are never booked backwards.
    autopay: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    autopay_since: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class AllocationTarget(TimestampMixin, Base):
    __tablename__ = "allocation_targets"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    bucket: Mapped[str] = mapped_column(String(40), unique=True)
    target_pct: Mapped[float] = mapped_column(Float)


# --------------------------------------------------------------------------
# Loans
# --------------------------------------------------------------------------
class Loan(TimestampMixin, Base):
    __tablename__ = "loans"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    lender: Mapped[str | None] = mapped_column(String(120), nullable=True)
    loan_type: Mapped[str] = mapped_column(String(40), default="personal")
    principal: Mapped[float] = mapped_column(Float)
    outstanding_principal: Mapped[float] = mapped_column(Float)
    interest_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    emi_amount: Mapped[float] = mapped_column(Float, default=0.0)
    emi_day: Mapped[int] = mapped_column(Integer, default=5)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    tenure_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(20), default="active")
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # v29.2: how the EMI is paid (see REPAYMENT_MODES). card_emi EMIs fall due
    # on the linked card's due day.
    repayment_mode: Mapped[str | None] = mapped_column(String(30), nullable=True)
    card_id: Mapped[int | None] = mapped_column(
        ForeignKey("credit_cards.id", ondelete="SET NULL"), nullable=True
    )
    # v29.2: a loan/EMI taken for someone else who repays the user monthly.
    for_person_id: Mapped[int | None] = mapped_column(
        ForeignKey("people.id", ondelete="SET NULL"), nullable=True
    )
    friend_share: Mapped[float | None] = mapped_column(Float, nullable=True)  # None = full EMI
    friend_from_date: Mapped[date | None] = mapped_column(Date, nullable=True)  # first EMI they owe
    # v29.25: interest-only loans renewed each year (e.g. a gold loan): no EMI; the
    # year's interest (plus any part-payment) falls due on the renewal date.
    interest_only: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    renewal_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    autopay_since: Mapped[date | None] = mapped_column(Date, nullable=True)  # v29.29: for auto_debit EMIs


REPAYMENT_MODES = ["auto_debit", "card_emi", "manual", "other"]


class LoanPayment(TimestampMixin, Base):
    __tablename__ = "loan_payments"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    loan_id: Mapped[int] = mapped_column(ForeignKey("loans.id", ondelete="CASCADE"))
    payment_date: Mapped[date] = mapped_column(Date)
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    amount: Mapped[float] = mapped_column(Float)
    principal_component: Mapped[float] = mapped_column(Float, default=0.0)
    interest_component: Mapped[float] = mapped_column(Float, default=0.0)
    status: Mapped[str] = mapped_column(String(20), default="paid")  # paid|reversed
    transaction_id: Mapped[int | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True
    )
    reversed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


# --------------------------------------------------------------------------
# People & settlements
# --------------------------------------------------------------------------
PERSON_ENTRY_KINDS = [
    "lent",  # I gave money -> they owe me (receivable up)
    "borrowed",  # I received money -> I owe them (payable up)
    "settlement_received",  # they repaid me (receivable down)
    "settlement_paid",  # I repaid them (payable down)
    "offset",  # receivable and payable cancelled against each other
]


class Person(TimestampMixin, Base):
    __tablename__ = "people"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    relationship_label: Mapped[str | None] = mapped_column(String(60), nullable=True)
    contact: Mapped[str | None] = mapped_column(String(120), nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    # v29.29: set each month's dues off against each other without asking (None =
    # yes once the user has settled a month with this person before).
    auto_net: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class PersonEntry(TimestampMixin, Base):
    __tablename__ = "person_entries"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[int] = mapped_column(ForeignKey("people.id", ondelete="CASCADE"))
    entry_date: Mapped[date] = mapped_column(Date)
    kind: Mapped[str] = mapped_column(String(30))
    amount: Mapped[float] = mapped_column(Float)
    description: Mapped[str | None] = mapped_column(String(240), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # v29.2: a friend's repayment of one EMI of a loan taken for them.
    loan_id: Mapped[int | None] = mapped_column(
        ForeignKey("loans.id", ondelete="CASCADE"), nullable=True
    )
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    # v29.9: the bank account the money went out of / came into. When set, a
    # linked transfer (transaction_id) moves that account's balance; it stays
    # out of income and spending because lending is not spending.
    account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True
    )
    transaction_id: Mapped[int | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True
    )
    # v29.10: the spend this person paid for (see Transaction.funded_by_person_id).
    funded_txn_id: Mapped[int | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True
    )


class RepaymentPlan(TimestampMixin, Base):
    __tablename__ = "repayment_plans"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[int] = mapped_column(ForeignKey("people.id", ondelete="CASCADE"))
    direction: Mapped[str] = mapped_column(String(20), default="receive")  # receive|pay
    instalment_amount: Mapped[float] = mapped_column(Float)
    frequency: Mapped[str] = mapped_column(String(20), default="monthly")
    next_due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


COMMITMENT_CATEGORIES = ["rd", "chit", "loan", "rent", "other"]


class PersonCommitment(TimestampMixin, Base):
    """A monthly amount between the user and one person, used for netting.

    direction "i_owe": the user owes the person each month (e.g. a chit paid
    through them). "they_owe": the person owes the user each month. Post Office
    RDs paid through a person and EMIs of loans taken for a person are picked up
    automatically and need no commitment row.
    """

    __tablename__ = "person_commitments"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[int] = mapped_column(ForeignKey("people.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(160))
    category: Mapped[str] = mapped_column(String(20), default="other")
    direction: Mapped[str] = mapped_column(String(10), default="they_owe")  # i_owe|they_owe
    amount: Mapped[float] = mapped_column(Float)
    day_of_month: Mapped[int] = mapped_column(Integer, default=2)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class NettingSettlement(TimestampMixin, Base):
    """One person's month settled by netting; lists the ledger rows it wrote."""

    __tablename__ = "netting_settlements"
    __table_args__ = (UniqueConstraint("person_id", "month"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[int] = mapped_column(ForeignKey("people.id", ondelete="CASCADE"))
    month: Mapped[str] = mapped_column(String(7))  # YYYY-MM
    settled_on: Mapped[date] = mapped_column(Date)
    i_owe: Mapped[float] = mapped_column(Float, default=0.0)
    they_owe: Mapped[float] = mapped_column(Float, default=0.0)
    old_balance_offset: Mapped[float] = mapped_column(Float, default=0.0)
    cash: Mapped[float] = mapped_column(Float, default=0.0)  # + I paid them, - they paid me
    # v29.29: how much of a positive ``cash`` was really handed over (None = all of it).
    cash_paid: Mapped[float | None] = mapped_column(Float, nullable=True)
    entry_ids: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON list
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


# --------------------------------------------------------------------------
# Post Office recurring deposits
# --------------------------------------------------------------------------
class RecurringDeposit(TimestampMixin, Base):
    """A Post Office (or bank) RD account. The user gives the monthly amount and
    how many instalments are paid; dates and values are worked out from that."""

    __tablename__ = "recurring_deposits"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    account_number: Mapped[str | None] = mapped_column(String(40), nullable=True)
    institution: Mapped[str] = mapped_column(String(120), default="India Post")
    holder: Mapped[str | None] = mapped_column(String(120), nullable=True)
    monthly_amount: Mapped[float] = mapped_column(Float)
    day_of_month: Mapped[int] = mapped_column(Integer, default=2)
    months_paid: Mapped[int] = mapped_column(Integer, default=0)
    months_paid_as_of: Mapped[date | None] = mapped_column(Date, nullable=True)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)  # empty = worked out
    tenure_months: Mapped[int] = mapped_column(Integer, default=60)
    plan_close_months: Mapped[int | None] = mapped_column(Integer, nullable=True)  # e.g. 36
    interest_rate: Mapped[float] = mapped_column(Float, default=6.7)  # % a year, quarterly compounding
    early_close_rate: Mapped[float] = mapped_column(Float, default=4.0)  # POSB savings rate
    paid_via_person_id: Mapped[int | None] = mapped_column(
        ForeignKey("people.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(20), default="active")  # active|closed
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


# --------------------------------------------------------------------------
# Credit cards (limits are shared per bank group)
# --------------------------------------------------------------------------
class CardGroup(TimestampMixin, Base):
    """One credit limit per bank. Cards of the same bank share this limit."""

    __tablename__ = "card_groups"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    bank: Mapped[str] = mapped_column(String(120))
    shared_limit: Mapped[float] = mapped_column(Float)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class CreditCard(TimestampMixin, Base):
    __tablename__ = "credit_cards"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    group_id: Mapped[int] = mapped_column(ForeignKey("card_groups.id", ondelete="RESTRICT"))
    name: Mapped[str] = mapped_column(String(120))
    last4: Mapped[str | None] = mapped_column(String(4), nullable=True)
    # v29.26: other numbers of the same card (replaced, add-on, RuPay twin), e.g.
    # "1007, 2210", so alert emails about them reach this card.
    also_last4: Mapped[str | None] = mapped_column(String(60), nullable=True)
    network: Mapped[str | None] = mapped_column(String(30), nullable=True)
    billing_day: Mapped[int | None] = mapped_column(Integer, nullable=True)
    due_day: Mapped[int | None] = mapped_column(Integer, nullable=True)
    outstanding: Mapped[float] = mapped_column(Float, default=0.0)
    statement_due: Mapped[float | None] = mapped_column(Float, nullable=True)
    outstanding_as_of: Mapped[date | None] = mapped_column(Date, nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


# --------------------------------------------------------------------------
# Insurance
# --------------------------------------------------------------------------
POLICY_TYPES = ["term", "health", "ulip", "endowment", "lic", "vehicle", "personal_accident", "other"]


class InsurancePolicy(TimestampMixin, Base):
    __tablename__ = "insurance_policies"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    insurer: Mapped[str | None] = mapped_column(String(120), nullable=True)
    policy_type: Mapped[str] = mapped_column(String(30), default="term")
    policy_number: Mapped[str | None] = mapped_column(String(60), nullable=True)
    sum_assured: Mapped[float | None] = mapped_column(Float, nullable=True)
    premium_amount: Mapped[float] = mapped_column(Float, default=0.0)
    premium_frequency: Mapped[str] = mapped_column(String(20), default="annual")
    next_due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    maturity_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="active")
    # Only ULIP fund value is ever counted as an asset.
    ulip_fund_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    fund_value_as_of: Mapped[date | None] = mapped_column(Date, nullable=True)
    nominee: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # The credit card the premium is charged to (e.g. auto-debit via an aggregator).
    pay_card_id: Mapped[int | None] = mapped_column(
        ForeignKey("credit_cards.id", ondelete="SET NULL"), nullable=True)
    pay_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True)
    # v29.29: paid by itself on its date (see autopay.py). ``autopay_since`` is the
    # first due date Kosh may book, so older ones are never booked backwards.
    autopay: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    autopay_since: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


class PremiumPayment(TimestampMixin, Base):
    __tablename__ = "premium_payments"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    policy_id: Mapped[int] = mapped_column(
        ForeignKey("insurance_policies.id", ondelete="CASCADE")
    )
    payment_date: Mapped[date] = mapped_column(Date)
    amount: Mapped[float] = mapped_column(Float)
    period_label: Mapped[str | None] = mapped_column(String(60), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # v29.6: which scheduled premium this pays, the account it was paid from and
    # the expense transaction recorded for it (so cash flow and balances follow).
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True
    )
    card_id: Mapped[int | None] = mapped_column(
        ForeignKey("credit_cards.id", ondelete="SET NULL"), nullable=True)
    transaction_id: Mapped[int | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True
    )


# --------------------------------------------------------------------------
# Goals & budgets
# --------------------------------------------------------------------------
class Goal(TimestampMixin, Base):
    __tablename__ = "goals"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    target_amount: Mapped[float] = mapped_column(Float)
    current_amount: Mapped[float] = mapped_column(Float, default=0.0)
    target_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    priority: Mapped[str] = mapped_column(String(20), default="medium")
    linked_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True
    )
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # v29.25 planner. All optional; a target_amount of 0 means "amount not set yet".
    kind: Mapped[str | None] = mapped_column(String(20), nullable=True)  # GOAL_KINDS
    paused: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    paused_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    target_min_amount: Mapped[float | None] = mapped_column(Float, nullable=True)  # low end of a range
    per_year: Mapped[float | None] = mapped_column(Float, nullable=True)  # recurring goals (trips a year)
    inflation_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    expected_return_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    loan_pct: Mapped[float | None] = mapped_column(Float, nullable=True)  # share of the price on a loan
    loan_rate_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    loan_tenure_years: Mapped[float | None] = mapped_column(Float, nullable=True)
    extra_costs_pct: Mapped[float | None] = mapped_column(Float, nullable=True)  # stamp duty, registration...
    # "As soon as I can afford it": Plan works out the earliest date from what is put away.
    asap: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)


GOAL_KINDS = ["home", "vehicle", "marriage", "travel", "education", "emergency", "other"]


class Budget(TimestampMixin, Base):
    __tablename__ = "budgets"
    __table_args__ = (UniqueConstraint("category", "scope"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    category: Mapped[str] = mapped_column(String(80))
    scope: Mapped[str] = mapped_column(String(20), default="all")  # all|personal|shared
    monthly_amount: Mapped[float] = mapped_column(Float)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


# --------------------------------------------------------------------------
# Obligations
# --------------------------------------------------------------------------
class RecurringObligation(TimestampMixin, Base):
    """Custom confirmed recurring obligations (rent, LIC, school fees, ...)."""

    __tablename__ = "recurring_obligations"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    kind: Mapped[str] = mapped_column(String(30), default="other")
    amount: Mapped[float] = mapped_column(Float)
    frequency: Mapped[str] = mapped_column(String(20), default="monthly")
    next_due_date: Mapped[date] = mapped_column(Date)
    confirmed: Mapped[bool] = mapped_column(Boolean, default=True)
    is_estimate: Mapped[bool] = mapped_column(Boolean, default=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    pay_card_id: Mapped[int | None] = mapped_column(
        ForeignKey("credit_cards.id", ondelete="SET NULL"), nullable=True)
    pay_account_id: Mapped[int | None] = mapped_column(
        ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True)
    # v29.29: paid by itself on its date (see autopay.py). ``autopay_since`` is the
    # first due date Kosh may book, so older ones are never booked backwards.
    autopay: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    autopay_since: Mapped[date | None] = mapped_column(Date, nullable=True)


class ObligationMark(TimestampMixin, Base):
    """Payment status for one generated obligation instance."""

    __tablename__ = "obligation_marks"
    __table_args__ = (UniqueConstraint("source", "source_id", "due_date"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source: Mapped[str] = mapped_column(String(30))
    source_id: Mapped[int] = mapped_column(Integer)
    due_date: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), default="paid")
    paid_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # v29.6: what marking it paid recorded elsewhere, so "Undo" reverses it.
    amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    transaction_id: Mapped[int | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True
    )
    person_entry_id: Mapped[int | None] = mapped_column(
        ForeignKey("person_entries.id", ondelete="SET NULL"), nullable=True
    )
    premium_payment_id: Mapped[int | None] = mapped_column(
        ForeignKey("premium_payments.id", ondelete="SET NULL"), nullable=True
    )
    # v29.29: True = booked by autopay on its date. ``confirmed`` = the bank or card
    # alert for it has arrived too. Status "not_paid" = the user said it failed.
    auto: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    confirmed: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    statement_before: Mapped[float | None] = mapped_column(Float, nullable=True)


# --------------------------------------------------------------------------
# v29.9: auto-categorisation rules and capital gains (tax view)
# --------------------------------------------------------------------------
class CategoryRule(TimestampMixin, Base):
    """When a description or payee contains ``pattern`` (case ignored), use ``category``."""

    __tablename__ = "category_rules"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    pattern: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(80))
    txn_type: Mapped[str] = mapped_column(String(20), default="expense")
    active: Mapped[bool] = mapped_column(Boolean, default=True)


CG_ASSET_TYPES = ["equity", "equity_mf", "debt_mf", "gold", "property", "other"]


class CapitalGain(TimestampMixin, Base):
    """A sale the user recorded: shares, mutual fund units, gold..."""

    __tablename__ = "capital_gains"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    asset_type: Mapped[str] = mapped_column(String(20), default="equity")
    buy_date: Mapped[date] = mapped_column(Date)
    sell_date: Mapped[date] = mapped_column(Date)
    cost: Mapped[float] = mapped_column(Float)
    sale_value: Mapped[float] = mapped_column(Float)
    expenses: Mapped[float] = mapped_column(Float, default=0.0)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)


# --------------------------------------------------------------------------
# v29.19: transactions read from email alerts (Gmail, three times a day)
# --------------------------------------------------------------------------
INBOX_STATUSES = ["pending", "review", "booked", "duplicate", "merged", "ignored"]


class InboxItem(TimestampMixin, Base):
    """One bank, card or SIP alert email, and what Kosh did with it.

    ``pending`` waits for its other half (e.g. a bank debit to CRED waits for
    the card's "payment received" email); ``review`` needs the user; ``booked``
    became a transaction or marked an obligation paid; ``duplicate`` was already
    in Kosh; ``merged`` is the second email about a payment already booked;
    ``ignored`` was dismissed by the user. ``booking_json`` says exactly what was
    written so Undo can take it back.
    """

    __tablename__ = "inbox_items"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    message_id: Mapped[str] = mapped_column(String(255), unique=True)
    received_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    sender: Mapped[str | None] = mapped_column(String(160), nullable=True)
    subject: Mapped[str | None] = mapped_column(String(240), nullable=True)
    kind: Mapped[str] = mapped_column(String(30))
    amount: Mapped[float] = mapped_column(Float)
    txn_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    account_last4: Mapped[str | None] = mapped_column(String(8), nullable=True)
    card_last4: Mapped[str | None] = mapped_column(String(8), nullable=True)
    counterparty: Mapped[str | None] = mapped_column(String(160), nullable=True)
    ref: Mapped[str | None] = mapped_column(String(80), nullable=True)
    info: Mapped[str | None] = mapped_column(Text, nullable=True)
    facts_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    suggestion_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    booking_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    transaction_id: Mapped[int | None] = mapped_column(
        ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True)
    partner_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Set when the user acted on it (accept, ignore, undo): never re-booked automatically.
    user_hold: Mapped[bool | None] = mapped_column(Boolean, nullable=True)


# --------------------------------------------------------------------------
# Data management
# --------------------------------------------------------------------------
class ImportHistory(Base):
    __tablename__ = "import_history"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    action: Mapped[str] = mapped_column(String(30))  # import_merge|import_replace|restore|backup
    filename: Mapped[str | None] = mapped_column(String(240), nullable=True)
    status: Mapped[str] = mapped_column(String(20))
    summary_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    safety_backup: Mapped[str | None] = mapped_column(String(240), nullable=True)


class Setting(Base):
    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value: Mapped[str] = mapped_column(Text)


class PushSubscription(Base):
    """v29.23: a phone or browser that asked for Kosh alerts (Web Push).

    Device-specific, so it is not part of JSON export/import; a database
    backup keeps it like any other table.
    """

    __tablename__ = "push_subscriptions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    endpoint: Mapped[str] = mapped_column(Text, unique=True)
    p256dh: Mapped[str] = mapped_column(String(200))
    auth: Mapped[str] = mapped_column(String(100))
    device_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_sent_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)


# Ordered for export/import (parents before children).
EXPORT_ORDER = [
    Account,
    AccountSnapshot,
    NetWorthSnapshot,
    Category,
    Person,
    CardGroup,
    CreditCard,
    Transaction,
    Holding,
    Sip,
    AllocationTarget,
    Loan,
    LoanPayment,
    PersonEntry,
    RepaymentPlan,
    PersonCommitment,
    NettingSettlement,
    RecurringDeposit,
    InsurancePolicy,
    PremiumPayment,
    Goal,
    Budget,
    RecurringObligation,
    ObligationMark,
    CategoryRule,
    CapitalGain,
    Setting,
]
