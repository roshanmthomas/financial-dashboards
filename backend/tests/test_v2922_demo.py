"""v29.22 showcase mode: isolated from real data, reset only in demo mode."""
import shutil
import sqlite3

import pytest

from app import demo
from app.database import DB_PATH


def test_health_reports_not_demo_and_reset_is_hidden(client):
    assert client.get("/api/health").json()["demo"] is False
    assert client.post("/api/demo/reset").status_code == 404


def test_demo_refuses_real_finance_db(monkeypatch):
    monkeypatch.setenv("KOSH_DEMO", "1")
    monkeypatch.setattr(demo, "DB_PATH", DB_PATH.with_name("finance.db"))
    with pytest.raises(RuntimeError):
        demo.check_safe()


def test_reset_restores_seed(client, monkeypatch, tmp_path):
    client.post("/api/accounts", json={"name": "Seed account", "kind": "savings", "current_balance": 100})
    seed = tmp_path / "seed.db"
    src = sqlite3.connect(str(DB_PATH))
    dst = sqlite3.connect(str(seed))
    src.backup(dst)
    src.close(); dst.close()
    client.post("/api/accounts", json={"name": "Added later", "kind": "savings", "current_balance": 5})
    assert len(client.get("/api/accounts").json()) == 2

    monkeypatch.setenv("KOSH_DEMO", "1")
    monkeypatch.setenv("KOSH_DEMO_SEED", str(seed))
    assert client.get("/api/health").json()["demo"] is True
    assert client.post("/api/demo/reset").json() == {"ok": True}
    names = [a["name"] for a in client.get("/api/accounts").json()]
    assert names == ["Seed account"]


def test_reset_without_seed_is_refused(client, monkeypatch, tmp_path):
    monkeypatch.setenv("KOSH_DEMO", "1")
    monkeypatch.setenv("KOSH_DEMO_SEED", str(tmp_path / "missing.db"))
    assert client.post("/api/demo/reset").status_code == 409
