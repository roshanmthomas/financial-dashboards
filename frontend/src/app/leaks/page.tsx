"use client";
import { calcBd, listBd } from "@/lib/breakdowns";
import Link from "next/link";
import { AlertTriangle, BadgePercent, Droplets, Landmark, Repeat, ShieldCheck, TrendingUp, CalendarX } from "lucide-react";
import { Insight, joinList } from "@/components/Insight";
import { RankBars, SegmentBar, StatTile } from "@/components/visuals";
import { Alert, ChartCard, EmptyState, LoadingState, PageHeader, More } from "@/components/ui";
import { NEG, SERIES } from "@/components/charts";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, monthKey } from "@/lib/format";
import type { LeakItem, LeaksData } from "@/lib/money";

const ICONS: Record<string, typeof Droplets> = {
  subscriptions: Repeat,
  fees: BadgePercent,
  spikes: TrendingUp,
  small: Droplets,
  overdue: AlertTriangle,
  missed_saving: CalendarX,
  lapsed: ShieldCheck,
};

export default function LeaksPage() {
  const month = monthKey(); // v29.28: what to fix now; one month's spending is in My Month
  const { data, loading, error } = useApi<LeaksData>(`/api/money/leaks?month=${month}`);
  const tc = data?.true_cost;
  const subs = data?.items.find((i) => i.kind === "subscriptions");
  const fees = data?.items.find((i) => i.kind === "fees");
  const urgent = data?.items.filter((i) => i.severity === "error") ?? [];
  const ownLoans = (tc?.loans ?? []).filter((l) => !l.for_person);
  const interestNow = ownLoans.reduce((s, l) => s + (l.est_interest_now ?? 0), 0);
  const principalNow = ownLoans.reduce((s, l) => s + (l.est_principal_now ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Leaks & True Cost"
        description="Money that slips away quietly: repeat charges, fees and interest, spending above your usual, and the real cost hidden inside EMIs and premiums."
      />
      {error && <Alert tone="error">{error}</Alert>}
      {loading && !data ? (
        <LoadingState height={300} />
      ) : data && tc ? (
        <>
          <Insight
            icon={Droplets}
            eyebrow={fmtMonth(month, true)}
            tone={urgent.length ? "neg" : data.items.length ? "warn" : "teal"}
            headline={
              data.items.length === 0 ? (
                <>No leaks found in what&apos;s recorded. Import card statements on Month-end Close so repeat charges and fees can be spotted.</>
              ) : (
                <>
                  Found {data.items.length} leak{data.items.length > 1 ? "s" : ""}: {joinList(data.items.map((i) => i.title.toLowerCase()))}.
                  {urgent.length ? <> Start with <b className="neg">{urgent[0].title.toLowerCase()}</b>.</> : null}
                </>
              )
            }
            facts={[
              subs && { label: "Repeat charges a year", value: inr((subs.amount ?? 0) * 12) },
              fees && { label: "Fees & penalties, 12 months", value: inr(fees.amount), tone: "neg" },
              ownLoans.length > 0 && { label: "Loan interest, 12 months", value: inr(data.loan_interest_12m) },
            ]}
          />

          <div className="grid g-4 section">
            <StatTile breakdown={subs ? listBd("Repeat charges a month", subs.rows.map((r) => ({ label: String(r.name), amount: Number(r.monthly ?? r.amount ?? 0), note: r.category ? String(r.category) : undefined })), subs.amount ?? 0, `${inr((subs.amount ?? 0) * 12)} a year.`) : null} icon={Repeat} tone="ochre" label="Repeat charges" value={inr(subs?.amount ?? 0)} sub={subs ? `${subs.rows.length} a month · ${inr((subs.amount ?? 0) * 12)} a year` : "None found yet"} />
            <StatTile breakdown={listBd("Fees & penalties", (fees?.rows ?? []).map((r) => ({ label: String(r.name), amount: Number(r.amount ?? 0), note: r.date ? String(r.date) : undefined })), tc.fees_12m, "Last 12 months: card fees, late fees, interest charges.")} icon={BadgePercent} tone={tc.fees_12m > 0 ? "neg" : "teal"} label="Fees & penalties" value={inr(tc.fees_12m)} sub="Last 12 months" />
            <StatTile breakdown={listBd("EMI interest this month", ownLoans.map((l) => ({ label: l.name, amount: l.est_interest_now ?? 0, note: `of ${inr(l.emi)} EMI` })), interestNow, "Estimated from each loan's rate. The rest of the EMI is principal, which counts as saving.")} icon={Landmark} tone="slate" label="EMI interest this month" value={inr(interestNow)} sub={ownLoans.length ? `of ${inr(interestNow + principalNow)} in EMIs (estimate)` : "No loans of your own"} />
            <StatTile breakdown={calcBd("Insurance premiums a year", [{ label: "Cover (term, health…)", value: tc.insurance_cover_yearly, op: "+" }, { label: "ULIP premiums", value: tc.ulip_premium_yearly, op: "+" }], { label: "A year", value: tc.insurance_cover_yearly + tc.ulip_premium_yearly })} icon={ShieldCheck} tone="plum" label="Insurance premiums a year" value={inr(tc.insurance_cover_yearly + tc.ulip_premium_yearly)} sub={`${inr(tc.insurance_cover_yearly)} cover · ${inr(tc.ulip_premium_yearly)} ULIP`} />
          </div>

          <div className="section leak-list">
            {data.items.length === 0 && (
              <div className="card"><EmptyState icon={Droplets} title="Nothing leaking that Kosh can see" description="Leaks show up from your transactions. The more you record or import, the more this finds." action={<Link className="btn sm" href="/close?tab=import">Import a statement</Link>} /></div>
            )}
            {data.items.map((it) => <LeakCard key={it.kind} item={it} />)}
          </div>

          <More title="The real cost of EMIs and insurance" hint="How much is interest, and how much buys cover">
          <div className="grid g-2">
            <ChartCard title="What your EMIs really pay for" subtitle="Interest is the cost of borrowing. Principal goes back to you as lower debt. This month's split is estimated from the outstanding × rate.">
              {ownLoans.length ? (
                <>
                  <SegmentBar parts={[{ label: "Interest (cost)", value: interestNow, color: NEG }, { label: "Principal (your saving)", value: principalNow, color: SERIES[2] }]} />
                  <RankBars
                    rows={ownLoans.map((l) => ({
                      key: l.id,
                      label: l.name,
                      sub: `${l.rate ?? "—"}% · EMI ${inr(l.emi)}${l.payments_12m ? ` · paid ${inr(l.interest_12m)} interest in 12 months` : ""}`,
                      value: l.est_interest_now ?? 0,
                      color: NEG,
                      right: <span className="small muted">interest / month</span>,
                    }))}
                  />
                </>
              ) : (
                <EmptyState compact title="No loans of your own" description="EMIs you pay for friends are tracked on People & Settlements." />
              )}
            </ChartCard>
            <ChartCard title="Insurance: protection vs. investment" subtitle="Term and health premiums buy cover. A ULIP premium mixes cover, charges and an investment; only the fund value is ever counted as an asset.">
              <SegmentBar parts={[{ label: "Cover (term, health…)", value: tc.insurance_cover_yearly, color: SERIES[6] }, { label: "ULIP premiums", value: tc.ulip_premium_yearly, color: SERIES[5] }]} />
              <p className="small muted">A CA&apos;s rule of thumb: buy cover through term and health plans, and invest separately. Compare a ULIP&apos;s charges with a direct index fund before paying the next premium.</p>
              <Link className="btn sm" href="/insurance">See policies</Link>
            </ChartCard>
          </div>
          </More>
        </>
      ) : null}
    </>
  );
}

function LeakCard({ item }: { item: LeakItem }) {
  const Icon = ICONS[item.kind] ?? Droplets;
  const tone = item.severity === "error" ? "neg" : item.severity === "warning" ? "warn" : "teal";
  return (
    <section className={`card leak t-${tone}`}>
      <div className="leak-head">
        <span className="st-icon"><Icon size={16} aria-hidden /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3>{item.title}</h3>
          <p>{item.detail}</p>
        </div>
        {item.amount !== null && <b className="num">{inr(item.amount)}</b>}
      </div>
      {item.rows.length > 0 && (
        <ul className="leak-rows">
          {item.rows.slice(0, 8).map((r, i) => (
            <li key={i}>
              <span className="cell-main">{String(r.name)}</span>
              <span className="muted small">
                {item.kind === "subscriptions"
                  ? `${inr(r.monthly as number)} a month · ${inr(r.yearly as number)} a year${r.last_date ? ` · last ${fmtDate(String(r.last_date), true)}` : ""}`
                  : item.kind === "spikes"
                    ? `${inr(r.amount as number)} vs usual ${inr(r.average as number)} (+${Math.round(r.pct as number)}%)`
                    : r.date
                      ? fmtDate(String(r.date), true)
                      : ""}
              </span>
              {item.kind !== "subscriptions" && item.kind !== "spikes" && <b className="num">{inr(r.amount as number)}</b>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
