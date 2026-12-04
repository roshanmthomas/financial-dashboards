"use client";
import { Pencil, Trash2 } from "lucide-react";
import type { ReactNode } from "react";

export function RowActions({ onEdit, onDelete, extra }: { onEdit?: () => void; onDelete?: () => void; extra?: ReactNode }) {
  return (
    <div className="row-actions">
      {extra}
      {onEdit && (
        <button className="btn ghost icon sm" onClick={onEdit} aria-label="Edit" title="Edit">
          <Pencil size={14} />
        </button>
      )}
      {onDelete && (
        <button className="btn ghost icon sm" onClick={onDelete} aria-label="Delete" title="Delete">
          <Trash2 size={14} />
        </button>
      )}
    </div>
  );
}
