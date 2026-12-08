"use client";
import { Pause, Play, RotateCcw, SkipForward, Square, Undo2 } from "lucide-react";
import { useState } from "react";
import { DataTable } from "@/components/DataTable";
import { ConfirmationDialog, Modal } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { toast } from "@/components/Toast";
import { EmptyState, Segmented, StatusBadge } from "@/components/ui";
import { mutate } from "@/lib/api";
import { fmtDate, inr, titleCase } from "@/lib/format";
import type { Row, SipScheduleRow } from "@/lib/types";

const CLASS_LABEL: Record<string, string> = { mutual_fund: "Mutual fund", etf: "ETF", gold: "Gold ETF", stock: "Stock" };

function statusBadge(s: SipScheduleRow) {
  switch (s.status) {
    case "paused":
      return <StatusBadge label={s.paused_until ? `Paused till ${fmtDate(s.paused_until, true)}` : "Paused"} tone="warning" />;
    case "pause_scheduled":
      return <StatusBadge label={`Pause from ${fmtDate(s.paused_from, true)}`} tone="warning" />;
    case "stopped":
      return <StatusBadge label="Stopped" tone="" />;
    case "ended":
      return <StatusBadge label="Ended" tone="" />;
    default:
      return <StatusBadge status="active" />;
  }
}

async function run(path: string, json: unknown, done: string) {
  try {
    await mutate(path, "POST", json);
    toast(done);
  } catch (e) {
    toast((e as Error).message, "error");
  }
}

