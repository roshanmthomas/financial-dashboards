"use client";
import { ArrowRight, CheckCircle2, Link2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { DataTable } from "@/components/DataTable";
import { toast } from "@/components/Toast";
import { Alert, ChartCard, EmptyState, StatusBadge } from "@/components/ui";
import { api, invalidate, mutate, useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";

type Rec = { table: string; id: number; role: string; label: string; amount: number | null; date: string | null; sub: string };
type Finding = {
  key: string; group: Group; confidence: "sure" | "likely" | "check"; area: string; title: string; why: string; effect: string;
  records: Rec[]; choices: { id: number; label: string }[] | null; fixable: boolean;
};
type Group = "duplicate" | "double_count" | "broken_link" | "missing_link";
type MapRow = { table: string; column: string; target: string; meaning: string; kind: string; tab: string; target_tab: string; rows: number; linked: number | null; empty: number | null; broken: number | null };
type Audit = { findings: Finding[]; counts: Record<Group, number>; ignored: number; map: MapRow[]; integrity: string };
type Result = { dry_run: boolean; fixed: { key: string; title: string }[]; skipped: { key: string; reason: string }[]; figures: { label: string; before: number | null; after: number | null }[]; safety_backup: string | null };

const GROUPS: { value: Group; label: string; sub: string }[] = [
  { value: "duplicate", label: "Recorded twice", sub: "Two records for one payment, person, card or policy" },
  { value: "double_count", label: "Counted in two tabs", sub: "One commitment or movement that adds up twice" },
  { value: "broken_link", label: "Broken links", sub: "Records pointing at something that is gone" },
  { value: "missing_link", label: "Missing links", sub: "Records that belong together but aren't joined" },
];
const CONF = {
  sure: { label: "Certain", tone: "positive" },
  likely: { label: "Likely", tone: "warning" },
  check: { label: "Please check", tone: "" },
} as const;
const ROLE: Record<string, { label: string; tone: string }> = {
  keep: { label: "Keep", tone: "positive" },
  remove: { label: "Remove", tone: "negative" },
  stop: { label: "Stop", tone: "negative" },
  link: { label: "Link", tone: "info" },
  unlink: { label: "Clear link", tone: "warning" },
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "es"}`;

export function RelationsPanel() {
  const { data, loading, error, reload } = useApi<Audit>("/api/data/relations");
  // Only what the user changed; "certain" fixes start ticked.
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [choice, setChoice] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);

  const findings = data?.findings ?? [];
  const ticked = (f: Finding) => f.fixable && (touched[f.key] ?? (f.confidence === "sure" && !f.choices)) && (!f.choices || choice[f.key] != null);
  const picks = findings.filter(ticked);

  async function run(dry: boolean) {
    setBusy(true);
    try {
      const r = await api<Result>("/api/data/relations/apply", {
        method: "POST",
        json: { dry_run: dry, fixes: picks.map((f) => ({ key: f.key, choice: choice[f.key] ?? null })) },
      });
      if (dry) setPreview(r);
      else {
        setPreview(null);
        setTouched({});
        setChoice({});
        invalidate();
        toast(`${plural(r.fixed.length, "fix")} applied. Backup: ${r.safety_backup}`);
      }
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function ignore(key: string | null) {
    try {
      await mutate("/api/data/relations/ignore", "POST", { key });
      setPreview(null);
      reload();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  if (error) return <Alert tone="error">{String(error)}</Alert>;
  return (
    <>
      <section className="card rel-bar">
        <div>
          <h3>{loading && !data ? "Checking every record…" : findings.length ? `${findings.length} thing${findings.length === 1 ? "" : "s"} to look at` : "Everything is linked, with no duplicates"}</h3>
          <p className="muted small" style={{ margin: "4px 0 0" }}>
            Nothing changes until you apply. Kosh backs up first, and the Backup tab can take everything back.
            {!!data?.ignored && <> <button className="link-btn" onClick={() => ignore(null)}>Show {data.ignored} you marked as fine</button></>}
          </p>
        </div>
        <button className="btn primary" disabled={!picks.length || busy} onClick={() => run(true)}>
          Preview {picks.length ? plural(picks.length, "fix") : "fixes"}
        </button>
      </section>

      {preview && (
        <section className="card rel-preview" aria-live="polite">
          <h3>If you apply {plural(preview.fixed.length, "fix")}</h3>
          {preview.figures.length ? (
            <ul className="rel-figs">
              {preview.figures.map((g) => (
                <li key={g.label}><span>{g.label}</span><b>{inr(g.before)} <ArrowRight size={13} aria-label="becomes" /> {inr(g.after)}</b></li>
              ))}
            </ul>
          ) : <p className="muted">No total changes; only the links between records.</p>}
          {preview.skipped.length > 0 && <p className="muted small">{preview.skipped.length} not needed once the others are done.</p>}
          <div className="flex wrap">
            <button className="btn primary" disabled={busy} onClick={() => run(false)}><ShieldCheck size={15} /> Back up and apply</button>
            <button className="btn" disabled={busy} onClick={() => setPreview(null)}>Not yet</button>
          </div>
        </section>
      )}

      {data && !findings.length && (
        <section className="card mt-2"><EmptyState icon={CheckCircle2} title="Nothing to fix" description="Kosh checks again each time you open this tab." compact /></section>
      )}
      {GROUPS.map((g) => {
        const fs = findings.filter((f) => f.group === g.value);
        if (!fs.length) return null;
        return (
          <section key={g.value} className="card mt-2">
            <div className="card-head"><div><h3>{g.label} · {fs.length}</h3><p>{g.sub}</p></div></div>
            <ul className="rel-list">
              {fs.map((f) => (
                <li key={f.key}>
                  <label className="rel-title">
                    <input type="checkbox" checked={ticked(f)} disabled={!f.fixable || (!!f.choices && choice[f.key] == null)}
                      onChange={(e) => { setTouched({ ...touched, [f.key]: e.target.checked }); setPreview(null); }} />
                    <span>{f.title}</span>
                    <StatusBadge label={CONF[f.confidence].label} tone={CONF[f.confidence].tone} />
                  </label>
                  <div className="rel-body">
                    <p>{f.why} <span className="muted">{f.effect}</span></p>
                    {f.records.length > 0 && (
                      <ul className="rel-recs">
                        {f.records.map((r) => (
                          <li key={`${r.table}:${r.id}`}>
                            {ROLE[r.role] && <StatusBadge label={ROLE[r.role].label} tone={ROLE[r.role].tone} />}
                            <span className="rel-rec"><b>{r.label}</b><small className="muted">{[r.date && fmtDate(r.date), r.sub].filter(Boolean).join(" · ")}</small></span>
                            {r.amount != null && <span className="num">{inr(r.amount)}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex wrap">
                      {f.choices && (
                        <select aria-label={`Choose for: ${f.title}`} value={choice[f.key] ?? ""} onChange={(e) => {
                          const v = e.target.value;
                          const next = { ...choice };
                          if (v) next[f.key] = Number(v); else delete next[f.key];
                          setChoice(next);
                          setTouched({ ...touched, [f.key]: !!v });
                          setPreview(null);
                        }}>
                          <option value="">Pick one…</option>
                          {f.choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                        </select>
                      )}
                      <button className="btn sm" onClick={() => ignore(f.key)}>{g.value === "duplicate" ? "These are different" : "This is fine"}</button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <div className="mt-2">
        <ChartCard title="How your tabs link" subtitle={data ? `${data.map.length} kinds of link between records · database integrity: ${data.integrity}` : undefined}>
          <DataTable
            rows={(data?.map ?? []).map((r, i) => ({ ...r, id: i }))}
            loading={loading && !data}
            columns={[
              { key: "tab", header: "From", render: (r) => <div><div className="cell-main">{r.tab}</div><div className="cell-sub">{r.table.replace(/_/g, " ")}</div></div> },
              { key: "target_tab", header: "To", render: (r) => <div><div className="cell-main"><Link2 size={12} aria-hidden /> {r.target_tab}</div><div className="cell-sub">{r.target.replace(/_/g, " ")}</div></div> },
              { key: "meaning", header: "What the link means", render: (r) => <span>{r.meaning}</span> },
              { key: "linked", header: "Linked", align: "right", render: (r) => (r.linked == null ? <span className="muted">by name</span> : `${r.linked} of ${r.rows}`) },
              { key: "broken", header: "Broken", align: "right", render: (r) => (r.broken == null ? "—" : r.broken ? <b className="neg">{r.broken}</b> : "0") },
            ]}
          />
        </ChartCard>
      </div>
    </>
  );
}
