import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


@pytest.fixture(scope="session")
def vectors() -> dict:
    return json.loads((ROOT.parent / "shared" / "protocol-vectors.json").read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def _stub_dns(monkeypatch):
    """No live DNS in tests: every name resolves to one public address unless a test says otherwise."""
    from studio_worker.assets import fetch as fetch_mod

    monkeypatch.setattr(fetch_mod, "RESOLVER", lambda host, port: ["93.184.216.34"])
