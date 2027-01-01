"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, CalendarClock, CalendarDays, Check, Clock3, ChevronsLeft, ChevronsRight, LayoutDashboard, LogOut, Menu, Moon, Palette, Sun, Plus, Search, Settings, SlidersHorizontal, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api, useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr } from "@/lib/format";
import { BRAND } from "@/lib/brand";
import { ALL_PAGES, HUBS, groupFor, hubFor, pageFor, tintOf } from "@/lib/nav";
import { MonthPicker, monthState, useGlobalMonth } from "@/lib/month";
import { Guard, UpdateNotice, useVersionMismatch } from "@/components/Guard";
import { THEME_PAIR, THEMES, usePrefs, usePrefsSync } from "@/lib/prefs";
import { KoshLogo } from "./brand/KoshLogo";
import { AnimeBackground } from "./anime/Anime";
import type { SafeToSpend } from "@/lib/money";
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
  const active = hubFor(pathname).key;
  const page = pageFor(pathname).href;
  // Re-measure on collapse too: the highlight's width changes with the sidebar.
  const [navRef, navBox] = useActiveIndicator<HTMLElement>(`${active}|${collapsed}`);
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
        {HUBS.map((h) => {
          const Icon = h.icon;
          const on = active === h.key;
          return (
            <div key={h.key} className={`nav-hub-box ${on ? "open" : ""}`}>
              <Link
                href={h.items[0].href}
                /* v29.20: don't download every page up front (slow on mobile data). */
                prefetch={false}
                className={`nav-link nav-hub ${on ? "active" : ""}`}
                aria-current={on ? "true" : undefined}
                title={collapsed ? h.label : undefined}
                onClick={onNavigate}
              >
                <Icon size={19} aria-hidden />
                <span className="nav-hub-text">
                  <b>{h.label}</b>
                  <small>{h.hint}</small>
                </span>
              </Link>
              {/* v29.29: the pages of the open section, in the colours of its tabs. */}
              {on && h.items.length > 1 && (
                <ul className="nav-sub">
                  {h.items.map((it, i) => {
                    const Sub = it.icon;
                    return (
                      <li key={it.href}>
                        <Link href={it.href} prefetch={false} className={page === it.href ? "on" : ""} aria-current={page === it.href ? "page" : undefined} style={{ "--tint": tintOf(i) } as CSSProperties} onClick={onNavigate}>
                          <i aria-hidden><Sub size={14} /></i><span>{it.tab}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
        {!collapsed && <Guard quiet><SideGlance onNavigate={onNavigate} /></Guard>}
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

/** v29.29: what is really free, and the next payment, on every page. */
function SideGlance({ onNavigate }: { onNavigate: () => void }) {
  const safe = useApi<SafeToSpend>("/api/money/safe-to-spend").data;
  const next = (useApi<Obligation[]>("/api/obligations/upcoming?days=45").data ?? []).find((o) => o.status !== "paid" && !o.autopay);
  if (!safe) return null;
  const wrong = safe.wrong_balances.length > 0;
  return (
    <div className="side-glance">
      <Link href={wrong ? "/accounts" : "/#safe"} prefetch={false} onClick={onNavigate}>
        <small>Free to spend</small>
        <b className={`num ${!wrong && safe.safe < 0 ? "low" : ""}`}>{wrong ? "Add bank balance" : inr(safe.safe)}</b>
        <small>{wrong ? `${safe.wrong_balances[0]} is not right in Kosh` : "after all card bills and dues"}</small>
      </Link>
      {next && (
        <Link href="/obligations" prefetch={false} onClick={onNavigate}>
          <small>{next.status === "overdue" ? "Late since" : "Next to pay,"} {fmtDate(next.due_date, true)}</small>
          <b className="num">{inr(next.amount)}</b>
          <small>{next.description}</small>
        </Link>
      )}
    </div>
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
  const other = THEME_PAIR[prefs.theme];
  if (!other) return null;
  const toLight = other.endsWith("-light");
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

/**
 * v29.28: the tabs of the open section, and under them what the figures refer
 * to. In My Month that is the one month picker of the app; in the other money
 * sections it says the figures are today's, so nobody expects a month to change them.
 */
function HubBar() {
  const pathname = usePathname();
  const hub = hubFor(pathname);
  const active = pageFor(pathname).href;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Phones: bring the open tab into view without moving the page.
    const row = ref.current;
    const on = row?.querySelector<HTMLElement>(".on");
    if (row && on) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.clientWidth) / 2;
  }, [active]);
  if (hub.items.length < 2) return null;
  return (
    <>
      <nav className="hub-tabs no-print" aria-label={`${hub.label} pages`} ref={ref}>
        {hub.items.map((it, i) => {
          const Icon = it.icon;
          return (
            <Link key={it.href} href={it.href} prefetch={false} className={active === it.href ? "on" : ""} aria-current={active === it.href ? "page" : undefined} style={{ "--tint": tintOf(i) } as CSSProperties}>
              <i aria-hidden><Icon size={15} /></i> {it.tab}
            </Link>
          );
        })}
      </nav>
      {hub.scope === "month" && <MonthBar />}
      {hub.scope === "today" && <TodayBar />}
    </>
  );
}

function MonthBar() {
  const [month, setMonth] = useGlobalMonth();
  const state = monthState(month);
  return (
    <div className={`scope-bar month-bar ${state}`}>
      <MonthPicker month={month} onChange={setMonth} />
      <p>
        {state === "future" ? (
          <><b>{fmtMonth(month, true)} has not started.</b> You see planned bills and anything already entered.</>
        ) : (
          <>Everything in My Month is for <b>{fmtMonth(month, true)}</b>{state === "current" ? " so far" : ""}.</>
        )}
      </p>
    </div>
  );
}

function TodayBar() {
  const [today, setToday] = useState("");
  useEffect(() => setToday(new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(new Date())), []);
  return (
    <div className="scope-bar today-bar no-print">
      <p><Clock3 size={14} aria-hidden /> Figures as of today{today && <>, <b>{today}</b></>}. For one month, open <Link href="/month">My Month</Link>.</p>
    </div>
  );
}

function BottomNav({ onMore, onAdd }: { onMore: () => void; onAdd: () => void }) {
  const pathname = usePathname();
  const hub = hubFor(pathname).key;
  const active = pageFor(pathname).href === "/obligations" ? "/obligations" : hub === "month" ? "/month" : hub === "home" ? "/" : "";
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
      {item("/month", "My Month", CalendarDays)}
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
        <h1>{page.tab}</h1>
        <p>{page.description}</p>
      </div>
      <div className="header-tools">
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
  // v29.28: the pages are pre-built files, so the month inside them is the month
  // of the build. Draw month bar and page only in the browser, where today is known.
  const mismatch = useVersionMismatch();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(true);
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
        {ready && <HubBar />}
        <main className="content">
          {pathname === "/" && <NewLookBanner />}
          <IosInstallHint />
          {/* Keyed by route so each page plays its entrance (see "motion" in globals.css). */}
          <div className="page-anim" key={pathname} data-page={pathname.replace(/\/$/, "") || "/"}>
            {ready && (mismatch ? <UpdateNotice kind={mismatch} /> : <Guard>{children}</Guard>)}
          </div>
        </main>
      </div>
      <BottomNav onMore={() => setMobileOpen(true)} onAdd={() => setAdding(true)} />
      {adding && <QuickAdd onClose={() => setAdding(false)} />}
      <Toaster />
    </div>
  );
}
