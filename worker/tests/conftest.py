import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


@pytest.fixture(scope="session")
def vectors() -> dict:
    return json.loads((ROOT.parent / "shared" / "protocol-vectors.json").read_text(encoding="utf-8"))
