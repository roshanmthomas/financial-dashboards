"use client";
import { Achievements, WealthTimeline } from "@/components/showcase/Showcase";
import { Camera, Plus, Scale, Wallet } from "lucide-react";
import { Insight, plural } from "@/components/Insight";
import { useMemo, useState } from "react";
import { NetWorthChart, SERIES, SimpleLineChart } from "@/components/charts";
import { Ring, SegmentBar } from "@/components/visuals";
import { DataTable } from "@/components/DataTable";
import { ConfirmationDialog, Modal, useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { toast } from "@/components/Toast";
import { ChartCard, CurrencyDisplay, EmptyState, PageHeader, SectionTitle, StatLine, StatusBadge, More } from "@/components/ui";
import { SafeToSpendCard } from "@/components/SafeToSpend";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr, parseISO, pct, sentence, todayISO } from "@/lib/format";

/** Days since a balance was last updated (null when never). */
function ageDays(d: unknown) {
  if (!d) return null;
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return Math.round((t.getTime() - parseISO(String(d)).getTime()) / 86400000);
}
import type { HistoryPoint, Position, Row } from "@/lib/types";

const GROUPS: { title: string; kinds: string[] }[] = [
  { title: "Bank & cash", kinds: ["savings", "current", "cash", "wallet"] },
  { title: "Deposits & retirement", kinds: ["fixed_deposit", "recurring_deposit", "epf", "ppf", "nps"] },
  { title: "Other assets", kinds: ["other_asset"] },
];

const LIAB_LABEL: Record<string, string> = { loans: "Loans outstanding", credit_cards: "Credit card balances", payables: "Owed to people", overdrafts: "Overdrafts" };

