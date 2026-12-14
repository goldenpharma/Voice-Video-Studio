"""Phase 7 scene planning jobs (llm.scene_plan, llm.scene_redo) with the mock and scripted answers (no live calls)."""

import json
from typing import Any

import httpx
import pytest

from studio_worker.common.errors import JobError
from studio_worker.common.protocol import derive_keys, seal
from studio_worker.common.runner import run_job
from studio_worker.jobs import scenes as scene_jobs
from studio_worker.llm.mock import mock_sender
from studio_worker.scenes.content import product_terms
from studio_worker.scenes.validate import validate_plan
from tests.fake_app import FakeApp
from tests.test_llm_jobs import BASE, CHANNEL, FAKE_KEY, SECRET, Ctx

JOB = "11111111-2222-4333-8444-888888888888"


def make_chapters(n: int = 3, per: int = 3, length: float = 4.0) -> tuple[list[dict[str, Any]], list[list[float]], float]:
    chapters, pauses = [], []
    t = 0.0
    i = 0
    for c in range(n):
        start = t
        sents = []
        for _ in range(per):
            sents.append({"i": i, "text": f"The phone number {i} sold badly in its first year.", "t0": round(t, 3), "t1": round(t + length, 3)})
            pauses.append([round(t + length - 0.3, 3), round(t + length + 0.12, 3)])
            t += length
            i += 1
        chapters.append({"no": c + 1, "title": f"Chapter {c + 1}", "t0": round(start, 3), "t1": round(t, 3), "sentences": sents})
    return chapters, pauses, round(t, 3)


def plan_input(look: str = "doodle", **extra: Any) -> dict[str, Any]:
    chapters, pauses, duration = make_chapters()
    return {**BASE, "look": look, "character_style": "stick", "music_on": False, "notes": "", "ai_clip_cap": 1, "chapters": chapters, "pauses": pauses, "duration": duration, **extra}


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    monkeypatch.delenv("LLM_MOCK", raising=False)
    scene_jobs.SENDER = None
    yield
    scene_jobs.SENDER = None


def spy(calls: list[dict[str, Any]]):
    base = mock_sender()
    return lambda req: (calls.append(req), base(req))[1]


def scripted(*answers: Any):
    """Answers in order (dicts become JSON text); the last repeats."""
    queue = list(answers)
    calls: list[dict[str, Any]] = []

    def send(req: dict[str, Any]) -> dict[str, Any]:
        calls.append(req)
        a = queue.pop(0) if len(queue) > 1 else queue[0]
        text = a if isinstance(a, str) else json.dumps(a)
        return {"content": [{"type": "text", "text": text}], "stop_reason": "end_turn", "usage": {"input_tokens": 1000, "output_tokens": 200}}

    return send, calls


