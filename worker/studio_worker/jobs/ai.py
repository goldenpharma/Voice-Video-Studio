"""Phase 11 jobs: AI pictures and AI video clips through one adapter (RunPod; `AI_MOCK=1` for local work and tests).

- ai.picture: one picture, or a batch ("Paint all missing"). Each PNG is uploaded as `ai_picture` with a small
  `ai_preview`. A batch keeps going when one prompt is refused, and stops when the service stops answering
  (what was made is kept). The app reserved the whole batch before sending; the real cost of what was made is reported
  (`usage.cost_inr`), so the unused part goes back.
- ai.clip: one clip (polls up to 10 minutes), re-encoded to 1920×1080, 30 fps (a gentle Lanczos upscale), no sound,
  uploaded as `ai_clip` with a poster `ai_preview`.
- ai.key_test: Settings → RunPod → Test (free): the picture endpoint's health.

Both re-run the content check and the rule-2 product check before anything is sent (rule 2: real products must be real
photos). There is NO check, guard, negative prompt or added wording for people, faces or animals.
"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

from ..ai import adapter_for
from ..assets import media
from ..common.errors import JobError
from ..llm.content_rules import find_hits
from ..scenes.content import DEVICE_TERMS, find_products

KEY = "runpod_api_key"
PICTURE_SIZE = (1344, 768)
CLIP_MIN, CLIP_MAX = 4.0, 8.0


def _key(ctx: Any) -> str | None:
    try:
        return ctx.key(KEY)
    except JobError:
        return None


def _adapter(ctx: Any, data: dict[str, Any]) -> Any:
    endpoints = data.get("endpoints") if isinstance(data.get("endpoints"), dict) else {}
    import os

    from ..common import pretend

    mock = os.environ.get("AI_MOCK") == "1" or data.get("provider") == "mock" or pretend.on()
    key = None if mock else _key(ctx)
    if not mock and not key:
        raise JobError("missing_key", "runpod_api_key was not sent with this job")
    return adapter_for(str(data.get("provider") or "runpod"), key, {k: str(v) for k, v in endpoints.items()})


def prompt_problem(prompt: str, products: list[str]) -> str | None:
    """content_blocked / product_named / None. People, faces and animals are never a problem."""
    if find_hits(prompt):
        return "content_blocked"
    if find_products(prompt, DEVICE_TERMS + [p for p in products if isinstance(p, str) and len(p.strip()) >= 2]):
        return "product_named"
    return None


def _rate(data: dict[str, Any]) -> float:
    try:
        return max(0.0, float(data.get("usd_inr_rate") or 95))
    except (TypeError, ValueError):
        return 95.0


def _price(data: dict[str, Any], key: str, default: float) -> float:
    try:
        v = float(data.get(key))  # type: ignore[arg-type]
        return v if v >= 0 else default
    except (TypeError, ValueError):
        return default


def _once_more(fn: Any) -> Any:
    """Only a submit the service never took (no job id: `provider_unreachable`) is tried once more — it cost nothing.

    Once RunPod has accepted a job (and may charge for it) the adapter raises `provider_failed` / `provider_timeout`
    instead, so a paid run is never sent twice on one reserve.
    """
    try:
        return fn()
    except JobError as e:
        if e.code != "provider_unreachable":
            raise
        return fn()


# ---------------------------------------------------------------- pictures


def picture(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    items = [i for i in (data.get("items") or []) if isinstance(i, dict)][:300]
    if not items:
        raise JobError("bad_input", "no pictures asked for")
    products = [str(p) for p in (data.get("products") or [])]
    width, height = int(data.get("width") or PICTURE_SIZE[0]), int(data.get("height") or PICTURE_SIZE[1])
    price = _price(data, "price_usd", 0.005)
    rate = _rate(data)
    adapter = _adapter(ctx, data)
    out: list[dict[str, Any]] = []
    spent = 0.0
    made = 0
    stopped: str | None = None
    total = len(items)
    for n, it in enumerate(items, start=1):
        gid = str(it.get("generation_id") or "")
        prompt = str(it.get("prompt") or "").strip()[:3000]
        row: dict[str, Any] = {"generation_id": gid, "scene_id": it.get("scene_id")}
        if stopped:
            out.append({**row, "status": "skipped"})
            continue
        ctx.progress(5 + 90 * (n - 1) / total, f"Painting — picture {n} of {total}" if total > 1 else "Painting — about 20 seconds", force=True)
        bad = prompt_problem(prompt, products) if prompt else "bad_input"
        if bad:
            out.append({**row, "status": "refused", "code": bad})
            continue
        try:
            seed = it.get("seed")
            g = _once_more(lambda: adapter.generate_image(prompt, width, height, int(seed) if isinstance(seed, (int, float)) else None))
        except JobError as e:
            if e.code == "provider_refused":
                out.append({**row, "status": "refused", "code": "provider_refused"})
                continue
            if total == 1 or made == 0 and n == total:
                raise
            if made == 0 and e.code in ("bad_key", "provider_quota", "missing_key"):
                raise
            stopped = e.code
            out.append({**row, "status": "failed", "code": e.code})
            continue
        png = ctx.scratch / f"picture-{n}.png"
        png.write_bytes(g.data)
        try:
            im = media.open_image(png)
        except JobError as e:
            raise JobError("provider_failed", "the picture could not be read") from e
        clean = ctx.scratch / f"picture-{n}-clean.png"
        im.convert("RGB").save(clean, "PNG")
        prev = media.preview(im, ctx.scratch, name=f"preview-{n}.jpg")
        cost = g.usage.cost_usd if g.usage.cost_usd is not None else price
        spent += cost
        made += 1
        # Recorded as it goes: if a later picture fails the job, what was already made is still charged (rule 4).
        ctx.usage.update({"cost_usd": round(spent, 5), "cost_inr": round(spent * rate, 2), "units": made, "unit_label": "pictures"})
        out.append(
            {
                **row,
                "status": "done",
                "path": ctx.upload(clean, "ai_picture", "image/png"),
                "preview_path": ctx.upload(prev, "ai_preview", "image/jpeg"),
                "width": im.width,
                "height": im.height,
                "model": g.usage.model,
                "cost_usd": round(cost, 5),
                "cost_inr": round(cost * rate, 2),
            }
        )
    if made == 0:
        refused = [o for o in out if o["status"] == "refused"]
        if refused and len(refused) == len(out):
            code = refused[0].get("code")
            raise JobError("content_blocked" if code == "content_blocked" else "product_named" if code == "product_named" else "provider_refused", "every prompt was refused")
        raise JobError(stopped or "provider_unreachable", "no picture was made")
    ctx.usage.update({"cost_usd": round(spent, 5), "cost_inr": round(spent * rate, 2), "units": made, "unit_label": "pictures"})
    left = sum(1 for o in out if o["status"] in ("skipped", "failed"))
    return {"items": out, "made": made, "left": left, "summary": f"{made} AI picture{'s' if made != 1 else ''} painted."}


# ---------------------------------------------------------------- clips


def to_1080p(src: Path, dest: Path, seconds: float) -> Path:
    """1920×1080 cover, 30 fps, no sound (a gentle Lanczos upscale from 720p)."""
    vf = "scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,fps=30,format=yuv420p"
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-t", f"{seconds:.3f}", "-vf", vf, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-movflags", "+faststart", str(dest)],
        capture_output=True,
        timeout=900,
        check=False,
    )
    if r.returncode != 0 or not dest.exists():
        raise JobError("provider_failed", "the clip could not be read")
    return dest


def clip(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    prompt = str(data.get("prompt") or "").strip()[:3000]
    if len(prompt) < 3:
        raise JobError("bad_input", "no prompt")
    bad = prompt_problem(prompt, [str(p) for p in (data.get("products") or [])])
    if bad:
        raise JobError(bad, "prompt refused before sending")
    try:
        seconds = float(data.get("seconds") or 5)
    except (TypeError, ValueError):
        seconds = 5.0
    seconds = max(CLIP_MIN, min(CLIP_MAX, seconds))
    urls = data.get("file_urls") or {}
    start = ctx.download(str(urls["start"]), "start.png") if urls.get("start") else None
    adapter = _adapter(ctx, data)
    ctx.progress(5, "Making the AI clip — this can take a few minutes", force=True)
    seed = data.get("seed")
    g = _once_more(lambda: adapter.generate_video(prompt, seconds, start, int(seed) if isinstance(seed, (int, float)) else None))
    price = _price(data, "price_usd_per_second", 0.06)
    cost = g.usage.cost_usd if g.usage.cost_usd is not None else round(price * seconds, 4)
    rate = _rate(data)
    ctx.usage.update({"cost_usd": round(cost, 5), "cost_inr": round(cost * rate, 2), "units": seconds, "unit_label": "seconds"})
    raw = ctx.scratch / "raw.mp4"
    raw.write_bytes(g.data)
    ctx.progress(80, "Making the clip full size", force=True)
    try:
        info = media.probe(raw)
    except JobError as e:
        raise JobError("provider_failed", "the clip could not be read") from e
    final = to_1080p(raw, ctx.scratch / "clip.mp4", min(seconds, info["duration"] or seconds))
    out = media.probe(final)
    poster = media.poster(final, out["duration"], ctx.scratch)
    ctx.progress(95, "Saving the clip", force=True)
    return {
        "generation_id": data.get("generation_id"),
        "scene_id": data.get("scene_id"),
        "status": "done",
        "path": ctx.upload(final, "ai_clip", "video/mp4"),
        "preview_path": ctx.upload(poster, "ai_preview", "image/jpeg"),
        "width": out["width"],
        "height": out["height"],
        "fps": out["fps"],
        "duration_seconds": out["duration"],
        "model": g.usage.model,
        "cost_usd": round(cost, 5),
        "cost_inr": round(cost * rate, 2),
        "summary": "AI clip made.",
    }


def key_test(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    ctx.progress(30, "Testing the RunPod key", force=True)
    adapter = _adapter(ctx, data)
    if not hasattr(adapter, "check"):
        return {"ok": True, "endpoint": "mock", "workers_ready": 1}
    return adapter.check()


