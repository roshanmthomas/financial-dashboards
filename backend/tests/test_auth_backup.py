"""Password protection and automatic backups."""
import os

from app import auth, data_io


def test_auth_disabled_by_default(client):
    assert client.get("/api/accounts").status_code == 200
    assert client.get("/api/auth/status").json()["auth_enabled"] is False


def test_auth_blocks_api_until_login(client, monkeypatch):
    monkeypatch.setenv("MYFINANCE_PASSWORD", "correct horse")
    assert client.get("/api/accounts").status_code == 401
    assert client.get("/api/health").status_code == 200
    assert client.post("/api/auth/login", json={"password": "wrong"}).status_code == 401
    r = client.post("/api/auth/login", json={"password": "correct horse"})
    assert r.status_code == 200 and auth.COOKIE in r.cookies
    assert client.get("/api/accounts").status_code == 200
    client.post("/api/auth/logout")
    client.cookies.clear()
    assert client.get("/api/accounts").status_code == 401


def test_tampered_token_rejected(monkeypatch):
    monkeypatch.setenv("MYFINANCE_PASSWORD", "pw")
    t = auth.make_token()
    assert auth.valid_token(t)
    assert not auth.valid_token(t[:-2] + "xx")
    assert not auth.valid_token(auth.make_token(now=0))  # expired


def test_login_rate_limited(client, monkeypatch):
    monkeypatch.setenv("MYFINANCE_PASSWORD", "pw2")
    auth._failures.clear()
    codes = [client.post("/api/auth/login", json={"password": "x"}).status_code for _ in range(9)]
    assert codes[-1] == 429
    auth._failures.clear()


def test_auto_backup_once_per_interval_and_pruned(client):
    for f in data_io.backup_dir().glob("finance-*-auto.db"):
        f.unlink()
    assert data_io.maybe_auto_backup(hours=24) is not None
    assert data_io.maybe_auto_backup(hours=24) is None  # recent one exists
    for _ in range(3):
        data_io.maybe_auto_backup(hours=0, keep=2)
    assert len(list(data_io.backup_dir().glob("finance-*-auto.db"))) == 2
