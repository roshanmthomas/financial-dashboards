"use client";
import { calcBd, listBd } from "@/lib/breakdowns";
import { Explain } from "@/components/Explain";
import { AlertTriangle, CalendarClock, CreditCard, Gauge, Plus, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { DonutChart } from "@/components/charts";
import { CardSpend, CardsThisMonth } from "@/components/CardSpend";
import { DataTable } from "@/components/DataTable";
import { ConfirmationDialog, useResourceEditor } from "@/components/forms";
import { toast } from "@/components/Toast";
import { RowActions } from "@/components/RowActions";
import { Alert, ChartCard, EmptyState, PageHeader, SectionTitle, StatLine, StatusBadge } from "@/components/ui";
import { Agenda, RankBars, Ring, StatTile, ViewToggle, useViewMode } from "@/components/visuals";
import { Insight, joinList } from "@/components/Insight";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr, pct } from "@/lib/format";
import type { CreditSummary, Obligation, Row } from "@/lib/types";

const LEVEL = { healthy: "Healthy", elevated: "Elevated", high: "High", none: "No limit" } as Record<string, string>;
const ringTone = (l: string) => (l === "high" ? "neg" : l === "elevated" ? "warn" : "teal") as "neg" | "warn" | "teal";

export default function CreditCardsPage() {
  const cs = useApi<CreditSummary>("/api/analytics/credit");
  const groups = useApi<Row[]>("/api/card-groups");
  const cards = useApi<Row[]>("/api/credit-cards");
  const gEd = useResourceEditor("card-groups", (g) => String(g.bank));
  const cEd = useResourceEditor("credit-cards");
  const t = cs.data?.totals;
  const rawGroup = (id: number) => (groups.data ?? []).find((g) => g.id === id);
  const rawCard = (id: number) => (cards.data ?? []).find((c) => c.id === id);
  const warn = (cs.data?.groups ?? []).filter((g) => g.level === "high" || g.level === "elevated");
  const obs = useApi<Obligation[]>("/api/obligations/upcoming?days=45");
  const [view, setView] = useViewMode("cards");
  const [closing, setClosing] = useState<{ id: number; name: string; outstanding: number | null } | null>(null);
  const groupsList = cs.data?.groups ?? [];
  const allCards = useMemo(() => groupsList.flatMap((g) => g.cards.map((c) => ({ ...c, bank: g.bank }))), [groupsList]);
  const dues = (obs.data ?? []).filter((o) => o.source === "card" && o.status !== "paid").sort((a, b) => a.due_date.localeCompare(b.due_date));
  const statementTotal = dues.reduce((s, o) => s + o.amount, 0);

  return (
    <>
      <PageHeader
        title="Credit Cards"
        description="Cards from the same bank share one credit limit, so each bank's limit is counted once. Utilisation = outstanding ÷ shared limit."
        actions={
          <>
            <button className="btn" onClick={() => gEd.create()}><Plus size={15} /> Add bank limit</button>
            <button className="btn primary" onClick={() => cEd.create()} disabled={!(groups.data ?? []).length} title={!(groups.data ?? []).length ? "Add a bank limit first" : undefined}>
              <Plus size={15} /> Add card
            </button>
          </>
        }
      />
      <Insight
        loading={cs.loading && !cs.data}
        icon={CreditCard}
        tone={dues.some((o) => o.status === "overdue") || t?.level === "high" ? "neg" : warn.length ? "warn" : "teal"}
        headline={
          t && groupsList.length ? (
            <>
              You are using <b className={t.level === "high" ? "neg" : undefined}>{pct(t.utilisation_pct, 0)}</b> of your {inr(t.total_limit)} credit limit
              {t.level === "healthy" && !warn.length ? (
                <>, comfortably under the 30% mark lenders like.</>
              ) : warn.length ? (
                <>
                  {t.level === "healthy" ? ", under 30% overall, but " : "; "}
                  {joinList(warn.map((g) => `${g.bank} is at ${pct(g.utilisation_pct, 0)}`))}.
                </>
              ) : (
                "."
              )}
              {dues.length > 0 && (
                <>
                  {" "}<b>{inr(statementTotal)}</b> in card bills is due soon, the first on {fmtDate(dues[0].due_date, true)}
                  {dues[0].status === "overdue" ? <span className="neg"> (overdue)</span> : null}.
                </>
              )}
            </>
          ) : null
        }
        facts={[
          t && { label: "Available to spend", value: inr(t.available), tone: "pos" },
          t && { label: "Cards", value: `${t.card_count} on ${t.bank_count} bank limit${t.bank_count === 1 ? "" : "s"}` },
        ]}
      />
      <div className="grid g-4">
        <StatTile breakdown={listBd("Credit limit, per bank", groupsList.map((g) => ({ label: g.bank, amount: g.shared_limit, note: `${g.cards.length} card(s) share it` })), t?.total_limit, "Cards from one bank share one limit, so each bank counts once.")} icon={CreditCard} tone="ink" label="Total credit limit" value={inr(t?.total_limit)} sub={`${t?.bank_count ?? 0} bank(s), shared limits counted once`} />
        <StatTile breakdown={listBd("Outstanding, per card", allCards.map((c) => ({ label: c.name, amount: c.outstanding, note: c.bank })), t?.outstanding)} icon={Wallet} tone="ochre" label="Outstanding" value={inr(t?.outstanding)} sub={`Across ${t?.card_count ?? 0} card(s)`} />
        <StatTile breakdown={listBd("Card bills due", dues.map((o) => ({ label: o.description, amount: o.amount, note: `${fmtDate(o.due_date, true)}${o.status === "overdue" ? " · overdue" : ""}` })), statementTotal)} icon={CalendarClock} tone="olive" label="Bills due · next 45 days" value={inr(statementTotal)} sub={dues.length ? `${dues.length} card payment(s)` : "Nothing due"} />
        <StatTile breakdown={t ? calcBd("Utilisation", [{ label: "Outstanding", value: t.outstanding, op: "" }, { label: "Total limit", value: t.total_limit, op: "÷" }, ...groupsList.map((g) => ({ label: g.bank, value: g.utilisation_pct ?? 0, pct: true, op: "" as const, note: `${inr(g.outstanding)} of ${inr(g.shared_limit)}`, tone: g.level === "high" ? ("neg" as const) : undefined }))], { label: "Overall", value: t.utilisation_pct ?? 0, pct: true }, { noBars: true, foot: <>Under 30% is healthy for your credit score.{t.emi_balance ? <> With card EMI balances ({inr(t.emi_balance)}) included: {pct(t.utilisation_with_emis_pct, 0)}.</> : null}</> }) : null}
          icon={Gauge}
          tone={ringTone(t?.level ?? "")}
          label="Overall utilisation"
          value={pct(t?.utilisation_pct)}
          sub={`${t ? LEVEL[t.level] : "—"} · ${inr(t?.available)} available`}
          ring={{ value: t?.utilisation_pct, label: "Overall utilisation" }}
        />
      </div>
      {warn.length > 0 && (
        <div className="section">
          <Alert tone="warning">
            <strong>Utilisation warning:</strong> {warn.map((g) => `${g.bank} at ${pct(g.utilisation_pct, 0)}`).join(", ")}. Keeping utilisation under 30% is generally healthier for your credit score.
          </Alert>
        </div>
      )}
      {!cs.loading && !(cs.data?.groups ?? []).length && (
        <div className="card section">
          <EmptyState icon={CreditCard} title="No credit cards yet" description="First add a bank with its shared credit limit, then add each card under it." action={<button className="btn sm primary" onClick={() => gEd.create()}>Add bank limit</button>} />
        </div>
      )}
      {groupsList.length > 0 && (
        <div className="grid g-3 section">
          <ChartCard title="Utilisation by Bank" subtitle="Outstanding ÷ shared limit. Dashed lines mark 30% and 50%.">
            <RankBars
              max={100}
              markers={[{ at: 30, label: "30% healthy" }, { at: 50, label: "50% high" }]}
              rows={groupsList.map((g) => ({
                key: g.id,
                label: g.bank,
                sub: `${inr(g.outstanding)} of ${inr(g.shared_limit)}`,
                value: Math.min(g.utilisation_pct ?? 0, 100),
                tone: ringTone(g.level),
                right: `${pct(g.utilisation_pct, 0)} · ${LEVEL[g.level]}`,
              }))}
            />
          </ChartCard>
          <ChartCard title="Outstanding by Card" subtitle="Which cards carry the balance">
            <DonutChart data={allCards.map((c) => ({ key: String(c.id), label: c.name, value: c.outstanding }))} centerLabel="Outstanding" height={170} emptyTitle="No balances" />
          </ChartCard>
          <ChartCard title="Upcoming Card Bills" subtitle="From each card's due day and statement">
            <Agenda
              items={dues.slice(0, 6).map((o) => ({
                key: `${o.source_id}-${o.due_date}`,
                date: o.due_date,
                title: o.description,
                sub: o.estimated || !o.confirmed ? "Estimated from outstanding" : o.linked_emis ? `${o.linked_emis} EMI(s) on this bill` : "Statement amount",
                amount: o.amount,
              }))}
              empty={<EmptyState title="No card bills in the next 45 days" compact />}
            />
          </ChartCard>
        </div>
      )}
      <div className="section">
        <CardsThisMonth />
      </div>
      <div className="section">
        <CardSpend />
      </div>
      {groupsList.length > 0 && (
        <div className="flex between section" style={{ marginBottom: 4 }}>
          <span className="muted small">Each bank&apos;s cards share one limit</span>
          <ViewToggle value={view} onChange={setView} />
        </div>
      )}
      {(cs.data?.groups ?? []).map((g) => (
        <div key={g.id}>
          <SectionTitle
            title={g.bank}
            eyebrow="Shared limit"
            action={
              <div className="flex">
                <StatusBadge label={`${LEVEL[g.level]} · ${pct(g.utilisation_pct, 0)}`} tone={g.level === "high" ? "negative" : g.level === "elevated" ? "warning" : "positive"} />
                {rawGroup(g.id) && <RowActions onEdit={() => gEd.edit(rawGroup(g.id)!)} onDelete={() => gEd.remove(rawGroup(g.id)!)} />}
              </div>
            }
          />
          <div className="card card-pad">
            <div className="bank-block">
              <div className="bank-ring">
                <Ring value={g.utilisation_pct} tone={ringTone(g.level)} size={120} stroke={11} label={`${g.bank} utilisation`} center={pct(g.utilisation_pct, 0)} caption="utilised" />
                <div className="stat-list" style={{ width: "100%" }}>
                  <StatLine label="Shared limit" value={inr(g.shared_limit)} />
                  <StatLine label="Outstanding" value={<Explain breakdown={listBd(`${g.bank}: outstanding`, g.cards.map((c) => ({ label: c.name, amount: c.outstanding })), g.outstanding, "The balances you entered for each card, plus spends and premiums charged to it in Kosh since then. Card EMI balances are not added here.")}><span>{inr(g.outstanding)}</span></Explain>} />
                  <StatLine label="Available" value={inr(g.available)} />
                  {!!g.emi_balance && (
                    <StatLine label="Card EMI balance" sub={g.utilisation_with_emis_pct != null ? `${pct(g.utilisation_with_emis_pct, 0)} used if included` : undefined}
                      value={<Explain breakdown={listBd(`${g.bank}: card EMI balances`, g.cards.flatMap((c) => (c.emi_balances ?? []).map((e) => ({ label: e.name, amount: e.amount, note: c.name }))), g.emi_balance,
                        `Banks usually block the remaining EMI balance on the limit. With it: ${inr(g.outstanding + g.emi_balance)} of ${inr(g.shared_limit)} (${pct(g.utilisation_with_emis_pct, 0)}). Not added to utilisation in case your outstanding already includes it.`)}><span>{inr(g.emi_balance)}</span></Explain>} />
                  )}
                </div>
                {g.level === "high" && <span className="neg small flex" style={{ gap: 4 }}><AlertTriangle size={12} /> Above 50%</span>}
              </div>
              {view === "visual" ? (
                g.cards.length ? (
                  <div className="card-faces">
                    {g.cards.map((c) => (
                      <div className="cc-face" key={c.id}>
                        <div className="cc-top">
                          <div>
                            <div className="cc-name">{c.name}</div>
                            <div className="cc-net">{c.network ?? "card"}</div>
                          </div>
                          <div className="flex" style={{ gap: 4, alignItems: "center" }}>
                            {rawCard(c.id) && (
                              <div className="cc-actions">
                                <RowActions extra={<button className="btn sm tone-stop" onClick={() => setClosing({ id: c.id, name: c.name, outstanding: c.outstanding })} title="Close this card">Close</button>} onEdit={() => cEd.edit(rawCard(c.id)!)} onDelete={() => cEd.remove(rawCard(c.id)!)} />
                              </div>
                            )}
                            <span className="cc-chip" aria-hidden />
                          </div>
                        </div>
                        <div className="cc-num">•••• •••• •••• {c.last4 ?? "····"}</div>
                        <div>
                          <div className="cc-bottom">
                            <div>
                              <small>Outstanding</small>
                              <strong>{inr(c.outstanding)}</strong>
                            </div>
                            <div style={{ textAlign: "right" }}>
                              <small>{c.current_due ? `Current due · ${fmtDate(c.current_due.due_date, true)}` : "Due day"}</small>
                              {c.current_due ? (
                                <Explain breakdown={listBd(`${c.name}: current due`, (c.current_due.parts ?? []).map((x) => ({ label: x.label, amount: x.amount, note: x.note })), c.current_due.amount,
                                  c.current_due.basis === "statement" ? "From the statement you entered." : c.current_due.basis === "estimated" ? "Statement not entered: outstanding minus spends after the statement date." : "This billing cycle so far: your spends, spends for others, card EMIs and premiums/bills set to auto-charge to this card. Paying the bill is a transfer, not a new expense.")}>
                                  <span>{inr(c.current_due.amount)}{c.current_due.basis === "estimated" ? " est." : c.current_due.basis !== "statement" ? " so far" : ""}</span>
                                </Explain>
                              ) : (
                                <span>{c.due_day ?? "—"}</span>
                              )}
                            </div>
                          </div>
                          <div className="cc-share" title={`${pct(c.share_of_group_pct, 0)} of ${g.bank} outstanding`}>
                            <span style={{ width: `${Math.min(c.share_of_group_pct ?? 0, 100)}%` }} />
                          </div>
                          <div style={{ fontSize: 10.5, opacity: 0.8, marginTop: 4 }}>
                            {c.last_paid ? `Last paid ${inr(c.last_paid.amount)}${c.last_paid.paid_on ? ` on ${fmtDate(c.last_paid.paid_on, true)}` : ""} · ` : ""}
                            {pct(c.share_of_group_pct, 0)} of bank balance
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState title="No cards under this bank" compact action={<button className="btn sm" onClick={() => cEd.create({ group_id: String(g.id) })}>Add card</button>} />
                )
              ) : (
                <DataTable
                  rows={g.cards}
                  empty={<EmptyState title="No cards under this bank" compact action={<button className="btn sm" onClick={() => cEd.create({ group_id: String(g.id) })}>Add card</button>} />}
                  columns={[
                    { key: "name", header: "Card", render: (c) => <div><div className="cell-main">{c.name}</div><div className="cell-sub">{[c.network?.toUpperCase(), c.last4 ? `•••• ${c.last4}` : null].filter(Boolean).join(" · ")}</div></div> },
                    { key: "billing_day", header: "Statement", align: "right", render: (c) => (c.billing_day ? `Day ${c.billing_day}` : "—") },
                    { key: "due_day", header: "Due", align: "right", render: (c) => (c.due_day ? `Day ${c.due_day}` : "—") },
                    { key: "statement_due", header: "Current due", align: "right", render: (c) => (c.current_due ? <div>{inr(c.current_due.amount)}{c.current_due.basis === "estimated" ? " est." : c.current_due.basis !== "statement" ? " so far" : ""}<div className="cell-sub">due {fmtDate(c.current_due.due_date, true)}</div></div> : "—") },
                    { key: "last_paid", header: "Last paid", align: "right", render: (c) => (c.last_paid ? <div>{inr(c.last_paid.amount)}<div className="cell-sub">{c.last_paid.paid_on ? fmtDate(c.last_paid.paid_on, true) : ""}</div></div> : "—") },
                    { key: "outstanding", header: "Outstanding", align: "right", render: (c) => inr(c.outstanding) },
                    { key: "share_of_group_pct", header: "Share", align: "right", render: (c) => pct(c.share_of_group_pct, 0) },
                    { key: "outstanding_as_of", header: "As of", render: (c) => <span className="muted nowrap">{fmtDate(c.outstanding_as_of, true)}</span> },
                    { key: "actions", header: "", align: "right", render: (c) => (rawCard(c.id) ? <RowActions extra={<button className="btn sm tone-stop" onClick={() => setClosing({ id: c.id, name: c.name, outstanding: c.outstanding })}>Close card</button>} onEdit={() => cEd.edit(rawCard(c.id)!)} onDelete={() => cEd.remove(rawCard(c.id)!)} /> : null) },
                  ]}
                />
              )}
            </div>
          </div>
        </div>
      ))}
      {(cs.data?.closed_cards ?? []).length > 0 && (
        <div className="section">
          <SectionTitle title="Closed cards" eyebrow="Not counted anywhere; past spends stay in history" />
          <div className="chip-row">
            {cs.data!.closed_cards!.map((c) => (
              <span key={c.id} className="chip static">
                {c.name}{c.last4 ? ` ••${c.last4}` : ""}{" "}
                <button className="btn sm tone-go" onClick={async () => { try { await mutate(`/api/credit-cards/${c.id}/reopen`, "POST", {}); toast(`${c.name} reopened`); } catch (e) { toast((e as Error).message, "error"); } }}>Reopen</button>
              </span>
            ))}
          </div>
        </div>
      )}
      {closing && (
        <ConfirmationDialog
          title={`Close ${closing.name}?`}
          confirmLabel="Close card"
          message={
            <>
              <p style={{ marginTop: 0 }}>The card leaves every list, total and bill reminder. If it was the bank&apos;s last card, that bank&apos;s limit stops counting too. Past spends on it stay in your history, and you can reopen it below.</p>
              {Math.abs(closing.outstanding ?? 0) >= 1 && <p className="neg" style={{ marginBottom: 0 }}>It still shows {inr(closing.outstanding)} outstanding. Pay it off or set the outstanding to 0 first.</p>}
            </>
          }
          onConfirm={async () => {
            await mutate(`/api/credit-cards/${closing.id}/close`, "POST", {});
            toast(`${closing.name} closed`);
          }}
          onClose={() => setClosing(null)}
        />
      )}
      {gEd.element}
      {cEd.element}
    </>
  );
}
