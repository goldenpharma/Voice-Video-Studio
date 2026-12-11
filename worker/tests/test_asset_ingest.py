"""Phase 8: the quality gate and asset.ingest (photos from links and uploads, recordings) through the real runner."""

import json
import subprocess
from pathlib import Path

import httpx
import pytest
from PIL import Image

from studio_worker.assets import fetch as fetch_mod
from studio_worker.assets.quality import gate_for, indian, max_draw_width, quality_lines, sharpness
from studio_worker.common.runner import run_job
from tests import image_fixtures as fx
from tests.fake_app import FakeApp

ROOT = Path(__file__).resolve().parents[2]
SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-999999999999"
PHOTO_URL = "https://upload.wikimedia.org/wikipedia/commons/a/ab/Nextel_i1000plus.jpg"


@pytest.fixture(autouse=True)
def _no_live_calls(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKER_PROXY_DIR", str(tmp_path / "proxies"))
    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: None)
    fetch_mod.HTTP_FACTORY = None
    yield
    fetch_mod.HTTP_FACTORY = None


def serve(answers: dict[str, list[httpx.Response]]):
    """External photo sites, from recorded answers only. Each address answers in order; the last repeats."""
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        seen.append(url)
        if url not in answers:  # the Commons API and thumbnails, unless a test records them
            return httpx.Response(404)
        queue = answers[url]
        return queue.pop(0) if len(queue) > 1 else queue[0]

    fetch_mod.HTTP_FACTORY = lambda: httpx.Client(transport=httpx.MockTransport(handler))
    return seen


def run(tmp_path, data, app=None, job_type="asset.ingest"):
    app = app or FakeApp(SECRET)
    req = {"job_id": JOB, "type": job_type, "compute": "cpu", "input": data, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")
    return body, app


# ---------------------------------------------------------------- gate


def test_a_soft_photo_with_a_sharp_light_border_is_still_rejected():
    from PIL import ImageDraw

    soft = fx.blurred()
    framed = soft.copy()
    d = ImageDraw.Draw(framed)
    w, h = framed.size
    d.rectangle((0, 0, w - 1, h - 1), outline=(255, 255, 255), width=3)  # light 1-px-at-900 border
    d.rectangle((8, 8, w - 9, h - 9), outline=(0, 0, 0), width=6)  # and a hard black frame line inside it
    assert sharpness(framed) < 90
    assert gate_for(w, sharpness(framed)) == "reject"


def test_a_crisp_product_shot_on_white_passes_and_a_blurred_copy_fails():
    """Live English sample (11/12/2026): a sharp 1,500 × 2,400 studio shot on white read 'Sharpness 42'."""
    from PIL import ImageFilter

    sharp = fx.product_on_white()
    assert sharpness(sharp) >= 90
    assert gate_for(1500, sharpness(sharp)) == "small_only"
    for radius in (1.5, 2.5, 6):
        assert sharpness(sharp.filter(ImageFilter.GaussianBlur(radius))) < 90, radius
    # The number does not fall as the same photo gets bigger.
    big = sharp.resize((3000, 4800), Image.LANCZOS)
    assert sharpness(big) >= 90 and abs(sharpness(big) - sharpness(sharp)) < 0.25 * sharpness(sharp)


def test_sharpness_fixtures_sharp_over_200_blurred_under_90():
    assert sharpness(fx.detailed()) > 200
    assert sharpness(fx.blurred()) < 90


def test_gate_vectors_match_the_web():
    cases = json.loads((ROOT / "shared/photo-gate-vectors.json").read_text(encoding="utf-8"))["cases"]
    for c in cases:
        g = gate_for(c["width"], c["sharpness"])
        assert g == c["gate"], c
        assert quality_lines(c["width"], c["sharpness"]) == c["lines"], c
        assert max_draw_width(c["width"], g) == c["max_draw_width"], c


def test_indian_grouping():
    assert [indian(n) for n in (0, 999, 1000, 3872, 125000, 1234567)] == ["0", "999", "1,000", "3,872", "1,25,000", "12,34,567"]


# ---------------------------------------------------------------- photos


def test_sharp_wide_photo_from_a_link_passes_and_is_stored_without_metadata(tmp_path):
    raw = fx.jpeg_bytes(fx.detailed(), tmp_path, exif_gps=True)
    with Image.open(tmp_path / "x.jpg") as im:
        assert im.getexif().get(0x8825)  # the source has GPS
    seen = serve({PHOTO_URL: [httpx.Response(200, content=raw)]})
    body, app = run(tmp_path, {"asset_id": "a1", "kind": "photo", "source_url": PHOTO_URL})
    assert body["status"] == "done", body
    r = body["result"]
    assert (r["width"], r["height"], r["gate"]) == (2600, 1700, "pass")
    assert r["sharpness"] > 200
    assert r["gate_message"].startswith("Width 2,600 px — good for full screen\nSharpness ")
    assert [u for u in seen if u == PHOTO_URL] == [PHOTO_URL]
    kinds = [f["kind"] for f in body["files"]]
    assert kinds == ["asset_original", "asset_preview"]
    original = app.storage[body["files"][0]["path"]]
    (tmp_path / "clean.jpg").write_bytes(original)
    with Image.open(tmp_path / "clean.jpg") as im:
        assert not im.getexif()  # GPS, maker and comments are gone
        assert "exif" not in im.info
    (tmp_path / "prev.jpg").write_bytes(app.storage[body["files"][1]["path"]])
    with Image.open(tmp_path / "prev.jpg") as im:
        assert im.width == 440


def test_narrow_photo_is_small_only_with_its_width_in_the_message(tmp_path):
    serve({PHOTO_URL: [httpx.Response(200, content=fx.jpeg_bytes(fx.detailed(1600, 1000), tmp_path))]})
    body, _ = run(tmp_path, {"asset_id": "a2", "kind": "photo", "source_url": PHOTO_URL})
    r = body["result"]
    assert r["gate"] == "small_only"
    assert "Width 1,600 px — too narrow for full screen (needs about 2,400)" in r["gate_message"]
    assert r["max_draw_width"] == 1391


def test_blurry_photo_is_rejected_and_says_its_number(tmp_path):
    serve({PHOTO_URL: [httpx.Response(200, content=fx.jpeg_bytes(fx.blurred(), tmp_path))]})
    body, _ = run(tmp_path, {"asset_id": "a3", "kind": "photo", "source_url": PHOTO_URL})
    r = body["result"]
    assert r["gate"] == "reject"
    n = int(r["sharpness"])
    assert f"Sharpness {n} — too blurry (needs 90). Pick another photo." in r["gate_message"]


def test_one_failed_download_is_retried_quietly(tmp_path, monkeypatch):
    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: None)
    seen = serve({PHOTO_URL: [httpx.Response(503), httpx.Response(200, content=fx.jpeg_bytes(fx.detailed(), tmp_path))]})
    body, _ = run(tmp_path, {"asset_id": "a4", "kind": "photo", "source_url": PHOTO_URL})
    assert body["status"] == "done"
    assert seen.count(PHOTO_URL) == 2


