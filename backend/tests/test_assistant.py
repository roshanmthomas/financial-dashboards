"""Ask Kosh: tools return Kosh's own figures; the Ollama loop is tested against a
stub server that speaks Ollama's /api/chat tool-calling format."""
import json
import threading
from datetime import date
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app import assistant
from app.database import SessionLocal


class _Stub(BaseHTTPRequestHandler):
    script: list = []
    seen: list = []

    def log_message(self, *a):
        pass

    def _send(self, obj):
        body = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._send({"models": [{"name": "qwen3:8b"}]})

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        _Stub.seen.append(payload)
        item = _Stub.script.pop(0)
        if "error" in item:
            body = json.dumps(item).encode()
            self.send_response(400)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self._send({"message": item})


@pytest.fixture()
def ollama(monkeypatch):
    srv = HTTPServer(("127.0.0.1", 0), _Stub)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setenv("KOSH_OLLAMA_URL", f"http://127.0.0.1:{srv.server_address[1]}")
    _Stub.seen = []
    yield _Stub
    srv.shutdown()


def _seed(client):
    acc = client.post("/api/accounts", json={"name": "Bank", "kind": "savings", "current_balance": 50000}).json()
    client.post("/api/transactions", json={"txn_date": date.today().isoformat(), "description": "Big Basket",
                                           "amount": 2500, "txn_type": "expense", "category": "Groceries",
                                           "account_id": acc["id"]})


def test_every_tool_runs_on_empty_and_seeded_data(client):
    today = date.today()
    for seeded in (False, True):
        if seeded:
            _seed(client)
        with SessionLocal() as db:
            for t in assistant.TOOLS:
                args = {"amount": 1000} if t["name"] == "check_affordability" else {}
                if t["name"] == "calculate":
                    args = {"expression": "1+1"}
                out = assistant.run_tool(db, t["name"], args, today)
                assert "error" not in out, (t["name"], out)
                json.dumps(out)


def test_spending_tool_uses_recorded_figures(client):
    _seed(client)
    with SessionLocal() as db:
        out = assistant.run_tool(db, "get_spending", {}, date.today())
    assert out["total_spent"] == "₹2,500"
    assert out["by_category"][0]["category"] == "Groceries"


def test_formatting_maths_and_months():
    assert assistant.inr(12345678.4) == "₹1,23,45,678"
    assert assistant.inr(-950) == "-₹950"
    assert assistant.calculate("(₹1,87,450 - 45000) / 2") == 71225
    with pytest.raises(ValueError):
        assistant.calculate("__import__('os').system('x')")
    dec = date(2026, 12, 8)
    assert assistant._resolve_month("January", dec) == "2027-01"
    assert assistant._resolve_month("next month", dec) == "2027-01"
    assert assistant._resolve_month("last month", dec) == "2026-11"
    assert assistant._resolve_month("2026-10", dec) == "2026-10"
    assert assistant._num("1.5 lakh") == 150000
    assert assistant._num("₹45,000") == 45000


def test_affordability_now_and_future(client):
    _seed(client)
    client.put("/api/settings/salary", json={"usual_amount": 100000, "salary_day": 1})
    with SessionLocal() as db:
        now = assistant.run_tool(db, "check_affordability", {"amount": 60000}, date.today())
        later = assistant.run_tool(db, "check_affordability", {"amount": 20000, "month": "next month"}, date.today())
    assert now["safe_to_spend_now"] == "₹47,500"  # balance after the grocery spend
    assert now["verdict"].startswith("does not fit")
    assert later["expected_income"] == "₹1,00,000"
    assert later["verdict"].startswith("fits")
    client.put("/api/settings/salary", json={})


def test_ollama_tool_loop(client, ollama):
    _seed(client)
    ollama.script = [
        {"role": "assistant", "content": "", "tool_calls": [
            {"function": {"name": "get_spending", "arguments": {"month": "this month"}}}]},
        {"role": "assistant", "content": "<think>x</think>You spent ₹2,500 this month, all on groceries."},
    ]
    with SessionLocal() as db:
        events = list(assistant.ask(db, "How much did I spend this month?",
                                    [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "Hello"}]))
    kinds = [e["type"] for e in events]
    assert kinds == ["tool", "answer", "done"]
    assert events[0]["label"] == "Expenses"
    assert events[1]["text"] == "You spent ₹2,500 this month, all on groceries."
    first, second = ollama.seen
    assert first["model"] == "qwen3:8b" and first["stream"] is False and first["tools"]
    assert [m["role"] for m in first["messages"]] == ["system", "user", "assistant", "user"]
    tool_msg = second["messages"][-1]
    assert tool_msg["role"] == "tool" and tool_msg["tool_name"] == "get_spending"
    assert "₹2,500" in tool_msg["content"]


def test_ollama_not_running(client, monkeypatch):
    monkeypatch.setenv("KOSH_OLLAMA_URL", "http://127.0.0.1:9")
    st = client.get("/api/assistant/status").json()
    assert st["ready"] is False and st["private"] is True and "Ollama" in st["message"]
    res = client.post("/api/assistant/ask", json={"question": "hi"})
    lines = [json.loads(x) for x in res.text.splitlines()]
    assert lines[0]["type"] == "error" and "Ollama" in lines[0]["text"]
    assert lines[-1]["type"] == "done"


def test_stream_endpoint_and_status(client, ollama):
    ollama.script = [{"role": "assistant", "content": "Hello! Ask me about your money."}]
    st = client.get("/api/assistant/status").json()
    assert st["ready"] is True and st["provider"] == "ollama"
    res = client.post("/api/assistant/ask", json={"question": "hello", "history": []})
    assert res.headers["content-type"].startswith("application/x-ndjson")
    lines = [json.loads(x) for x in res.text.splitlines()]
    assert lines[0] == {"type": "answer", "text": "Hello! Ask me about your money."}


def test_settings_validation(client):
    assert client.put("/api/settings/assistant", json={"provider": "gpt"}).status_code in (400, 422)
    assert client.put("/api/settings/assistant", json={"ollama_model": "a b; rm"}).status_code in (400, 422)
    assert client.put("/api/settings/assistant", json={"provider": "off"}).status_code == 200
    assert client.get("/api/assistant/status").json()["provider"] == "off"
    lines = [json.loads(x) for x in client.post("/api/assistant/ask", json={"question": "hi"}).text.splitlines()]
    assert lines[0]["type"] == "error"
    client.put("/api/settings/assistant", json={"provider": "ollama", "ollama_model": "llama3.1:8b"})
    assert client.get("/api/settings/assistant").json()["ollama_model"] == "llama3.1:8b"
    client.put("/api/settings/assistant", json={})


def test_model_without_thinking_is_retried_without_think(client, ollama):
    ollama.script = [{"error": '"llama3.1:8b" does not support thinking'},
                     {"role": "assistant", "content": "Hi"}]
    with SessionLocal() as db:
        events = list(assistant.ask(db, "hello"))
    assert events[0] == {"type": "answer", "text": "Hi"}
    assert "think" in ollama.seen[0] and "think" not in ollama.seen[1]


def test_model_without_tools_gets_a_clear_message(client, ollama):
    ollama.script = [{"error": "registry.ollama.ai/library/gemma:2b does not support tools"}]
    with SessionLocal() as db:
        events = list(assistant.ask(db, "hello"))
    assert events[0]["type"] == "error" and "can't use tools" in events[0]["text"]
