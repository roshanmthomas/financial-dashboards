"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeftRight, Bell, CalendarClock, Check, ChevronDown, ChevronsLeft, ChevronsRight, LayoutDashboard, LogOut, Menu, Moon, Palette, Sun, Plus, Search, Settings, SlidersHorizontal, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import { BRAND } from "@/lib/brand";
import { ALL_PAGES, MONTH_PAGES, NAV, groupFor, pageFor } from "@/lib/nav";
import { MonthPicker, useGlobalMonth } from "@/lib/month";
import { EMERALD_PAIR, THEMES, usePrefs, usePrefsSync } from "@/lib/prefs";
import { KoshLogo } from "./brand/KoshLogo";
import { AnimeBackground } from "./anime/Anime";
import type { Obligation } from "@/lib/types";
import { QuickAdd } from "./QuickAdd";
import { Toaster } from "./Toast";
import { DemoRibbon } from "./DemoRibbon";
import { NewLookBanner } from "./NewLookBanner";
import { IosInstallHint } from "./settings/PhoneAlerts";
import { SlideIndicator, useActiveIndicator } from "@/lib/motion";

/** Open the quick-add sheet from anywhere. */
export function openQuickAdd() {
  window.dispatchEvent(new Event("myfinance:quickadd"));
}

const LS_SIDEBAR = "myfinance.v29.sidebarCollapsed";
const LS_GROUPS = "kosh.nav.shut";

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
  const [shut, setShut] = useState<string[]>([]);
  useEffect(() => {
    try {
      setShut(JSON.parse(readLS(LS_GROUPS) || "[]"));
    } catch {
      /* ignore */
    }
  }, []);
  const toggleGroup = (label: string) =>
    setShut((s) => {
      const next = s.includes(label) ? s.filter((x) => x !== label) : [...s, label];
      writeLS(LS_GROUPS, JSON.stringify(next));
      return next;
    });
  const [navRef, navBox] = useActiveIndicator<HTMLElement>(`${active}|${collapsed}|${shut.join(",")}`);
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <Link href="/" className="sidebar-brand" prefetch={false} onClick={onNavigate}>
        <KoshLogo size={34} />
        <div className="brand-text">
          <div className="brand-name">{BRAND.name.toUpperCase()}</div>
          <div className="brand-sub">{BRAND.tagline}</div>
        </div>
      </Link>
      <nav className="sidebar-nav has-ind" ref={navRef}>
        <SlideIndicator box={navBox} className="ind-nav" />
        {NAV.map((g) => {
          // A group holding the open page never folds away.
          const holdsActive = g.items.some((i) => i.href === active);
          const isShut = !collapsed && shut.includes(g.label) && !holdsActive;
          return (
          <div className={`nav-group ${isShut ? "shut" : ""}`} key={g.label}>
            <button type="button" className="nav-group-label" onClick={() => toggleGroup(g.label)} aria-expanded={!isShut}>
              <span>{g.label}</span>
              <ChevronDown size={12} aria-hidden className="nav-group-chev" />
            </button>
            <div className="nav-group-items">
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
          </div>
          );
        })}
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
  const [expanded, setExpanded] = useState(false);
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
    <div className={`global-search ${expanded ? "expanded" : ""}`}>
      <button
        type="button"
        className="icon-btn search-toggle"
        aria-label="Search"
        onClick={() => {
          setExpanded(true);
          setTimeout(() => inputRef.current?.focus(), 30);
        }}
      >
        <Search size={17} />
      </button>
      <Search size={15} aria-hidden className="search-glyph" />
      <input
        ref={inputRef}
        type="search"
        placeholder="Search payees, ₹ amounts, people, policies…"
        value={q}
        aria-label="Global search"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => {
          setOpen(false);
          setExpanded(false);
        }, 150)}
        aria-keyshortcuts="Control+K /"
        onKeyDown={(e) => {
          if (e.key === "Enter" && q.trim()) go(pages[0] && pages[0].label.toLowerCase() === q.trim().toLowerCase() ? pages[0].href : things[0]?.href ?? `/transactions?q=${encodeURIComponent(q.trim())}`);
          if (e.key === "Escape") setOpen(false);
        }}
      />
      {!q && <kbd className="search-kbd" aria-hidden>Ctrl K</kbd>}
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
  const [prefs] = usePrefs();
  // v29.22: Settings → Notifications chooses what the bell counts (Obligations page always shows all).
  const wanted = (o: Obligation) =>
    o.source === "insurance" ? prefs.notify_premiums : o.source === "loan" || o.source === "card_emi" ? prefs.notify_emis : o.source === "card" ? prefs.notify_cards : prefs.notify_obligations;
  const items = (data ?? []).filter((o) => o.status !== "paid" && (wanted(o) || o.status === "overdue"));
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

