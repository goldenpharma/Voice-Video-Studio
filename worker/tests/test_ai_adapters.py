"""Phase 11 adapters: RunPod against recorded answers only (submit, poll, timeout, refusal) and the mock adapter."""

from __future__ import annotations

import io
import json
from pathlib import Path

import httpx
import pytest
from PIL import Image

from studio_worker.ai import adapter_for
from studio_worker.ai import runpod
from studio_worker.ai.mock import MockAdapter
from studio_worker.common.errors import JobError

FIX = Path(__file__).parent / "fixtures" / "ai"
KEY = "rp-test-key-not-real"


def rec(name: str) -> dict:
    return json.loads((FIX / name).read_text())


def png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (1344, 768), (120, 80, 40)).save(buf, "PNG")
    return buf.getvalue()


class Recorder:
    """A mock transport answering from a script of recorded responses; remembers every request."""

    def __init__(self, routes):
        self.routes = routes
        self.seen: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        for match, answers in self.routes:
            if match(request):
                ans = answers.pop(0) if len(answers) > 1 else answers[0]
                return ans() if callable(ans) else ans
        return httpx.Response(404, json={"error": "no route"})


@pytest.fixture
def fake(monkeypatch):
    clock = {"t": 0.0}
    monkeypatch.setattr(runpod, "SLEEP", lambda s: clock.__setitem__("t", clock["t"] + s))
    monkeypatch.setattr(runpod, "NOW", lambda: clock["t"])

    def use(routes):
        r = Recorder(routes)
        monkeypatch.setattr(runpod, "HTTP_FACTORY", lambda: httpx.Client(transport=httpx.MockTransport(r)))
        return r

    yield use
    monkeypatch.setattr(runpod, "HTTP_FACTORY", None)


def is_(method, part):
    return lambda req: req.method == method and part in str(req.url)


def test_picture_submit_poll_and_download(fake):
    r = fake(
        [
            (is_("POST", "/black-forest-labs-flux-1-schnell/run"), [httpx.Response(200, json=rec("image_run.json"))]),
            (is_("GET", "/status/sync-img-0b7e2c"), [httpx.Response(200, json=rec("image_status_progress.json")), httpx.Response(200, json=rec("image_status_done.json"))]),
            (is_("GET", "image.runpod.ai"), [httpx.Response(200, content=png_bytes())]),
        ]
    )
    a = adapter_for("runpod", KEY, {})
    out = a.generate_image("dusk light, a lighthouse, 16:9, no text, no captions, no watermark, no logo", 1344, 768, 7)
    assert out.ext == "png" and Image.open(io.BytesIO(out.data)).size == (1344, 768)
    assert out.usage.cost_usd == pytest.approx(0.0026)
    sub = r.seen[0]
    assert sub.headers["authorization"] == f"Bearer {KEY}"
    body = json.loads(sub.content)
    assert body == {"input": {"prompt": "dusk light, a lighthouse, 16:9, no text, no captions, no watermark, no logo", "width": 1344, "height": 768, "num_inference_steps": 4, "image_format": "png", "seed": 7}}
    # The prompt is sent exactly as assembled: no negative prompt, nothing added about people or animals.
    assert "negative_prompt" not in body["input"]
    assert [q.method for q in r.seen] == ["POST", "GET", "GET", "GET"]
    assert KEY not in repr(a)


def test_picture_refused_by_the_service(fake):
    fake(
        [
            (is_("POST", "/run"), [httpx.Response(200, json=rec("image_run.json"))]),
            (is_("GET", "/status/"), [httpx.Response(200, json=rec("image_status_refused.json"))]),
        ]
    )
    with pytest.raises(JobError) as e:
        adapter_for("runpod", KEY).generate_image("x", 1344, 768, None)
    assert e.value.code == "provider_refused"


def test_picture_times_out_and_cancels(fake):
    r = fake(
        [
            (is_("POST", "/cancel/"), [httpx.Response(200, json={"status": "CANCELLED"})]),
            (is_("POST", "/run"), [httpx.Response(200, json=rec("image_run.json"))]),
            (is_("GET", "/status/"), [httpx.Response(200, json=rec("image_status_progress.json"))]),
        ]
    )
    with pytest.raises(JobError) as e:
        adapter_for("runpod", KEY).generate_image("x", 1344, 768, None)
    # RunPod had the job: a distinct code, so the job never sends it again (Phase 11 fix).
    assert e.value.code == "provider_timeout"
    assert any("/cancel/" in str(q.url) for q in r.seen)


@pytest.mark.parametrize("status,code", [(401, "bad_key"), (402, "provider_quota"), (503, "provider_unreachable")])
def test_submit_errors(fake, status, code):
    fake([(is_("POST", "/run"), [httpx.Response(status, json={"error": "x"})])])
    with pytest.raises(JobError) as e:
        adapter_for("runpod", KEY).generate_image("x", 1344, 768, None)
    assert e.value.code == code
    assert KEY not in e.value.detail


