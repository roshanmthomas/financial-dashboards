"""The screens compare their version with the program's, so both must be raised together."""
import json
from pathlib import Path

from app.main import APP_VERSION


def test_screens_and_program_have_the_same_version(client):
    pkg = json.loads((Path(__file__).resolve().parents[2] / "frontend" / "package.json").read_text())
    assert pkg["version"] == APP_VERSION == client.get("/api/health").json()["version"]
