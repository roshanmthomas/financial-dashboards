"use client";
import { listBd } from "@/lib/breakdowns";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { BadgeCheck, CheckCircle2, Circle, FileUp, ListChecks, Plus, Scale, Wand2 } from "lucide-react";
import { Insight } from "@/components/Insight";
import { StatTile } from "@/components/visuals";
import { Alert, ChartCard, EmptyState, LoadingState, PageHeader, Segmented, StatusBadge } from "@/components/ui";
import { useResourceEditor } from "@/components/forms";
import { toast } from "@/components/Toast";
import { api, mutate, useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, pct } from "@/lib/format";
import { MonthPicker, useGlobalMonth } from "@/lib/month";
import type { CloseData, ReconRow, SalarySetting } from "@/lib/money";
import type { Row } from "@/lib/types";

export default function ClosePage() {
  const [month, setMonth] = useGlobalMonth();
  const { data, loading, error } = useApi<CloseData>(`/api/money/close?month=${month}`);
  const done = data?.checklist.filter((c) => c.done).length ?? 0;
  return (
    <>
      <PageHeader
        title="Month-end Close"
        description="What an accountant does every month: match each bank balance with what was recorded, so every rupee is explained."
        actions={<MonthPicker month={month} onChange={setMonth} />}
      />
      {error && <Alert tone="error">{error}</Alert>}
      {loading && !data ? (
        <LoadingState height={300} />
      ) : data ? (
        <>
          <Insight
            icon={Scale}
            eyebrow={`${fmtMonth(month, true)} close`}
            tone={data.untracked_out > 0 ? "warn" : "teal"}
            headline={
              data.reconciled_count === 0 ? (
                <>Enter each bank&apos;s balance at the start and end of {fmtMonth(month, true)} below. Kosh then shows exactly how much money moved without a record.</>
              ) : data.untracked_out < 1 && data.untracked_in < 1 ? (
                <>Every rupee in {data.reconciled_count} account{data.reconciled_count > 1 ? "s" : ""} is explained. Nothing is missing.</>
              ) : (
                <>
                  <b className="neg">{inr(data.untracked_out)}</b> left your accounts without a record
                  {data.untracked_in >= 1 ? <> and <b>{inr(data.untracked_in)}</b> came in unrecorded</> : null}. Add the missing rows, import a statement, or book the gap as “Untracked”.
                </>
              )
            }
            facts={[
              { label: "Checklist", value: `${done} of ${data.checklist.length} done`, tone: done === data.checklist.length ? "pos" : "warn" },
              data.tracked_pct !== null && { label: "Money out explained", value: pct(data.tracked_pct, 0) },
              data.missing_count > 0 && { label: "Accounts without balances", value: String(data.missing_count), tone: "warn" },
            ]}
          />

          <div className="grid g-3 section">
            <StatTile breakdown={{ title: "Close checklist", lines: data.checklist.map((c) => ({ label: c.label, value: c.done ? 1 : 0, op: "" as const, plain: true, note: c.detail, tone: c.done ? ("pos" as const) : ("neg" as const) })), foot: "1 = done, 0 = still to do." }} icon={ListChecks} tone={done === data.checklist.length ? "teal" : "ochre"} label="Close checklist" value={`${done} / ${data.checklist.length}`} meter={{ value: (100 * done) / Math.max(data.checklist.length, 1), label: "Checklist done" }} />
            <StatTile breakdown={listBd("Out with no record, per account", data.accounts.filter((a) => (a.gap ?? 0) > 0).map((a) => ({ label: a.name, amount: a.gap ?? 0, note: `expected ${inr(a.expected ?? 0)} · actual ${inr(a.closing ?? 0)}` })), data.untracked_out, "Expected = opening + in − out. Gap = expected − actual closing.")} icon={Scale} tone={data.untracked_out > 0 ? "neg" : "teal"} label="Out with no record" value={inr(data.untracked_out)} sub="Bank fell by more than the rows say" />
            <StatTile icon={BadgeCheck} tone="olive" label="Money out explained" value={pct(data.tracked_pct, 0)} sub={`${data.reconciled_count} account${data.reconciled_count === 1 ? "" : "s"} matched`} />
          </div>

          <div className="grid g-2 section close-grid">
            <ChartCard title="Checklist" subtitle="Tick everything off before the month is closed">
              <ul className="close-list">
                {data.checklist.map((c) => (
                  <li key={c.id} className={c.done ? "done" : ""}>
                    {c.done ? <CheckCircle2 size={18} className="pos" aria-hidden /> : <Circle size={18} className="muted" aria-hidden />}
                    <div>
                      <div className="cell-main">{c.label}</div>
                      <div className="cell-sub">{c.detail}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </ChartCard>
            <SalaryCard />
          </div>

          <div className="section">
            <Reconcile data={data} month={month} />
          </div>
          <div className="section" id="import">
            <StatementImport />
          </div>
          <div className="section">
            <Rules />
          </div>
        </>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------ reconcile */
function Reconcile({ data, month }: { data: CloseData; month: string }) {
  const [edit, setEdit] = useState<Record<number, { opening: string; closing: string }>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => setEdit({}), [month]);
  const val = (r: ReconRow, f: "opening" | "closing") => edit[r.account_id]?.[f] ?? (r[f] !== null ? String(r[f]) : "");
  const set = (r: ReconRow, f: "opening" | "closing", v: string) =>
    setEdit((e) => ({ ...e, [r.account_id]: { opening: val(r, "opening"), closing: val(r, "closing"), [f]: v } }));
  const dirty = Object.keys(edit).length > 0;
  const save = async () => {
    setBusy(true);
    try {
      const balances = Object.entries(edit).map(([id, v]) => ({
        account_id: Number(id),
        opening: v.opening.trim() === "" ? null : Number(v.opening),
        closing: v.closing.trim() === "" || data.is_current ? null : Number(v.closing),
      }));
      await mutate("/api/money/close/balances", "POST", { month, balances });
      setEdit({});
      toast("Balances saved");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const book = async (r: ReconRow) => {
    try {
      await mutate("/api/money/close/book-gap", "POST", { month, account_id: r.account_id });
      toast(`${inr(Math.abs(r.gap ?? 0))} booked as ${r.gap! > 0 ? "Untracked spending" : "Untracked money in"}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  if (!data.accounts.length)
    return (
      <div className="card">
        <EmptyState title="No bank accounts yet" description="Add your savings accounts (and a Cash wallet) on Accounts & Net Worth." action={<Link className="btn sm primary" href="/accounts">Add an account</Link>} />
      </div>
    );
  return (
    <ChartCard
      title="Match every bank account"
      subtitle={data.is_current ? "This month's closing figure is each account's current balance. Opening = balance on the last day of the previous month." : "Opening = last day of the previous month. Closing = last day of this month, from your bank app or statement."}
      action={dirty ? <button className="btn primary sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save balances"}</button> : undefined}
    >
      <div className="table-wrap">
        <table className="table recon">
          <thead>
            <tr>
              <th>Account</th>
              <th className="num">Opening</th>
              <th className="num">+ In</th>
              <th className="num">− Out</th>
              <th className="num">= Expected</th>
              <th className="num">Actual closing</th>
              <th className="num">Not recorded</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.accounts.map((r) => (
              <tr key={r.account_id}>
                <td>
                  <div className="cell-main">{r.name}</div>
                  <div className="cell-sub">{r.institution ?? r.kind}{r.rows ? ` · ${r.rows} rows` : ""}</div>
                </td>
                <td className="num">
                  <input className="input num-input" inputMode="decimal" type="number" placeholder="Enter" value={val(r, "opening")} onChange={(e) => set(r, "opening", e.target.value)} aria-label={`${r.name} opening balance`} />
                </td>
                <td className="num pos">{r.money_in !== null ? inr(r.money_in) : "—"}</td>
                <td className="num">{r.money_out !== null ? inr(r.money_out) : "—"}</td>
                <td className="num">{r.expected !== null ? inr(r.expected) : "—"}</td>
                <td className="num">
                  {data.is_current ? (
                    <span title={r.closing_date ? `as of ${fmtDate(r.closing_date)}` : undefined}>{r.closing !== null ? inr(r.closing) : <Link href="/accounts">Set balance</Link>}</span>
                  ) : (
                    <input className="input num-input" inputMode="decimal" type="number" placeholder="Enter" value={val(r, "closing")} onChange={(e) => set(r, "closing", e.target.value)} aria-label={`${r.name} closing balance`} />
                  )}
                </td>
                <td className={`num ${r.gap && Math.abs(r.gap) >= 1 ? "neg" : ""}`}>
                  {r.status === "missing" ? <StatusBadge label="Needs balances" tone="warning" /> : r.status === "ok" ? <StatusBadge label="Matched" tone="positive" /> : <b>{inr(Math.abs(r.gap ?? 0))}{r.gap! < 0 ? " in" : ""}</b>}
                </td>
                <td>
                  {(r.status === "untracked_out" || r.status === "untracked_in") && (
                    <button className="btn sm" onClick={() => book(r)} title="Adds one row so the month adds up. Better: add the real spends first.">
                      Book as untracked
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>
        Tip: look in your bank app for UPI payments, ATM withdrawals and auto-debits in this month that aren&apos;t in Kosh. Add them with Quick add, or import the statement below.
      </p>
    </ChartCard>
  );
}

/* --------------------------------------------------------------- salary */
function SalaryCard() {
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

/* ------------------------------------------------------- statement import */
type ImportResult = { dry_run: boolean; found: number; added: number; skipped: number; uncategorised: number; rows: { date: string; description: string; amount: number; category: string | null; txn_type: string }[]; skipped_rows: { date: string; description: string; amount: number; reason: string }[]; warnings: string[] };

function StatementImport() {
  const cards = useApi<Row[]>("/api/credit-cards").data ?? [];
  const accounts = (useApi<Row[]>("/api/accounts").data ?? []).filter((a) => !a.archived);
  const [target, setTarget] = useState<"card" | "account">("card");
  const [id, setId] = useState("");
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("import") === "account") setTarget("account");
  }, []);
  const opts = target === "card" ? cards.filter((c) => !c.archived) : accounts;
  const run = async (dry: boolean) => {
    if (!id) return toast(`Pick the ${target === "card" ? "card" : "bank account"} first`, "error");
    if (!text.trim()) return toast("Paste the statement or choose a CSV file", "error");
    setBusy(true);
    try {
      const body = { text, dry_run: dry, ...(target === "card" ? { card_id: Number(id) } : { account_id: Number(id) }) };
      const r = dry ? await api<ImportResult>("/api/import/statement", { method: "POST", json: body }) : await mutate<ImportResult>("/api/import/statement", "POST", body);
      setPreview(r);
      if (!dry) {
        toast(`${r.added} rows imported`);
        setText("");
      }
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <ChartCard title="Import a card or bank statement" subtitle="Download the statement as CSV (or Excel saved as CSV) from net banking, then paste or choose it here. Rows get a category from the shop name; balances are not changed, because the statement figure already includes them.">
      <div className="flex wrap" style={{ gap: 12, alignItems: "flex-end" }}>
        <Segmented options={[{ value: "card", label: "Credit card" }, { value: "account", label: "Bank account" }]} value={target} onChange={(v) => { setTarget(v as "card" | "account"); setId(""); setPreview(null); }} />
        <select className="select" style={{ maxWidth: 260 }} value={id} onChange={(e) => setId(e.target.value)} aria-label="Statement of">
          <option value="">{target === "card" ? "Which card…" : "Which account…"}</option>
          {opts.map((o) => <option key={String(o.id)} value={String(o.id)}>{String(o.name)}</option>)}
        </select>
        <label className="btn sm">
          <FileUp size={14} /> Choose CSV
          <input type="file" accept=".csv,.txt,text/csv" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); setPreview(null); }} />
        </label>
      </div>
      <textarea className="input" style={{ marginTop: 10, minHeight: 110, width: "100%", fontFamily: "var(--mono, monospace)", fontSize: 12 }} placeholder={"Date,Description,Amount,Type\n01/12/2026,SWIGGY,450.00,Dr"} value={text} onChange={(e) => { setText(e.target.value); setPreview(null); }} aria-label="Statement text" />
      <div className="flex" style={{ gap: 8, marginTop: 10 }}>
        <button className="btn sm" disabled={busy} onClick={() => run(true)}>Preview</button>
        <button className="btn primary sm" disabled={busy || !preview || !preview.dry_run || preview.added === 0} onClick={() => run(false)}>
          Import {preview?.dry_run ? preview.added : ""} rows
        </button>
      </div>
      {preview && (
        <div style={{ marginTop: 12 }}>
          {preview.warnings.map((w) => <Alert key={w} tone="warning">{w}</Alert>)}
          <p className="small">
            Found <b>{preview.found}</b> rows: <b>{preview.added}</b> {preview.dry_run ? "to add" : "added"}, {preview.skipped} skipped
            {preview.uncategorised ? <>, <b>{preview.uncategorised}</b> without a category (set them on Transactions or add a rule below)</> : null}.
          </p>
          <div className="table-wrap" style={{ maxHeight: 280 }}>
            <table className="table">
              <tbody>
                {preview.rows.slice(0, 60).map((r, i) => (
                  <tr key={i}>
                    <td className="muted small">{fmtDate(r.date, true)}</td>
                    <td>{r.description}</td>
                    <td>{r.category ?? <span className="warn small">No category</span>}</td>
                    <td className={`num ${r.txn_type === "income" ? "pos" : ""}`}>{inr(Math.abs(r.amount))}</td>
                  </tr>
                ))}
                {preview.skipped_rows.slice(0, 20).map((r, i) => (
                  <tr key={`s${i}`} className="muted">
                    <td className="small">{fmtDate(r.date, true)}</td>
                    <td>{r.description}</td>
                    <td className="small">{r.reason}</td>
                    <td className="num">{inr(Math.abs(r.amount))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ChartCard>
  );
}

/* ---------------------------------------------------------------- rules */
function Rules() {
  const { data } = useApi<Row[]>("/api/category-rules");
  const ed = useResourceEditor("category-rules", (r) => String(r.pattern));
  const rows = useMemo(() => data ?? [], [data]);
  return (
    <ChartCard
      title="Your auto-category rules"
      subtitle="Common shops (Swiggy, Zepto, Uber, Netflix, Airtel, BESCOM…) are already known. Add your own for local shops, your landlord or your gym."
      action={<button className="btn sm" onClick={() => ed.create()}><Plus size={14} /> Add rule</button>}
    >
      {rows.length === 0 ? (
        <EmptyState compact icon={Wand2} title="No rules of your own yet" description="Example: when the description contains “anil kumar”, use Rent." />
      ) : (
        <div className="chip-row">
          {rows.map((r) => (
            <button key={String(r.id)} className={`chip ${r.active ? "" : "muted"}`} onClick={() => ed.edit(r)}>
              “{String(r.pattern)}” → {String(r.category)}
            </button>
          ))}
        </div>
      )}
      {ed.element}
    </ChartCard>
  );
}