/** SIP list with Skip / Pause / Resume / Stop / Restart controls. */
export function SipTable({
  rows,
  loading,
  onEdit,
  onDelete,
}: {
  rows: SipScheduleRow[] | undefined;
  loading: boolean;
  onEdit: (r: Row) => void;
  onDelete: (r: Row) => void;
}) {
  const [pausing, setPausing] = useState<SipScheduleRow | null>(null);
  const [stopping, setStopping] = useState<SipScheduleRow | null>(null);
  const [skipping, setSkipping] = useState<SipScheduleRow | null>(null);

  const controls = (s: SipScheduleRow, wrap = false) => {
    const running = s.status === "active";
    const paused = s.status === "paused" || s.status === "pause_scheduled";
    return (
      <div className="flex" style={{ gap: 6, justifyContent: wrap ? "flex-start" : "flex-end", flexWrap: wrap ? "wrap" : "nowrap", alignItems: "center" }}>
        {running && s.next_due && (
          <button className="btn sm tone-skip" onClick={() => setSkipping(s)} title={`Skip the ${fmtDate(s.next_due, true)} instalment`}>
            <SkipForward size={13} /> Skip
          </button>
        )}
        {running && (
          <button className="btn sm tone-pause" onClick={() => setPausing(s)}>
            <Pause size={13} /> Pause
          </button>
        )}
        {paused && (
          <button className="btn sm tone-go" onClick={() => run(`/api/sips/${s.id}/resume`, undefined, `${s.name} resumed`)}>
            <Play size={13} /> Resume
          </button>
        )}
        {(running || paused) && (
          <button className="btn sm tone-stop" onClick={() => setStopping(s)}>
            <Square size={12} /> Stop
          </button>
        )}
        {(s.status === "stopped" || s.status === "ended") && (
          <button className="btn sm tone-go" onClick={() => run(`/api/sips/${s.id}/restart`, undefined, `${s.name} restarted`)}>
            <RotateCcw size={13} /> Restart
          </button>
        )}
        <RowActions onEdit={() => onEdit(s as Row)} onDelete={() => onDelete(s as Row)} />
      </div>
    );
  };

  return (
    <>
      <DataTable<SipScheduleRow>
        rows={rows}
        loading={loading}
        initialSort={{ key: "next_due", dir: "asc" }}
        card={(s) => (
          <div>
            <div className="flex" style={{ justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
              <div>
                <div className="cell-main">{s.name}</div>
                <div className="cell-sub">
                  {inr(s.amount)} · {CLASS_LABEL[s.asset_class] ?? titleCase(s.asset_class)} · next {s.status === "stopped" ? "—" : fmtDate(s.next_due, true)}
                </div>
                {s.skipped.map((d) => (
                  <div key={d} className="cell-sub">
                    Skipping {fmtDate(d, true)}{" "}
                    <button className="btn ghost sm" style={{ padding: "0 4px", height: "auto" }} onClick={() => run(`/api/sips/${s.id}/unskip`, { due_date: d }, "Skip undone")}>
                      <Undo2 size={12} /> Undo
                    </button>
                  </div>
                ))}
              </div>
              {statusBadge(s)}
            </div>
            <div style={{ marginTop: 8 }}>{controls(s, true)}</div>
          </div>
        )}
        empty={<EmptyState title="No SIPs recorded" description="Add SIPs to track commitments and see them in Upcoming Obligations." compact />}
        columns={[
          {
            key: "name",
            header: "Scheme",
            render: (s) => (
              <div>
                <div className="cell-main">{s.name}</div>
                <div className="cell-sub">
                  {CLASS_LABEL[s.asset_class] ?? titleCase(s.asset_class)} · {titleCase(s.frequency)} on day {s.day_of_month}
                  {!s.confirmed && " · unconfirmed"}
                </div>
              </div>
            ),
          },
          { key: "amount", header: "Instalment", align: "right", render: (s) => inr(s.amount) },
          {
            key: "next_due",
            header: "Next debit",
            render: (s) => (
              <div>
                <div className="nowrap">{s.status === "stopped" ? "—" : fmtDate(s.next_due, true)}</div>
                {s.skipped.map((d) => (
                  <div key={d} className="cell-sub nowrap">
                    Skipping {fmtDate(d, true)}{" "}
                    <button
                      className="btn ghost sm"
                      style={{ padding: "0 4px", height: "auto" }}
                      title="Undo skip"
                      onClick={() => run(`/api/sips/${s.id}/unskip`, { due_date: d }, "Skip undone")}
                    >
                      <Undo2 size={12} /> Undo
                    </button>
                  </div>
                ))}
              </div>
            ),
          },
          { key: "status", header: "Status", render: statusBadge },
          { key: "actions", header: "", align: "right", sortable: false, render: (s) => controls(s) },
        ]}
      />

      {skipping && (
        <ConfirmationDialog
          title="Skip one instalment"
          message={
            <>
              Skip the <strong>{inr(skipping.amount)}</strong> instalment of <strong>{skipping.name}</strong> due on{" "}
              <strong>{fmtDate(skipping.next_due)}</strong>? Kosh will leave it out of Upcoming Obligations. Skip it in Groww / your
              broker too, so the debit really doesn&apos;t happen.
            </>
          }
          confirmLabel="Skip instalment"
          onConfirm={() => run(`/api/sips/${skipping.id}/skip`, { due_date: skipping.next_due }, "Instalment skipped")}
          onClose={() => setSkipping(null)}
        />
      )}
      {pausing && <PauseDialog sip={pausing} onClose={() => setPausing(null)} />}
      {stopping && (
        <ConfirmationDialog
          title="Stop SIP"
          danger
          message={
            <>
              Stop <strong>{stopping.name}</strong> ({inr(stopping.amount)} a {stopping.frequency === "quarterly" ? "quarter" : "month"})? It stays in
              your list as stopped and can be restarted. The holding itself is not touched.
            </>
          }
          confirmLabel="Stop SIP"
          onConfirm={() => run(`/api/sips/${stopping.id}/stop`, undefined, `${stopping.name} stopped`)}
          onClose={() => setStopping(null)}
        />
      )}
    </>
  );
}

function PauseDialog({ sip, onClose }: { sip: SipScheduleRow; onClose: () => void }) {
  const [n, setN] = useState<number>(1);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={`Pause ${sip.name}`}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await run(`/api/sips/${sip.id}/pause`, { instalments: n === 0 ? null : n }, "SIP paused");
              setBusy(false);
              onClose();
            }}
          >
            {busy ? "Working…" : "Pause SIP"}
          </button>
        </>
      }
    >
      <div style={{ fontSize: 13.5 }}>
        <p style={{ marginTop: 0 }}>How many instalments? The pause starts with the next one ({fmtDate(sip.next_due)}).</p>
        <Segmented
          options={[
            { value: 1, label: "1" },
            { value: 2, label: "2" },
            { value: 3, label: "3" },
            { value: 6, label: "6" },
            { value: 0, label: "Until I resume" },
          ]}
          value={n}
          onChange={setN}
        />
        <p className="muted" style={{ marginBottom: 0 }}>Pause it in Groww / your broker too; Kosh only tracks the schedule.</p>
      </div>
    </Modal>
  );
}
