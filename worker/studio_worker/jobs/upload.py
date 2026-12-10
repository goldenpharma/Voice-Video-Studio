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


# ---------------------------------------------------------------- Phase 16: the hand-off zip (upload.pack_zip, CPU, free)

PACK_TEXTS = ("description.txt", "tags.txt", "titles.txt", "transcript.txt", "pinned-comment.txt", "settings.txt", "credits.txt")


def _safe_stem(s: str) -> str:
    import re

    return re.sub(r"[^\w.-]+", "-", s or "").strip("-.")[:80] or "video"


def _ext_of(url: str, default: str) -> str:
    from urllib.parse import urlparse

    p = urlparse(url).path.lower()
    for ext in ("png", "jpg", "jpeg", "mp4"):
        if p.endswith("." + ext):
            return "jpg" if ext == "jpeg" else ext
    return default


def pack_zip(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """"Download everything (zip)" for the YouTube Studio hand-off: the video, thumbnails A/B/C and the text files
    (description, tags, titles, transcript, pinned comment, settings, credits). Stored, not compressed — the MP4 does
    not shrink. No subtitles file (rule 14: Studio's Auto-sync is used)."""
    import zipfile

    urls = data.get("file_urls") or {}
    if not urls.get("video"):
        raise JobError("input_missing", "the video was deleted")
    stem = _safe_stem(str(data.get("stem") or "video"))
    texts = data.get("texts") if isinstance(data.get("texts"), dict) else {}
    out = ctx.scratch / "upload-pack.zip"
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_STORED) as z:
        ctx.progress(5, "Fetching the video", force=True)
        z.write(ctx.download(str(urls["video"]), "video.mp4"), f"{stem}.mp4")
        slots = [s for s in ("A", "B", "C") if urls.get(f"thumb_{s}")]
        for k, slot in enumerate(slots):
            ctx.progress(60 + 25 * k / max(1, len(slots)), f"Adding thumbnail {slot}", force=True)
            url = str(urls[f"thumb_{slot}"])
            ext = _ext_of(url, "jpg")
            z.write(ctx.download(url, f"thumb_{slot}.{ext}"), f"thumbnail-{slot}.{ext}")
        ctx.progress(90, "Adding the text files", force=True)
        for name in PACK_TEXTS:
            value = texts.get(name)
            if isinstance(value, str):
                z.writestr(name, value.replace("\r\n", "\n"))
    path = ctx.upload(out, "upload_zip", "application/zip")
    return {"upload_id": data.get("upload_id"), "zip_path": path, "thumbnails": len(slots), "summary": f"Hand-off zip ready: video, {len(slots)} thumbnail(s) and {len([n for n in PACK_TEXTS if isinstance(texts.get(n), str)])} text files."}


# ---------------------------------------------------------------- Phase 16: direct upload (youtube.upload, CPU)

YT_HTTP: Any = None  # tests put a recorded YouTube here


def youtube_upload(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """Uploads the finished video to YouTube as private with a publish time, then sets thumbnail A. The app only
    sends this job when the owner has ticked "Audit approved" (rule 15). Title A only; B and C stay for Studio's
    A/B test (rule 13). No captions are pushed (rule 14)."""
    import os

    from ..youtube.client import YouTube, metadata

    from ..common import pretend

    if pretend.on() or data.get("is_test") is True:  # Self-test videos are never uploaded (Phase 17)
        raise JobError("bad_input", "test videos are never uploaded")
    # Defence in depth (rule 15): the app puts this in the signed request only after checking "Audit approved".
    # Without it nothing is sent to YouTube (an unaudited API upload is locked private for good).
    if data.get("audit_approved") is not True:
        raise JobError("audit_off", "direct upload is switched off until the YouTube audit is approved")
    urls = data.get("file_urls") or {}
    if not urls.get("video"):
        raise JobError("input_missing", "the video was deleted")
    if not str(data.get("title") or "").strip() or not str(data.get("publish_at") or "").strip():
        raise JobError("input_missing", "title or publish time missing")
    token = ctx.key("youtube_access_token")
    http = YT_HTTP
    if http is None and os.environ.get("YOUTUBE_MOCK") == "1":
        from ..youtube.mock import FakeYouTube

        http = FakeYouTube().client()
    yt = YouTube(token, http)

    ctx.progress(2, "Fetching the video", force=True)
    video = ctx.download(str(urls["video"]), "video.mp4")
    session = yt.start_session(metadata(data), video.stat().st_size)
    body = yt.upload(session, video, lambda pct: ctx.progress(5 + 0.85 * pct, f"Uploading to YouTube — {int(pct)}%"))
    video_id = str(body.get("id") or "")
    if not video_id:
        raise JobError("yt_rejected", "no video id")

    thumb_ok = False
    if urls.get("thumb"):
        ctx.progress(93, "Setting thumbnail A", force=True)
        ext = "png" if data.get("thumb_ext") == "png" else "jpg"
        thumb_ok = yt.set_thumbnail(video_id, ctx.download(str(urls["thumb"]), f"thumb.{ext}"), ext)
    summary = "Scheduled on YouTube." + ("" if thumb_ok else " Set thumbnail A in YouTube Studio (YouTube did not take it).")
    return {"upload_id": data.get("upload_id"), "video_id": video_id, "thumbnail_set": thumb_ok, "summary": summary}
