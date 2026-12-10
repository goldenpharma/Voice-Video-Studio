"""Phase 14 task 4: "Follow the action" centres (scene spec first, else what is drawn) and llm.shorts_pick with the
mock Claude (no key, no money): only the free scorer's on-pause windows can come back, ranked, titled under 60
characters, content-checked, with usage for the Claude meter."""

from typing import Any

import numpy as np
import pytest

from studio_worker.jobs import llm as llm_jobs
from studio_worker.jobs.shorts import shorts_pick
from studio_worker.llm.mock import mock_sender
from studio_worker.shorts import frame as fr
from studio_worker.shorts import moments as mm
from tests.shorts_fixtures import alignment


class Ctx:
    def __init__(self) -> None:
        self.messages: list[str] = []
        self.usage: dict[str, Any] = {}

    def progress(self, percent: float, message: str, force: bool = False, detail: Any = None) -> None:
        self.messages.append(message)

    def key(self, name: str) -> str:
        assert name == "anthropic_api_key"
        return "sk-ant-fake"

    def cancelled(self) -> bool:
        return False


BASE = {"model": "claude-sonnet-4-5", "prices": {"in_per_mtok": 3, "out_per_mtok": 15, "search_per_1000": 10}, "usd_inr_rate": 95}


@pytest.fixture(autouse=True)
def _mock(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    llm_jobs.SENDER = None
    yield
    llm_jobs.SENDER = None


def test_spec_centre_reads_item_positions_and_split_highlights():
    assert fr.spec_centre({"arrows": [{"text": "here", "x": 0.2, "y": 0.4}, {"text": "there", "x": 0.4, "y": 0.5}]}) == pytest.approx(0.3)
    assert fr.spec_centre({"a": {}, "b": {}, "hi": "b"}) == 0.73
    assert fr.spec_centre({"title": "No positions"}) is None


def test_frame_centre_finds_the_drawing_on_paper():
    f = np.full((270, 480, 3), 250, dtype=np.uint8)
    f[100:160, 330:420] = 20  # ink on the right
    assert fr.frame_centre(f) == pytest.approx(375 / 480, abs=0.01)
    assert fr.frame_centre(np.full((270, 480, 3), 250, dtype=np.uint8)) == 0.5


def test_action_keys_prefer_the_scene_spec(tmp_path):
    scenes = [{"t0": 0, "t1": 5, "spec": {"arrows": [{"text": "a", "x": 0.9}]}}, {"t0": 5, "t1": 9, "x": 0.1}, {"t0": 20, "t1": 30, "x": 0.5}]
    keys = fr.action_keys(tmp_path / "unused.mp4", scenes, 2.0, 12.0)
    assert keys == [(0.0, 0.9), (3.0, 0.1)]


def test_claude_picks_only_listed_windows_with_titles_and_usage():
    a = alignment()
    seen: list[dict] = []
    base = mock_sender()

    def spy(req):
        seen.append(req)
        return base(req)

    llm_jobs.SENDER = spy
    ctx = Ctx()
    out = shorts_pick(ctx, {**BASE, "source_id": "s1", "count": 3, **a})
    moments = out["moments"]
    assert 1 <= len(moments) <= 3
    free = mm.score_windows(a["sentences"], a["pauses"], a["duration"], a["scenes"])
    keys = {(c["t0"], c["t1"]) for c in free}
    for m in moments:
        assert (m["t0"], m["t1"]) in keys  # only the scorer's on-pause windows
        assert mm.on_pause(m["t0"], a["pauses"], a["duration"]) and mm.on_pause(m["t1"], a["pauses"], a["duration"])
        assert len(m["title"]) < 60 and m["picked_by"] == "claude" and m["reason"]
        assert m["content_labels"] == []
    for x in moments:
        for y in moments:
            if x is not y:
                assert x["t1"] <= y["t0"] or y["t1"] <= x["t0"]
    assert [m["rank"] for m in moments] == list(range(1, len(moments) + 1))
    # Claude's order wins (the mock puts the free scorer's second candidate first).
    assert (moments[0]["t0"], moments[0]["t1"]) == (free[1]["t0"], free[1]["t1"])
    # The request carries the timed sentences and the candidate list; usage is reported for the Claude meter.
    prompt = seen[0]["messages"][0]["content"]
    assert "Pick the best Shorts moments" in prompt and "- c1 · " in prompt and "Why did a phone" in prompt
    assert out["usage"]["cost_usd"] > 0 and ctx.usage == out["usage"]


def test_claude_title_with_a_content_rule_hit_is_reported():
    a = alignment()
    base = mock_sender()

    def bad(req):
        r = base(req)
        r["content"][0]["text"] = r["content"][0]["text"].replace("The meeting that sank a phone", "The casino phone nobody bought")
        return r

    llm_jobs.SENDER = bad
    out = shorts_pick(Ctx(), {**BASE, "count": 2, **a})
    assert any(m["content_labels"] for m in out["moments"])