@pytest.mark.parametrize("look", ["doodle", "cards", "maps", "painted"])
def test_mock_plan_for_each_look_is_valid_covers_the_voiceover_and_counts_chapters(look, monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    calls: list[dict[str, Any]] = []
    scene_jobs.SENDER = spy(calls)
    data = plan_input(look)
    ctx = Ctx()
    out = scene_jobs.scene_plan(ctx, data)
    assert len(calls) == 3  # one call per chapter, in order
    assert ["Planning scenes — chapter 1 of 3", "Planning scenes — chapter 2 of 3", "Planning scenes — chapter 3 of 3"] == [m for m in ctx.messages if m.startswith("Planning scenes")]
    rows = [{**s, "idx": k + 1} for k, s in enumerate(out["scenes"])]
    vctx = {"look": look, "duration": data["duration"], "pauses": data["pauses"], "ai_clip_cap": 1, "products": product_terms(CHANNEL["brand_terms"], ""), "script": "", "brand_terms": []}
    codes = {i["code"] for i in validate_plan(rows, vctx) if i["level"] == "red"}
    assert codes == set(), codes
    assert out["attention"] == 0
    assert rows[0]["t0"] == 0 and rows[-1]["t1"] == data["duration"]
    assert out["usage"]["cost_usd"] > 0
    if look == "doodle":
        assert any("photo" in s["needs"] for s in rows)
        assert sum(1 for s in rows if s["spec"].get("sfx")) <= -(-len(rows) // 3)
    if look == "painted":
        assert any(s["kind"] == "ai_picture" and s["prompt"] and "ai" in s["needs"] for s in rows)


def test_prompt_carries_the_rules_and_no_people_guard(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    calls: list[dict[str, Any]] = []
    scene_jobs.SENDER = spy(calls)
    scene_jobs.scene_plan(Ctx(), plan_input("doodle", notes="Use real photos for every phone", music_on=True))
    p = calls[0]["messages"][0]["content"]
    for rule in [
        "never leave one still picture on screen longer than 12 seconds",
        "Real products (phones, devices, screens, towers, buildings, brands) are always real photos",
        "never a named real person",
        'Never write "AI illustration"',
        "At most 1 \"ai_clip\" scene(s) in this chapter",
        "Sound effects (click, pop, whoosh, tick, ding, thud, swipe, type) on at most one scene in three",
        "Background music: on",
        "Use real photos for every phone",
        "stick figures with name tags",
        "People, faces and animals are allowed",
        "iDEN, Cingular",
    ]:
        assert rule in p, rule
    for banned in ("no faces", "no people", "no animals", "avoid faces", "stick figures only"):
        assert banned not in p.lower() and banned not in calls[0]["system"].lower()
    assert "Never include gambling" in calls[0]["system"]


def test_invalid_scenes_get_one_repair_call_then_become_a_text_card_needing_attention():
    bad = {"scenes": [{"start": 0, "sentence_from": 0, "sentence_to": 0, "kind": "doodle", "description": "x", "spec": {"layout": "single", "items": [{"type": "sprite", "name": "spaceship"}]}}]}
    send, calls = scripted(bad)
    scene_jobs.SENDER = send
    data = plan_input()
    data["chapters"] = data["chapters"][:1]
    out = scene_jobs.scene_plan(Ctx(), data)
    assert len(calls) == 2
    assert "These scenes do not fit" in calls[1]["messages"][0]["content"] and "spaceship" in calls[1]["messages"][0]["content"] or "sprites" in calls[1]["messages"][0]["content"]
    s = out["scenes"][0]
    assert s["kind"] == "text_card" and s["needs"] == ["attention"] and s["description"].startswith("Needs attention")
    assert s["spec"]["text"][0]["text"] == "The phone number 0 sold badly in its"
    assert out["attention"] == 1


def test_a_repaired_answer_is_used():
    bad = {"scenes": [{"start": 0, "sentence_from": 0, "sentence_to": 0, "kind": "doodle", "description": "x", "spec": {"layout": "nope", "items": []}}]}
    good = {"scenes": [{"start": 0, "sentence_from": 0, "sentence_to": 2, "kind": "text_card", "description": "Big text", "spec": {"text": [{"text": "sold badly"}]}}, {"start": 7.9, "sentence_from": 2, "sentence_to": 2, "kind": "photo_full", "description": "Photo", "spec": {"photo_query": "phone store"}}]}
    send, calls = scripted(bad, good)
    scene_jobs.SENDER = send
    data = plan_input()
    data["chapters"] = data["chapters"][:1]
    out = scene_jobs.scene_plan(Ctx(), data)
    assert len(calls) == 2
    assert [(s["kind"], s["t0"], s["t1"]) for s in out["scenes"]] == [("text_card", 0.0, 8.0), ("photo_full", 8.0, 12.0)]
    assert out["scenes"][1]["needs"] == ["photo"]


def test_starts_snap_to_pauses_and_long_stills_are_split_at_a_pause():
    # One 20-second scene with pauses every 4 seconds: split so no still is longer than 12 s.
    send, _ = scripted({"scenes": [{"start": 0.0, "sentence_from": 0, "sentence_to": 4, "kind": "text_card", "description": "Big text", "spec": {"text": [{"text": "sold"}]}}, {"start": 99, "sentence_from": 0, "sentence_to": 0, "kind": "text_card", "description": "off any cut", "spec": {"text": [{"text": "x"}]}}]})
    scene_jobs.SENDER = send
    chapters, pauses, duration = make_chapters(1, 5)
    out = scene_jobs.scene_plan(Ctx(), {**plan_input(), "chapters": chapters, "pauses": pauses, "duration": duration})
    lengths = [round(s["t1"] - s["t0"], 2) for s in out["scenes"]]
    assert sum(lengths) == pytest.approx(20.0) and max(lengths) <= 12
    assert all(any(abs(s["t0"] - (b - 0.12)) < 1e-6 for a, b in pauses) for s in out["scenes"][1:])


def test_sound_effects_are_kept_to_one_scene_in_three():
    scenes = [{"start": 4.0 * k - (0.12 if k else 0), "sentence_from": k, "sentence_to": k, "kind": "text_card", "description": "t", "spec": {"text": [{"text": "sold"}], "sfx": [{"name": "pop", "at": 0}]}} for k in range(9)]
    send, _ = scripted({"scenes": scenes[:3]}, {"scenes": scenes[3:6]}, {"scenes": scenes[6:9]})
    scene_jobs.SENDER = send
    out = scene_jobs.scene_plan(Ctx(), plan_input())
    assert len(out["scenes"]) == 9
    assert sum(1 for s in out["scenes"] if s["spec"].get("sfx")) == 3


def test_needs_timed_sentences():
    with pytest.raises(JobError) as e:
        scene_jobs.scene_plan(Ctx(), {**plan_input(), "chapters": []})
    assert e.value.code == "bad_input"


def test_redo_one_scene_with_a_hint(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    calls: list[dict[str, Any]] = []
    scene_jobs.SENDER = spy(calls)
    out = scene_jobs.scene_redo(Ctx(), {**BASE, "look": "doodle", "scene": {"idx": 4, "t0": 12.0, "t1": 16.0, "kind": "doodle", "spec": {}, "description": "x"}, "words": "It sold badly.", "hint": "Show a sad shop owner and his cat"})
    assert out["kind"] == "text_card" and out["needs"] == [] and out["usage"]["cost_usd"] > 0
    assert "Show a sad shop owner and his cat" in calls[0]["messages"][0]["content"]


def test_scene_plan_runs_end_to_end_and_reports_claude_cost(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    app = FakeApp(SECRET)
    http = httpx.Client(transport=httpx.MockTransport(app.handler))
    req = {
        "job_id": JOB,
        "type": "llm.scene_plan",
        "compute": "cpu",
        "input": plan_input("maps"),
        "sealed_keys": seal(derive_keys(SECRET).seal, JOB, {"anthropic_api_key": FAKE_KEY}),
        "callback_base": "http://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=http, min_interval=0)
    assert body is not None and body["status"] == "done"
    assert len(body["result"]["scenes"]) == 9 and body["usage"]["cost_inr"] > 0
    assert FAKE_KEY not in json.dumps(app.calls)


# ---------------------------------------------------------------- fix 23: answers cut off at the token limit


def cut_then(base_calls: int):
    """The first `base_calls` answers stop at the token limit mid-JSON; later ones come from the mock planner."""
    base = mock_sender()
    calls: list[dict[str, Any]] = []

    def send(req: dict[str, Any]) -> dict[str, Any]:
        calls.append(req)
        if len(calls) <= base_calls:
            return {"content": [{"type": "text", "text": '{"scenes": [{"start": 0.0, "kind": "doodle", "descr'}], "stop_reason": "max_tokens", "usage": {"input_tokens": 1000, "output_tokens": req["max_tokens"]}}
        return base(req)

    return send, calls


def test_a_cut_off_answer_is_asked_again_with_twice_the_room():
    scene_jobs.SENDER, calls = cut_then(1)
    data = plan_input("doodle", max_tokens=2720)  # what the app sent for the 12-sentence chapter 2 that failed 3 times
    out = scene_jobs.scene_plan(Ctx(), data)
    first, again = calls[0]["max_tokens"], calls[1]["max_tokens"]
    assert first == scene_jobs.part_tokens(3) and again == 2 * first
    assert out["scenes"]


def test_a_plan_cut_off_twice_fails_with_the_real_reason():
    scene_jobs.SENDER, _calls = cut_then(99)
    with pytest.raises(JobError) as e:
        scene_jobs.scene_plan(Ctx(), plan_input("doodle"))
    assert e.value.code == "bad_answer"
    assert e.value.detail == "Chapter 1 of 3: Claude's answer was cut off at the 12,000-token limit"  # 6,000, then twice that


def test_the_real_reason_reaches_the_app(monkeypatch):
    scene_jobs.SENDER, _calls = cut_then(99)
    app = FakeApp(SECRET)
    http = httpx.Client(transport=httpx.MockTransport(app.handler))
    req = {
        "job_id": JOB,
        "type": "llm.scene_plan",
        "compute": "cpu",
        "input": plan_input("doodle"),
        "sealed_keys": seal(derive_keys(SECRET).seal, JOB, {"anthropic_api_key": FAKE_KEY}),
        "callback_base": "http://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=http, min_interval=0)
    assert body is not None and body["status"] == "failed" and body["error_code"] == "bad_answer"
    assert "cut off at the" in body["error_detail"] and body["error_detail"].startswith("Chapter 1 of 3")


def test_a_whole_video_with_no_chapters_is_planned_in_parts(monkeypatch):
    """The LG video (161 sentences) was sent as one chapter: one answer could never hold it. It goes in parts of at
    most 20 sentences now, each with room for its own size, and the scenes still tile the video."""
    monkeypatch.setenv("LLM_MOCK", "1")
    calls: list[dict[str, Any]] = []
    scene_jobs.SENDER = spy(calls)
    chapters, pauses, duration = make_chapters(n=1, per=161, length=3.7)
    ctx = Ctx()
    out = scene_jobs.scene_plan(ctx, {**plan_input("doodle"), "chapters": chapters, "pauses": pauses, "duration": duration, "max_tokens": 6000})
    assert len(calls) == 9
    assert all(scene_jobs.part_tokens(17) <= c["max_tokens"] <= 16000 for c in calls)
    assert "Planning scenes — chapter 1 of 1, part 9 of 9" in ctx.messages
    rows = out["scenes"]
    assert rows[0]["t0"] == 0 and rows[-1]["t1"] == duration
    assert all(a["t1"] == b["t0"] for a, b in zip(rows, rows[1:]))
    assert {s["chapter_no"] for s in rows} == {1}


def test_chapter_parts_and_room():
    chapters, _p, _d = make_chapters(n=1, per=45)
    parts = scene_jobs.chapter_parts(chapters[0])
    assert [len(p["sentences"]) for p in parts] == [15, 15, 15]
    assert parts[0]["t0"] == chapters[0]["t0"] and parts[-1]["t1"] == chapters[0]["t1"]
    assert all(a["t1"] == b["t0"] for a, b in zip(parts, parts[1:]))
    assert scene_jobs.chapter_parts(make_chapters(n=1, per=20)[0][0])[0].get("parts") is None
    # Chapter 1 of the LG video (25 sentences) needed about 4,800 tokens of answer; a part of 20 has room for 8,500.
    assert scene_jobs.part_tokens(20) == 8500 and scene_jobs.part_tokens(3) == 3000 and scene_jobs.part_tokens(100) == 16000
