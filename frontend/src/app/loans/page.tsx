"use client";
import { calcBd, listBd } from "@/lib/breakdowns";
import { useReceiveAccount } from "@/components/ReceiveAccount";
import { BadgePercent, CalendarRange, Check, HandCoins, Landmark, PiggyBank, Plus, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { DonutChart, INK, SERIES, StackedBarChart } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { useNameMap } from "@/components/domain";
import { ConfirmationDialog, Modal, useResourceEditor } from "@/components/forms";
import { LoanForm, MODE_LABEL } from "@/components/LoanForm";
import { RowActions } from "@/components/RowActions";
import { toast } from "@/components/Toast";
import { ChartCard, EmptyState, PageHeader, SectionTitle, StatLine, StatusBadge } from "@/components/ui";
import { RankBars, Ring, SegmentBar, StatTile } from "@/components/visuals";
import { Insight, plural } from "@/components/Insight";
import { api, invalidate, mutate, useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, pct, titleCase, todayISO } from "@/lib/format";
import type { LoanRow, Row } from "@/lib/types";

const fmtMonthYear = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleString("en-IN", { month: "short", year: "numeric" });

export default function LoansPage() {
  const loans = useApi<LoanRow[]>("/api/analytics/loans");
  const raw = useApi<Row[]>("/api/loans");
  const pays = useApi<Row[]>("/api/loan-payments");
  const names = useNameMap("/api/loans");
  const ed = useResourceEditor("loans");
  const [paying, setPaying] = useState<LoanRow | null>(null);
  const [form, setForm] = useState<{ row: Row | null; summary?: LoanRow } | null>(null);
  const [friendPay, setFriendPay] = useState<LoanRow | null>(null);
  const recvAcct = useReceiveAccount();
  const [reversing, setReversing] = useState<Row | null>(null);
  const active = (loans.data ?? []).filter((l) => l.status === "active");
  const totalOut = active.reduce((s, l) => s + l.outstanding_principal, 0);
  const totalEmi = active.reduce((s, l) => s + l.emi_amount, 0);
  const totalPrin = active.reduce((s, l) => s + l.principal, 0);
  const rawFor = (id: number) => (raw.data ?? []).find((r) => r.id === id);
  const interestPaid = (loans.data ?? []).reduce((s, l) => s + l.interest_paid, 0);
  // v29.16: interest from each loan's own schedule, so the true cost shows without marking every EMI
  const estLoans = (loans.data ?? []).filter((l) => l.interest_estimate);
  const interestEst = estLoans.reduce((s, l) => s + (l.interest_estimate?.interest_to_date ?? 0), 0);
  const interestLeft = estLoans.reduce((s, l) => s + (l.status === "active" ? l.interest_estimate?.interest_left ?? 0 : 0), 0);
  const linkRecorded = async (l: LoanRow, r: { due_date: string; transaction_id: number }) => {
    try {
      await mutate(`/api/loans/${l.id}/link-payment`, "POST", { due_date: r.due_date, transaction_id: r.transaction_id });
      toast("Linked: outstanding principal updated");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const friends = active.filter((l) => l.friend);
  const friendLeft = friends.reduce((s, l) => s + (l.friend?.remaining ?? 0), 0);
  const friendMonthly = friends.reduce((s, l) => s + (l.friend?.monthly_share ?? 0), 0);
  const repaidPct = totalPrin ? ((totalPrin - totalOut) / totalPrin) * 100 : null;

  /** Recorded (non-reversed) EMI payments per month, split into principal and interest. */
  const payMix = useMemo(() => {
    const m = new Map<string, { month: string; Principal: number; Interest: number }>();
    (pays.data ?? []).forEach((p) => {
      if (p.status !== "paid") return;
      const k = String(p.payment_date).slice(0, 7);
      const r = m.get(k) ?? { month: k, Principal: 0, Interest: 0 };
      r.Principal += Number(p.principal_component ?? 0);
      r.Interest += Number(p.interest_component ?? 0);
      m.set(k, r);
    });
    return Array.from(m.values()).sort((a, b) => a.month.localeCompare(b.month)).slice(-12);
  }, [pays.data]);

  const byEnd = useMemo(
    () => [...active].filter((l) => l.remaining_months != null).sort((a, b) => (a.remaining_months ?? 0) - (b.remaining_months ?? 0)),
    [active],
  );
  const lastEnd = byEnd.length ? byEnd[byEnd.length - 1] : null;

  return (
    <>
      <PageHeader
        title="Loans & EMIs"
        description="Marking an EMI paid reduces outstanding principal by its principal component and records a loan-payment transaction. Reversal restores both. Loans taken for a friend also show in People & Settlements."
        actions={
          <button className="btn primary" onClick={() => setForm({ row: null })}>
            <Plus size={15} /> Add loan
          </button>
        }
      />
      <Insight
        loading={loans.loading && !loans.data}
        icon={Landmark}
        tone={active.some((l) => l.overdue_due_dates?.length) ? "warn" : "teal"}
        headline={
          active.length ? (
            <>
              You have repaid <b>{pct(repaidPct, 0)}</b> of what you borrowed, with <b>{inr(totalOut)}</b> still to go across {plural(active.length, "loan")}.
              {byEnd[0] && byEnd[0].end_date && (
                <>
                  {" "}<b>{byEnd[0].name}</b> is the next to finish ({fmtMonthYear(byEnd[0].end_date)}){byEnd[0].emi_amount && !byEnd[0].friend ? <>, freeing up <b className="pos">{inr(byEnd[0].emi_amount)}</b> a month</> : byEnd[0].friend ? <>; your friend repays that one</> : null}.
                </>
              )}
              {active.some((l) => l.overdue_due_dates?.length) && <> <span className="neg">An EMI is overdue: mark it paid once it has gone out.</span></>}
            </>
          ) : loans.data ? (
            <>You have no active loans. Every rupee of EMI is yours to save or invest.</>
          ) : null
        }
        facts={[
          totalEmi > 0 && { label: "EMIs each month", value: inr(totalEmi) },
          lastEnd && lastEnd.end_date ? { label: "Debt-free by", value: fmtMonthYear(lastEnd.end_date), tone: "pos" } : null,
          friendLeft > 0 && { label: "Friends still owe", value: inr(friendLeft) },
        ]}
      />
      <div className="grid g-5">
        <StatTile breakdown={listBd("Outstanding, per loan", active.map((l) => ({ label: l.name, amount: l.outstanding_principal, note: l.interest_rate != null ? `${l.interest_rate}% · ${l.remaining_months ?? "?"} EMIs left` : undefined })), totalOut)}
          icon={Landmark}
          tone="ink"
          label="Outstanding principal"
          value={inr(totalOut)}
          sub={`${active.length} active loan(s) · ${pct(repaidPct, 0)} of original repaid`}
          ring={{ value: repaidPct, tone: "teal", label: "Principal repaid across active loans" }}
        />
        <StatTile breakdown={listBd("EMIs each month", active.map((l) => ({ label: l.name, amount: l.emi_amount, note: l.friend ? `${l.friend.person_name ?? "friend"} repays ${inr(l.friend.monthly_share)}` : `day ${l.effective_emi_day}` })), totalEmi)} icon={CalendarRange} tone="ochre" label="Monthly EMIs" value={inr(totalEmi)} sub={friendMonthly ? `${inr(friendMonthly)} of it is repaid by friends` : "Across active loans"} />
        <StatTile breakdown={calcBd("Principal repaid", [{ label: "Borrowed", value: totalPrin, op: "" }, { label: "Still outstanding", value: totalOut, op: "−" }], { label: "Repaid", value: totalPrin - totalOut }, { foot: "Active loans only." })} icon={PiggyBank} tone="teal" label="Principal repaid" value={inr(totalPrin - totalOut)} sub={totalPrin ? `of ${inr(totalPrin)} borrowed` : undefined} meter={totalPrin ? { value: repaidPct, label: "Principal repaid" } : undefined} />
        {interestEst > interestPaid ? (
          <StatTile breakdown={listBd("Interest paid, per loan", estLoans.map((l) => ({ label: l.name, amount: l.interest_estimate?.interest_to_date ?? 0, note: `${inr(l.interest_estimate?.interest_left ?? 0)} left` })), interestEst, "Estimated from each loan's rate and EMI schedule.")} icon={BadgePercent} tone="neg" label="Interest paid so far" value={inr(interestEst)} sub={`Estimated from each loan's schedule · ${inr(interestLeft)} still to pay`} />
        ) : (
          <StatTile breakdown={listBd("Interest paid, per loan", (loans.data ?? []).map((l) => ({ label: l.name, amount: l.interest_paid })), interestPaid)} icon={BadgePercent} tone="neg" label="Interest paid (recorded)" value={inr(interestPaid)} sub="From EMI payments you marked paid" />
        )}
        <StatTile breakdown={listBd("Friends still owe", friends.map((l) => ({ label: l.friend?.person_name ?? l.name, amount: l.friend?.remaining ?? 0, note: `${l.name} · ${l.friend?.instalments_pending ?? 0} EMI(s) left` })), friendLeft)}
          icon={HandCoins}
          tone="olive"
          label="Friends still owe"
          value={inr(friendLeft)}
          sub={friends.length ? `${friends.length} EMI(s) taken for friends` : "No EMIs taken for friends"}
        />
      </div>

      {active.length > 0 && (
        <div className="grid g-main section">
          <ChartCard title="Repayment Progress" subtitle="Principal repaid against what is still outstanding, per loan">
            <div className="stack-list">
              {active.map((l, i) => (
                <div key={l.id} className="loan-prog">
                  <div className="flex between small" style={{ marginBottom: 6 }}>
                    <span className="cell-main">{l.name}{l.friend ? <span className="muted"> · for {l.friend.person_name}</span> : null}</span>
                    <span className="muted num">{pct(l.progress_pct, 0)} repaid</span>
                  </div>
                  <SegmentBar
                    legend={i === 0}
                    parts={[
                      { label: "Repaid", value: l.repaid_principal, color: SERIES[0] },
                      { label: "Outstanding", value: l.outstanding_principal, color: SERIES[1] },
                    ]}
                  />
                  {i > 0 && (
                    <div className="flex between small muted" style={{ marginTop: 4 }}>
                      <span>Repaid {inr(l.repaid_principal)}</span>
                      <span>Outstanding {inr(l.outstanding_principal)}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </ChartCard>
          <ChartCard title="Where the EMIs go" subtitle="Monthly EMI by loan">
            <DonutChart data={active.map((l) => ({ key: String(l.id), label: l.name, value: l.emi_amount }))} centerLabel="Per month" height={190} />
          </ChartCard>
        </div>
      )}

      {active.length > 0 && (
        <div className="grid g-2 section">
          <ChartCard
            title="Debt-free Timeline"
            subtitle="EMIs left on each loan, from tenure and start date"
            footer={lastEnd?.end_date ? <>Last EMI on current schedules: <strong>{fmtDate(lastEnd.end_date)}</strong> ({lastEnd.name})</> : undefined}
          >
            {byEnd.length ? (
              <RankBars
                format={(v) => `${v} EMI${v === 1 ? "" : "s"}`}
                rows={byEnd.map((l) => ({
                  key: l.id,
                  label: l.name,
                  sub: l.end_date ? `ends ${fmtMonth(l.end_date.slice(0, 7), true)}` : undefined,
                  value: l.remaining_months ?? 0,
                  color: l.remaining_months != null && l.remaining_months <= 6 ? SERIES[0] : INK,
                  right: `${l.remaining_months} of ${l.tenure_months ?? "?"} left`,
                }))}
              />
            ) : (
              <EmptyState title="Add tenure to see payoff dates" description="Edit a loan and fill in tenure and EMIs left." compact />
            )}
          </ChartCard>
          <ChartCard title="Principal vs Interest Paid" subtitle="Recorded EMI payments by month">
            <StackedBarChart
              rows={payMix}
              series={["Principal", "Interest"]}
              colorFor={(s) => (s === "Principal" ? SERIES[0] : SERIES[4])}
              loading={pays.loading}
              height={230}
              emptyTitle="No EMI payments recorded yet"
              emptyDescription="Use Mark EMI paid on a loan; the split appears here."
            />
          </ChartCard>
        </div>
      )}

      <SectionTitle title="Your loans" />
      {!loans.loading && !(loans.data ?? []).length && (
        <div className="card">
          <EmptyState icon={Landmark} title="No loans recorded" description="Add home, car, personal or education loans to track EMIs and repayment progress." action={<button className="btn sm primary" onClick={() => setForm({ row: null })}>Add loan</button>} />
        </div>
      )}
      <div className="grid g-3">
        {(loans.data ?? []).map((l) => (
          <div className="card card-pad loan-card" key={l.id}>
            <div className="flex between">
              <div style={{ minWidth: 0 }}>
                <div className="cell-main">{l.name}</div>
                <div className="cell-sub">{[l.lender, titleCase(l.loan_type), l.repayment_mode ? (l.repayment_mode === "card_emi" && l.card_name ? `EMI on ${l.card_name}` : MODE_LABEL[l.repayment_mode]) : null].filter(Boolean).join(" · ")}</div>
              </div>
              <div className="flex" style={{ gap: 2 }}>
                <StatusBadge status={l.status} />
                {rawFor(l.id) && <RowActions onEdit={() => setForm({ row: rawFor(l.id)!, summary: l })} onDelete={() => ed.remove(rawFor(l.id)!)} />}
              </div>
            </div>
            <div className="flex mt-1" style={{ gap: 14, alignItems: "center" }}>
              <Ring value={l.progress_pct} tone={l.status === "active" ? "teal" : "ink"} size={78} stroke={8} label={`${l.name} repaid`} center={pct(l.progress_pct, 0)} caption="repaid" />
              <div style={{ minWidth: 0 }}>
                <div className="kpi-value sm num">{inr(l.outstanding_principal)}</div>
                <div className="muted small">outstanding of {inr(l.principal)}</div>
              </div>
            </div>
            <div className="stat-list mt-1">
              {l.interest_only
                ? <StatLine label="Interest a year" value={inr(l.yearly_interest)} sub="no EMI · paid at renewal" />
                : <StatLine label="EMI" value={inr(l.emi_amount)} sub={`day ${l.emi_day}`} />}
              <StatLine label="Interest rate" value={l.interest_rate != null ? `${l.interest_rate}% p.a.` : "—"} />
              <StatLine label="Next due" value={l.next_due_date ? fmtDate(l.next_due_date) : "—"} />
              {l.interest_only ? <StatLine label="Renews" value="Every year" sub={l.next_due_date ? `next ${fmtDate(l.next_due_date, true)}` : "add the renewal date"} /> : <StatLine label="EMIs left" value={l.remaining_months != null && l.tenure_months ? `${l.remaining_months} of ${l.tenure_months}` : "—"} sub={l.end_date ? `ends ${fmtDate(l.end_date, true)} ${l.end_date.slice(0, 4)}` : !l.start_date ? "add months left" : undefined} />}
              <StatLine label="Payments recorded" value={`${l.payments_count} · ${inr(l.total_paid)}`} />
              {l.interest_estimate && (
                <StatLine label="Interest, whole loan" value={inr(l.interest_estimate.interest_total)} sub={`${inr(l.interest_estimate.interest_left)} still to pay · estimate`} />
              )}
            </div>
            {!!l.recorded_emis?.length && (
              <div className="friend-box mt-1">
                <div className="small">
                  <strong>Already recorded:</strong> {l.recorded_emis.map((r) => `${fmtDate(r.due_date, true)} EMI (paid ${fmtDate(r.paid_on, true)})`).join(", ")}.
                  {" "}Link {l.recorded_emis.length > 1 ? "them" : "it"} so outstanding principal goes down; nothing is recorded twice.
                </div>
                <div className="flex mt-1" style={{ gap: 6, flexWrap: "wrap" }}>
                  {l.recorded_emis.map((r) => (
                    <button key={r.due_date} className="btn sm" onClick={() => linkRecorded(l, r)}>
                      <Check size={13} /> Link {fmtDate(r.due_date, true)}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {l.friend && (
              <div className="friend-box mt-1">
                <div className="flex between">
                  <span><strong>{l.friend.person_name}</strong> repays {inr(l.friend.monthly_share)}/month</span>
                  <span className="num">{inr(l.friend.remaining)} left</span>
                </div>
                <div className="small muted">
                  {l.friend.instalments_received} of {l.friend.instalments_total} received
                  {l.friend.next_due_date ? <> · next by <span className={l.friend.overdue ? "neg" : ""}>{fmtDate(l.friend.next_due_date)}</span></> : " · all received"}
                </div>
              </div>
            )}
            <div className="flex mt-1" style={{ gap: 6 }}>
              {l.status === "active" && (l.emi_amount > 0 || (l.interest_only && !!l.next_due_date)) && (
                <button className="btn teal sm" style={{ flex: 1 }} onClick={() => setPaying(l)}>
                  <Check size={14} /> {l.interest_only ? "Pay interest & renew" : "Mark EMI paid"}
                </button>
              )}
              {l.friend?.next_due_date && (
                <button className="btn sm" style={{ flex: 1 }} onClick={() => setFriendPay(l)}>
                  <HandCoins size={14} /> {l.friend.person_name} paid
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="section">
        <ChartCard title="Payment History" subtitle="Reversed payments are kept for audit and excluded from totals">
          <DataTable
            rows={pays.data}
            loading={pays.loading}
            initialSort={{ key: "payment_date", dir: "desc" }}
            empty={<EmptyState title="No EMI payments recorded" compact />}
            columns={[
              { key: "payment_date", header: "Paid on", render: (p) => fmtDate(String(p.payment_date)) },
              { key: "loan_id", header: "Loan", render: (p) => names.get(Number(p.loan_id)) ?? "—" },
              { key: "due_date", header: "For due date", render: (p) => fmtDate(p.due_date as string | null) },
              { key: "amount", header: "Amount", align: "right", render: (p) => inr(Number(p.amount), { decimals: true }) },
              { key: "principal_component", header: "Principal", align: "right", render: (p) => inr(Number(p.principal_component), { decimals: true }) },
              { key: "interest_component", header: "Interest", align: "right", render: (p) => inr(Number(p.interest_component), { decimals: true }) },
              { key: "status", header: "Status", render: (p) => <StatusBadge status={String(p.status)} /> },
              {
                key: "actions",
                header: "",
                align: "right",
                render: (p) =>
                  p.status === "paid" ? (
                    <button className="btn sm" onClick={() => setReversing(p)}>
                      <Undo2 size={13} /> Reverse
                    </button>
                  ) : null,
              },
            ]}
          />
        </ChartCard>
      </div>

      {ed.element}
      {form && <LoanForm row={form.row} summary={form.summary} onClose={() => setForm(null)} />}
      {paying && <PayDialog loan={paying} onClose={() => setPaying(null)} />}
      {friendPay?.friend && (
        <ConfirmationDialog
          title={`${friendPay.friend.person_name} paid you?`}
          confirmLabel="Mark received"
          message={
            <>
              Records <strong>{inr(friendPay.friend.monthly_share)}</strong> from {friendPay.friend.person_name} for the <strong>{friendPay.name}</strong> EMI due {fmtDate(friendPay.friend.next_due_date)}, dated today. What they owe goes down to {inr(Math.max(friendPay.friend.remaining - friendPay.friend.monthly_share, 0))}. You can undo it from the People ledger.
              {recvAcct.element}
            </>
          }
          onConfirm={async () => {
            await mutate(`/api/loans/${friendPay.id}/friend-paid`, "POST", { due_date: friendPay.friend!.next_due_date, account_id: recvAcct.accountId });
            recvAcct.remember();
            toast("Repayment recorded");
          }}
          onClose={() => setFriendPay(null)}
        />
      )}
      {reversing && (
        <ConfirmationDialog
          title="Reverse this EMI payment?"
          danger
          confirmLabel="Reverse payment"
          message={
            <>
              Outstanding principal of <strong>{names.get(Number(reversing.loan_id))}</strong> goes back up by {inr(Number(reversing.principal_component), { decimals: true })}, and the linked transaction is marked reversed. The record is kept for audit.
            </>
          }
          onConfirm={async () => {
            await mutate(`/api/loan-payments/${reversing.id}/reverse`, "POST");
            toast("Payment reversed");
          }}
          onClose={() => setReversing(null)}
        />
      )}
    </>
  );
}

function PayDialog({ loan, onClose }: { loan: LoanRow; onClose: () => void }) {
  const estInterest = loan.interest_rate ? Math.round(((loan.outstanding_principal * loan.interest_rate) / 1200) * 100) / 100 : 0;
  const [date, setDate] = useState(todayISO());
  const [due, setDue] = useState(loan.next_due_date ?? "");
  const overdue = loan.overdue_due_dates ?? [];
  // Unpaid EMIs to choose from: missed ones first, then the next one due.
  const dueOptions = Array.from(new Set([...overdue, ...(loan.next_due_date ? [loan.next_due_date] : [])])).sort();
  const nextUpcoming = dueOptions.find((d) => !overdue.includes(d));
  const [alsoEarlier, setAlsoEarlier] = useState(false);
  const earlier = dueOptions.filter((d) => d < due);
  const monthOf = (d: string) => new Date(`${d}T00:00:00`).toLocaleString("en-IN", { month: "short", year: "numeric" });
  // Interest-only (gold loan): the year's interest; pay more to close part of it.
  const base = loan.interest_only ? loan.yearly_interest ?? 0 : loan.emi_amount;
  const [amount, setAmount] = useState(String(base));
  const [interest, setInterest] = useState(String(loan.interest_only ? base : Math.min(estInterest, loan.emi_amount)));
  const fullyRepaid = !!loan.friend && loan.friend.monthly_share >= loan.emi_amount;
  const [record, setRecord] = useState(!fullyRepaid);
  const friendDue = loan.friend?.pending_due_dates ?? [];
  const [friendPaid, setFriendPaid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const principal = Math.round((Number(amount) - Number(interest)) * 100) / 100;

  const submit = async () => {
    setError(null);
    if (!(Number(amount) > 0)) return setError("Amount must be greater than zero");
    if (principal < 0) return setError("Interest cannot exceed the payment amount");
    setBusy(true);
    try {
      // Earlier missed EMIs first, each through the same path, oldest first.
      if (alsoEarlier) {
        for (const d of earlier) {
          await api(`/api/loans/${loan.id}/pay`, {
            method: "POST",
            json: {
              payment_date: date, due_date: d, amount: Number(amount), principal_component: principal,
              interest_component: Number(interest), record_transaction: record, friend_paid: false,
            },
          });
        }
      }
      await mutate(`/api/loans/${loan.id}/pay`, "POST", {
        payment_date: date,
        due_date: due || null,
        amount: Number(amount),
        principal_component: principal,
        interest_component: Number(interest),
        record_transaction: record,
        friend_paid: friendPaid,
      });
      toast(alsoEarlier && earlier.length ? `${earlier.length + 1} EMIs marked paid` : "EMI marked paid");
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (alsoEarlier) invalidate(); // show any EMIs saved before an error
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Mark EMI paid · ${loan.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : "Mark paid"}</button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="p-date">Paid on</label>
          <input id="p-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="p-due">Which EMI</label>
          {dueOptions.length ? (
            <select id="p-due" className="input" value={due} onChange={(e) => setDue(e.target.value)}>
              {dueOptions.map((d) => (
                <option key={d} value={d}>
                  {monthOf(d)} EMI · due {fmtDate(d)}{overdue.includes(d) ? " · overdue" : d === nextUpcoming ? " · next" : ""}
                </option>
              ))}
            </select>
          ) : (
            <input id="p-due" className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          )}
          {overdue.length > 0 && (
            <span className="hint" style={{ color: "var(--warning)" }}>
              {overdue.map(monthOf).join(", ")} {overdue.length === 1 ? "is" : "are"} not marked paid yet, so {overdue.length === 1 ? "it shows" : "they show"} as overdue.
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor="p-amt">Amount paid (₹)</label>
          <input id="p-amt" className="input" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="p-int">Interest component (₹)</label>
          <input id="p-int" className="input" type="number" step="0.01" value={interest} onChange={(e) => setInterest(e.target.value)} />
          <span className="hint">{loan.interest_rate ? `Pre-filled estimate: outstanding × ${loan.interest_rate}% ÷ 12. Use your lender's statement figure.` : "Enter from your lender's statement."}</span>
        </div>
        <div className="field wide">
          <span className="hint">
            Principal component: <strong className="num">{inr(principal, { decimals: true })}</strong>. Outstanding will become{" "}
            <strong className="num">{inr(loan.outstanding_principal - Math.max(principal, 0), { decimals: true })}</strong>.
          </span>
        </div>
        {earlier.length > 0 && (
          <label className="check field wide">
            <input type="checkbox" checked={alsoEarlier} onChange={(e) => setAlsoEarlier(e.target.checked)} /> I also paid the earlier {earlier.length === 1 ? "EMI" : `${earlier.length} EMIs`} ({earlier.map(monthOf).join(", ")}): mark {earlier.length === 1 ? "it" : "them"} paid too, with the same amounts
          </label>
        )}
        <label className="check field wide">
          <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} /> Also record a loan-payment transaction (untick if you already entered it)
          {loan.friend ? ` · only your own part is counted as spending` : ""}
        </label>
        {loan.friend && due && friendDue.includes(due) && (
          <label className="check field wide">
            <input type="checkbox" checked={friendPaid} onChange={(e) => setFriendPaid(e.target.checked)} /> {loan.friend.person_name} has also paid me {inr(loan.friend.monthly_share)} for this EMI
          </label>
        )}
      </div>
      {error && <div className="field-error mt-1">{error}</div>}
    </Modal>
  );
}
