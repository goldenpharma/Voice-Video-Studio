"""Phase 17: pretend mode for the Self-test. One job can ask for free mocks (no keys, no money) without switching the
whole worker to mocks; test pictures stand in for photo-site searches; the mock listener labels its words from the
script so the timing step matches."""

import httpx

from studio_worker.align import transcribe as tr
from studio_worker.assets import fetch as fetch_mod
from studio_worker.common import pretend
from studio_worker.common.runner import run_job
from studio_worker.voice import base as voice_base
from studio_worker.voice import mock as voice_mock
from tests.fake_app import FakeApp

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-bbbbbbbbbbbb"


def test_scope_switches_mocks_for_one_job_only(monkeypatch):
    monkeypatch.delenv("VOICE_MOCK", raising=False)
    assert pretend.on() is False and voice_base.mock_mode() is False
    with pretend.scope(True):
        assert pretend.on() is True
        assert voice_base.mock_mode() is True
        assert pretend.mocked("LLM_MOCK") and pretend.mocked("AI_MOCK") and pretend.mocked("MUSIC_MOCK")
    assert pretend.on() is False
    monkeypatch.setenv("AI_MOCK", "1")
    assert pretend.mocked("AI_MOCK") and not pretend.mocked("LLM_MOCK")


def test_mock_listener_labels_words_from_the_hint():
    samples = voice_mock.beeps("how a pendulum keeps time")
    words = tr.mock_words(samples, "en-US", hint=["how", "a", "pendulum", "keeps", "time"])
    assert [w["w"] for w in words] == ["how", "a", "pendulum", "keeps", "time"]
    assert [w["w"] for w in tr.mock_words(samples, "en-US")][:1] == ["uh"]


def run(tmp_path, data):
    app = FakeApp(SECRET)
    req = {"job_id": JOB, "type": "asset.auto_pick", "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch"), app


def test_auto_pick_in_pretend_mode_uses_sharp_test_pictures_and_never_searches(tmp_path):
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(500)

    fetch_mod.HTTP_FACTORY = lambda: httpx.Client(transport=httpx.MockTransport(handler))
    try:
        body, _ = run(tmp_path, {"pretend": True, "scenes": [{"scene_id": "s1", "slot": "main", "words": "pendulum clock"}]})
    finally:
        fetch_mod.HTTP_FACTORY = None
    assert body["status"] == "done", body
    pick = body["result"]["picks"][0]
    assert pick["found"] is True and pick["result"]["source"] == "test"
    assert pick["gate"] == "pass" and pick["width"] >= 2400 and pick["sharpness"] >= 90
    assert seen == []


def test_pretend_flag_must_be_exactly_true(tmp_path):
    seen: list[bool] = []
    from studio_worker import jobs

    def probe(ctx, data):
        seen.append(pretend.on())
        return {}

    jobs.REGISTRY["test.probe"] = probe
    try:
        for flag in (True, "true", 1, None):
            app = FakeApp(SECRET)
            req = {"job_id": JOB, "type": "test.probe", "compute": "cpu", "input": {"pretend": flag}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
            run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "s")
    finally:
        jobs.REGISTRY.pop("test.probe", None)
    assert seen == [True, False, False, False]
    assert pretend.on() is False
