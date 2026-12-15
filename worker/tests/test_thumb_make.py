"""Phase A6: thumb.make draws 3 clearly different 1280 × 720 thumbnails from the video's real photos plus big words,
with plain Pillow (free, never an AI picture), and uploads them as `thumbnail` files."""

from __future__ import annotations

import io

import numpy as np
import pytest
from PIL import Image, ImageDraw

from studio_worker.common.runner import run_job
from studio_worker.jobs import COMPUTE, REGISTRY
from studio_worker.jobs.thumbs import FLOOR_TEXT_PX, H, LOOKS, MIN_TEXT_PX, W, accent_index, clean_words, make_thumbnail
from tests.fake_app import FakeApp

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-161616161616"
VARIANTS = [
    {"slot": "A", "words": "Dead LG Phones"},
    {"slot": "B", "words": "Why LG Quit 2021"},
    {"slot": "C", "words": "Every Failed LG"},
]


def photo(seed: int, w: int = 2400, h: int = 1600) -> Image.Image:
    rng = np.random.default_rng(seed)
    base = rng.integers(40, 220, size=(h // 40, w // 40, 3), dtype=np.uint8)
    im = Image.fromarray(base).resize((w, h), Image.Resampling.NEAREST)
    d = ImageDraw.Draw(im)
    d.rectangle([w // 3, h // 4, w // 2, h // 2], fill=(20 + seed * 30, 90, 160))
    return im


def run(tmp_path, n_photos: int = 3, look: str = "doodle", variants=VARIANTS):
    app = FakeApp(SECRET)
    urls = {}
    for i in range(n_photos):
        buf = io.BytesIO()
        photo(i + 1).save(buf, "JPEG", quality=90)
        store = f"projects/p/photo/{i}.jpg"
        app.files[store] = buf.getvalue()
        urls[f"photo_{i + 1}"] = f"https://app.test/files/{store}"
    req = {
        "job_id": JOB,
        "type": "thumb.make",
        "compute": "cpu",
        "input": {"look": look, "variants": variants, "file_urls": urls},
        "sealed_keys": None,
        "callback_base": "https://app.test/api/worker",
    }
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")
    return app, body


def images(app, body) -> dict[str, Image.Image]:
    return {t["slot"]: Image.open(io.BytesIO(app.storage[t["path"]])) for t in body["result"]["thumbnails"]}


def test_registered_on_the_cpu_pool():
    assert COMPUTE["thumb.make"] == "cpu" and "thumb.make" in REGISTRY


def test_makes_three_1280_by_720_jpegs_uploaded_as_thumbnails(tmp_path):
    app, body = run(tmp_path)
    assert body["status"] == "done", body
    r = body["result"]
    assert [t["slot"] for t in r["thumbnails"]] == ["A", "B", "C"]
    assert r["photos_used"] == 3
    assert [f["kind"] for f in body["files"]] == ["thumbnail"] * 3
    for slot, im in images(app, body).items():
        assert im.size == (W, H) == (1280, 720), slot
        assert im.format == "JPEG"
    for t in r["thumbnails"]:
        assert (t["width"], t["height"], t["format"]) == (1280, 720, "jpeg")
        assert 0 < t["bytes"] <= 2 * 1024 * 1024
    assert [t["layout"] for t in r["thumbnails"]] == ["split", "banner", "duo"]
    assert [t["words"] for t in r["thumbnails"]] == ["DEAD LG PHONES", "WHY LG QUIT 2021", "EVERY FAILED LG"]


def test_the_three_are_clearly_different_pictures(tmp_path):
    app, body = run(tmp_path)
    ims = {k: np.asarray(v.convert("L"), dtype=np.int16) for k, v in images(app, body).items()}
    for a, b in (("A", "B"), ("A", "C"), ("B", "C")):
        diff = np.abs(ims[a] - ims[b])
        # Most pixels change by more than a little, not just the words.
        assert (diff > 30).mean() > 0.3, (a, b, (diff > 30).mean())


def test_same_words_still_give_different_layouts(tmp_path):
    same = [{"slot": s, "words": "Dead LG Phones"} for s in ("A", "B", "C")]
    app, body = run(tmp_path, variants=same)
    ims = {k: np.asarray(v.convert("L"), dtype=np.int16) for k, v in images(app, body).items()}
    assert (np.abs(ims["A"] - ims["B"]) > 30).mean() > 0.3
    assert (np.abs(ims["B"] - ims["C"]) > 30).mean() > 0.3


@pytest.mark.parametrize("look", sorted(LOOKS))
@pytest.mark.parametrize("words", ["LG", "Dead LG Phones", "Unbelievably Overcomplicated Smartphone Disasters"])
def test_the_words_fit_their_panel_and_stay_big(look, words):
    photos = [photo(1), photo(2)]
    for slot in ("A", "B", "C"):
        im, text = make_thumbnail(slot, photos, clean_words(words), look)
        assert im.size == (1280, 720)
        x0, y0, x1, y1 = text["bounds"]
        bx0, by0, bx1, by1 = text["box"]
        assert 0 <= x0 and 0 <= y0 and x1 <= W and y1 <= H, (slot, text)
        # Inside the panel (a few pixels of slack for the font's own side bearings).
        assert x0 >= bx0 - 6 and x1 <= bx1 + 6 and y0 >= by0 - 12 and y1 <= by1 + 12, (slot, look, words, text)
        # Normal title words stay big; only very long words may go smaller, and never below the floor.
        assert text["size"] >= (MIN_TEXT_PX if len(words) < 20 else FLOOR_TEXT_PX) and 1 <= text["lines"] <= 3


def test_words_are_cut_to_four_and_the_accent_goes_on_a_number():
    assert clean_words("one two three four five") == ["ONE", "TWO", "THREE", "FOUR"]
    assert accent_index(["WHY", "LG", "QUIT", "2021"]) == 3
    assert accent_index(["7", "DEAD", "PHONES"]) == 0
    assert accent_index(["DEAD", "LG", "PHONES"]) == 2


def test_doodle_look_uses_the_doodle_palette():
    assert LOOKS["doodle"]["bg"] == (250, 249, 246)
    assert LOOKS["doodle"]["text"] == (24, 24, 28)
    assert LOOKS["doodle"]["accent"] == (208, 63, 45)
    im, _ = make_thumbnail("A", [photo(1)], ["DEAD", "PHONES"], "doodle")
    # The right-hand panel is paper.
    assert im.getpixel((1250, 20)) == (250, 249, 246)


def test_without_photos_it_still_draws_three_plain_thumbnails(tmp_path):
    app, body = run(tmp_path, n_photos=0)
    assert body["status"] == "done", body
    assert body["result"]["photos_used"] == 0
    assert all(im.size == (1280, 720) for im in images(app, body).values())


def test_a_deleted_photo_is_skipped(tmp_path):
    app = FakeApp(SECRET)
    buf = io.BytesIO()
    photo(1).save(buf, "JPEG")
    app.files["projects/p/photo/0.jpg"] = buf.getvalue()
    urls = {"photo_1": "https://app.test/files/projects/p/photo/0.jpg", "photo_2": "https://app.test/files/projects/p/photo/gone.jpg"}
    req = {"job_id": JOB, "type": "thumb.make", "compute": "cpu", "input": {"look": "cards", "variants": VARIANTS, "file_urls": urls}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    body = run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")
    assert body["status"] == "done", body
    assert body["result"]["photos_used"] == 1


def test_no_words_fails_in_plain_words(tmp_path):
    _, body = run(tmp_path, variants=[])
    assert body["status"] == "failed" and body["error_code"] == "bad_input"
