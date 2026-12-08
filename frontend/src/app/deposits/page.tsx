"use client";
import { calcBd, listBd } from "@/lib/breakdowns";
import { CalendarCheck, PiggyBank, Plus, TrendingUp, Wallet } from "lucide-react";
import { DataTable } from "@/components/DataTable";
import { useNameMap } from "@/components/domain";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { ChartCard, EmptyState, PageHeader, ProgressIndicator, StatusBadge } from "@/components/ui";
import { RankBars, SegmentBar, StatTile } from "@/components/visuals";
import { SERIES } from "@/components/charts";
import { Insight, plural } from "@/components/Insight";
import { useApi } from "@/lib/api";
import { fmtDate, inr, pct } from "@/lib/format";
import type { Row } from "@/lib/types";

type RdRow = {
  id: number;
  name: string;
  account_number: string | null;
  monthly_amount: number;
  day_of_month: number;
  status: string;
  paid_via_person_id: number | null;
  start_date: string | null;
  start_is_estimated: boolean;
  months_paid: number;
  months_left: number;
  plan_months: number;
  next_due: string | null;
  paid_so_far: number;
  accrued_value_estimate: number;
  maturity_date: string | null;
  maturity_value_5y: number;
  plan_close_date: string | null;
  plan_close_value: number | null;
  interest_rate: number;
  early_close_rate: number;
  progress_pct: number | null;
};
type RdSummary = { rds: RdRow[]; totals: { count: number; monthly: number; paid_so_far: number; accrued_value_estimate: number; plan_value: number } };

