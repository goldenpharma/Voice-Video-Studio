"""Mock AI adapter (tests, builder machines): a soft gradient picture and a colour-bars clip. Costs nothing real,
but reports the same usage shape as RunPod so the money path is exercised."""

from __future__ import annotations

import hashlib
import io
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

from ..common.errors import JobError
from .base import Generated, Usage


def _colours(prompt: str, seed: int | None) -> tuple[np.ndarray, np.ndarray]:
    h = hashlib.sha1(f"{prompt}|{seed}".encode("utf-8")).digest()
    a = np.array([60 + h[0] % 150, 60 + h[1] % 150, 60 + h[2] % 150], dtype=np.float32)
    b = np.array([60 + h[3] % 150, 60 + h[4] % 150, 60 + h[5] % 150], dtype=np.float32)
    return a, b


def gradient(width: int, height: int, prompt: str = "", seed: int | None = None) -> Image.Image:
    a, b = _colours(prompt, seed)
    x = np.linspace(0, 1, width, dtype=np.float32)[None, :, None]
    y = np.linspace(0, 1, height, dtype=np.float32)[:, None, None]
    k = (x * 0.6 + y * 0.4)
    arr = a * (1 - k) + b * k
    # A few soft discs so the picture has detail (sharpness) like a real painting would.
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    for n in range(5):
        cx, cy = width * (0.15 + 0.17 * n), height * (0.3 + 0.1 * (n % 3))
        r = min(width, height) * 0.12
        m = np.clip(1 - np.hypot(xx - cx, yy - cy) / r, 0, 1)[..., None]
        arr = arr * (1 - 0.5 * m) + (255 - a) * 0.5 * m
    return Image.fromarray(np.clip(arr + 0.5, 0, 255).astype(np.uint8), "RGB")


class MockAdapter:
    name = "mock"

    def price_key(self, kind: str) -> str:
        return "runpod.image" if kind == "picture" else "runpod.video_second"

    def generate_image(self, prompt: str, width: int, height: int, seed: int | None) -> Generated:
        if "mock-refuse" in prompt:
            raise JobError("provider_refused", "mock refusal")
        buf = io.BytesIO()
        gradient(width, height, prompt, seed).save(buf, "PNG")
        return Generated(buf.getvalue(), "png", Usage("mock-image", cost_usd=0.005))

    def generate_video(self, prompt: str, seconds: float, start_image: Path | None, seed: int | None) -> Generated:
        if "mock-refuse" in prompt:
            raise JobError("provider_refused", "mock refusal")
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "clip.mp4"
            src = ["-f", "lavfi", "-i", f"smptebars=size=1280x720:rate=24:duration={float(seconds):.2f}"]
            r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *src, "-c:v", "libx264", "-pix_fmt", "yuv420p", str(out)], capture_output=True, timeout=120, check=False)
            if r.returncode != 0 or not out.exists():
                raise JobError("render_failed", "mock clip could not be made")
            return Generated(out.read_bytes(), "mp4", Usage("mock-video", cost_usd=round(0.06 * float(seconds), 4), seconds=float(seconds)))
