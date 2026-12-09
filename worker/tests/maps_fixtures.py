"""Fixture scenes for the maps look (Phase 10): one per kind, a photo on disk, and very long strings."""

from __future__ import annotations

from pathlib import Path

from studio_worker.render import engines
from tests import image_fixtures as imf

CHAPTERS = [{"no": 1, "title": "The Last Road"}, {"no": 2, "title": "Into the Steppe"}]

SPECS: dict[str, dict] = {
    "map_region": {"regions": ["Kazakhstan", "Uzbekistan"], "label": "The Aral Basin", "view_from": "world", "view_to": "fit", "source_line": "Natural Earth"},
    "map_route": {"stops": [{"place": "Istanbul"}, {"place": "Tehran"}, {"place": "Samarkand"}, {"place": "Kashgar", "label": "Kashgar"}], "view_from": "fit", "view_to": "fit"},
    "photo_full": {"move": "push_in", "caption": "The old caravan road near Bukhara"},
    "photo_pair": {"caption": "Then and now"},
    "date_card": {"date": "1868", "label": "Russian troops enter Samarkand"},
    "quote_card": {"quote": "The road was older than every empire that claimed it.", "source": "Travel diary, 1902"},
    "title_card": {"big": "The Vanishing Road", "sub": "Chapter one"},
}

LONG = "An extraordinarily long label that keeps going and going well past anything that could fit on a single map"


def photos(tmp: Path) -> dict[str, str]:
    tmp.mkdir(parents=True, exist_ok=True)
    a = imf.save(imf.detailed(2600, 1700, seed=3), tmp / "wide.jpg")
    b = imf.save(imf.detailed(900, 600, seed=5), tmp / "narrow.jpg")
    return {"wide": str(a), "narrow": str(b)}


def project(files: dict[str, str] | None = None, allow_missing: bool = False) -> engines.Project:
    return engines.Project("maps", "The Vanishing Road", CHAPTERS, "stick", files or {}, allow_missing)


def scene(kind: str, spec: dict, idx: int = 1, seconds: float = 4.0, chapter: int = 1, slots: dict | None = None) -> dict:
    return {"id": f"s{idx}", "kind": kind, "spec": spec, "t0": 0.0, "t1": seconds, "chapter_no": chapter, "slots": slots or {}}


def slots_for(kind: str) -> dict:
    if kind == "photo_full":
        return {"main": {"file": "wide"}}
    if kind == "photo_pair":
        return {"a": {"file": "wide"}, "b": {"file": "narrow"}}
    return {}
