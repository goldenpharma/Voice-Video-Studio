"""Phase 8: photo card, cut-out, crop and portrait windows, with image snapshot tests.

Snapshots are small (96 px wide) PNGs in tests/fixtures/snapshots/. Refresh them on purpose with
UPDATE_SNAPSHOTS=1 .venv/bin/python -m pytest tests/test_asset_treat.py
"""

import io
import os
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from studio_worker.assets import treat as tr
from studio_worker.common.runner import run_job
from tests import image_fixtures as fx
from tests.fake_app import FakeApp

SNAP = Path(__file__).parent / "fixtures" / "snapshots"
SECRET = "d" * 64
JOB = "11111111-2222-4333-8444-aaaaaaaaaaaa"


def snapshot(name: str, im: Image.Image, tolerance: float = 4.0) -> None:
    """Compares a 96-px-wide copy (RGBA over grey) with the stored snapshot; mean difference must stay small."""
    small = im.convert("RGBA").resize((96, max(1, round(96 * im.height / im.width))), Image.LANCZOS)
    flat = Image.alpha_composite(Image.new("RGBA", small.size, (128, 128, 128, 255)), small).convert("RGB")
    path = SNAP / f"{name}.png"
    if os.environ.get("UPDATE_SNAPSHOTS") == "1" or not path.exists():
        if os.environ.get("UPDATE_SNAPSHOTS") != "1":
            pytest.fail(f"missing snapshot {path.name}; run with UPDATE_SNAPSHOTS=1 to make it")
        SNAP.mkdir(parents=True, exist_ok=True)
        flat.save(path)
        return
    with Image.open(path) as ref:
        ref = ref.convert("RGB")
        assert ref.size == flat.size, (ref.size, flat.size)
        diff = np.abs(np.asarray(ref, dtype=np.int16) - np.asarray(flat, dtype=np.int16)).mean()
    assert diff <= tolerance, f"{name} differs from its snapshot by {diff:.2f}"


def test_photo_card_has_a_white_border_and_a_soft_shadow():
    src = fx.detailed(1200, 800)
    card = tr.photo_card(src)
    assert card.mode == "RGBA"
    a = np.asarray(card)
    # Corners are see-through (only shadow fades there), the card itself is solid.
    assert a[0, 0, 3] == 0
    cy, cx = a.shape[0] // 2, a.shape[1] // 2
    assert a[cy, cx, 3] == 255
    # Walk in from the left edge to the card: the first solid pixels are white (border 3% of 1200 = 36 px).
    row = a[cy]
    first = int(np.argmax(row[:, 3] == 255))
    assert tuple(row[first + 5, :3]) == (255, 255, 255)
    # Shadow: semi-transparent dark pixels just below-right of the card.
    assert 0 < a[-12, cx, 3] < 255
    snapshot("photo_card", card)


def test_cutout_removes_the_plain_background_and_keeps_the_phone():
    src = fx.phone_on_paper()
    out, note = tr.cutout(src, 18)
    assert note is None
    a = np.asarray(out)
    # The phone is in the middle and solid; the old paper corners are gone (trimmed or see-through).
    cy, cx = a.shape[0] // 2, a.shape[1] // 2
    assert a[cy, cx, 3] == 255
    assert a[2, 2, 3] < 40
    # Trimmed close to the phone (24% of 1400 = 336 px wide plus feather and shadow).
    assert out.width < 600
    mask = tr.background_mask(src.convert("RGB"), 18)
    assert 0.75 < mask.mean() < 0.85
    snapshot("cutout", out)


def test_cleaning_edges_more_removes_a_bit_more():
    src = fx.phone_on_paper()
    less = tr.background_mask(src.convert("RGB"), 4).mean()
    more = tr.background_mask(src.convert("RGB"), 60).mean()
    assert more >= less


def test_cutout_on_a_busy_photo_says_so():
    _, note = tr.cutout(fx.detailed(800, 500, background=(40, 40, 44)), 18)
    assert note and "No plain background" in note


def test_crop_trims_the_box_and_ignores_a_full_box():
    im = fx.detailed(1000, 500)
    c = tr.clean_crop({"x": 0.1, "y": 0.0, "w": 0.8, "h": 0.9})
    assert tr.apply_crop(im, c).size == (800, 450)
    assert tr.clean_crop({"x": 0, "y": 0, "w": 1, "h": 1}) is None
    assert tr.clean_crop("nonsense") is None
    assert tr.clean_crop({"x": -1, "y": 2, "w": 9, "h": 9}) == {"x": 0.0, "y": 0.95, "w": 1.0, "h": 0.05}


def test_portrait_windows_slide_a_16_9_window_down_a_tall_photo():
    assert tr.portrait_windows(1600, 2400) == [{"x": 0, "y": 0, "w": 1600, "h": 900}, {"x": 0, "y": 750, "w": 1600, "h": 900}, {"x": 0, "y": 1500, "w": 1600, "h": 900}]
    assert tr.portrait_windows(1920, 1080) == []


def _run(tmp_path, data):
    app = FakeApp(SECRET)
    buf = io.BytesIO()
    fx.phone_on_paper().save(buf, "PNG")
    app.files["projects/p/asset_original/o.png"] = buf.getvalue()
    req = {"job_id": JOB, "type": "asset.treat", "compute": "cpu", "input": {"asset_id": "a1", "file_urls": {"original": "https://app.test/files/projects/p/asset_original/o.png"}, **data}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path), app


@pytest.mark.parametrize("treatment,kind", [("photo_card", "asset_card"), ("cutout", "asset_cutout"), ("crop", "asset_crop")])
def test_treat_job_uploads_one_png_or_jpeg(tmp_path, treatment, kind):
    body, app = _run(tmp_path, {"treatment": treatment, "tolerance": 30, "crop": {"x": 0.2, "y": 0, "w": 0.6, "h": 1}})
    assert body["status"] == "done", body
    assert [f["kind"] for f in body["files"]] == [kind]
    r = body["result"]
    assert r["path"] == body["files"][0]["path"]
    assert r["crop"] == {"x": 0.2, "y": 0.0, "w": 0.6, "h": 1.0}
    if treatment == "cutout":
        assert r["tolerance"] == 30
    img = Image.open(io.BytesIO(app.storage[r["path"]]))
    assert img.size == (r["width"], r["height"])


def test_treat_job_portrait_windows_and_bad_treatment(tmp_path):
    body, _ = _run(tmp_path, {"treatment": "portrait_pan"})
    assert body["result"]["windows"] == []  # the test photo is wide
    body, _ = _run(tmp_path, {"treatment": "sticker"})
    assert body["error_code"] == "bad_input"
