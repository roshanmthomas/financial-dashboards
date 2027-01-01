import os
import tempfile
from pathlib import Path

import pytest

_TMP = Path(tempfile.mkdtemp(prefix="myfinance-test-"))
os.environ["MYFINANCE_DB"] = str(_TMP / "test.db")
os.environ["MYFINANCE_BACKUP_DIR"] = str(_TMP / "backups")
os.environ["MYFINANCE_DISABLE_AUTO_BACKUP"] = "1"
os.environ["KOSH_MAIL_SYNC"] = "off"
os.environ["KOSH_PUSH"] = "off"
os.environ["KOSH_AUTOPAY"] = "off"
os.environ["KOSH_PUSH_KEYS"] = str(_TMP / "push-keys.json")
os.environ.pop("MYFINANCE_PASSWORD", None)

from fastapi.testclient import TestClient  # noqa: E402

from app import models as m  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture()
def client():
    # Each test starts from empty financial tables (categories are kept).
    with SessionLocal() as db:
        db.query(m.InboxItem).delete()
        for model in reversed(m.EXPORT_ORDER):
            if model is not m.Category:
                db.query(model).delete()
        db.query(m.ImportHistory).delete()
        db.query(m.PushSubscription).delete()
        db.query(m.Setting).filter(m.Setting.key.in_(["push_state", "push_alerts"])).delete()
        db.commit()
    return TestClient(app)
