"""Phase 17: pretend mode for one Self-test job, and the rule 17 size and palette checks."""

import numpy as np
from PIL import Image

from studio_worker.ai.base import adapter_for
from studio_worker.align import transcribe as tr
from studio_worker.common import pretend
from studio_worker.common.runner import run_job
from studio_worker.jobs import REGISTRY
from studio_worker.render import encode, qc
from studio_worker.render.canvas import BLUE, INK, PAPER, RED
from studio_worker.voice import mock
from studio_worker.voice.base import get_provider, mock_mode
from tests.fake_app import FakeApp
from tests.test_runner import SECRET, request


def test_pretend_is_only_on_inside_a_pretend_job(tmp_path, monkeypatch):
    monkeypatch.delenv("VOICE_MOCK", raising=False)
    monkeypatch.delenv("AI_MOCK", raising=False)
    seen = {}

    def probe(ctx, data):
        seen.clear()
        seen["pretend"] = pretend.on()
        seen["voice_mock"] = mock_mode()
        seen["heard"] = pretend.heard_words()
        if seen["pretend"]:
            seen["voice"] = type(get_provider("elevenlabs")).__name__
            seen["ai"] = type(adapter_for("runpod", None)).__name__
        return {}

    REGISTRY["test.probe"] = probe
    try:
        app = FakeApp(SECRET)
        run_job(request("test.probe", {"pretend": True, "heard_text": "The lamp turns slowly."}), SECRET, http=app.client(), scratch=tmp_path)
        assert seen == {"pretend": True, "voice_mock": True, "voice": "MockProvider", "ai": "MockAdapter", "heard": ["The", "lamp", "turns", "slowly."]}
        run_job(request("test.probe", {"heard_text": "not pretend"}), SECRET, http=app.client(), scratch=tmp_path)
        assert seen == {"pretend": False, "voice_mock": False, "heard": None}
        assert pretend.on() is False  # nothing leaks out of the job
    finally:
        del REGISTRY["test.probe"]


def test_mock_check_hears_the_script_words_in_pretend_mode():
    samples = np.concatenate([mock.beeps("one two three"), np.zeros(4800, np.float32)])
    with pretend.job({"pretend": True, "heard_text": "The lamp turns"}):
        words, model = tr.transcribe(samples, "en-US")
    assert model == "mock"
    assert [w["w"] for w in words] == ["The", "lamp", "turns"]


def test_a_pretend_job_is_never_uploaded_to_youtube(tmp_path):
    app = FakeApp(SECRET)
    body = run_job(request("youtube.upload", {"pretend": True, "title": "TEST", "publish_at": "2026-12-20T18:30:00Z", "file_urls": {"video": "x"}}), SECRET, http=app.client(), scratch=tmp_path)
    assert body["status"] == "failed" and body["error_code"] == "bad_input"


def _frame(bg, blocks):
    im = Image.new("RGB", (480, 270), bg)
    for (x0, y0, x1, y1), col in blocks:
        im.paste(col, (x0, y0, x1, y1))
    return np.asarray(im)


def test_palette_numbers_doodle_inside_and_outside_the_palette():
    ok = _frame(PAPER, [((40, 40, 200, 120), INK), ((220, 40, 300, 120), RED), ((320, 40, 400, 120), BLUE)])
    share, off = qc.palette_numbers(ok, "doodle")
    assert share > 0.5 and off == 0.0
    green = _frame(PAPER, [((40, 40, 300, 200), (30, 200, 60))])
    assert qc.palette_numbers(green, "doodle")[1] > qc.OFF_PALETTE_MAX
    dark = _frame((14, 16, 22), [])
    assert qc.palette_numbers(dark, "doodle")[0] < qc.BG_MIN_SHARE
    assert qc.palette_numbers(dark, "maps")[0] == 1.0


def test_size_check_reads_the_real_file(tmp_path):
    import subprocess

    out = tmp_path / "small.mp4"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=960x540:r=25:d=1", "-pix_fmt", "yuv420p", str(out)], check=True)
    assert encode.video_shape(out) == (960, 540, 25.0)
