"use client";
import { Component, type ReactNode } from "react";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { useApi } from "@/lib/api";

const BUILD = process.env.NEXT_PUBLIC_APP_VERSION ?? "";
const parts = (v: string) => v.split(".").map(Number);

/** "program": the program on the laptop is older than these screens. "page": this open page is older than the program. */
export type Mismatch = "program" | "page" | null;

export function useVersionMismatch(): Mismatch {
  const server = useApi<{ version?: string }>("/api/health").data?.version;
  if (!server || !BUILD || server === BUILD) return null;
  const [a, b] = [parts(server), parts(BUILD)];
  const i = b.findIndex((n, k) => n !== (a[k] ?? 0));
  return (a[i] ?? 0) < b[i] ? "program" : "page";
}

function Notice({ title, children, detail }: { title: string; children: ReactNode; detail?: string }) {
  return (
    <div className="card guard" role="alert">
      <TriangleAlert size={26} aria-hidden />
      <h2>{title}</h2>
      <p>{children}</p>
      <button type="button" className="btn primary" onClick={() => window.location.reload()}><RefreshCw size={16} /> Try again</button>
      {detail && <small>For support: {detail}</small>}
    </div>
  );
}

export function UpdateNotice({ kind }: { kind: Exclude<Mismatch, null> }) {
  return kind === "program" ? (
    <Notice title="Restart your laptop to finish the update">
      Kosh was updated, but the old Kosh program is still running on your laptop. Restart the laptop, wait two minutes, then open Kosh again. Your data is safe.
    </Notice>
  ) : (
    <Notice title="Kosh was updated">This page is from before the update. Tap Try again to open the new one. Your data is safe.</Notice>
  );
}

/** A mistake in one page shows a message there; the menu keeps working. `quiet` hides the small part instead. */
export class Guard extends Component<{ children: ReactNode; quiet?: boolean }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.quiet) return null;
    return (
      <Notice title="This page could not open" detail={`${error.message} (Kosh ${BUILD})`}>
        Your data is safe. Try again, or open another page from the menu. If it keeps happening, send a photo of this message.
      </Notice>
    );
  }
}
