"""Phase 15 — upload pack jobs.

thumb.check (CPU, free): reads a thumbnail the owner made in ChatGPT or Gemini (the studio never makes thumbnails —
rule 13): its real width and height, bytes and format, a 64-bit perceptual hash (for the "A and B look almost the
same" warning) and a 246-pixel-wide preview, the size YouTube shows while browsing. The app decides what is OK from
the numbers (exactly 1280 × 720, JPG or PNG, at most 2 MB).

llm.description_bits (CPU, the owner's Claude key): the description's two-line hook, 8–12 tags and a pinned comment
in one call. Every piece is run through the content rules; hits are reported, never removed (the app blocks them).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from ..common.errors import JobError

PREVIEW_WIDTH = 246
FORMATS = {"JPEG": "jpeg", "PNG": "png", "WEBP": "webp", "GIF": "gif"}


def _dct_matrix(n: int) -> np.ndarray:
    k = np.arange(n)[:, None]
    i = np.arange(n)[None, :]
    m = np.cos(np.pi * (2 * i + 1) * k / (2 * n)) * np.sqrt(2.0 / n)
    m[0, :] = np.sqrt(1.0 / n)
    return m


_DCT32 = _dct_matrix(32)


def phash(img: Image.Image) -> str:
    """Perceptual hash: grey 32×32, 2-D DCT, the 8×8 lowest frequencies against their median → 16 hex characters."""
    g = np.asarray(img.convert("L").resize((32, 32), Image.Resampling.LANCZOS), dtype=np.float64)
    d = _DCT32 @ g @ _DCT32.T
    low = d[:8, :8]
    bits = (low > np.median(low)).flatten()
    value = 0
    for b in bits:
        value = (value << 1) | int(b)
    return f"{value:016x}"


def hamming(a: str, b: str) -> int:
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def thumb_check(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    urls = data.get("file_urls") or {}
    if not urls.get("thumb"):
        raise JobError("input_missing", "no thumbnail")
    ext = str(data.get("ext") or "png").lower()
    ctx.progress(20, "Checking the thumbnail", force=True)
    local = Path(ctx.download(str(urls["thumb"]), f"thumb.{ext if ext in ('png', 'jpg', 'jpeg') else 'bin'}"))
    size = local.stat().st_size
    try:
        with Image.open(local) as im:
            fmt = FORMATS.get(str(im.format or "").upper(), "other")
            width, height = im.size
            im.load()
            rgb = im.convert("RGB")
    except (OSError, ValueError) as e:
        raise JobError("image_unreadable", "the thumbnail could not be read") from e
    ctx.progress(60, "Making the browse-size preview")
    h = phash(rgb)
    pw = PREVIEW_WIDTH
    ph = max(1, round(height * pw / max(1, width)))
    preview = rgb.resize((pw, ph), Image.Resampling.LANCZOS)
    out = Path(ctx.scratch) / "thumb-preview.jpg"
    preview.save(out, "JPEG", quality=88)
    preview_path = ctx.upload(out, "thumb_preview", "image/jpeg")
    return {
        "thumbnail_id": data.get("thumbnail_id"),
        "width": width,
        "height": height,
        "bytes": size,
        "format": fmt,
        "phash": h,
        "preview_path": preview_path,
    }


def description_bits(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    from ..llm import schemas
    from ..llm.client import ClaudeClient
    from ..llm.content_rules import find_hits
    from ..llm.prompts import clip, fill, system_prompt
    from . import llm as llm_jobs

    channel = data.get("channel")
    if not isinstance(channel, dict):
        raise JobError("bad_input", "channel profile missing")
    script = str(data.get("script") or "").strip()
    title = str(data.get("title") or "").strip()
    if not script and not title:
        raise JobError("bad_input", "no script or title")

    def check(ans: Any) -> str | None:
        hook = str(ans["hook"]).strip()
        if len([ln for ln in hook.splitlines() if ln.strip()]) > 2:
            return "the hook must be at most 2 lines"
        tags = [str(t).strip() for t in ans["tags"]]
        if any("," in t or t.startswith("#") for t in tags):
            return "tags must have no commas and no #"
        if sum(len(t) + (2 if " " in t else 0) for t in tags) + len(tags) - 1 >= 500:
            return "the tags together must be under 500 characters"
        return None

    client = ClaudeClient.for_job(ctx, data, sender=llm_jobs.SENDER)
    ctx.progress(20, "Asking Claude for the hook, tags and pinned comment", force=True)
    chapters = [str(c).strip() for c in (data.get("chapters") or []) if str(c).strip()]
    prompt = fill(
        "description_bits",
        {
            "title": clip(title, 200) or "(none yet)",
            "language": "Tamil" if data.get("language") == "ta" else "English (United States)",
            "chapters": "; ".join(chapters[:30]) or "(none)",
            "default_tags": ", ".join(str(t) for t in (data.get("default_tags") or [])[:20]) or "(none)",
            "script": clip(script, 12000) or "(no script)",
        },
    )
    out = client.ask_json(system_prompt(channel), prompt, schemas.DESCRIPTION_BITS, max_tokens=int(data.get("max_tokens") or 1200), check=check)
    hook = "\n".join(ln.strip() for ln in str(out["hook"]).splitlines() if ln.strip())
    tags = list(dict.fromkeys(str(t).strip() for t in out["tags"] if str(t).strip()))
    pinned = str(out["pinned_comment"]).strip()
    labels = list(dict.fromkeys(h["label"] for text in [hook, pinned, *tags] for h in find_hits(text)))
    report = client.report()
    ctx.usage = report
    return {"hook": hook, "tags": tags, "pinned_comment": pinned, "content_labels": labels, "want": data.get("want") or [], "usage": report}
