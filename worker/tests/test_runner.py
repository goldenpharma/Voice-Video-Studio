import threading

import pytest

from studio_worker.common.protocol import derive_keys, seal
from studio_worker.common.runner import callback_base, run_job
from studio_worker.jobs import REGISTRY
from studio_worker.common.errors import JobError
from tests.fake_app import FakeApp

SECRET = "c" * 64
JOB = "11111111-2222-4333-8444-555555555555"


def request(job_type="system.ping", input=None, sealed=None, job_id=JOB):
    return {
        "job_id": job_id,
        "type": job_type,
        "compute": "cpu",
        "input": input if input is not None else {"pause": 0},
        "sealed_keys": sealed,
        "callback_base": "https://app.test/api/worker",
    }


def test_ping_reports_progress_twice_uploads_1kb_and_completes(tmp_path):
    app = FakeApp(SECRET)
    body = run_job(request(), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert app.refused == 0
    assert app.routes() == ["progress", "progress", "upload-url", "complete"]
    seqs = [b["seq"] for r, b in app.calls if r in ("progress", "complete")]
    assert seqs == sorted(seqs) and len(set(seqs)) == len(seqs)
    assert body["status"] == "done"
    assert body["result"]["pong"] is True
    assert body["files"][0]["kind"] == "test"
    assert body["files"][0]["bytes"] == 1024
    assert len(next(iter(app.storage.values()))) == 1024
    assert body["usage"]["compute"] == "cpu" and body["usage"]["compute_seconds"] >= 0
    assert list(tmp_path.iterdir()) == []  # scratch cleaned up


def test_progress_is_throttled_to_once_every_two_seconds(tmp_path):
    def chatty(ctx, data):
        for i in range(10):
            ctx.progress(i * 10, f"Step {i}")
        return {}

    REGISTRY["test.chatty"] = chatty
    try:
        app = FakeApp(SECRET)
        run_job(request("test.chatty"), SECRET, http=app.client(), scratch=tmp_path)
        assert app.routes().count("progress") == 1
    finally:
        del REGISTRY["test.chatty"]


def test_unknown_job_type_fails_plainly(tmp_path):
    app = FakeApp(SECRET)
    body = run_job(request("voice.nothing"), SECRET, http=app.client(), scratch=tmp_path)
    assert body["status"] == "failed" and body["error_code"] == "unknown_job"


def test_keys_sealed_for_another_job_do_not_open(tmp_path):
    app = FakeApp(SECRET)
    sealed = seal(derive_keys(SECRET).seal, "another-job", {"x": "y"})
    body = run_job(request(sealed=sealed), SECRET, http=app.client(), scratch=tmp_path)
    assert body["error_code"] == "bad_signature"


def test_keys_reach_the_handler_but_never_the_result(tmp_path):
    seen = {}

    def needs_key(ctx, data):
        seen["key"] = ctx.key("elevenlabs_api_key")
        with pytest.raises(JobError):
            ctx.key("sarvam_api_key")
        return {"ok": True}

    REGISTRY["test.key"] = needs_key
    try:
        app = FakeApp(SECRET)
        sealed = seal(derive_keys(SECRET).seal, JOB, {"elevenlabs_api_key": "test-not-real-123456"})
        body = run_job(request("test.key", sealed=sealed), SECRET, http=app.client(), scratch=tmp_path)
        assert seen["key"] == "test-not-real-123456"
        assert "test-not-real" not in str(app.calls)
        assert body["status"] == "done"
    finally:
        del REGISTRY["test.key"]


def test_job_error_and_crash_are_reported_without_messages(tmp_path):
    def boom(ctx, data):
        raise RuntimeError("secret-ish detail sk-should-not-leak-123")

    REGISTRY["test.boom"] = boom
    try:
        app = FakeApp(SECRET)
        body = run_job(request("test.boom"), SECRET, http=app.client(), scratch=tmp_path)
        assert body["error_code"] == "job_error"
        # The type and the place in the code (file:line function), never the message.
        assert body["error_detail"].startswith("RuntimeError at test_runner.py:")
        assert " boom" in body["error_detail"] and "runner.py:" in body["error_detail"]
        assert "should-not-leak" not in str(app.calls)
    finally:
        del REGISTRY["test.boom"]


def test_app_saying_finished_stops_the_job_quietly(tmp_path):
    app = FakeApp(SECRET, finished=True)
    assert run_job(request(), SECRET, http=app.client(), min_interval=0, scratch=tmp_path) is None
    assert "complete" not in app.routes()


def test_cancel_event_stops_the_job(tmp_path):
    cancel = threading.Event()
    cancel.set()
    app = FakeApp(SECRET)
    assert run_job(request(), SECRET, cancel, http=app.client(), scratch=tmp_path) is None
    assert "complete" not in app.routes()


def test_deadline_reports_worker_timeout(tmp_path):
    def slow(ctx, data):
        import time

        for _ in range(50):
            time.sleep(0.02)
            if ctx.cancelled():
                return {}
        return {}

    REGISTRY["test.slow"] = slow
    try:
        app = FakeApp(SECRET)
        assert run_job(request("test.slow"), SECRET, http=app.client(), deadline_seconds=0.1, scratch=tmp_path) is None
        done = [b for r, b in app.calls if r == "complete"]
        assert len(done) == 1 and done[0]["error_code"] == "worker_timeout"
    finally:
        del REGISTRY["test.slow"]


def test_download_by_path_asks_the_app_for_a_link(tmp_path):
    def reader(ctx, data):
        p = ctx.download("projects/p/voiceover/a.mp3")
        return {"size": p.stat().st_size}

    REGISTRY["test.read"] = reader
    try:
        app = FakeApp(SECRET)
        body = run_job(request("test.read"), SECRET, http=app.client(), scratch=tmp_path)
        assert body["result"]["size"] == 7
        assert "download-url" in app.routes()
    finally:
        del REGISTRY["test.read"]


def test_gpu_check_reports_no_gpu_here_and_fails_when_gpu_required(tmp_path, monkeypatch):
    app = FakeApp(SECRET)
    monkeypatch.setattr("studio_worker.jobs.system._gpu_name", lambda: None)
    body = run_job(request("system.gpu_check"), SECRET, http=app.client(), min_interval=0, scratch=tmp_path)
    assert body["status"] == "done" and body["result"]["gpu"] is None
    monkeypatch.setenv("WORKER_REQUIRE_GPU", "1")
    body = run_job(request("system.gpu_check"), SECRET, http=FakeApp(SECRET).client(), min_interval=0, scratch=tmp_path)
    assert body["error_code"] == "no_gpu"
    monkeypatch.setattr("studio_worker.jobs.system._gpu_name", lambda: "Tesla T4")
    body = run_job(request("system.gpu_check"), SECRET, http=FakeApp(SECRET).client(), min_interval=0, scratch=tmp_path)
    assert body["result"]["gpu"] == "Tesla T4"


def test_app_base_url_on_the_worker_wins():
    assert callback_base({"callback_base": "https://evil.test/api/worker"}, "https://studio.test/") == "https://studio.test/api/worker"
    assert callback_base({"callback_base": "https://app.test/api/worker/"}, None) == "https://app.test/api/worker"


def test_a_job_with_no_progress_is_stopped_as_stuck_and_names_its_step(tmp_path):
    """22/12/2026: a hung step (the LG voiceover check sat at 5% for 29 minutes, twice) is stopped early and named."""
    release = threading.Event()

    def hangs(ctx, data):
        ctx.progress(5, "Listening to the voiceover — 5%")
        release.wait(5)  # a hung download or decoder: no progress, never returns on its own
        return {}

    REGISTRY["test.hangs"] = hangs
    try:
        app = FakeApp(SECRET)
        assert run_job(request("test.hangs"), SECRET, http=app.client(), stall_seconds=0.3, scratch=tmp_path) is None
        done = [b for r, b in app.calls if r == "complete"]
        assert len(done) == 1
        assert done[0]["status"] == "failed" and done[0]["error_code"] == "worker_stuck"
        assert done[0]["error_detail"].endswith("at: Listening to the voiceover — 5%")
    finally:
        release.set()
        del REGISTRY["test.hangs"]


def test_a_job_that_keeps_reporting_is_never_called_stuck(tmp_path):
    def busy(ctx, data):
        import time

        for k in range(12):
            time.sleep(0.05)
            ctx.progress(k, f"Working — {k}", force=True)
        return {"ok": 1}

    REGISTRY["test.busy"] = busy
    try:
        app = FakeApp(SECRET)
        body = run_job(request("test.busy"), SECRET, http=app.client(), min_interval=0, stall_seconds=0.3, scratch=tmp_path)
        assert body is not None and body["status"] == "done"
        assert [b["error_code"] for r, b in app.calls if r == "complete"] == [None]
    finally:
        del REGISTRY["test.busy"]