def test_network_error_is_unreachable(fake):
    def boom():
        raise httpx.ConnectError("down")

    fake([(is_("POST", "/run"), [boom])])
    with pytest.raises(JobError) as e:
        adapter_for("runpod", KEY).generate_image("x", 1344, 768, None)
    assert e.value.code == "provider_unreachable"


def test_clip_text_to_video_and_from_a_start_picture(fake, tmp_path):
    r = fake(
        [
            (is_("POST", "/run"), [httpx.Response(200, json=rec("video_run.json"))]),
            (is_("GET", "/status/vid-77a1f0"), [httpx.Response(200, json=rec("video_status_done.json"))]),
            (is_("GET", "video.runpod.ai"), [httpx.Response(200, content=b"\x00\x00\x00\x18ftypmp42")]),
        ]
    )
    a = adapter_for("runpod", KEY, {"t2v": "my-t2v"})
    out = a.generate_video("a tram at dusk", 5, None, None)
    assert out.ext == "mp4" and out.usage.cost_usd == pytest.approx(0.3) and out.usage.seconds == 5
    assert "/my-t2v/run" in str(r.seen[0].url)
    assert json.loads(r.seen[0].content)["input"] == {"prompt": "a tram at dusk", "size": "1280*720", "duration": 5}
    start = tmp_path / "start.png"
    start.write_bytes(png_bytes())
    a.generate_video("a tram at dusk", 5, start, 3)
    sub = [q for q in r.seen if q.method == "POST"][-1]
    assert "/wan-2-2-i2v-720/run" in str(sub.url)
    assert json.loads(sub.content)["input"]["image"].startswith("data:image/png;base64,")


def test_health_check_for_settings_test(fake):
    fake([(is_("GET", "/health"), [httpx.Response(200, json=rec("health.json"))])])
    assert adapter_for("runpod", KEY).check() == {"ok": True, "endpoint": "black-forest-labs-flux-1-schnell", "workers_ready": 2}


def test_missing_key():
    with pytest.raises(JobError) as e:
        adapter_for("runpod", "")
    assert e.value.code == "missing_key"


def test_mock_adapter(monkeypatch, tmp_path):
    monkeypatch.setenv("AI_MOCK", "1")
    a = adapter_for("runpod", None)
    assert isinstance(a, MockAdapter)
    img = a.generate_image("a lighthouse", 1344, 768, 1)
    assert Image.open(io.BytesIO(img.data)).size == (1344, 768)
    clip = a.generate_video("a tram", 4, None, None)
    assert clip.data[4:8] == b"ftyp" and clip.usage.cost_usd == pytest.approx(0.24)
    with pytest.raises(JobError) as e:
        a.generate_image("mock-refuse please", 64, 64, None)
    assert e.value.code == "provider_refused"


# ---------------------------------------------------------------- Phase 11 fix: never pay twice on one reserve


def _runs(r):
    return [q for q in r.seen if q.method == "POST" and str(q.url).endswith("/run")]


def test_a_timeout_after_a_job_id_is_not_sent_again_by_the_clip_job(fake, tmp_path, monkeypatch):
    from studio_worker.jobs import ai as ai_jobs

    r = fake(
        [
            (is_("POST", "/cancel/"), [httpx.Response(200, json={"status": "CANCELLED"})]),
            (is_("POST", "/run"), [httpx.Response(200, json={"id": "clip-1", "status": "IN_QUEUE"})]),
            (is_("GET", "/status/"), [httpx.Response(200, json={"id": "clip-1", "status": "IN_PROGRESS"})]),
        ]
    )
    a = adapter_for("runpod", KEY)
    with pytest.raises(JobError) as e:
        ai_jobs._once_more(lambda: a.generate_video("a quiet harbour at dawn", 5, None, None))
    assert e.value.code == "provider_timeout"
    assert len(_runs(r)) == 1


@pytest.mark.parametrize(
    "status_answer,code",
    [
        (httpx.Response(200, json={"id": "j", "status": "FAILED", "error": "worker crashed"}), "provider_failed"),
        (httpx.Response(503, json={"error": "busy"}), "provider_failed"),
        (httpx.Response(200, json={"id": "j", "status": "COMPLETED", "output": {}}), "provider_failed"),
    ],
)
def test_failures_after_a_job_id_are_never_retried(fake, status_answer, code):
    from studio_worker.jobs import ai as ai_jobs

    r = fake([(is_("POST", "/run"), [httpx.Response(200, json={"id": "j", "status": "IN_QUEUE"})]), (is_("GET", "/status/"), [status_answer])])
    with pytest.raises(JobError) as e:
        ai_jobs._once_more(lambda: adapter_for("runpod", KEY).generate_image("x", 1344, 768, None))
    assert e.value.code == code
    assert len(_runs(r)) == 1


def test_a_submit_that_was_never_taken_is_tried_once_more(fake):
    from studio_worker.jobs import ai as ai_jobs

    r = fake([(is_("POST", "/run"), [httpx.Response(503, json={"error": "x"})])])
    with pytest.raises(JobError) as e:
        ai_jobs._once_more(lambda: adapter_for("runpod", KEY).generate_image("x", 1344, 768, None))
    assert e.value.code == "provider_unreachable"
    assert len(_runs(r)) == 2