export default function DepositsPage() {
  const s = useApi<RdSummary>("/api/analytics/rds");
  const raw = useApi<Row[]>("/api/recurring-deposits");
  const people = useNameMap("/api/people");
  const ed = useResourceEditor("recurring-deposits");
  const t = s.data?.totals;
  const rawOf = (id: number) => (raw.data ?? []).find((r) => r.id === id);
  const endOf = (r: RdRow) => (r.plan_close_date ? { date: r.plan_close_date, value: r.plan_close_value, label: "Close at 3 yrs" } : { date: r.maturity_date, value: r.maturity_value_5y, label: "Maturity" });

  const running = (s.data?.rds ?? []).filter((r) => r.months_left > 0 && r.status === "active");
  const nextClose = [...(s.data?.rds ?? [])].filter((r) => endOf(r).date).sort((a, b) => String(endOf(a).date).localeCompare(String(endOf(b).date)))[0];
  const stillToPay = running.reduce((a, r) => a + r.months_left * r.monthly_amount, 0);
  const interest = t ? Math.max(0, t.plan_value - t.paid_so_far - stillToPay) : 0;

  return (
    <>
      <PageHeader
        title="Post Office RDs"
        description="Give each RD's monthly amount and instalments paid; Kosh works out the start, closing date and value. Values use quarterly compounding. Net worth counts only the deposits paid so far."
        actions={
          <button className="btn primary" onClick={() => ed.create()}>
            <Plus size={15} /> Add RD
          </button>
        }
      />
      <Insight
        loading={s.loading && !s.data}
        icon={PiggyBank}
        headline={
          t && t.count ? (
            <>
              You put <b>{inr(t.monthly)}</b> a month into {plural(t.count, "RD")} and have paid <b>{inr(t.paid_so_far)}</b> so far.
              {nextClose && (
                <>
                  {" "}The first to close is <b>{nextClose.name}</b> on {fmtDate(endOf(nextClose).date)}, paying about <b>{inr(endOf(nextClose).value)}</b>.
                </>
              )}
            </>
          ) : null
        }
        facts={[
          stillToPay > 0 && { label: "Still to pay in", value: inr(stillToPay) },
          interest > 0 && { label: "Interest you should earn (est.)", value: inr(interest), tone: "pos" },
          t && t.plan_value > 0 && { label: "Total at planned close (est.)", value: inr(t.plan_value) },
        ]}
      />
      <div className="grid g-4">
        <StatTile breakdown={listBd("Monthly instalments", running.map((r) => ({ label: r.name, amount: r.monthly_amount, note: `${r.months_left} left` })), t?.monthly)} label="Monthly instalments" value={inr(t?.monthly)} icon={CalendarCheck} sub={`${t?.count ?? 0} running RDs`} />
        <StatTile breakdown={listBd("Paid so far", (s.data?.rds ?? []).map((r) => ({ label: r.name, amount: r.paid_so_far, note: `${r.months_paid} × ${inr(r.monthly_amount)}` })), t?.paid_so_far)} label="Paid so far" value={inr(t?.paid_so_far)} icon={Wallet} tone="olive" sub="Counted in net worth" />
        <StatTile breakdown={listBd("Value today (estimate)", (s.data?.rds ?? []).map((r) => ({ label: r.name, amount: r.accrued_value_estimate, note: `${r.interest_rate}%` })), t?.accrued_value_estimate, "Paid instalments plus interest at each RD's rate.")} label="Value today (est.)" value={inr(t?.accrued_value_estimate)} icon={TrendingUp} tone="ochre" sub="If interest at the RD rate" />
        <StatTile breakdown={t ? calcBd("Value at planned close", [{ label: "Paid so far", value: t.paid_so_far, op: "" }, { label: "Still to pay", value: stillToPay, op: "+" }, { label: "Interest (estimate)", value: interest, op: "+" }], { label: "Payout", value: t.plan_value }, { foot: "Closing before 5 years earns the lower early-close rate." }) : null} label="Value at planned close" value={inr(t?.plan_value)} icon={PiggyBank} tone="plum" sub="Estimated payout" />
      </div>

      {(s.data?.rds.length ?? 0) > 0 && (
        <div className="grid g-2 section">
          <ChartCard title="How far along each RD is" subtitle="Instalments paid out of the plan">
            <RankBars
              format={(v) => pct(v, 0)}
              max={100}
              rows={[...(s.data?.rds ?? [])]
                .sort((a, b) => (b.progress_pct ?? 0) - (a.progress_pct ?? 0))
                .map((r, i) => ({
                  key: r.id,
                  label: r.name,
                  sub: `${r.months_paid} of ${r.plan_months} paid · ${endOf(r).label.toLowerCase()} ${fmtDate(endOf(r).date, true)}`,
                  value: r.progress_pct ?? 0,
                  color: SERIES[i % SERIES.length],
                }))}
            />
          </ChartCard>
          <ChartCard title="Where the payout comes from" subtitle="Your instalments plus the Post Office's interest (estimate)">
            <SegmentBar
              height={16}
              parts={[
                { label: "Paid so far", value: t?.paid_so_far ?? 0, color: SERIES[0] },
                { label: "Still to pay", value: stillToPay, color: SERIES[5], pattern: true },
                { label: "Interest (est.)", value: interest, color: SERIES[3] },
              ]}
            />
            <p className="muted small" style={{ margin: "12px 0 0" }}>
              Interest uses each RD&apos;s rate with quarterly compounding. Only what you have paid counts in net worth until the RD closes.
            </p>
          </ChartCard>
        </div>
      )}

      <section className="card section">
        <DataTable<RdRow>
          rows={s.data?.rds}
          loading={s.loading}
          initialSort={{ key: "monthly_amount", dir: "desc" }}
          empty={<EmptyState icon={PiggyBank} title="No RDs yet" description="Add each Post Office RD with its monthly amount and how many instalments you have paid." action={<button className="btn sm primary" onClick={() => ed.create()}>Add RD</button>} />}
          card={(r) => {
            const e = endOf(r);
            return (
              <div>
                <div className="flex" style={{ justifyContent: "space-between", gap: 10 }}>
                  <div>
                    <div className="cell-main">{r.name}</div>
                    <div className="cell-sub">
                      {inr(r.monthly_amount)}/month · {r.months_paid} of {r.plan_months} paid
                      {r.paid_via_person_id ? ` · via ${people.get(r.paid_via_person_id)}` : ""}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div className="cell-main">{inr(e.value)}</div>
                    <div className="cell-sub">{fmtDate(e.date)}</div>
                  </div>
                </div>
                <div style={{ marginTop: 8 }}>
                  <ProgressIndicator value={r.progress_pct} tone="teal" label={`${r.months_left} left`} />
                </div>
                <div className="flex" style={{ justifyContent: "space-between", marginTop: 6 }}>
                  <span className="cell-sub">Paid {inr(r.paid_so_far)} · next {fmtDate(r.next_due, true)}</span>
                  {rawOf(r.id) && <RowActions onEdit={() => ed.edit(rawOf(r.id)!)} onDelete={() => ed.remove(rawOf(r.id)!)} />}
                </div>
              </div>
            );
          }}
          columns={[
            {
              key: "name",
              header: "RD",
              render: (r) => (
                <div>
                  <div className="cell-main">{r.name}</div>
                  <div className="cell-sub">
                    {[r.account_number, r.paid_via_person_id ? `via ${people.get(r.paid_via_person_id)}` : null, `day ${r.day_of_month}`].filter(Boolean).join(" · ")}
                  </div>
                </div>
              ),
            },
            { key: "monthly_amount", header: "Monthly", align: "right", render: (r) => inr(r.monthly_amount) },
            {
              key: "progress_pct",
              header: "Instalments",
              render: (r) => (
                <div style={{ minWidth: 150 }}>
                  <ProgressIndicator value={r.progress_pct} tone="teal" label={`${r.months_paid} of ${r.plan_months}`} />
                  <div className="cell-sub">{r.months_paid} of {r.plan_months} · {r.months_left} left</div>
                </div>
              ),
            },
            { key: "start_date", header: "Started", render: (r) => <span className="nowrap">{fmtDate(r.start_date)}{r.start_is_estimated && <div className="cell-sub">worked out</div>}</span> },
            { key: "next_due", header: "Next", render: (r) => <span className="nowrap">{r.status === "active" ? fmtDate(r.next_due, true) : <StatusBadge label="Closed" tone="" />}</span> },
            { key: "paid_so_far", header: "Paid so far", align: "right", render: (r) => inr(r.paid_so_far) },
            {
              key: "plan_close_value",
              header: "Closes / matures",
              align: "right",
              sortValue: (r) => endOf(r).value,
              render: (r) => {
                const e = endOf(r);
                return (
                  <div>
                    <div>{inr(e.value)}</div>
                    <div className="cell-sub nowrap">
                      {e.label} {fmtDate(e.date)}
                    </div>
                  </div>
                );
              },
            },
            {
              key: "maturity_value_5y",
              header: "If kept 5 yrs",
              align: "right",
              render: (r) => (
                <div>
                  <div>{inr(r.maturity_value_5y)}</div>
                  <div className="cell-sub nowrap">{fmtDate(r.maturity_date)} · {r.interest_rate}%</div>
                </div>
              ),
            },
            {
              key: "actions",
              header: "",
              align: "right",
              sortable: false,
              render: (r) => (rawOf(r.id) ? <RowActions onEdit={() => ed.edit(rawOf(r.id)!)} onDelete={() => ed.remove(rawOf(r.id)!)} /> : null),
            },
          ]}
        />
      </section>
      <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>
        Closing a Post Office RD before 5 years (allowed after 3) pays the savings-account rate ({s.data?.rds[0]?.early_close_rate ?? 4}%) instead of the RD rate, so
        the 3-year figure uses that rate. Check the exact payout with the post office.
      </p>
      {ed.element}
    </>
  );
}
