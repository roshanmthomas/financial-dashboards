"use client";
import { BadgeInfo, DatabaseBackup, Download, HardDrive, Plus, Receipt, ShieldCheck, TrendingUp, Upload } from "lucide-react";
import { Insight } from "@/components/Insight";
import { StatTile } from "@/components/visuals";
import { useEffect, useRef, useState } from "react";
import { FinancialSettingsPanel, IntegrationsPanel, NotificationsPanel, PreferencesPanel, SecurityPanel } from "@/components/settings/SettingsPanels";
import { RelationsPanel } from "@/components/settings/RelationsPanel";
import { DataTable } from "@/components/DataTable";
import { ConfirmationDialog, useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { toast } from "@/components/Toast";
import { Alert, ChartCard, EmptyState, PageHeader, StatLine, StatusBadge, Tabs, More } from "@/components/ui";
import { API_URL, api, invalidate, mutate, useApi } from "@/lib/api";
import { titleCase } from "@/lib/format";
import type { Row } from "@/lib/types";

type Info = { database_path: string; database_size_bytes: number; backup_dir: string; counts: Record<string, number>; version: string };
type Backup = { name: string; size_bytes: number; modified: string };
type Plan = Record<string, { in_file: number; new: number; existing_skipped: number }>;
type ImportResult = { ok: boolean; dry_run?: boolean; applied?: boolean; plan?: Plan; errors?: string[]; error_count?: number; warnings?: string[]; safety_backup?: string };

const LS_KEYS = [
  { key: "myfinance.v29.sidebarCollapsed", purpose: "Remembers whether the sidebar is collapsed" },
  { key: "kosh.nav.shut", purpose: "Sidebar groups you folded" },
  { key: "kosh.prefs", purpose: "Copy of your display preferences (theme, artwork, motion) for a flash-free start" },
  { key: "kosh.view.*", purpose: "Cards or Table view, per page" },
];

type Tab = "data" | "backup" | "import" | "links" | "security" | "integrations" | "preferences" | "financial" | "notifications" | "categories";
const TABS: { value: Tab; label: string }[] = [
  { value: "data", label: "Data management" },
  { value: "links", label: "Links & duplicates" },
  { value: "backup", label: "Backup" },
  { value: "import", label: "Import & export" },
  { value: "security", label: "Security" },
  { value: "integrations", label: "Integrations" },
  { value: "preferences", label: "Preferences" },
  { value: "financial", label: "Financial settings" },
  { value: "notifications", label: "Notifications" },
  { value: "categories", label: "Categories" },
];

const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${(n / 1024).toFixed(1)} KB`);

export default function DataPage() {
  const [tab, setTab] = useState<Tab>("data");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (t && TABS.some((x) => x.value === t)) setTab(t);
  }, []);
  const info = useApi<Info>("/api/data/info");
  const history = useApi<Row[]>("/api/data/history");
  const backups = useApi<Backup[]>("/api/data/backups");
  const latest = [...(backups.data ?? [])].sort((a, b) => b.modified.localeCompare(a.modified))[0];
  const ageDays = latest ? Math.floor((Date.now() - new Date(latest.modified.replace(" ", "T")).getTime()) / 86400000) : null;
  const records = info.data ? Object.values(info.data.counts).reduce((a, b) => a + b, 0) : 0;
  return (
    <>
      <PageHeader title="Settings & data" description="Everything stays on this computer. Backups are copies of your SQLite database; nothing is sent anywhere." />
      <Insight
        loading={info.loading && !info.data}
        icon={ShieldCheck}
        tone={ageDays == null || ageDays > 7 ? "warn" : "teal"}
        eyebrow="Your data"
        headline={
          info.data ? (
            <>
              Kosh holds <b>{records.toLocaleString("en-IN")}</b> records on this computer, and nothing leaves it.{" "}
              {latest ? (
                ageDays! <= 7 ? (
                  <>The latest backup is <b className="pos">{ageDays === 0 ? "from today" : `${ageDays} day${ageDays === 1 ? "" : "s"} old`}</b>.</>
                ) : (
                  <>The latest backup is <b className="neg">{ageDays} days old</b>: make a fresh one before your next import.</>
                )
              ) : (
                <span className="neg">There is no backup yet. Click Back up now.</span>
              )}
            </>
          ) : null
        }
        facts={[
          backups.data && { label: "Backups kept", value: String(backups.data.length) },
        ]}
      />
      <div className="grid g-4">
        <StatTile icon={HardDrive} tone="ink" label="Database size" value={info.data ? kb(info.data.database_size_bytes) : "—"} sub={info.data ? info.data.database_path.split(/[\\/]/).pop() : undefined} />
        <StatTile icon={Receipt} tone="teal" label="Transactions" value={String(info.data?.counts.transactions ?? "—")} />
        <StatTile icon={TrendingUp} tone="olive" label="Holdings" value={String(info.data?.counts.holdings ?? "—")} />
        <StatTile icon={BadgeInfo} tone="slate" label="App version" value={<span>{info.data ? `v${info.data.version}` : "—"}</span>} />
      </div>
      <div className="section">
        <Tabs tabs={TABS} value={tab} onChange={setTab} />
        {tab === "links" && <RelationsPanel />}
        {tab === "backup" && <BackupPanel />}
        {tab === "import" && <ImportPanel />}
        {tab === "categories" && <CategoriesPanel />}
        {tab === "security" && <SecurityPanel />}
        {tab === "integrations" && <IntegrationsPanel />}
        {tab === "preferences" && <PreferencesPanel />}
        {tab === "financial" && <FinancialSettingsPanel />}
        {tab === "notifications" && <NotificationsPanel />}
        {tab === "data" && (
          <div className="grid g-2">
            <ChartCard title="Local storage" subtitle="Where your data lives">
              <div className="stat-list">
                <StatLine label="Database file" value={<code style={{ fontSize: 12, wordBreak: "break-all" }}>{info.data?.database_path}</code>} />
                <StatLine label="Backup folder" value={<code style={{ fontSize: 12, wordBreak: "break-all" }}>{info.data?.backup_dir}</code>} />
                <StatLine label="Backend URL" value={<code style={{ fontSize: 12 }}>{API_URL}</code>} />
              </div>
            </ChartCard>
            <ChartCard title="Import & backup history" subtitle="Most recent first">
              <DataTable
                rows={history.data}
                loading={history.loading}
                dense
                pageSize={12}
                empty={<EmptyState title="No history yet" compact />}
                columns={[
                  { key: "created_at", header: "When (UTC)", render: (r) => <span className="nowrap">{String(r.created_at).replace("T", " ").slice(0, 16)}</span> },
                  { key: "action", header: "Action", render: (r) => titleCase(String(r.action)) },
                  { key: "filename", header: "File", render: (r) => <span className="small">{String(r.filename ?? "—")}</span> },
                  { key: "status", header: "Status", render: (r) => <StatusBadge status={String(r.status)} /> },
                ]}
              />
            </ChartCard>
            <div style={{ gridColumn: "1 / -1" }}>
              <More title="Technical details" hint="Browser settings kept, and records in each table">
              <h4 className="mt-2" style={{ fontSize: 13 }}>Browser localStorage keys</h4>
              <p className="muted small">Only interface preferences are kept in the browser. All financial records are in the database.</p>
              <div className="stat-list">
                {LS_KEYS.map((k) => <StatLine key={k.key} label={<code style={{ fontSize: 12 }}>{k.key}</code>} value={<span className="muted small">{k.purpose}</span>} />)}
              </div>
              <h4 className="mt-2" style={{ fontSize: 13 }}>Records per table</h4>
              <div className="stat-list">
                {info.data && Object.entries(info.data.counts).map(([k, v]) => <StatLine key={k} label={titleCase(k)} value={v} />)}
              </div>
              </More>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function BackupPanel() {
  const backups = useApi<Backup[]>("/api/data/backups");
  const [restore, setRestore] = useState<Backup | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="grid g-main">
      <section className="card">
        <div className="card-head" style={{ paddingBottom: 12 }}>
          <div>
            <h3>Database backups</h3>
            <p>Restoring first saves a safety copy of the current database.</p>
          </div>
          <button
            className="btn primary sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await mutate<{ name: string }>("/api/data/backups", "POST");
                toast(`Backup created: ${r.name}`);
              } catch (e) {
                toast((e as Error).message, "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            <DatabaseBackup size={14} /> Back up now
          </button>
        </div>
        <DataTable
          rows={(backups.data ?? []).map((b, i) => ({ ...b, id: i }))}
          loading={backups.loading}
          empty={<EmptyState title="No backups yet" description="Create one before making large changes or importing data." compact />}
          columns={[
            { key: "name", header: "File", render: (b) => <code style={{ fontSize: 12 }}>{b.name}</code> },
            { key: "modified", header: "Created", render: (b) => <span className="nowrap">{b.modified.replace("T", " ")}</span> },
            { key: "size_bytes", header: "Size", align: "right", render: (b) => kb(b.size_bytes) },
            { key: "actions", header: "", align: "right", render: (b) => <button className="btn sm" onClick={() => setRestore(b)}>Restore</button> },
          ]}
        />
      </section>
      <ChartCard title="Backup guidance">
        <ol style={{ paddingLeft: 18, margin: 0, lineHeight: 1.7 }}>
          <li>Click <strong>Back up now</strong> before imports, restores or upgrades.</li>
          <li>Backups are saved next to your database in the <code>backups</code> folder.</li>
          <li>Copy that folder (or a JSON export) to an external drive regularly.</li>
          <li>To move to a new computer, copy <code>finance.db</code> while the backend is stopped.</li>
        </ol>
        <div className="mt-2">
          <Alert tone="warning">Restoring replaces all current data with the backup. A safety copy of the current state is saved first.</Alert>
        </div>
      </ChartCard>
      {restore && (
        <ConfirmationDialog
          title="Restore this backup?"
          danger
          requireText="RESTORE"
          confirmLabel="Restore backup"
          message={<>All current data will be replaced by <code>{restore.name}</code>. A safety backup of the current database is taken first.</>}
          onConfirm={async () => {
            const r = await api<{ safety_backup: string }>("/api/data/restore", { method: "POST", json: { name: restore.name, confirm: "RESTORE" } });
            invalidate();
            toast(`Restored. Safety copy: ${r.safety_backup}`);
          }}
          onClose={() => setRestore(null)}
        />
      )}
    </div>
  );
}

function ImportPanel() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [payload, setPayload] = useState<unknown>(null);
  const [filename, setFilename] = useState("");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(false);

  const preview = async (p: unknown, m: "merge" | "replace") => {
    setBusy(true);
    try {
      setResult(await api<ImportResult>(`/api/data/import?mode=${m}&dry_run=true`, { method: "POST", json: p }));
    } catch (e) {
      setResult({ ok: false, errors: [(e as Error).message] });
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    setResult(null);
    setParseError(null);
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) return setParseError("File is larger than 50 MB.");
    try {
      const json = JSON.parse(await f.text());
      setPayload(json);
      setFilename(f.name);
      preview(json, mode);
    } catch {
      setParseError("This file is not valid JSON.");
    }
  };

  const apply = async (confirm?: string) => {
    const q = new URLSearchParams({ mode, dry_run: "false", filename });
    if (confirm) q.set("confirm", confirm);
    const r = await api<ImportResult>(`/api/data/import?${q}`, { method: "POST", json: payload });
    invalidate();
    setResult(r);
    if (r.applied) toast(`Import complete. Safety backup: ${r.safety_backup}`);
  };

  return (
    <div className="grid g-2">
      <ChartCard title="Export" subtitle="Download every table as JSON">
        <p style={{ marginTop: 0 }}>The export includes all records with their original IDs, dates and links. Use it as a portable backup or to move data between installations.</p>
        <a className="btn primary" href={`${API_URL}/api/data/export`} download>
          <Download size={15} /> Download JSON export
        </a>
      </ChartCard>
      <ChartCard title="Import" subtitle="Validated before anything is written">
        <div className="flex wrap">
          <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: "none" }} onChange={(e) => onFile(e.target.files?.[0])} />
          <button className="btn" onClick={() => fileRef.current?.click()}>
            <Upload size={15} /> Choose JSON file
          </button>
          {filename && <span className="muted small">{filename}</span>}
        </div>
        <div className="field mt-2">
          <label>Import mode</label>
          <label className="check"><input type="radio" checked={mode === "merge"} onChange={() => { setMode("merge"); if (payload) preview(payload, "merge"); }} /> Merge: add records whose IDs are new; existing records are never changed</label>
          <label className="check"><input type="radio" checked={mode === "replace"} onChange={() => { setMode("replace"); if (payload) preview(payload, "replace"); }} /> Replace: delete all current data and load the file (requires typed confirmation)</label>
        </div>
        {parseError && <div className="mt-1"><Alert tone="error">{parseError}</Alert></div>}
        {busy && <p className="muted">Validating…</p>}
        {result && !result.ok && (
          <div className="mt-1">
            <Alert tone="error">
              Validation failed ({result.error_count ?? result.errors?.length} problem(s)). Nothing was imported.
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{result.errors?.slice(0, 8).map((e, i) => <li key={i}>{e}</li>)}</ul>
            </Alert>
          </div>
        )}
        {result?.ok && result.plan && (
          <div className="mt-1">
            <Alert tone={result.applied ? "success" : "info"}>{result.applied ? "Imported successfully." : "Validation passed. Review what will happen:"}</Alert>
            <div className="table-wrap mt-1">
              <table className="dt">
                <thead><tr><th>Table</th><th className="r">In file</th><th className="r">{mode === "merge" ? "New" : "Loaded"}</th><th className="r">{mode === "merge" ? "Skipped (exist)" : ""}</th></tr></thead>
                <tbody>
                  {Object.entries(result.plan).filter(([, v]) => v.in_file > 0).map(([k, v]) => (
                    <tr key={k}><td>{titleCase(k)}</td><td className="r">{v.in_file}</td><td className="r">{mode === "merge" ? v.new : v.in_file}</td><td className="r">{mode === "merge" ? v.existing_skipped : ""}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!result.applied && (
              <div className="flex mt-2">
                {mode === "merge" ? (
                  <button className="btn primary" onClick={() => apply().catch((e) => toast(e.message, "error"))}>Import new records</button>
                ) : (
                  <button className="btn danger" onClick={() => setConfirmReplace(true)}>Replace all data…</button>
                )}
              </div>
            )}
          </div>
        )}
      </ChartCard>
      {confirmReplace && (
        <ConfirmationDialog
          title="Replace all data?"
          danger
          requireText="REPLACE"
          confirmLabel="Replace all data"
          message="Every record in the database will be deleted and replaced with the file's contents. A safety backup is created first, and the whole operation is rolled back if anything fails."
          onConfirm={() => apply("REPLACE")}
          onClose={() => setConfirmReplace(false)}
        />
      )}
    </div>
  );
}

function CategoriesPanel() {
  const cats = useApi<Row[]>("/api/categories");
  const ed = useResourceEditor("categories");
  const [show, setShow] = useState(false);
  return (
    <section className="card">
      <div className="card-head" style={{ paddingBottom: 12 }}>
        <div>
          <h3>Transaction categories</h3>
          <p>Renaming a category does not rename existing transactions; archive old ones instead.</p>
        </div>
        <button className="btn sm primary" onClick={() => ed.create()}><Plus size={13} /> Add category</button>
      </div>
      <DataTable
        rows={(cats.data ?? []).filter((c) => show || !c.archived)}
        loading={cats.loading}
        pageSize={50}
        columns={[
          { key: "name", header: "Name", render: (c) => <span className="cell-main">{String(c.name)}</span> },
          { key: "kind", header: "Type", render: (c) => titleCase(String(c.kind)) },
          { key: "archived", header: "Status", render: (c) => (c.archived ? <StatusBadge label="Archived" tone="" /> : <StatusBadge status="active" />) },
          { key: "actions", header: "", align: "right", render: (c) => <RowActions onEdit={() => ed.edit(c)} onDelete={() => ed.remove(c)} /> },
        ]}
      />
      <div className="pager">
        <label className="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show archived</label>
      </div>
      {ed.element}
    </section>
  );
}