/** v29.27: one tap between the dark and light Emerald design (phones too). */
function ModeToggle() {
  const [prefs, update] = usePrefs();
  const other = EMERALD_PAIR[prefs.theme];
  if (!other) return null;
  const toLight = other === "emerald-light";
  return (
    <button className="icon-btn mode-toggle" aria-label={toLight ? "Switch to light" : "Switch to dark"} title={toLight ? "Switch to light" : "Switch to dark"} onClick={() => update({ theme: other })}>
      {toLight ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

function ThemeMenu() {
  const [prefs, update] = usePrefs();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div style={{ position: "relative" }} ref={ref} className="hide-mobile">
      <button className="icon-btn" aria-label="Theme" title="Theme" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Palette size={17} />
      </button>
      {open && (
        <div className="popover theme-pop" role="menu">
          <div className="popover-head"><span>Theme</span><Link href="/data/?tab=preferences" className="small" onClick={() => setOpen(false)}>More options</Link></div>
          <div className="popover-list">
            {THEMES.map((t) => (
              <button key={t.value} role="menuitemradio" aria-checked={prefs.theme === t.value} className="popover-item theme-opt" onClick={() => update({ theme: t.value })}>
                <span className="theme-swatch" aria-hidden>{t.swatch.map((c) => <i key={c} style={{ background: c }} />)}</span>
                <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                  <span className="cell-main" style={{ display: "block" }}>{t.label}</span>
                  <span className="cell-sub">{t.note}</span>
                </span>
                {prefs.theme === t.value && <Check size={15} className="pos" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ProfileMenu() {
  const { data } = useApi<{ auth_enabled: boolean; signed_in?: boolean }>("/api/auth/status");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div style={{ position: "relative" }} ref={ref}>
      <button className="avatar-btn" aria-label="Profile menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden>{BRAND.mark}</span>
      </button>
      {open && (
        <div className="popover profile-pop" role="menu">
          <div className="profile-head">
            <KoshLogo size={30} />
            <div>
              <div className="cell-main">{BRAND.name} · {BRAND.tagline}</div>
              <div className="cell-sub">{data?.auth_enabled ? "Signed in · password protected" : "Private on this device · no password set"}</div>
            </div>
          </div>
          <div className="popover-list">
            <Link className="popover-item" href="/data/?tab=preferences" onClick={() => setOpen(false)}><span><SlidersHorizontal size={14} /> Preferences &amp; theme</span></Link>
            <Link className="popover-item" href="/data/" onClick={() => setOpen(false)}><span><Settings size={14} /> Data, import &amp; settings</span></Link>
            <Link className="popover-item" href="/ask/" onClick={() => setOpen(false)}><span><Sparkles size={14} /> Ask Kosh</span></Link>
            {data?.auth_enabled && (
              <button
                className="popover-item"
                onClick={async () => {
                  await api("/api/auth/logout", { method: "POST" }).catch(() => null);
                  window.location.href = "/login/";
                }}
              >
                <span className="neg"><LogOut size={14} /> Sign out</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function HeaderMonth() {
  const [month, setMonth] = useGlobalMonth();
  return <MonthPicker month={month} onChange={setMonth} className="header-month" />;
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
  const group = groupFor(pathname);
  const route = pathname.replace(/\/$/, "") || "/";
  const [today, setToday] = useState("");
  useEffect(() => {
    setToday(new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date()));
  }, []);
  return (
    <header className="header">
      <button className="icon-btn menu-btn" onClick={onMenu} aria-label="Open navigation">
        <Menu size={18} />
      </button>
      <div className="header-title" key={page.href}>
        <div className="header-crumb">{group}<span aria-hidden> / </span><span suppressHydrationWarning>{today}</span></div>
        <h1>{page.label}</h1>
        <p>{page.description}</p>
      </div>
      <div className="header-tools">
        {MONTH_PAGES.has(route) && <HeaderMonth />}
        <GlobalSearch />
        <button className="btn primary sm header-add" onClick={openQuickAdd}>
          <Plus size={15} /> Quick add
        </button>
        <Link href="/ask" className="icon-btn ask-btn" aria-label="Ask Kosh" title="Ask Kosh">
          <Sparkles size={17} />
        </Link>
        <Notifications />
        <ModeToggle />
        <ThemeMenu />
        <Link href="/data" className="icon-btn hide-mobile" aria-label="Data and settings" title="Data & settings">
          <Settings size={17} />
        </Link>
        <ProfileMenu />
      </div>
    </header>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const pathname = usePathname();
  usePrefsSync(!pathname.startsWith("/login"));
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
      <AnimeBackground />
      <AppSidebar collapsed={collapsed} onToggle={toggle} onNavigate={() => setMobileOpen(false)} />
      <div className="scrim" onClick={() => setMobileOpen(false)} />
      <div className="main">
        <DemoRibbon />
        <AppHeader onMenu={() => setMobileOpen(true)} />
        {MONTH_PAGES.has(pathname.replace(/\/$/, "") || "/") && (
          <div className="mobile-month">
            <HeaderMonth />
          </div>
        )}
        <main className="content">
          <NewLookBanner />
          <IosInstallHint />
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
