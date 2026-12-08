"use client";
import { X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { mutate, useApi } from "@/lib/api";
import { todayISO } from "@/lib/format";
import { RESOURCES, type Field, type Option } from "@/lib/resources";
import type { Row } from "@/lib/types";
import { toast } from "./Toast";
import { useClosing } from "@/lib/motion";

/* ------------------------------------------------------------------ Modal */
export function Modal({
  title,
  onClose,
  children,
  footer,
  size,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm";
}) {
  const { closing, close } = useClosing(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [close]);
  return (
    <div className={`modal-backdrop ${closing ? "closing" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`modal ${size ?? ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="btn ghost icon sm" onClick={close} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ----------------------------------------------------- ConfirmationDialog */
export function ConfirmationDialog({
  title,
  message,
  confirmLabel = "Confirm",
  danger,
  requireText,
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  /** When set, the user must type this text to enable the button. */
  requireText?: string;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = !requireText || typed === requireText;
  return (
    <Modal
      title={title}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            className={`btn ${danger ? "danger" : "primary"}`}
            disabled={!ok || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } catch (e) {
                toast((e as Error).message, "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Working…" : confirmLabel}
          </button>
        </>
      }
    >
      <div style={{ fontSize: 13.5 }}>{message}</div>
      {requireText && (
        <div className="field mt-2">
          <label htmlFor="confirm-text">
            Type <strong>{requireText}</strong> to confirm
          </label>
          <input id="confirm-text" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------ FormSection */
export function FormSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <fieldset className="form-section">
      {title && <h4>{title}</h4>}
      <div className="form-grid">{children}</div>
    </fieldset>
  );
}

/* --------------------------------------------------------- lookup options */
function useLookupOptions(fields: Field[]) {
  const need = new Set(fields.map((f) => f.lookup).filter(Boolean) as string[]);
  const needCats = fields.some((f) => f.category);
  const accounts = useApi<Row[]>(need.has("accounts") ? "/api/accounts" : null);
  const people = useApi<Row[]>(need.has("people") ? "/api/people" : null);
  const groups = useApi<Row[]>(need.has("card-groups") ? "/api/card-groups" : null);
  const holdings = useApi<Row[]>(need.has("holdings") ? "/api/holdings" : null);
  const policies = useApi<Row[]>(need.has("insurance-policies") ? "/api/insurance-policies" : null);
  const loans = useApi<Row[]>(need.has("loans") ? "/api/loans" : null);
  const cards = useApi<Row[]>(need.has("credit-cards") ? "/api/credit-cards" : null);
  const cats = useApi<Row[]>(needCats ? "/api/categories" : null);
  return useMemo(() => {
    const map = (rows: Row[] | undefined, label: (r: Row) => string): Option[] =>
      (rows ?? []).filter((r) => !r.archived).map((r) => ({ value: String(r.id), label: label(r) }));
    return {
      lookups: {
        accounts: map(accounts.data, (r) => `${r.name}${r.institution ? ` · ${r.institution}` : ""}`),
        people: map(people.data, (r) => String(r.name)),
        "card-groups": map(groups.data, (r) => String(r.bank)),
        holdings: map(holdings.data, (r) => String(r.name)),
        "insurance-policies": map(policies.data, (r) => String(r.name)),
        loans: map(loans.data, (r) => String(r.name)),
        "credit-cards": map(cards.data, (r) => String(r.name)),
      } as Record<string, Option[]>,
      categories: (cats.data ?? []).filter((c) => !c.archived) as { name: string; kind: string }[] & Row[],
    };
  }, [accounts.data, people.data, groups.data, holdings.data, policies.data, loans.data, cards.data, cats.data]);
}

/* ----------------------------------------------------------- ResourceForm */
type Values = Record<string, unknown>;

function initialValues(fields: Field[], row?: Row | null, defaults?: Values): Values {
  const v: Values = {};
  for (const f of fields) {
    if (row && f.name in row) v[f.name] = row[f.name];
    else if (defaults && f.name in defaults) v[f.name] = defaults[f.name];
    else if (f.default === "today") v[f.name] = todayISO();
    else if (f.default !== undefined) v[f.name] = f.default;
    else v[f.name] = f.type === "checkbox" ? false : null;
  }
  return v;
}

function toPayload(fields: Field[], values: Values, editing: boolean): Values {
  const out: Values = {};
  for (const f of fields) {
    let v = values[f.name];
    if (f.showIf && !f.showIf(values)) {
      if (!editing) continue;
      v = f.type === "checkbox" ? false : null;
    }
    if (v === "" || v === undefined) v = null;
    if (v !== null && ["number", "money", "percent", "day"].includes(f.type)) v = Number(v);
    if (v !== null && f.type === "select" && f.lookup) v = Number(v);
    if (v === null && !editing) continue;
    out[f.name] = v;
  }
  return out;
}

export function ResourceForm({
  resource,
  row,
  defaults,
  onClose,
  onSaved,
  title,
}: {
  resource: string;
  row?: Row | null;
  defaults?: Values;
  onClose: () => void;
  onSaved?: (saved: Row) => void;
  title?: string;
}) {
  const res = RESOURCES[resource];
  const fields = useMemo(() => res.sections.flatMap((s) => s.fields), [res]);
  const { lookups, categories } = useLookupOptions(fields);
  const [values, setValues] = useState<Values>(() => initialValues(fields, row, defaults));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editing = !!row;

  const set = (name: string, v: unknown) => setValues((s) => ({ ...s, [name]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    for (const f of fields) {
      if (f.required && (!f.showIf || f.showIf(values))) {
        const v = values[f.name];
        if (v === null || v === undefined || v === "") {
          setError(`${f.label} is required`);
          return;
        }
      }
      if (["money", "number", "percent"].includes(f.type) && values[f.name] !== null && values[f.name] !== "" && Number.isNaN(Number(values[f.name]))) {
        setError(`${f.label} must be a number`);
        return;
      }
    }
    setBusy(true);
    try {
      const payload = toPayload(fields, values, editing);
      const saved = editing
        ? await mutate<Row>(`/api/${res.path}/${row!.id}`, "PATCH", payload)
        : await mutate<Row>(`/api/${res.path}`, "POST", payload);
      toast(`${res.singular.charAt(0).toUpperCase() + res.singular.slice(1)} ${editing ? "updated" : "added"}`);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const renderField = (f: Field) => {
    if (f.showIf && !f.showIf(values)) return null;
    const id = `f-${f.name}`;
    const v = values[f.name];
    const common = { id, name: f.name };
    let input: ReactNode;
    if (f.type === "checkbox") {
      return (
        <div className={`field ${f.wide ? "wide" : ""}`} key={f.name}>
          <label className="check" htmlFor={id} style={{ fontWeight: 500, color: "var(--text)" }}>
            <input {...common} type="checkbox" checked={!!v} onChange={(e) => set(f.name, e.target.checked)} />
            {f.label}
          </label>
          {f.hint && <span className="hint">{f.hint}</span>}
        </div>
      );
    }
    if (f.type === "select") {
      let opts: Option[] = f.options ?? (f.lookup ? lookups[f.lookup] ?? [] : []);
      if (f.category) {
        const kind = f.category.kind ?? (f.category.kindField ? String(values[f.category.kindField] ?? "") : "");
        opts = categories.filter((c) => !kind || c.kind === kind).map((c) => ({ value: String(c.name), label: String(c.name) }));
        if (v && !opts.some((o) => o.value === v)) opts = [{ value: String(v), label: String(v) }, ...opts];
      }
      input = (
        <select {...common} className="select" value={v === null || v === undefined ? "" : String(v)} onChange={(e) => set(f.name, e.target.value || null)}>
          <option value="">{f.required ? "Select…" : "— None —"}</option>
          {opts.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    } else if (f.type === "textarea") {
      input = <textarea {...common} className="textarea" value={(v as string) ?? ""} onChange={(e) => set(f.name, e.target.value)} />;
    } else {
      const type = f.type === "date" ? "date" : f.type === "text" ? "text" : "number";
      const step = f.type === "money" ? "0.01" : f.type === "percent" ? "0.01" : f.type === "day" ? "1" : "any";
      input = (
        <input
          {...common}
          className="input"
          type={type}
          inputMode={type === "number" ? "decimal" : undefined}
          step={type === "number" ? step : undefined}
          min={f.type === "day" ? 1 : f.type === "money" ? 0 : undefined}
          max={f.type === "day" ? 31 : undefined}
          value={v === null || v === undefined ? "" : String(v)}
          onChange={(e) => set(f.name, e.target.value)}
        />
      );
    }
    return (
      <div className={`field ${f.wide ? "wide" : ""}`} key={f.name}>
        <label htmlFor={id}>
          {f.label}
          {f.required && <span className="neg"> *</span>}
        </label>
        {input}
        {f.hint && <span className="hint">{f.hint}</span>}
      </div>
    );
  };

  return (
    <Modal
      title={title ?? `${editing ? "Edit" : "Add"} ${res.singular}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" type="submit" form="resource-form" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save changes" : `Add ${res.singular}`}
          </button>
        </>
      }
    >
      <form id="resource-form" onSubmit={submit} noValidate>
        {res.sections.map((s) => (
          <FormSection key={s.title} title={res.sections.length > 1 ? s.title : undefined}>
            {s.fields.map(renderField)}
          </FormSection>
        ))}
        {error && <div className="field-error" role="alert">{error}</div>}
      </form>
    </Modal>
  );
}

/* ---------------------------------------------- useResourceEditor (CRUD UI) */
export function useResourceEditor(resource: string, label?: (row: Row) => string) {
  const [editing, setEditing] = useState<{ row: Row | null; defaults?: Values } | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const res = RESOURCES[resource];
  const element = (
    <>
      {editing && <ResourceForm resource={resource} row={editing.row} defaults={editing.defaults} onClose={() => setEditing(null)} />}
      {deleting && (
        <ConfirmationDialog
          title={`Delete ${res.singular}?`}
          danger
          confirmLabel="Delete"
          message={
            <>
              <p style={{ marginTop: 0 }}>
                <strong>{label ? label(deleting) : String(deleting.name ?? deleting.description ?? `#${deleting.id}`)}</strong> will be permanently deleted.
              </p>
              <p className="muted" style={{ marginBottom: 0 }}>
                Tip: take a backup from Data &amp; Settings first if you are unsure.
              </p>
            </>
          }
          onConfirm={async () => {
            await mutate(`/api/${res.path}/${deleting.id}`, "DELETE");
            toast(`${res.singular.charAt(0).toUpperCase() + res.singular.slice(1)} deleted`);
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
  return {
    create: (defaults?: Values) => setEditing({ row: null, defaults }),
    edit: (row: Row) => setEditing({ row }),
    remove: (row: Row) => setDeleting(row),
    element,
  };
}
