"use client";
import { useAnime, figureUrl } from "@/components/anime/Anime";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Cloud, Laptop, Lock, RotateCcw, Settings2, Sparkles } from "lucide-react";
import { Alert, PageHeader, Segmented } from "@/components/ui";
import { API_URL, api, invalidate, useApi } from "@/lib/api";
import { toast } from "@/components/Toast";
import { MonthPicker, useGlobalMonth } from "@/lib/month";
import { fmtMonth, monthKey } from "@/lib/format";

type Status = {
  provider: "ollama" | "claude" | "off";
  ollama_model: string;
  claude_model: string;
  private: boolean;
  ready: boolean;
  message: string;
  installed_models: string[];
};
type Step = { name: string; label: string; args?: Record<string, unknown> };
type Msg = { role: "user" | "assistant"; content: string; steps?: Step[]; error?: boolean; seconds?: number };

const STORE = "kosh-ask-chat";
const SUGGESTIONS = [
  "How much have I spent this month?",
  "Can I afford ₹40,000 in January?",
  "What's due before my next salary?",
  "Where did most of my money go last month?",
  "Who owes me money?",
  "How are my investments doing?",
];
// Where each tool's figures live, so the answer can point to the full page.
const PAGE: Record<string, string> = {
  get_snapshot: "/",
  get_spending: "/expenses",
  find_transactions: "/transactions",
  get_upcoming_payments: "/obligations",
  get_month_plan: "/expenses",
  get_goals_plan: "/plan",
  check_affordability: "/expenses",
  get_credit_cards: "/credit-cards",
  get_loans: "/loans",
  get_people_balances: "/people",
  get_investments: "/investments",
  get_monthly_history: "/?tab=trends",
  get_money_leaks: "/leaks",
};

