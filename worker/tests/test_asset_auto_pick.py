"""Phase 8: the worker's photo search mirror (same answers as the web helper) and asset.auto_pick, from recorded
answers only — no live calls to Wikimedia or Openverse."""

import json
from pathlib import Path

import httpx
import pytest

from studio_worker.assets import fetch as fetch_mod
from studio_worker.assets import search
from studio_worker.common.runner import run_job
from tests import image_fixtures as fx
from tests.fake_app import FakeApp

ROOT = Path(__file__).resolve().parents[2]
REC = ROOT / "shared/photo-search"
SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-aaaaaaaaaaaa"


@pytest.fixture(autouse=True)
def _no_live_calls(monkeypatch):
    fetch_mod.HTTP_FACTORY = None
    search._rest_until.clear()
    search._last_call.clear()
    monkeypatch.setattr(search.time, "sleep", lambda s: None)
    yield
    fetch_mod.HTTP_FACTORY = None


def recorded(name: str):
    return json.loads((REC / name).read_text(encoding="utf-8"))


def test_search_mirror_matches_expected_answers():
    expected = recorded("expected.json")
    for name, source in (("wikimedia-nextel.json", "wikimedia"), ("wikimedia-empty.json", "wikimedia"), ("openverse-phone.json", "openverse")):
        out = search.parse_for(source, recorded(name))
        want = expected[name]
        assert [r["title"] for r in out["results"]] == want["order"], name
        assert [r["licence"] for r in out["results"]] == want["licences"], name
        assert [r["author"] for r in out["results"]] == want["authors"], name
        assert [r["too_small"] for r in out["results"]] == want["too_small"], name
        assert out["hidden_licence"] == want["hidden_licence"], name
        assert out["hidden_people"] == want["hidden_people"], name
        if "credit_first" in want:
            assert out["results"][0]["credit_line"] == want["credit_first"], name


def test_licence_rules():
    assert search.licence_of("CC BY-NC 2.0") is None
    assert search.licence_of("CC BY-ND 4.0") is None
    assert search.licence_of("GFDL") is None
    assert search.licence_of("Fair use") is None
    assert search.licence_of("CC BY-SA 3.0") == ("by-sa", "CC BY-SA 3.0")
    assert search.licence_of("Public domain") == ("pd", "Public domain")
    assert search.licence_of("CC0") == ("cc0", "CC0")


def test_search_urls_need_no_key():
    w = search.search_url("wikimedia", "Nextel phone")
    assert w.startswith("https://commons.wikimedia.org/w/api.php?") and "key" not in w
    o = search.search_url("openverse", "Nextel phone")
    assert o.startswith("https://api.openverse.org/v1/images/?") and "license_type=commercial" in o


def serve(tmp_path, wiki, openverse, images: dict[str, bytes]):
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        seen.append(url)
        if request.url.host == "commons.wikimedia.org":
            return wiki if isinstance(wiki, httpx.Response) else httpx.Response(200, json=wiki)
        if request.url.host == "api.openverse.org":
            return openverse if isinstance(openverse, httpx.Response) else httpx.Response(200, json=openverse)
        if url in images:
            return httpx.Response(200, content=images[url])
        return httpx.Response(404)

    fetch_mod.HTTP_FACTORY = lambda: httpx.Client(transport=httpx.MockTransport(handler))
    return seen


def run(tmp_path, data):
    app = FakeApp(SECRET)
    req = {"job_id": JOB, "type": "asset.auto_pick", "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch"), app


