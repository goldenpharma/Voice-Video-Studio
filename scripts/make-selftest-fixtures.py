"""Makes the Self-test's bundled files once (Phase 17). Run from the repo root with the worker's Python:

    worker/.venv/bin/python scripts/make-selftest-fixtures.py

Everything is drawn here by the builder: two abstract test-pattern "photos" (2,600 px wide, sharp, no real
product), two 20-second abstract screen recordings for the comparison look (ffmpeg test patterns with "Run A" /
"Run B"), and three plain grey 1280×720 placeholder thumbnails saying TEST A, TEST B and TEST C.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web/src/lib/selftest/fixtures/files"
FONT = ROOT / "worker/assets/fonts/BarlowCondensed-Bold.ttf"


def photo(path: Path, seed: int) -> None:
    w, h = 2600, 1700
    im = Image.new("RGB", (w, h), (196 - seed * 20, 188, 172 + seed * 10))
    d = ImageDraw.Draw(im)
    for k in range(0, w, 36):
        d.line([(k, 0), (w - k, h)], fill=(30 + (k * (seed + 3)) % 180, 70 + seed * 30, 110), width=5)
    for k in range(0, h, 90):
        d.rectangle([(80 + k, k), (380 + k, 160 + k)], outline=(20, 20, 24), width=7)
    im.save(path, quality=80)


def thumb(path: Path, letter: str) -> None:
    im = Image.new("RGB", (1280, 720), (128, 128, 132))
    d = ImageDraw.Draw(im)
    f = ImageFont.truetype(str(FONT), 220)
    text = f"TEST {letter}"
    box = d.textbbox((0, 0), text, font=f)
    d.text(((1280 - (box[2] - box[0])) / 2, (720 - (box[3] - box[1])) / 2 - box[1]), text, font=f, fill=(245, 245, 245))
    im.save(path, optimize=True)


def recording(path: Path, label: str, pattern: str) -> None:
    card = path.with_suffix(".png")
    im = Image.new("RGBA", (1280, 720), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    f = ImageFont.truetype(str(FONT), 120)
    d.rectangle([(40, 40), (520, 200)], fill=(20, 20, 24, 230))
    d.text((70, 50), label, font=f, fill=(250, 250, 250, 255))
    im.save(card)
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"{pattern}=size=1280x720:rate=30:duration=20", "-i", str(card),
         "-filter_complex", "[0:v][1:v]overlay=0:0,format=yuv420p", "-c:v", "libx264", "-preset", "veryslow", "-crf", "40", "-an", "-movflags", "+faststart", str(path)],
        check=True,
    )
    card.unlink()


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    photo(OUT / "photo-1.jpg", 0)
    photo(OUT / "photo-2.jpg", 1)
    for letter in "ABC":
        thumb(OUT / f"thumb-{letter}.png", letter)
    recording(OUT / "side-a.mp4", "Run A", "testsrc2")
    recording(OUT / "side-b.mp4", "Run B", "smptehdbars")
    for p in sorted(OUT.iterdir()):
        print(p.name, p.stat().st_size)
    return 0


if __name__ == "__main__":
    sys.exit(main())
