import re
from pathlib import Path

from studio_worker.common.errors import RETRYABLE


def test_retryable_codes_match_the_app():
    ts = (Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "job-errors.ts").read_text(encoding="utf-8")
    m = re.search(r"RETRYABLE_CODES = \[([^\]]*)\]", ts)
    assert m
    assert tuple(re.findall(r'"([a-z0-9_]+)"', m.group(1))) == RETRYABLE
