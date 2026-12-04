"use client";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useIsPhone } from "@/lib/useMedia";
import { EmptyState, LoadingState } from "./ui";

export type Column<T> = {
  key: string;
  header: ReactNode;
  render?: (row: T) => ReactNode;
  /** Value used for sorting; defaults to row[key]. Return undefined to disable. */
  sortValue?: (row: T) => string | number | null | undefined;
  align?: "left" | "right" | "center";
  sortable?: boolean;
  width?: number | string;
  className?: string;
};

export function DataTable<T extends { id?: number | string }>({
  columns,
  rows,
  loading,
  empty,
  pageSize = 25,
  initialSort,
  footer,
  rowKey,
  dense,
  card,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  loading?: boolean;
  empty?: ReactNode;
  pageSize?: number;
  initialSort?: { key: string; dir: "asc" | "desc" };
  footer?: ReactNode;
  rowKey?: (row: T, i: number) => string | number;
  dense?: boolean;
  /** Phone layout: render each row as a card instead of a table row. */
  card?: (row: T) => ReactNode;
}) {
  const phone = useIsPhone();
  const [sort, setSort] = useState(initialSort);
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    const list = rows ? [...rows] : [];
    if (!sort) return list;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return list;
    const get = col.sortValue ?? ((r: T) => (r as Record<string, unknown>)[col.key] as string | number | null | undefined);
    list.sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
      return sort.dir === "asc" ? cmp : -cmp;
    });
    return list;
  }, [rows, sort, columns]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pages - 1);
  const visible = sorted.slice(safePage * pageSize, safePage * pageSize + pageSize);

  if (loading && !rows) return <div style={{ padding: 16 }}><LoadingState rows={5} /></div>;
  if (!sorted.length) return <>{empty ?? <EmptyState title="Nothing here yet" compact />}</>;

  const toggle = (key: string) => {
    setPage(0);
    setSort((s) => (s && s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" }));
  };

  const pager =
    pages > 1 ? (
      <div className="pager">
        <span>
          {safePage * pageSize + 1}–{Math.min(sorted.length, (safePage + 1) * pageSize)} of {sorted.length}
        </span>
        <div className="flex">
          <button className="btn sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
            Previous
          </button>
          <button className="btn sm" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)}>
            Next
          </button>
        </div>
      </div>
    ) : null;

  if (phone && card) {
    return (
      <>
        <div className="dt-cards">
          {visible.map((row, i) => (
            <div className="dt-card" key={rowKey ? rowKey(row, i) : row.id ?? i}>
              {card(row)}
            </div>
          ))}
        </div>
        {pager}
      </>
    );
  }

  return (
    <>
      <div className="table-wrap">
        <table className="dt" style={dense ? { fontSize: 12.5 } : undefined}>
          <thead>
            <tr>
              {columns.map((c) => {
                const sortable = c.sortable !== false && c.key !== "actions";
                const active = sort?.key === c.key;
                return (
                  <th
                    key={c.key}
                    className={`${c.align === "right" ? "r" : c.align === "center" ? "c" : ""} ${sortable ? "sortable" : ""}`}
                    style={c.width ? { width: c.width } : undefined}
                    onClick={sortable ? () => toggle(c.key) : undefined}
                    aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                  >
                    {c.header}
                    {active && (sort!.dir === "asc" ? <ChevronUp size={12} style={{ verticalAlign: -2 }} /> : <ChevronDown size={12} style={{ verticalAlign: -2 }} />)}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => (
              <tr key={rowKey ? rowKey(row, i) : row.id ?? i}>
                {columns.map((c) => (
                  <td key={c.key} className={`${c.align === "right" ? "r" : c.align === "center" ? "c" : ""} ${c.className ?? ""}`}>
                    {c.render ? c.render(row) : String((row as Record<string, unknown>)[c.key] ?? "—")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {footer && <tfoot>{footer}</tfoot>}
        </table>
      </div>
      {pager}
    </>
  );
}
