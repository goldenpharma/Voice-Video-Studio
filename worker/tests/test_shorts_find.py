"""Phase 14 task 2: shorts.find picks 30–60 s moments that start and end on pauses, never overlap, and rank the hooks
first."""

import json
from pathlib import Path

from studio_worker.common.runner import run_job
from studio_worker.shorts import moments as mm
from tests.fake_app import FakeApp
from tests.shorts_fixtures import alignment

SECRET = "d1" * 32
JOB = "11111111-2222-4333-8444-dddddddddddd"
VECTORS = Path(__file__).resolve().parents[2] / "shared" / "shorts-vectors.json"


def test_top_picks_on_the_fixture():
    a = alignment()
    found = mm.find_moments(a["sentences"], a["pauses"], a["duration"], a["scenes"], 5)
    assert 1 <= len(found) <= 5
    # The question with a number that opens chapter 2 is the best moment; the chapter 5 question is found too.
    top = found[0]
    assert top["first_line"].startswith("Why did a phone with 12 million fans")
    assert top["score"] >= 80
    assert "Starts with a question" in top["reason"] and "opens with a number" in top["reason"]
    assert top["title"] == "Why did a phone with 12 million fans fail so fast?"
    assert any(m["first_line"].startswith("What can a new brand learn") and "ends where a chapter ends" in m["reason"] for m in found)
    # Best first, ranked 1..n.
    assert [m["rank"] for m in found] == list(range(1, len(found) + 1))
    assert [m["score"] for m in found] == sorted((m["score"] for m in found), reverse=True)


def test_every_edge_on_a_pause_lengths_and_no_overlap():
    a = alignment()
    found = mm.find_moments(a["sentences"], a["pauses"], a["duration"], a["scenes"], 10)
    assert found
    for m in found:
        assert 30 <= m["t1"] - m["t0"] <= 60, m
        assert mm.on_pause(m["t0"], a["pauses"], a["duration"]), m
        assert mm.on_pause(m["t1"], a["pauses"], a["duration"]), m
        # No spoken word is cut: the start is before its first sentence and the end after its last.
        assert m["t0"] <= a["sentences"][m["sentence_from"]]["t0"]
        assert m["t1"] >= a["sentences"][m["sentence_to"]]["t1"]
    for x in found:
        for y in found:
            if x is not y:
                assert x["t1"] <= y["t0"] or y["t1"] <= x["t0"]


def test_a_start_needs_a_real_pause_or_a_chapter():
    a = alignment()
    found = mm.find_moments(a["sentences"], a["pauses"], a["duration"], None, 10)
    # "So the company kept spending…" follows a 0.2 s pause: never a start.
    assert not any(m["first_line"].startswith("So the company") for m in found)
    # Without scenes, no "scene changes" part.
    assert not any("scene changes" in m["reason"] for m in found)


def test_nothing_found_when_the_video_is_too_short():
    s = [{"text": "Just one short line.", "t0": 0.2, "t1": 2.0}]
    assert mm.find_moments(s, [[2.0, 2.5]], 2.5) == []


def test_sentences_from_export_words():
    words = [{"w": "Is", "s": 0.1, "e": 0.3}, {"w": "this", "s": 0.35, "e": 0.6}, {"w": "it?", "s": 0.65, "e": 0.9},
             {"w": "Yes", "s": 1.5, "e": 1.8}, {"w": "it", "s": 1.85, "e": 2.0}, {"w": "is", "s": 2.05, "e": 2.3}]
    out = mm.sentences_from_words(words, [[0.9, 1.5]])
    assert out == [{"text": "Is this it?", "t0": 0.1, "t1": 0.9}, {"text": "Yes it is", "t0": 1.5, "t1": 2.3}]


def test_titles_are_shortened_to_60_characters():
    t = mm.short_title("This is a very long first sentence that keeps going well past the sixty character limit.")
    assert len(t) <= 60 and t.endswith("…")


def test_snap_points_match_the_shared_vectors():
    v = json.loads(VECTORS.read_text())
    for c in v["cases"]:
        assert mm.start_points(c["pauses"], c["duration"]) == c["starts"], c["name"]
        assert mm.end_points(c["pauses"], c["duration"]) == c["ends"], c["name"]
        for t, want in c["snap_start"]:
            assert mm.snap_start(t, c["pauses"], c["duration"]) == want, (c["name"], t)
        for t, want in c["snap_end"]:
            assert mm.snap_end(t, c["pauses"], c["duration"]) == want, (c["name"], t)


def test_the_job_returns_moments():
    a = alignment()
    app = FakeApp(SECRET)
    req = {"job_id": JOB, "type": "shorts.find", "compute": "cpu", "input": {"source_id": "s1", "count": 3, **a}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0)
    assert body["status"] == "done", body
    assert len(body["result"]["moments"]) == 3
    assert body["result"]["source_id"] == "s1"
