"""A small comparison-cards project for the Phase 10 tests: two sides, recordings made at test time, one scene per kind."""

from __future__ import annotations

import subprocess
from pathlib import Path

from studio_worker.render import engines

CHAPTERS = [{"no": 1, "title": "Round 1", "t0": 0.0}, {"no": 2, "title": "Round 2", "t0": 30.0}]


def recording(path: Path, seconds: float = 12.0, hue: str = "blue") -> Path:
    """A 1920×1080 test recording whose frames show their own time (testsrc2 + a coloured tint)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        tint = {"blue": "0.2:0.3:0.9", "orange": "0.95:0.55:0.2"}[hue]
        r, g, b = tint.split(":")
        subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"testsrc2=size=1920x1080:rate=30:duration={seconds}",
             "-vf", f"colorchannelmixer=rr={r}:gg={g}:bb={b}", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", str(path)],
            check=True,
        )
    return path


def sides(with_files: bool = False) -> list[dict]:
    out = [
        {"slot": "A", "name": "Claude App", "colour": "blue", "asset_id": "rec-a", "width": 1920, "height": 1080, "duration": 12.0,
         "sections": [{"name": "Step 1", "t0": 0.0, "t1": 4.0}, {"name": "Step 3 — gears", "t0": 6.0, "t1": 9.5}],
         "crops": [{"name": "anchor close-up", "box": {"x0": 600, "y0": 200, "x1": 1320, "y1": 605}}]},
        {"slot": "B", "name": "Claude Code", "colour": "orange", "asset_id": "rec-b", "width": 1920, "height": 1080, "duration": 12.0,
         "sections": [{"name": "Step 1", "t0": 1.0, "t1": 5.0}, {"name": "Finished", "t0": 8.0, "t1": 11.5}], "crops": []},
    ]
    if with_files:
        out[0]["file"], out[1]["file"] = "rec-a", "rec-b"
    return out


def project(footage: dict[str, str] | None = None, allow_missing: bool = False) -> engines.Project:
    return engines.Project("cards", "Prompt To Frame", CHAPTERS, "stick", {}, allow_missing, sides(), footage or {})


SPECS: dict[str, dict] = {
    "title": {"big": "ROUND 1", "sub": "The normal Claude app", "side": "A"},
    "list": {"title": "Self-check, round 2", "quote": "The weight runs into the caption in sections 3 and 4.", "items": ["Reframed every camera move", "Moved the caption lower", "Never watched it through"], "marks": ["check", "check", "cross"]},
    "timers": {"label": "Same prompt, one minute later", "rows": [{"side": "A", "time": "9:41", "status": "done"}, {"side": "B", "time": "15:00+", "status": "still working"}]},
    "bars": {"title": "Time from Enter to finished MP4", "rows": [{"label": "CLAUDE APP", "value": 9.5, "colour": "blue", "text": "under 10 min"}, {"label": "CLAUDE CODE", "value": 17.5, "colour": "orange", "text": "15–20 min"}], "max": 20},
    "meter": {"pct": 78, "label": "Weekly usage meter, right after the app finished", "note": "Both runs used one account at the same time, so the meter can't split them"},
    "counter": {"n": 808, "label": "lines in one script"},
    "score": {"side": "A", "score": "7/10", "rows": [{"kind": "good", "text": "Gears mesh, labels are clear"}, {"kind": "weak", "text": "Flat 2D with shading, pendulum too fast"}, {"kind": "missing", "text": "The small gears behind the dial"}]},
    "prompt": {"text": "Make a 30-second animated explainer video, 16:9, showing how a mechanical clock works. The weight drops, the gears turn, the escapement ticks.", "chip": "Swap the clock for any machine"},
}

LONG = "Supercalifragilisticexpialidocious-and-then-some " * 6


def long_specs() -> dict[str, dict]:
    return {
        "title": {"big": LONG, "sub": LONG, "chip": LONG},
        "list": {"title": LONG, "quote": LONG * 3, "items": [LONG] * 8, "marks": ["check"] * 8, "quote_by": LONG},
        "timers": {"label": LONG, "rows": [{"side": "A", "time": "123:45:67:89", "status": LONG}, {"side": "B", "time": LONG, "status": LONG}, {"side": "C", "time": "1", "status": LONG}]},
        "bars": {"title": LONG, "rows": [{"label": LONG, "value": v, "colour": "red", "text": LONG} for v in (1, 5, 9, 2, 3, 7)]},
        "meter": {"pct": 100, "label": LONG, "note": LONG * 2},
        "counter": {"n": 123456789012, "label": LONG},
        "score": {"side": "B", "score": "10/10 (really, truly)", "note": LONG, "rows": [{"kind": "good", "text": LONG * 2}, {"kind": "weak", "text": LONG}, {"kind": "missing", "text": LONG}]},
        "prompt": {"title": LONG, "text": LONG * 6, "chip": LONG},
    }


def scene(kind: str, spec: dict, idx: int = 1, seconds: float = 4.0, chapter: int = 1, t0: float = 0.0) -> dict:
    return {"id": f"c0000000-0000-4000-8000-{idx:012d}", "idx": idx, "chapter_no": chapter, "t0": t0, "t1": t0 + seconds, "kind": kind, "spec": {**spec, "caption": spec.get("caption", "")}}