export default function AccountsPage() {
  const accounts = useApi<Row[]>("/api/accounts");
  const pos = useApi<Position>("/api/analytics/position");
  const hist = useApi<HistoryPoint[]>("/api/analytics/networth-history");
  const snaps = useApi<Row[]>("/api/networth-snapshots");
  const ed = useResourceEditor("accounts");
  const [capture, setCapture] = useState(false);
  const [historyFor, setHistoryFor] = useState<Row | null>(null);
  const [delSnap, setDelSnap] = useState<Row | null>(null);
  const p = pos.data;
  const live = (accounts.data ?? []).filter((a) => !a.archived);
  const archived = (accounts.data ?? []).filter((a) => a.archived);
  const assetParts = p
    ? [
        ...Object.entries(p.asset_breakdown)
          .filter(([, v]) => v > 0)
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => ({ key: k, label: p.allocation.find((a) => a.key === k)?.label ?? sentence(k), value: v })),
        ...(p.receivables > 0 ? [{ key: "receivables", label: "Receivables", value: p.receivables }] : []),
      ]
    : [];
  const liabParts = p ? Object.entries(p.liability_breakdown).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]) : [];
  const debtPct = p && p.total_assets > 0 ? (p.total_liabilities / p.total_assets) * 100 : null;
  const stale = live.filter((a) => {
    const d = ageDays(a.balance_as_of);
    return d == null || d > 30;
  });
  const hs = hist.data ?? [];
  const first = hs[0];
  const growth = first && p && hs.length > 1 ? p.net_worth - first.net_worth : null;
  const bank = live.filter((a) => ["savings", "current", "cash", "wallet"].includes(String(a.kind)) && a.include_in_networth).reduce((s2, a) => s2 + Number(a.current_balance), 0);

  return (
    <>
      <PageHeader
        title="Bank & net worth"
        description="Keep balances current, then capture a month-end snapshot to build your net-worth history."
        actions={
          <>
            <button className="btn" onClick={() => setCapture(true)}>
              <Camera size={15} /> Capture snapshot
            </button>
            <button className="btn primary" onClick={() => ed.create()}>
              <Plus size={15} /> Add account
            </button>
          </>
        }
      />

      <Insight
        loading={pos.loading && !p}
        icon={Scale}
        tone={p && p.net_worth < 0 ? "neg" : "teal"}
        headline={
          p && p.total_assets > 0 ? (
            <>
              You own <b>{inr(p.total_assets)}</b> and owe <b className="neg">{inr(p.total_liabilities)}</b>, so your net worth is <b>{inr(p.net_worth)}</b>
              {growth != null ? (
                <>
                  , {growth >= 0 ? "up" : "down"} <b className={growth >= 0 ? "pos" : "neg"}>{inr(Math.abs(growth))}</b> since your first snapshot on {fmtDate(first!.snapshot_date, true)}.
                </>
              ) : (
                "."
              )}
            </>
          ) : null
        }
        facts={[
          bank > 0 && { label: "Cash in bank", value: inr(bank) },
          debtPct != null && { label: "Debt vs assets", value: pct(debtPct, 0), tone: debtPct > 50 ? "neg" : debtPct > 30 ? "warn" : undefined },
          stale.length > 0 && { label: "Balances older than 30 days", value: plural(stale.length, "account"), tone: "warn" },
          hs.length > 0 && { label: "Snapshots", value: String(hs.length) },
        ]}
      />
      <div style={{ marginBottom: 20 }}><SafeToSpendCard /></div>
      <div className="grid g-3">
        <ChartCard title="Assets" subtitle="Verified balances and holdings">
          <SegmentBar legend={false} height={10} parts={assetParts.map((a, i) => ({ label: a.label, value: a.value, color: i < SERIES.length ? SERIES[i] : "var(--c9)" }))} />
          <div className="stat-list mt-1">
            {assetParts.map((a, i) => (
              <StatLine key={a.key} label={<><span className="swatch" style={{ display: "inline-block", width: 9, height: 9, borderRadius: 3, marginRight: 8, background: i < SERIES.length ? SERIES[i] : "var(--c9)" }} />{a.label}</>} value={inr(a.value)} />
            ))}
            <StatLine total label="Total assets" value={inr(p?.total_assets)} />
          </div>
        </ChartCard>
        <ChartCard title="Liabilities" subtitle="What you owe today">
          <SegmentBar legend={false} height={10} parts={liabParts.map(([k, v], i) => ({ label: LIAB_LABEL[k] ?? sentence(k), value: v, color: [SERIES[1], SERIES[4], SERIES[2], SERIES[7]][i % 4] }))} />
          <div className="stat-list mt-1">
            {liabParts.map(([k, v], i) => (
              <StatLine key={k} label={<><span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 3, marginRight: 8, background: [SERIES[1], SERIES[4], SERIES[2], SERIES[7]][i % 4] }} />{LIAB_LABEL[k] ?? sentence(k)}</>} value={inr(v)} />
            ))}
            {p && !Object.keys(p.liability_breakdown).length && <p className="muted small">No liabilities recorded.</p>}
            <StatLine total label="Total liabilities" value={inr(p?.total_liabilities)} />
          </div>
        </ChartCard>
        <ChartCard title="Net Worth" subtitle="Total assets − total liabilities">
          <div className="flex between" style={{ gap: 12, alignItems: "center" }}>
            <div className="kpi-value" style={{ fontSize: 30 }}>
              <CurrencyDisplay value={p?.net_worth} />
            </div>
            <Ring value={debtPct} tone={debtPct != null && debtPct > 50 ? "neg" : debtPct != null && debtPct > 30 ? "warn" : "teal"} size={86} stroke={8} label="Debt as a share of assets" center={debtPct != null ? `${Math.round(debtPct)}%` : "—"} caption="debt/assets" />
          </div>
          <div className="stat-list mt-2">
            <StatLine label="Total assets" value={inr(p?.total_assets)} />
            <StatLine label="Less: total liabilities" value={`− ${inr(p?.total_liabilities)}`} />
          </div>
          <p className="muted small" style={{ marginBottom: 0 }}>
            Insurance cover is never counted. Only ULIP fund values are included as assets.
          </p>
        </ChartCard>
      </div>

      {GROUPS.map((g) => {
        const list = live.filter((a) => g.kinds.includes(String(a.kind)));
        if (!list.length) return null;
        const total = list.filter((a) => a.include_in_networth).reduce((s, a) => s + Number(a.current_balance), 0);
        return (
          <div key={g.title}>
            <SectionTitle title={g.title} action={<span className="num soft">{inr(total)}</span>} />
            <div className="grid g-4">
              {list.map((a) => (
                <div className="card account-card" key={a.id}>
                  <div className="top">
                    <span className="eyebrow">{sentence(String(a.kind))}</span>
                    <RowActions onEdit={() => ed.edit(a)} onDelete={() => ed.remove(a)} />
                  </div>
                  <div className="cell-main">{String(a.name)}</div>
                  <div className="cell-sub">
                    {[a.institution, a.account_number_last4 ? `•••• ${a.account_number_last4}` : null].filter(Boolean).join(" · ") || "—"}
                  </div>
                  <div className="bal num">{inr(Number(a.current_balance), { decimals: true })}</div>
                  <div className="flex between small">
                    {(() => {
                      const d = ageDays(a.balance_as_of);
                      const old = d == null || d > 30;
                      return (
                        <span className={old ? "" : "muted"} style={old ? { color: "var(--warning)" } : undefined} title={old ? "Update this balance so net worth stays accurate" : undefined}>
                          {d == null ? "Balance date not set" : d === 0 ? "Updated today" : `As of ${fmtDate(a.balance_as_of as string)}${old ? ` · ${d} days ago` : ""}`}
                        </span>
                      );
                    })()}
                    <button className="link-btn small" onClick={() => setHistoryFor(a)}>
                      History
                    </button>
                  </div>
                  <div className="flex wrap" style={{ gap: 4, marginTop: 4 }}>
                    {!!a.is_emergency_fund && <StatusBadge label="Emergency fund" tone="gold" />}
                    {!a.include_in_networth && <StatusBadge label="Excluded from net worth" tone="" />}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
      {!accounts.loading && !live.length && (
        <div className="card section">
          <EmptyState icon={Wallet} title="No accounts yet" description="Add bank accounts, deposits, EPF, PPF or NPS to start tracking your net worth." action={<button className="btn primary sm" onClick={() => ed.create()}>Add account</button>} />
        </div>
      )}
      {!!archived.length && (
        <p className="muted small mt-2">
          {archived.length} archived account(s) are hidden and excluded from totals:{" "}
          {archived.map((a, i) => (
            <span key={a.id}>
              {i > 0 && ", "}
              <button className="link-btn small" onClick={() => ed.edit(a)}>{String(a.name)}</button>
            </span>
          ))}
        </p>
      )}

      <div className="section">
        <ChartCard title="Net worth over time" subtitle="From the snapshots you save at month end">
          <NetWorthChart history={hist.data} loading={hist.loading} />
        </ChartCard>
      </div>

      <More title="Saved snapshots and milestones" hint="Every month-end you saved, and what you reached">
        <ChartCard title="Snapshots" subtitle="Recorded positions (latest per month is charted)">
          <DataTable
            rows={snaps.data}
            loading={snaps.loading}
            pageSize={8}
            dense
            empty={<EmptyState title="No snapshots yet" description="Capture one at the end of each month." compact />}
            columns={[
              { key: "snapshot_date", header: "Date", render: (s) => fmtDate(String(s.snapshot_date)) },
              { key: "net_worth", header: "Net worth", align: "right", render: (s) => inr(Number(s.net_worth)) },
              { key: "actions", header: "", align: "right", render: (s) => <RowActions onDelete={() => setDelSnap(s)} /> },
            ]}
          />
        </ChartCard>
        <div className="grid g-main section">
          <WealthTimeline />
          <Achievements />
        </div>
      </More>

      {ed.element}
      {capture && <CaptureDialog onClose={() => setCapture(false)} />}
      {historyFor && <AccountHistory account={historyFor} onClose={() => setHistoryFor(null)} />}
      {delSnap && (
        <ConfirmationDialog
          title="Delete snapshot?"
          danger
          confirmLabel="Delete"
          message={<>The snapshot dated <strong>{fmtDate(String(delSnap.snapshot_date))}</strong> will be removed from your history. Account balances are not affected.</>}
          onConfirm={async () => {
            await mutate(`/api/networth-snapshots/${delSnap.id}`, "DELETE");
            toast("Snapshot deleted");
          }}
          onClose={() => setDelSnap(null)}
        />
      )}
    </>
  );
}

function CaptureDialog({ onClose }: { onClose: () => void }) {
  const [date, setDate] = useState(todayISO());
  const [exists, setExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (overwrite: boolean) => {
    setBusy(true);
    try {
      const r = await mutate<{ status: string }>("/api/snapshots/capture", "POST", { snapshot_date: date, overwrite });
      if (r.status === "exists") setExists(true);
      else {
        toast(r.status === "updated" ? "Snapshot replaced" : "Snapshot captured");
        onClose();
      }
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Capture net-worth snapshot"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          {exists ? (
            <button className="btn danger" disabled={busy} onClick={() => run(true)}>Replace existing snapshot</button>
          ) : (
            <button className="btn primary" disabled={busy} onClick={() => run(false)}>Capture</button>
          )}
        </>
      }
    >
      <p style={{ marginTop: 0 }}>Saves current totals and every account balance under the chosen date. Use the last day of the month for month-end snapshots.</p>
      <div className="field">
        <label htmlFor="snap-date">Snapshot date</label>
        <input id="snap-date" className="input" type="date" value={date} onChange={(e) => { setDate(e.target.value); setExists(false); }} />
      </div>
      {exists && <p className="neg small">A snapshot already exists for this date. Replacing it overwrites the stored totals with today&apos;s figures.</p>}
    </Modal>
  );
}

function AccountHistory({ account, onClose }: { account: Row; onClose: () => void }) {
  const { data } = useApi<Row[]>(`/api/accounts/${account.id}/history`);
  const rows = useMemo(() => (data ?? []).map((r) => ({ date: String(r.snapshot_date), balance: Number(r.balance) })), [data]);
  return (
    <Modal title={`${account.name} · balance history`} onClose={onClose}>
      <SimpleLineChart data={rows} xKey="date" yKey="balance" name="Balance" xFormatter={(d) => fmtDate(d, true)} emptyDescription="Balances are recorded each time you capture a net-worth snapshot." />
      <div className="mt-2">
        <DataTable
          rows={[...(data ?? [])].reverse()}
          dense
          pageSize={10}
          empty={<EmptyState title="No snapshots for this account yet" compact />}
          columns={[
            { key: "snapshot_date", header: "Date", render: (r) => fmtDate(String(r.snapshot_date)) },
            { key: "balance", header: "Balance", align: "right", render: (r) => inr(Number(r.balance), { decimals: true }) },
          ]}
        />
      </div>
    </Modal>
  );
}
