"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeftRight, Bell, CalendarClock, ChevronsLeft, ChevronsRight, LayoutDashboard, LogOut, Menu, Plus, Search, Settings, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import { BRAND } from "@/lib/brand";
import { ALL_PAGES, NAV, pageFor } from "@/lib/nav";
import type { Obligation } from "@/lib/types";
import { QuickAdd } from "./QuickAdd";
import { Toaster } from "./Toast";
import { SlideIndicator, useActiveIndicator } from "@/lib/motion";

/** Open the quick-add sheet from anywhere. */
export function openQuickAdd() {
  window.dispatchEvent(new Event("myfinance:quickadd"));
}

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
  // Re-measure on collapse too: the highlight's width changes with the sidebar.
  const [navRef, navBox] = useActiveIndicator<HTMLElement>(`${active}|${collapsed}`);
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <div className="sidebar-brand">
        <div className="brand-mark" aria-hidden>
          {BRAND.mark}
        </div>
        <div className="brand-text">
          <div className="brand-name">{BRAND.name}</div>
          <div className="brand-sub">{BRAND.tagline}</div>
        </div>
      </div>
      <nav className="sidebar-nav has-ind" ref={navRef}>
        <SlideIndicator box={navBox} className="ind-nav" />
        {NAV.map((g) => (
          <div className="nav-group" key={g.label}>
            <div className="nav-group-label">{g.label}</div>
            {g.items.map((it) => {
              const Icon = it.icon;
              return (
                <Link
                  key={it.href}
                  href={it.href}
                  /* v29.20: don't download all 25 pages up front (slow on mobile data). */
                  prefetch={false}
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

type Hit = { type: string; id: number; title: string; subtitle: string; amount?: number; kind?: string; href: string };
const HIT_LABEL: Record<string, string> = { transaction: "Transaction", account: "Account", card: "Card", person: "Person", loan: "Loan", policy: "Policy", holding: "Holding" };

function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const pages = useMemo(() => (q.trim() ? ALL_PAGES.filter((p) => `${p.label} ${p.description}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 4) : []), [q]);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      api<Hit[]>(`/api/search?q=${encodeURIComponent(term)}`).then(setHits).catch(() => setHits([]));
    }, 220);
    return () => clearTimeout(t);
  }, [q]);
  // "/" or Ctrl+K focuses search from anywhere.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const go = (href: string) => {
    setOpen(false);
    setQ("");
    router.push(href);
  };
  const things = hits.filter((h) => h.type !== "transaction").slice(0, 5);
  const txns = hits.filter((h) => h.type === "transaction").slice(0, 6);
  return (
    <div className="global-search">
      <Search size={15} aria-hidden />
      <input
        ref={inputRef}
        type="search"
        placeholder="Search anything: shop, ₹ amount, person"
        value={q}
        aria-label="Global search"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && q.trim()) go(pages[0] && pages[0].label.toLowerCase() === q.trim().toLowerCase() ? pages[0].href : things[0]?.href ?? `/transactions?q=${encodeURIComponent(q.trim())}`);
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {open && q.trim() && (
        <div className="popover" style={{ width: "max(100%, 340px)" }}>
          <div className="popover-list">
            {pages.length > 0 && <div className="search-group">Pages</div>}
            {pages.map((p) => (
              <a key={p.href} className="popover-item" href={p.href} onMouseDown={(e) => { e.preventDefault(); go(p.href); }}>
                <span>{p.label}</span>
                <span className="muted small">Page</span>
              </a>
            ))}
            {things.length > 0 && <div className="search-group">Accounts, cards, people</div>}
            {things.map((h) => (
              <a key={`${h.type}-${h.id}`} className="popover-item" href={h.href} onMouseDown={(e) => { e.preventDefault(); go(h.href); }}>
                <span style={{ minWidth: 0 }}>
                  <span className="cell-main">{h.title}</span>
                  <span className="cell-sub" style={{ display: "block" }}>{h.subtitle}</span>
                </span>
                <span className="muted small">{HIT_LABEL[h.type] ?? h.type}</span>
              </a>
            ))}
            {txns.length > 0 && <div className="search-group">Transactions</div>}
            {txns.map((h) => (
              <a key={`t-${h.id}`} className="popover-item" href={h.href} onMouseDown={(e) => { e.preventDefault(); go(h.href); }}>
                <span style={{ minWidth: 0 }}>
                  <span className="cell-main" style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.title}</span>
                  <span className="cell-sub">{h.subtitle}</span>
                </span>
                <span className={`num ${h.kind === "income" ? "pos" : ""}`}>{inr(h.amount)}</span>
              </a>
            ))}
            <a className="popover-item" href="#" onMouseDown={(e) => { e.preventDefault(); go(`/transactions?q=${encodeURIComponent(q.trim())}`); }}>
              <span>All transactions matching “{q.trim()}”</span>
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

function SignOut() {
  const { data } = useApi<{ auth_enabled: boolean }>("/api/auth/status");
  if (!data?.auth_enabled) return null;
  return (
    <button
      className="icon-btn hide-mobile"
      aria-label="Sign out"
      title="Sign out"
      onClick={async () => {
        await api("/api/auth/logout", { method: "POST" }).catch(() => null);
        window.location.href = "/login/";
      }}
    >
      <LogOut size={16} />
    </button>
  );
}

function BottomNav({ onMore, onAdd }: { onMore: () => void; onAdd: () => void }) {
  const active = pageFor(usePathname()).href;
  const [bnRef, bnBox] = useActiveIndicator<HTMLElement>(active);
  const item = (href: string, label: string, Icon: typeof Plus) => (
    <Link href={href} className={`bn-item ${active === href ? "on" : ""}`} aria-current={active === href ? "page" : undefined}>
      <Icon size={20} />
      <span>{label}</span>
    </Link>
  );
  return (
    <nav className="bottom-nav has-ind" aria-label="Quick navigation" ref={bnRef}>
      <SlideIndicator box={bnBox} className="ind-bn" />
      {item("/", "Home", LayoutDashboard)}
      {item("/transactions", "Activity", ArrowLeftRight)}
      <button className="bn-add" onClick={onAdd} aria-label="Quick add transaction">
        <Plus size={26} />
      </button>
      {item("/obligations", "Bills", CalendarClock)}
      <button className="bn-item" onClick={onMore} aria-label="All pages">
        <Menu size={20} />
        <span>More</span>
      </button>
    </nav>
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
      <div className="header-title" key={page.href}>
        <h1>{page.label}</h1>
        <p>{page.description}</p>
      </div>
      <div className="header-tools">
        <span className="header-date" suppressHydrationWarning>{today}</span>
        <GlobalSearch />
        <button className="btn primary sm header-add" onClick={openQuickAdd}>
          <Plus size={15} /> Quick add
        </button>
        <Link href="/ask" className="icon-btn ask-btn" aria-label="Ask Kosh" title="Ask Kosh">
          <Sparkles size={17} />
        </Link>
        <Notifications />
        <Link href="/data" className="icon-btn hide-mobile" aria-label="Data and settings" title="Data & settings">
          <Settings size={17} />
        </Link>
        <SignOut />
      </div>
    </header>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const pathname = usePathname();
  useEffect(() => {
    const open = () => setAdding(true);
    window.addEventListener("myfinance:quickadd", open);
    // Home-screen shortcut: /?add=1 opens Quick add straight away.
    if (new URLSearchParams(window.location.search).get("add") === "1") {
      setAdding(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
    return () => window.removeEventListener("myfinance:quickadd", open);
  }, []);
  useEffect(() => {
    if (readLS(LS_SIDEBAR) === "1") setCollapsed(true);
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);
  const toggle = () =>
    setCollapsed((c) => {
      writeLS(LS_SIDEBAR, c ? "0" : "1");
      return !c;
    });
  if (pathname.startsWith("/login")) {
    return (
      <>
        {children}
        <Toaster />
      </>
    );
  }
  return (
    <div className={`app ${collapsed ? "collapsed" : ""} ${mobileOpen ? "mobile-open" : ""}`}>
      <AppSidebar collapsed={collapsed} onToggle={toggle} onNavigate={() => setMobileOpen(false)} />
      <div className="scrim" onClick={() => setMobileOpen(false)} />
      <div className="main">
        <AppHeader onMenu={() => setMobileOpen(true)} />
        <main className="content">
          {/* Keyed by route so each page plays its entrance (see "motion" in globals.css). */}
          <div className="page-anim" key={pathname} data-page={pathname.replace(/\/$/, "") || "/"}>
            {children}
          </div>
        </main>
      </div>
      <BottomNav onMore={() => setMobileOpen(true)} onAdd={() => setAdding(true)} />
      {adding && <QuickAdd onClose={() => setAdding(false)} />}
      <Toaster />
    </div>
  );
}
