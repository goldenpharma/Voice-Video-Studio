"""A 20-second doodle project for the Phase 9 render tests: scenes, chapters, photos and a voice made at test time."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from studio_worker.voice import audio
from tests import image_fixtures as fx

RATE = audio.RATE
DURATION = 20.0
CHAPTERS = [{"no": 1, "title": "Amp'd Mobile", "t0": 0.0}, {"no": 2, "title": "The money", "t0": 8.0}, {"no": 3, "title": "The end", "t0": 14.0}]
# Pauses in the fixture voice (every scene starts inside one).
PAUSES = [[3.75, 4.15], [7.8, 8.2], [10.8, 11.2], [13.8, 14.2], [16.8, 17.2]]


def scenes() -> list[dict]:
    return [
        {"id": "a1b2c3d4-0000-4000-8000-000000000001", "idx": 1, "t0": 0.0, "t1": 4.0, "chapter_no": 1, "kind": "doodle", "spec_hash": "h1",
         "spec": {"layout": "left_right", "items": [{"type": "sprite", "name": "gravestone", "text": "VOICESTREAM"}, {"type": "text", "text": "worst possible moment", "emphasis": "red"}, {"type": "arrow", "slot": 4}], "sfx": [{"name": "pop", "at": 0.3}]}},
        {"id": "a1b2c3d4-0000-4000-8000-000000000002", "idx": 2, "t0": 4.0, "t1": 8.0, "chapter_no": 1, "kind": "photo_full", "spec_hash": "h2",
         "spec": {"photo_query": "phone", "move": "push_in", "caption": "A phone on a desk"}, "slots": {"main": {"asset_id": "as1", "file": "photo1", "gate": "pass"}}},
        {"id": "a1b2c3d4-0000-4000-8000-000000000003", "idx": 3, "t0": 8.0, "t1": 11.0, "chapter_no": 2, "kind": "text_card", "spec_hash": "h3",
         "spec": {"text": [{"text": "$29.7B", "role": "big", "emphasis": "red"}, {"text": "spent on a network", "role": "caption"}], "sfx": [{"name": "ding", "at": 0.2}]}},
        {"id": "a1b2c3d4-0000-4000-8000-000000000004", "idx": 4, "t0": 11.0, "t1": 14.0, "chapter_no": 2, "kind": "doodle", "spec_hash": "h4",
         "spec": {"layout": "two_up", "items": [{"type": "photo_card"}, {"type": "sprite", "name": "moneybag", "text": "$9B", "emphasis": "blue"}]}, "slots": {"main": {"asset_id": "as2", "file": "photo2", "gate": "small_only"}}},
        {"id": "a1b2c3d4-0000-4000-8000-000000000005", "idx": 5, "t0": 14.0, "t1": 17.0, "chapter_no": 3, "kind": "timeline", "spec_hash": "h5",
         "spec": {"points": [{"date": "1999", "label": "Launch"}, {"date": "2008", "label": "Shut down"}], "sfx": [{"name": "whoosh", "at": 0.0}]}},
        {"id": "a1b2c3d4-0000-4000-8000-000000000006", "idx": 6, "t0": 17.0, "t1": 20.0, "chapter_no": 3, "kind": "doodle", "spec_hash": "h6",
         "spec": {"layout": "single", "items": [{"type": "sprite", "name": "xmark"}, {"type": "text", "text": "Gone", "slot": 1}]}},
    ]


def photos(folder: Path) -> dict[str, str]:
    folder.mkdir(parents=True, exist_ok=True)
    p1 = folder / "photo1.jpg"
    p2 = folder / "photo2.jpg"
    if not p1.exists():
        fx.detailed(2600, 1700).save(p1, quality=90)
    if not p2.exists():
        fx.phone_on_paper(1400, 1000).save(p2, quality=90)
    return {"photo1": str(p1), "photo2": str(p2)}


def voice(path: Path, duration: float = DURATION, level: float = 0.25) -> Path:
    """Speech-like audio: noisy voiced bursts with pauses where PAUSES says, so loudness gating behaves like speech."""
    rng = np.random.default_rng(3)
    n = int(round(duration * RATE))
    t = np.arange(n) / RATE
    carrier = np.sin(2 * np.pi * 140 * t) * 0.6 + np.sin(2 * np.pi * 280 * t) * 0.25 + rng.normal(0, 0.15, n)
    env = (0.55 + 0.45 * np.sin(2 * np.pi * 3.2 * t)) ** 2
    mask = np.ones(n, dtype=np.float32)
    mask[: int(0.2 * RATE)] = 0
    for a, b in PAUSES:
        mask[int(a * RATE) : int(b * RATE)] = 0
    mask[int((duration - 0.4) * RATE) :] = 0
    x = (carrier * env * mask * level).astype(np.float32)
    return audio.write_wav(path, x)