/** Bold (**x**) and simple "- " / "1. " lists; everything else as plain text. */
function RichText({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : <Fragment key={i}>{part}</Fragment>,
    );
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (item) {
      list.push(item[1]);
      continue;
    }
    flush();
    if (line) blocks.push(<p key={blocks.length}>{inline(line.replace(/^#+\s*/, ""))}</p>);
  }
  flush();
  return <>{blocks}</>;
}

function uniqueSteps(steps: Step[] = []) {
  const seen = new Set<string>();
  return steps.filter((s) => s.name !== "calculate" && !seen.has(s.name) && seen.add(s.name));
}

export default function AskPage() {
  const { data: status, error: statusError } = useApi<Status>("/api/assistant/status");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // v29.25: questions without a month are about the month picked in the header
  const [month, setMonth] = useGlobalMonth();
  const focus = month !== monthKey() ? month : null;
  const [live, setLive] = useState<Step[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(STORE);
      if (saved) setMsgs(JSON.parse(saved));
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(STORE, JSON.stringify(msgs.slice(-40)));
    } catch {
      /* ignore */
    }
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs, live]);

  async function send(q: string) {
    const question = q.trim();
    if (!question || busy) return;
    const history = msgs.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { role: "user", content: question }]);
    setText("");
    setBusy(true);
    setLive([]);
    const steps: Step[] = [];
    let answer: Msg | null = null;
    try {
      const res = await fetch(`${API_URL}/api/assistant/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history, ...(focus ? { month: focus } : {}) }),
        credentials: "include",
        cache: "no-store",
      });
      if (res.status === 401) {
        window.location.href = `/login/?next=${encodeURIComponent("/ask")}`;
        return;
      }
      if (!res.ok || !res.body) throw new Error(`Kosh answered ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "tool") {
            steps.push(ev);
            setLive([...steps]);
          } else if (ev.type === "answer") {
            answer = { role: "assistant", content: ev.text, steps: [...steps] };
          } else if (ev.type === "error") {
            answer = { role: "assistant", content: ev.text, error: true };
          } else if (ev.type === "done" && answer) {
            answer.seconds = ev.seconds;
          }
        }
      }
    } catch (e) {
      answer = { role: "assistant", content: `Couldn't reach Kosh: ${(e as Error).message}`, error: true };
    } finally {
      setMsgs((m) => [...m, answer ?? { role: "assistant", content: "No answer came back. Try again.", error: true }]);
      setBusy(false);
      setLive([]);
      inputRef.current?.focus();
    }
  }

  const ready = status?.ready;
  return (
    <>
      <PageHeader
        title="Ask Kosh"
        description="Ask about your money in plain words. Answers come only from the figures Kosh already has."
        actions={
          <div className="flex wrap">
            <MonthPicker month={month} onChange={setMonth} futureMonths={0} />
            {msgs.length > 0 && (
              <button className="btn sm" onClick={() => setMsgs([])} disabled={busy}>
                <RotateCcw size={14} /> New chat
              </button>
            )}
            <button className={`btn sm ${showSettings ? "teal" : ""}`} onClick={() => setShowSettings((s) => !s)}>
              <Settings2 size={14} /> Assistant settings
            </button>
          </div>
        }
      />

      {focus && (
        <Alert tone="info">
          Questions that don&apos;t name a month are answered for <b>{fmtMonth(focus, true)}</b>, the month picked at the top of this page.{" "}
          <button className="link-btn" onClick={() => setMonth(monthKey())}>Use this month</button>
        </Alert>
      )}
      {statusError && <Alert tone="error">{statusError}</Alert>}
      {status && (
        <div className={`ask-status ${status.private ? "private" : status.provider === "claude" ? "online" : ""} ${ready ? "" : "not-ready"}`}>
          {status.provider === "claude" ? <Cloud size={15} /> : status.private ? <Lock size={15} /> : <Sparkles size={15} />}
          <span>{status.message}</span>
        </div>
      )}
      {showSettings && status && <AssistantSettings status={status} onSaved={() => setShowSettings(false)} />}

      <div className="ask-chat card">
        <div className="ask-scroll">
          {msgs.length === 0 && !busy ? (
            <div className="ask-empty">
              <AnimeCompanion />
              <div className="ask-orb"><Sparkles size={22} /></div>
              <h3>What would you like to know?</h3>
              <p>
                Kosh looks up your own figures (expenses, commitments, cards, loans, investments, people) and explains them.
                It never makes up numbers and can&apos;t change your data.
              </p>
              <div className="ask-suggest">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="ask-chip" onClick={() => send(s)} disabled={!ready}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            msgs.map((m, i) => (
              <div key={i} className={`ask-msg ${m.role} ${m.error ? "error" : ""}`}>
                <div className="ask-bubble">
                  {m.role === "assistant" ? <RichText text={m.content} /> : m.content}
                </div>
                {m.role === "assistant" && !m.error && (uniqueSteps(m.steps).length > 0 || m.seconds) && (
                  <div className="ask-meta">
                    {uniqueSteps(m.steps).length > 0 && <span>Looked at</span>}
                    {uniqueSteps(m.steps).map((s) =>
                      PAGE[s.name] ? (
                        <Link key={s.name} href={PAGE[s.name]} className="ask-source">
                          {s.label}
                        </Link>
                      ) : (
                        <span key={s.name} className="ask-source">{s.label}</span>
                      ),
                    )}
                    {m.seconds ? <span className="ask-time">{m.seconds}s</span> : null}
                  </div>
                )}
              </div>
            ))
          )}
          {busy && (
            <div className="ask-msg assistant">
              <div className="ask-bubble ask-thinking">
                <span className="ask-dots" aria-hidden><i /><i /><i /></span>
                <span>{live.length ? `Checking ${live[live.length - 1].label}…` : "Thinking…"}</span>
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>
        <form
          className="ask-input"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            ref={inputRef}
            className="textarea"
            rows={1}
            value={text}
            placeholder={ready ? "Ask about your money…" : "Set up the assistant to start asking"}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
            maxLength={2000}
            disabled={busy}
          />
          <button className="btn primary ask-send" type="submit" disabled={busy || !text.trim()} aria-label="Send">
            <ArrowUp size={18} />
          </button>
        </form>
      </div>
      <p className="ask-foot">
        {status?.private
          ? "Runs on this laptop: your questions and figures never leave it. Chats are kept only in this browser tab."
          : status?.provider === "claude"
            ? "Online mode: your question and the figures looked up are sent to Anthropic to write the answer."
            : null}{" "}
        Answers can be wrong; check the linked page before acting on them.
      </p>
    </>
  );
}

function AssistantSettings({ status, onSaved }: { status: Status; onSaved: () => void }) {
  const [provider, setProvider] = useState(status.provider);
  const [ollamaModel, setOllamaModel] = useState(status.ollama_model);
  const [claudeModel, setClaudeModel] = useState(status.claude_model);
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      await api("/api/settings/assistant", {
        method: "PUT",
        json: { provider, ollama_model: ollamaModel.trim(), claude_model: claudeModel.trim() },
      });
      invalidate();
      toast("Assistant settings saved");
      onSaved();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="card card-pad ask-settings">
      <Segmented
        options={[
          { value: "ollama", label: "On this laptop (private)" },
          { value: "claude", label: "Claude (online)" },
          { value: "off", label: "Off" },
        ]}
        value={provider}
        onChange={(v) => setProvider(v as Status["provider"])}
      />
      {provider === "ollama" && (
        <div className="field">
          <label><Laptop size={13} /> Local model (Ollama)</label>
          <input className="input" value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)} list="ask-models" />
          <datalist id="ask-models">
            {status.installed_models.map((m) => <option key={m} value={m} />)}
          </datalist>
          <span className="hint">
            Recommended for an 8 GB graphics card: <b>qwen3:8b</b>. Lighter: <b>qwen3:4b</b>.
            {status.installed_models.length ? ` Downloaded: ${status.installed_models.join(", ")}.` : ""}
          </span>
        </div>
      )}
      {provider === "claude" && (
        <div className="field">
          <label><Cloud size={13} /> Claude model</label>
          <input className="input" value={claudeModel} onChange={(e) => setClaudeModel(e.target.value)} />
          <span className="hint">
            Needs ANTHROPIC_API_KEY in kosh.env and a paid Anthropic API account. Your question and the figures the
            assistant looks up are sent to Anthropic. See docs/AI_ASSISTANT.md.
          </span>
        </div>
      )}
      <div className="flex">
        <button className="btn primary sm" onClick={save} disabled={saving}>
          Save
        </button>
      </div>
    </div>
  );
}

/** Optional anime companion beside the empty chat (decorative; Anime theme only). */
function AnimeCompanion() {
  const { on, universe, prefs } = useAnime();
  if (!on || !prefs.characters) return null;
  return <img className="ask-companion" src={figureUrl(universe)} alt="" aria-hidden loading="lazy" />;
}