def test_auto_pick_skips_blurry_and_keeps_the_first_passing_photo(tmp_path, monkeypatch):
    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: None)
    base = "https://upload.wikimedia.org/wikipedia/commons/a/ab/"
    seen = serve(
        tmp_path,
        recorded("wikimedia-nextel.json"),
        recorded("openverse-phone.json"),
        {
            base + "Old_Nextel_store_2004.jpg": fx.jpeg_bytes(fx.blurred(), tmp_path, "b.jpg"),
            base + "Phone_tower_in_Texas.jpg": fx.jpeg_bytes(fx.detailed(), tmp_path, "d.jpg"),
        },
    )
    body, app = run(tmp_path, {"scenes": [{"scene_id": "s1", "slot": "main", "words": "Nextel phone"}]})
    assert body["status"] == "done", body
    pick = body["result"]["picks"][0]
    assert pick["found"] is True
    assert pick["tried"] == 2
    assert any("too blurry (sharpness" in r and "needs 90" in r for r in pick["reasons"]), pick["reasons"]
    assert any("too small for full screen (widest" in r and "needs 2,400 px" in r for r in pick["reasons"]), pick["reasons"]
    assert pick["result"]["title"] == "Phone tower in Texas"
    assert pick["result"]["licence"] == "Public domain"
    assert pick["result"]["credit_line"].startswith("Phone tower in Texas — photo by Unknown author, Public domain")
    assert pick["gate"] == "pass" and pick["width"] == 2600 and pick["sharpness"] >= 90
    assert [f["kind"] for f in body["files"]] == ["asset_original", "asset_preview"]
    # The 1,024-px file is never downloaded (narrower than 2,400 px).
    assert not any("tiny" in u for u in seen)
    progress = [b.get("message") for r, b in app.calls if r == "progress"]
    assert "Finding photos — scene 1 of 1" in progress


def test_auto_pick_leaves_a_scene_to_find_when_nothing_passes_and_a_site_is_down(tmp_path):
    serve(tmp_path, recorded("wikimedia-empty.json"), httpx.Response(503), {})
    body, _ = run(tmp_path, {"scenes": [{"scene_id": "s2", "slot": "a", "words": "zzzz"}, {"scene_id": "s3", "slot": "main", "words": ""}]})
    assert body["status"] == "done", body
    picks = body["result"]["picks"]
    assert [p["found"] for p in picks] == [False, False]
    assert picks[0]["slot"] == "a"
    assert "Openverse answered 503 - is busy." in picks[0]["reasons"]
    assert any(r.startswith('No free photos found for "zzzz"') for r in picks[0]["reasons"])
    assert picks[1]["reasons"] == ["This scene has no photo words to search with."]
    assert body["result"]["found"] == 0
    assert body["files"] == []


def test_auto_pick_takes_a_narrower_photo_only_for_a_scene_that_shows_it_smaller(tmp_path, monkeypatch):
    """Rule 18 'or use them smaller': a 1,600-px sharp photo suits a photo card, not a full-screen push-in."""
    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: None)
    base = "https://upload.wikimedia.org/wikipedia/commons/a/ab/"
    images = {
        base + "Old_Nextel_store_2004.jpg": fx.jpeg_bytes(fx.detailed(1600, 1050), tmp_path, "n.jpg"),
        base + "Phone_tower_in_Texas.jpg": fx.jpeg_bytes(fx.detailed(), tmp_path, "d.jpg"),
    }
    serve(tmp_path, recorded("wikimedia-nextel.json"), recorded("openverse-phone.json"), images)
    body, _ = run(tmp_path, {"scenes": [{"scene_id": "s1", "slot": "main", "words": "Nextel phone"}]})
    full = body["result"]["picks"][0]
    assert full["found"] is True and full["gate"] == "pass" and full["tried"] == 2
    assert any("too small for full screen (1,600 px, needs 2,400 px)" in r for r in full["reasons"]), full["reasons"]

    serve(tmp_path, recorded("wikimedia-nextel.json"), recorded("openverse-phone.json"), images)
    body, _ = run(tmp_path, {"scenes": [{"scene_id": "s1", "slot": "main", "words": "Nextel phone", "small_ok": True}]})
    card = body["result"]["picks"][0]
    assert card["found"] is True and card["tried"] == 1
    assert card["gate"] == "small_only" and card["width"] == 1600


def test_auto_pick_needs_scenes(tmp_path):
    body, _ = run(tmp_path, {"scenes": []})
    assert (body["status"], body["error_code"]) == ("failed", "bad_input")
