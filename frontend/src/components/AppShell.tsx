"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, ChevronsLeft, ChevronsRight, Menu, Search, Settings } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import { ALL_PAGES, NAV, pageFor } from "@/lib/nav";
import type { Obligation } from "@/lib/types";
import { Toaster } from "./Toast";

const LS_SIDEBAR = "myfinance.v29.sidebarCollapsed";

function readLS(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeLS(key: string, v: string) {
  try {
    window.localStorage.setItem(key, v);
  } catch {
    /* storage unavailable: preference simply isn't remembered */
  }
}

export function AppSidebar({ collapsed, onToggle, onNavigate }: { collapsed: boolean; onToggle: () => void; onNavigate: () => void }) {
  const pathname = usePathname();
  const active = pageFor(pathname).href;
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <div className="sidebar-brand">
        <div className="brand-mark" aria-hidden>
          M
        </div>
        <div className="brand-text">
          <div className="brand-name">MyFinance</div>
          <div className="brand-sub">Private Wealth · v29</div>
        </div>
      </div>
      <nav className="sidebar-nav">
        {NAV.map((g) => (
          <div className="nav-group" key={g.label}>
            <div className="nav-group-label">{g.label}</div>
            {g.items.map((it) => {
              const Icon = it.icon;
              return (
                <Link
                  key={it.href}
                  href={it.href}
                  className={`nav-link ${active === it.href ? "active" : ""}`}
                  aria-current={active === it.href ? "page" : undefined}
                  title={collapsed ? it.label : undefined}
                  onClick={onNavigate}
                >
                  <Icon size={17} aria-hidden />
                  <span>{it.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="sidebar-foot">
        <button className="collapse-btn" onClick={onToggle} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          <span>Collapse sidebar</span>
        </button>
      </div>
    </aside>
  );
}

function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const pages = useMemo(() => (q.trim() ? ALL_PAGES.filter((p) => p.label.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 5) : []), [q]);
  const go = (href: string) => {
    setOpen(false);
    setQ("");
    router.push(href);
  };
  return (
    <div className="global-search">
      <Search size={15} aria-hidden />
      <input
        type="search"
        placeholder="Search pages or transactions"
        value={q}
        aria-label="Global search"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && q.trim()) go(pages[0] && pages[0].label.toLowerCase() === q.trim().toLowerCase() ? pages[0].href : `/transactions?q=${encodeURIComponent(q.trim())}`);
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && q.trim() && (
        <div className="popover" style={{ width: "100%" }}>
          <div className="popover-list">
            {pages.map((p) => (
              <a key={p.href} className="popover-item" href={p.href} onMouseDown={(e) => { e.preventDefault(); go(p.href); }}>
                <span>{p.label}</span>
                <span className="muted small">Page</span>
              </a>
            ))}
            <a className="popover-item" href="#" onMouseDown={(e) => { e.preventDefault(); go(`/transactions?q=${encodeURIComponent(q.trim())}`); }}>
              <span>Search transactions for “{q.trim()}”</span>
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function Notifications() {
  const { data } = useApi<Obligation[]>("/api/obligations/upcoming?days=7");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const items = (data ?? []).filter((o) => o.status !== "paid");
  const urgent = items.filter((o) => o.status === "overdue" || o.status === "due_today").length;
  return (
    <div style={{ position: "relative" }} ref={ref}>
      <button className="icon-btn" aria-label={`Upcoming obligations: ${items.length}`} onClick={() => setOpen((o) => !o)}>
        <Bell size={17} />
        {items.length > 0 && <span className="dot" style={urgent ? undefined : { background: "var(--gold)" }}>{items.length}</span>}
      </button>
      {open && (
        <div className="popover">
          <div className="popover-head">
            <span>Due in the next 7 days</span>
            <Link href="/obligations" onClick={() => setOpen(false)} className="small">
              View all
            </Link>
          </div>
          <div className="popover-list">
            {items.length === 0 && <div className="popover-item muted">Nothing due in the next 7 days.</div>}
            {items.map((o) => (
              <div key={`${o.source}-${o.source_id}-${o.due_date}`} className="popover-item">
                <div style={{ minWidth: 0 }}>
                  <div className="cell-main" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{o.description}</div>
                  <div className="cell-sub">
                    {fmtDate(o.due_date, true)} · {o.status === "overdue" ? <span className="neg">Overdue</span> : o.days_remaining === 0 ? "Today" : `${o.days_remaining} days`}
                  </div>
                </div>
                <span className="num">{inr(o.amount)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function AppHeader({ onMenu }: { onMenu: () => void }) {
  const pathname = usePathname();
  const page = pageFor(pathname);
  const [today, setToday] = useState("");
  useEffect(() => {
    setToday(new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "long", year: "numeric" }).format(new Date()));
  }, []);
  return (
    <header className="header">
      <button className="icon-btn menu-btn" onClick={onMenu} aria-label="Open navigation">
        <Menu size={18} />
      </button>
      <div className="header-title">
        <h1>{page.label}</h1>
        <p>{page.description}</p>
      </div>
      <div className="header-tools">
        <span className="header-date" suppressHydrationWarning>{today}</span>
        <GlobalSearch />
        <Notifications />
        <Link href="/data" className="icon-btn" aria-label="Data and settings" title="Data & settings">
          <Settings size={17} />
        </Link>
      </div>
    </header>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => {
    if (readLS(LS_SIDEBAR) === "1") setCollapsed(true);
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);
  const toggle = () =>
    setCollapsed((c) => {
      writeLS(LS_SIDEBAR, c ? "0" : "1");
      return !c;
    });
  return (
    <div className={`app ${collapsed ? "collapsed" : ""} ${mobileOpen ? "mobile-open" : ""}`}>
      <AppSidebar collapsed={collapsed} onToggle={toggle} onNavigate={() => setMobileOpen(false)} />
      <div className="scrim" onClick={() => setMobileOpen(false)} />
      <div className="main">
        <AppHeader onMenu={() => setMobileOpen(true)} />
        <main className="content">{children}</main>
      </div>
      <Toaster />
    </div>
  );
}
