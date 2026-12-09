"""Phase 9 task 4: animations, photo treatments inside scenes, layout presets."""

import numpy as np
import pytest
from PIL import Image

from studio_worker.render import anim, layouts, photo
from studio_worker.render.timeline import H, W
from tests import image_fixtures as fx


def test_pop_overshoots_then_settles_at_exactly_one():
    vals = [anim.ease_pop(i / 100) for i in range(101)]
    assert max(vals) > 1.05
    assert vals[0] == 0 and vals[-1] == 1.0
    s, a, d = anim.item_state("pop", anim.POP_SECONDS + 0.01, 1.0)
    assert (s, a, d) == (1.0, 1.0, 1.0)


def test_draw_on_finishes_by_its_draw_time_and_reveals_left_to_right():
    assert anim.item_state("draw", 0.0, 2.0)[2] == 0.0
    assert anim.item_state("draw", 2.0, 2.0)[2] == 1.0
    layer = (np.full((10, 100, 3), 24, np.float32), np.ones((10, 100), np.float32))
    _, a = anim.reveal(layer, 0.4)
    assert a[0, 5] == 1.0 and a[0, 95] == 0.0


def test_perspective_sway_recedes_one_edge_and_shades():
    layer = (np.full((200, 300, 3), 200, np.float32), np.ones((200, 300), np.float32))
    rgb, a = anim.persp(layer, 30)
    assert a[2, 2] > 0.9  # left edge full height
    assert a[2, 297] < 0.1  # right edge pulled in at the top
    assert rgb[100, 150, 0] < 200  # darker by 0.18·|sin θ|
    assert anim.persp(layer, 0) is layer


def test_push_in_zooms_three_percent_over_the_scene():
    f = np.zeros((H, W, 3), np.float32)
    f[:, : W // 2] = 255
    out = anim.push_in(f, 5.0, 5.0)
    # The white/black edge at x=960 moves left by about 3% of its distance from the push centre (960) -> stays; check a column far left.
    col = int(W * 0.02)
    f2 = np.zeros((H, W, 3), np.float32)
    f2[:, col:] = 255
    out2 = anim.push_in(f2, 5.0, 5.0)
    edge = int(np.argmax(out2[H // 2, :, 0] > 128))
    expected = W / 2 - (W / 2 - col) * 1.03
    assert abs(edge - expected) <= 2
    assert out.shape == f.shape


def test_blend_clips_at_frame_edges():
    f = np.full((H, W, 3), 250, np.float32)
    layer = (np.zeros((100, 100, 3), np.float32), np.ones((100, 100), np.float32))
    anim.blend(f, layer, -20, -20)
    assert f[0, 0, 0] == 0 and f[40, 40, 0] == 250


@pytest.mark.parametrize("name", list(layouts.LAYOUTS))
def test_layout_slots_stay_inside_the_frame_and_below_the_header(name):
    for cx, cy, w, h in layouts.slots_for(name):
        assert w / 2 <= cx <= W - w / 2
        assert cy - h / 2 >= layouts.HEADER_BOTTOM - 1 and cy + h / 2 <= H
    assert len(layouts.slots_for(name)) == 6


def test_layout_assignment_respects_asked_slots_and_fills_the_rest():
    got = layouts.assign("left_right", [1, None, 1])
    s = layouts.slots_for("left_right")
    assert got == [s[1], s[0], s[2]]


def test_full_frame_photo_covers_the_frame_while_pushing_in_and_panning():
    im = fx.detailed(2600, 1700)
    src = photo.cover(im)
    for move in ("push_in", "pan_left", "pan_right", "still"):
        a = photo.full_frame(src, 0.0, 4.0, move)
        b = photo.full_frame(src, 4.0, 4.0, move)
        assert a.shape == (H, W, 3)
        if move != "still":
            assert np.abs(a - b).mean() > 1.0
        else:
            assert np.abs(a - b).mean() == 0


def test_portrait_photo_pans_a_16_9_window_down_the_frame():
    tall = fx.detailed(1600, 2600)
    src = photo.portrait_cover(tall)
    top = photo.full_frame(src, 0.0, 6.0, "portrait")
    bottom = photo.full_frame(src, 6.0, 6.0, "portrait")
    assert np.allclose(top, src[:H])
    assert np.allclose(bottom, src[-H:])


def test_photo_missing_placeholder_says_so():
    im = photo.missing(1)
    assert im.mode == "RGBA" and im.size == (900, 560)
