"""Phase 15 task 4: thumb.check (real size, bytes, format, perceptual hash, 246-px preview) and llm.description_bits
(hook, tags and pinned comment in one Claude call, mocked), plus llm.titles for a video that is already made."""

from __future__ import annotations

import json

import numpy as np
import pytest
from PIL import Image, ImageDraw

from studio_worker.common.runner import run_job
from studio_worker.jobs import COMPUTE, REGISTRY
from studio_worker.jobs import llm as llm_jobs
from studio_worker.jobs.upload import description_bits, hamming, phash
from studio_worker.llm.mock import mock_sender
from tests.fake_app import FakeApp

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-151515151515"
BASE = {"model": "claude-sonnet-4-5", "prices": {"in_per_mtok": 3, "out_per_mtok": 15, "search_per_1000": 10}, "usd_inr_rate": 95}
CHANNEL = {"name": "Handset Graveyard", "title_max_chars": 90, "title_must_include": [], "brand_terms": [], "words_per_minute": 179}


class Ctx:
    def __init__(self) -> None:
        self.messages: list[str] = []
        self.usage: dict = {}

    def progress(self, percent, message, force=False, detail=None):
        self.messages.append(message)

    def key(self, name: str) -> str:
        assert name == "anthropic_api_key"
        return "sk-ant-fake"

    def cancelled(self) -> bool:
        return False


@pytest.fixture(autouse=True)
def _mock(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "1")
    llm_jobs.SENDER = None
    yield
    llm_jobs.SENDER = None


def poster(w: int, h: int, colour=(208, 63, 45), text_at=(80, 80)) -> Image.Image:
    im = Image.new("RGB", (w, h), (250, 249, 246))
    d = ImageDraw.Draw(im)
    d.rectangle([w // 2, 0, w, h], fill=colour)
    d.ellipse([text_at[0], text_at[1], text_at[0] + w // 4, text_at[1] + h // 3], fill=(24, 24, 28))
    return im


def run_thumb(tmp_path, im: Image.Image, fmt: str, ext: str):
    app = FakeApp(SECRET)
    p = tmp_path / f"t.{ext}"
    im.save(p, fmt)
    store = f"projects/p/thumbnail/a.{ext}"
    app.files[store] = p.read_bytes()
    req = {
        "job_id": JOB,
        "type": "thumb.check",
        "compute": "cpu",
        "input": {"thumbnail_id": "t1", "ext": ext, "file_urls": {"thumb": f"https://app.test/files/{store}"}},
        "sealed_keys": None,
        "callback_base": "https://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")
    return app, body, p.stat().st_size


def test_registered_on_the_cpu_pool():
    assert COMPUTE["thumb.check"] == "cpu" and COMPUTE["llm.description_bits"] == "cpu"
    assert "thumb.check" in REGISTRY and "llm.description_bits" in REGISTRY


def test_thumb_check_reports_the_real_size_format_hash_and_a_246_preview(tmp_path):
    app, body, size = run_thumb(tmp_path, poster(1280, 720), "PNG", "png")
    assert body["status"] == "done", body
    r = body["result"]
    assert (r["width"], r["height"], r["format"], r["bytes"]) == (1280, 720, "png", size)
    assert len(r["phash"]) == 16 and int(r["phash"], 16) >= 0
    prev = Image.open(__import__("io").BytesIO(app.storage[r["preview_path"]]))
    assert prev.size == (246, 138) and prev.format == "JPEG"
    assert [f["kind"] for f in body["files"]] == ["thumb_preview"]


def test_thumb_check_reads_a_wrong_size_jpeg(tmp_path):
    _, body, _ = run_thumb(tmp_path, poster(1024, 576), "JPEG", "jpg")
    r = body["result"]
    assert (r["width"], r["height"], r["format"]) == (1024, 576, "jpeg")


def test_unreadable_file_fails_in_plain_words(tmp_path):
    app = FakeApp(SECRET)
    store = "projects/p/thumbnail/x.png"
    app.files[store] = b"not a picture"
    req = {"job_id": JOB, "type": "thumb.check", "compute": "cpu", "input": {"ext": "png", "file_urls": {"thumb": f"https://app.test/files/{store}"}}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")
    assert body["status"] == "failed" and body["error_code"] == "image_unreadable"


def test_perceptual_hash_sees_the_same_picture_and_tells_different_ones_apart():
    a = poster(1280, 720)
    resaved = a.resize((640, 360)).resize((1280, 720))
    tinted = Image.fromarray(np.clip(np.asarray(a, dtype=np.int16) + 6, 0, 255).astype(np.uint8))
    other = poster(1280, 720, colour=(40, 92, 160), text_at=(900, 400)).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    assert hamming(phash(a), phash(resaved)) < 10
    assert hamming(phash(a), phash(tinted)) < 10
    assert hamming(phash(a), phash(other)) >= 10


def test_description_bits_gives_a_two_line_hook_8_to_12_tags_and_a_pinned_question():
    seen: list[dict] = []
    base = mock_sender()

    def spy(req):
        seen.append(req)
        return base(req)

    llm_jobs.SENDER = spy
    ctx = Ctx()
    out = description_bits(ctx, {**BASE, "channel": CHANNEL, "title": "Every DEAD Carrier Explained", "script": "In 2003 the phone went on sale.", "chapters": ["The launch", "The fall"], "default_tags": ["dead phones"], "language": "en-US", "want": ["hook"]})
    assert 1 <= len(out["hook"].splitlines()) <= 2 and len(out["hook"]) <= 200
    assert 8 <= len(out["tags"]) <= 12 and all("," not in t for t in out["tags"])
    assert out["pinned_comment"].endswith("?") or "?" in out["pinned_comment"]
    assert out["content_labels"] == [] and out["want"] == ["hook"]
    assert out["usage"]["cost_usd"] > 0 and ctx.usage == out["usage"]
    prompt = seen[0]["messages"][0]["content"]
    assert "Write the description pieces" in prompt and "Every DEAD Carrier Explained" in prompt and "English (United States)" in prompt


def test_description_bits_reports_content_rule_hits():
    base = mock_sender()

    def casino(req):
        r = base(req)
        body = json.loads(r["content"][0]["text"])
        body["pinned_comment"] = "Would you take this phone to a casino?"
        r["content"][0]["text"] = json.dumps(body)
        return r

    llm_jobs.SENDER = casino
    out = description_bits(Ctx(), {**BASE, "channel": CHANNEL, "title": "x", "script": "y"})
    assert out["content_labels"] == ["gambling"]


def test_titles_for_a_made_video_need_no_search_and_carry_the_script():
    seen: list[dict] = []
    base = mock_sender()

    def spy(req):
        seen.append(req)
        return base(req)

    llm_jobs.SENDER = spy
    out = llm_jobs.titles(Ctx(), {**BASE, "channel": CHANNEL, "for": "upload_pack", "title": "Dead phones", "script": "The phone went on sale in 2003.", "results": [], "current": ["Old title"]})
    assert [t["slot"] for t in out["titles"]] == ["A", "B", "C"] and out["preferred"] in ("A", "B", "C")
    prompt = seen[0]["messages"][0]["content"]
    assert "This video is already made" in prompt and "The phone went on sale in 2003." in prompt and "- Old title" in prompt
    # Research titles still need a search first.
    with pytest.raises(Exception):
        llm_jobs.titles(Ctx(), {**BASE, "channel": CHANNEL, "topic": "x"})
