"""Backup, restore and import safety."""
from datetime import date


def test_export_import_roundtrip_merge_is_additive(client):
    client.post("/api/accounts", json={"name": "Bank", "kind": "savings", "current_balance": 1234.5})
    exported = client.get("/api/data/export").json()
    assert exported["app"] == "MyFinance" and exported["tables"]["accounts"][0]["current_balance"] == 1234.5
    dry = client.post("/api/data/import?mode=merge&dry_run=true", json=exported).json()
    assert dry["plan"]["accounts"] == {"in_file": 1, "new": 0, "existing_skipped": 1}
    exported["tables"]["accounts"].append({**exported["tables"]["accounts"][0], "id": 999, "name": "Imported"})
    res = client.post("/api/data/import?mode=merge&dry_run=false", json=exported).json()
    assert res["applied"] and res["safety_backup"]
    names = sorted(a["name"] for a in client.get("/api/accounts").json())
    assert names == ["Bank", "Imported"]
    bank = next(a for a in client.get("/api/accounts").json() if a["name"] == "Bank")
    assert bank["current_balance"] == 1234.5


def test_invalid_import_is_rejected_without_changes(client):
    assert client.post("/api/data/import?mode=merge&dry_run=false", json={"foo": 1}).status_code == 400
    bad = {"app": "MyFinance", "schema_version": 29, "tables": {"accounts": [{"id": 1, "kind": "savings"}]}}
    res = client.post("/api/data/import?mode=merge&dry_run=false", json=bad).json()
    assert res["ok"] is False and client.get("/api/accounts").json() == []


def test_replace_requires_confirmation(client):
    client.post("/api/accounts", json={"name": "Keep", "kind": "savings"})
    payload = {"app": "MyFinance", "schema_version": 29, "tables": {"accounts": []}}
    assert client.post("/api/data/import?mode=replace&dry_run=false", json=payload).status_code == 400
    assert len(client.get("/api/accounts").json()) == 1


def test_backup_and_restore(client):
    client.post("/api/accounts", json={"name": "Original", "kind": "savings", "current_balance": 10})
    name = client.post("/api/data/backups").json()["name"]
    client.post("/api/accounts", json={"name": "Later", "kind": "savings"})
    assert client.post("/api/data/restore", json={"name": name, "confirm": "nope"}).status_code == 400
    assert client.post("/api/data/restore", json={"name": "../etc/passwd", "confirm": "RESTORE"}).status_code == 400
    res = client.post("/api/data/restore", json={"name": name, "confirm": "RESTORE"}).json()
    assert res["safety_backup"].startswith("finance-")
    assert [a["name"] for a in client.get("/api/accounts").json()] == ["Original"]