def test_download_failing_twice_ends_with_download_failed(tmp_path, monkeypatch):
    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: None)
    seen = serve({PHOTO_URL: [httpx.Response(404)]})
    body, _ = run(tmp_path, {"asset_id": "a5", "kind": "photo", "source_url": PHOTO_URL})
    assert (body["status"], body["error_code"]) == ("failed", "download_failed")
    assert seen.count(PHOTO_URL) == 2


def test_a_file_over_the_cap_is_refused(tmp_path, monkeypatch):
    monkeypatch.setattr(fetch_mod, "PHOTO_MAX_BYTES", 1000)
    from studio_worker.jobs import assets as asset_jobs

    monkeypatch.setattr(asset_jobs, "PHOTO_MAX_BYTES", 1000)
    serve({PHOTO_URL: [httpx.Response(200, content=b"x" * 5000)]})
    body, _ = run(tmp_path, {"asset_id": "a6", "kind": "photo", "source_url": PHOTO_URL})
    assert body["error_code"] == "too_large"


def test_not_a_photo_and_local_addresses_are_refused(tmp_path):
    serve({PHOTO_URL: [httpx.Response(200, content=b"<html>not a photo</html>")]})
    body, _ = run(tmp_path, {"asset_id": "a7", "kind": "photo", "source_url": PHOTO_URL})
    assert body["error_code"] == "not_image"
    for bad in ("http://127.0.0.1/x.jpg", "http://localhost/x.jpg", "file:///etc/passwd", "http://10.0.0.5/a.png", "ftp://x.org/a.jpg"):
        body, _ = run(tmp_path, {"asset_id": "a8", "kind": "photo", "source_url": bad})
        assert body["error_code"] == "bad_link", bad


def test_uploaded_photo_comes_from_the_signed_link(tmp_path):
    app = FakeApp(SECRET)
    app.files["projects/p/asset_upload/u.png"] = fx.jpeg_bytes(fx.detailed(3000, 2000), tmp_path, name="u.png", fmt="PNG")
    body, _ = run(tmp_path, {"asset_id": "a9", "kind": "photo", "file_urls": {"original": "https://app.test/files/projects/p/asset_upload/u.png"}}, app=app)
    assert body["status"] == "done", body
    assert body["result"]["gate"] == "pass"
    assert body["files"][0]["content_type"] == "image/jpeg"


# ---------------------------------------------------------------- recordings


def test_recording_is_probed_with_a_poster_and_15_fps_proxy_frames(tmp_path):
    clip = tmp_path / "rec.mp4"
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2", "-metadata", "title=secret", "-pix_fmt", "yuv420p", str(clip)],
        check=True,
    )
    app = FakeApp(SECRET)
    app.files["projects/p/asset_upload/r.mp4"] = clip.read_bytes()
    body, _ = run(tmp_path, {"asset_id": "rec1", "kind": "recording", "ext": "mp4", "file_urls": {"original": "https://app.test/files/projects/p/asset_upload/r.mp4"}}, app=app)
    assert body["status"] == "done", body
    r = body["result"]
    assert (r["width"], r["height"], r["fps"]) == (640, 360, 30)
    assert r["duration"] == pytest.approx(2.0, abs=0.1)
    assert r["proxy_key"] == "rec1"
    assert 28 <= r["proxy_frames"] <= 32  # 15 fps × 2 s
    assert len(list((tmp_path / "proxies" / "rec1").glob("*.jpg"))) == r["proxy_frames"]
    assert [f["kind"] for f in body["files"]] == ["asset_original", "asset_preview"]


def test_a_file_with_no_video_is_refused(tmp_path):
    app = FakeApp(SECRET)
    app.files["projects/p/asset_upload/r.mp4"] = b"not a video at all"
    body, _ = run(tmp_path, {"asset_id": "rec2", "kind": "recording", "file_urls": {"original": "https://app.test/files/projects/p/asset_upload/r.mp4"}}, app=app)
    assert body["error_code"] == "not_video"
