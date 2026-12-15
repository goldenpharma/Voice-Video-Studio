"""Phase 8 jobs: asset.ingest (fetch + check a photo or recording), asset.treat (photo card, cut-out, crop, portrait
window) and asset.auto_pick ("Find photos for all"). All run on the CPU pool and cost nothing beyond Modal credit.

Rule 2: these are real photos (free photo sites, uploads, links) — nothing here makes an AI picture.
Rule 18: the quality gate is applied to every photo and its numbers are always reported.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from ..assets import media
from ..assets.fetch import PHOTO_MAX_BYTES, fetch
from ..assets.quality import gate_for, max_draw_width, quality_lines, sharpness
from ..common.errors import JobError

RECORDING_MAX_BYTES = 2 * 1024**3


def _source_file(ctx: Any, data: dict[str, Any], dest_name: str, max_bytes: int) -> Path:
    """The file to check: an upload (signed link from the app) or a photo address on the internet."""
    urls = data.get("file_urls") or {}
    if urls.get("original"):
        return ctx.download(str(urls["original"]), dest_name)
    url = str(data.get("source_url") or "")
    if not url:
        raise JobError("bad_input", "no file or address")
    return fetch(url, ctx.scratch / dest_name, max_bytes=max_bytes)


def check_photo(ctx: Any, src: Path, upload: bool = True) -> dict[str, Any]:
    """Opens, measures and gates one photo; uploads a clean copy (no metadata) and a 440-px preview."""
    im = media.open_image(src)
    width, height = im.size
    sharp = round(sharpness(im), 1)
    gate = gate_for(width, sharp)
    lines = quality_lines(width, sharp)
    out: dict[str, Any] = {
        "kind": "photo",
        "width": width,
        "height": height,
        "sharpness": sharp,
        "gate": gate,
        "gate_message": "\n".join(lines),
        "max_draw_width": max_draw_width(width, gate),
    }
    if upload:
        clean, ctype = media.clean_copy(im, ctx.scratch)
        prev = media.preview(im, ctx.scratch)
        out["original_path"] = ctx.upload(clean, "asset_original", ctype)
        out["preview_path"] = ctx.upload(prev, "asset_preview", "image/jpeg")
        out["bytes"] = clean.stat().st_size
    return out


def _ingest_photo(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    ctx.progress(10, "Downloading the photo")
    src = _source_file(ctx, data, "source.bin", PHOTO_MAX_BYTES)
    ctx.progress(50, "Checking size and sharpness", force=True)
    out = check_photo(ctx, src)
    ctx.progress(95, "Saving the photo", force=True)
    return out


def _ingest_recording(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    urls = data.get("file_urls") or {}
    if not urls.get("original"):
        raise JobError("bad_input", "recordings are uploaded, not linked")
    ctx.progress(5, "Downloading the recording")
    ext = str(data.get("ext") or "mp4").lower()
    src = ctx.download(str(urls["original"]), f"source.{ext if ext in ('mp4', 'mov', 'webm') else 'mp4'}")
    ctx.progress(25, "Reading the recording", force=True)
    info = media.probe(src)
    clean = media.strip_video(src, ctx.scratch)
    post = media.poster(clean, info["duration"], ctx.scratch)
    ctx.progress(45, "Making frames for the editor", force=True)
    key, frames = media.proxy_frames(clean, str(data.get("asset_id") or ctx.job_id))
    ctx.progress(80, "Saving the recording", force=True)
    ctype = {".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm"}.get(clean.suffix, "video/mp4")
    return {
        "kind": "recording",
        "width": info["width"],
        "height": info["height"],
        "fps": info["fps"],
        "duration": info["duration"],
        "gate": "pass",
        "gate_message": f"Recording {info['width']} × {info['height']}, {info['fps']:g} fps",
        "sharpness": None,
        "proxy_key": key,
        "proxy_frames": frames,
        "original_path": ctx.upload(clean, "asset_original", ctype),
        "preview_path": ctx.upload(post, "asset_preview", "image/jpeg"),
        "bytes": clean.stat().st_size,
    }


def ingest(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """asset.ingest: fetch (or take the upload), strip metadata, measure, gate, store original + preview."""
    kind = str(data.get("kind") or "photo")
    out = _ingest_recording(ctx, data) if kind == "recording" else _ingest_photo(ctx, data)
    out["asset_id"] = data.get("asset_id")
    return out


# ---------------------------------------------------------------- asset.treat

TREATMENTS = ("photo_card", "cutout", "crop", "portrait_pan")


def treat(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """asset.treat: makes the photo card or cut-out (PNG), a cropped copy, or the portrait-pan windows."""
    from ..assets import treat as tr

    treatment = str(data.get("treatment") or "")
    if treatment not in TREATMENTS:
        raise JobError("bad_input", "unknown treatment")
    urls = data.get("file_urls") or {}
    if not urls.get("original"):
        raise JobError("input_missing", "no original")
    ctx.progress(10, "Opening the photo")
    im = media.open_image(ctx.download(str(urls["original"]), "original.bin"))
    crop = tr.clean_crop(data.get("crop"))
    im = tr.apply_crop(im, crop)
    out: dict[str, Any] = {"asset_id": data.get("asset_id"), "treatment": treatment, "crop": crop, "note": None, "path": None}
    try:
        if treatment == "photo_card":
            ctx.progress(40, "Making the photo card", force=True)
            img = tr.photo_card(im)
            kind = "asset_card"
        elif treatment == "cutout":
            tol = int(data.get("tolerance") or tr.DEFAULT_TOLERANCE)
            tol = min(60, max(2, tol))
            ctx.progress(40, "Removing the background", force=True)
            img, out["note"] = tr.cutout(im, tol)
            out["tolerance"] = tol
            kind = "asset_cutout"
        elif treatment == "crop":
            ctx.progress(40, "Cropping the photo", force=True)
            img = tr.fit(im.convert("RGB"), 4000)
            kind = "asset_crop"
        else:
            out["windows"] = tr.portrait_windows(im.width, im.height)
            out["width"], out["height"] = im.size
            return out
    except (OSError, ValueError, MemoryError) as e:
        raise JobError("render_failed", type(e).__name__) from e
    ctx.progress(80, "Saving", force=True)
    if kind == "asset_crop":
        dest = ctx.scratch / "crop.jpg"
        img.save(dest, "JPEG", quality=95)
        out["path"] = ctx.upload(dest, kind, "image/jpeg")
    else:
        dest = ctx.scratch / f"{treatment}.png"
        img.save(dest, "PNG", optimize=True)
        out["path"] = ctx.upload(dest, kind, "image/png")
    out["width"], out["height"] = img.size
    return out


# ---------------------------------------------------------------- asset.auto_pick

AUTO_MIN_WIDTH = 2400
# Scenes that show the photo smaller (photo card, cut-out, one half of a pair) take a narrower photo (rule 18:
# "or use them smaller"). Below this even a card would look soft.
AUTO_SMALL_MIN_WIDTH = 1000
AUTO_MAX_CANDIDATES = 5
AUTO_MAX_SCENES = 200
SOURCE_NAMES = {"wikimedia": "Wikimedia Commons", "openverse": "Openverse"}


def _px(n: float) -> str:
    return f"{int(n):,} px"


def _candidates(words: str, small_ok: bool) -> tuple[list[dict[str, Any]], list[str]]:
    """Results wide enough for the scene, Wikimedia first then Openverse, in the sites' own order.
    Returns (candidates, reasons) — the reasons say plainly why the rest were turned down."""
    from ..assets import search

    need = AUTO_SMALL_MIN_WIDTH if small_ok else AUTO_MIN_WIDTH
    found: list[dict[str, Any]] = []
    reasons: list[str] = []
    narrow: list[int] = []
    total = 0
    variants = search.query_variants(words)
    tried: list[str] = []
    for source in search.SOURCES:
        results: list[dict[str, Any]] = []
        failed = False
        # Commons needs every word to match: when the words find nothing, shorter versions are tried.
        for v in variants:
            outcome, why = search.search_with_reason(source, v)
            if outcome is None:
                reasons.append(f"{why or SOURCE_NAMES.get(source, source) + ' did not answer'}.")
                failed = True
                break
            if v not in tried:
                tried.append(v)
            results = [r for r in outcome["results"] if r.get("file_url")]
            if results or outcome["hidden_licence"] or outcome["hidden_people"]:
                break
        if failed and not results:
            continue
        total += len(results)
        ok = [r for r in results if (r["width"] or 0) >= need]
        narrow += [int(r["width"] or 0) for r in results if (r["width"] or 0) < need]
        found += ok
    if total == 0 and tried:
        also = [f'"{t}"' for t in tried[1:]]
        more = f" (also tried {', '.join(also)})" if also else ""
        reasons.append(f'No free photos found for "{words}"{more}. Try other photo words.')
    if narrow:
        widest = max(narrow)
        where = "for a photo card" if small_ok else "for full screen"
        n = len(narrow)
        reasons.append(f"{n} photo{'s' if n != 1 else ''} too small {where} (widest {_px(widest)}, needs {_px(need)}).")
    return found, reasons


class _GeminiCheck:
    """G3: Gemini looks at each photo that passed size and sharpness before it is picked (right subject, no real
    person, no watermark). Paid per look: the spend is reported as it goes and stops at the money the app set aside.
    If Gemini cannot be asked (key, switched off, unknown model, limit), nothing more is picked: a photo is never
    auto-picked unchecked while the check is on."""

    STOPPING = ("bad_key", "key_limited", "gemini_off", "bad_model", "provider_quota", "missing_key")

    def __init__(self, ctx: Any, cfg: dict[str, Any], http: Any = None) -> None:
        from ..assets import photo_check

        self.pc = photo_check
        self.ctx = ctx
        self.model = str(cfg.get("model") or "gemini-2.5-flash")
        self.prices = photo_check.Prices(float(cfg.get("price_in_usd_per_mtok") or 0), float(cfg.get("price_out_usd_per_mtok") or 0))
        self.rate = float(cfg.get("usd_inr_rate") or 95)
        self.budget_inr = float(cfg.get("budget_inr") or 0)
        self.http = http or photo_check.client()
        self.spent_usd = 0.0
        self.looks = 0
        self.stopped: str | None = None
        # A4: the separate Gemini key (Google AI Studio) when the app sent it, else the Google Cloud key.
        self.key_names = ("gemini_api_key", "google_api_key") if cfg.get("key") != "google" else ("google_api_key",)
        self.key_used: str | None = None

    def _key(self) -> str:
        for name in self.key_names:
            try:
                value = self.ctx.key(name)
            except JobError:
                continue
            self.key_used = name
            return value
        raise JobError("missing_key", "no Gemini or Google key was sent with this job")

    def spent_inr(self) -> float:
        return round(self.spent_usd * self.rate, 2)

    def look(self, src: Path, words: str) -> str | None:
        """None when the photo may be picked, else the plain reason it may not."""
        if self.stopped:
            return self.stopped
        if self.spent_inr() >= self.budget_inr:
            self.stopped = "the money set aside for the Gemini photo check was used up, so no more photos were picked"
            return self.stopped
        try:
            v = self.pc.check(media.open_image(src), words, self._key(), self.model, self.http, own_key=self.key_used == "gemini_api_key")
        except JobError as e:
            if e.code in self.STOPPING:
                self.stopped = f"the Gemini photo check could not run ({e.detail or e.code}), so no photos were picked"
                return self.stopped
            return f"Gemini could not check it ({e.detail or e.code})"
        self.looks += 1
        self.spent_usd += self.prices.usd(v.tokens_in, v.tokens_out)
        # Recorded as it goes: if the job fails later, what was already spent is still charged (rule 4).
        self.ctx.usage.update({"cost_usd": round(self.spent_usd, 5), "cost_inr": self.spent_inr(), "units": self.looks, "unit_label": "photo checks"})
        return None if v.ok else v.why


def auto_pick(ctx: Any, data: dict[str, Any]) -> dict[str, Any]:
    """asset.auto_pick ("Find photos for all"): for each scene, search with its words and keep the first result that
    passes licence, width and sharpness >= 90 (up to 5 checked). Full-screen scenes need 2,400 px; scenes that show
    the photo smaller (small_ok) take 1,000 px and up. Scenes with none are left "To find" with the reasons."""
    scenes = [s for s in (data.get("scenes") or []) if isinstance(s, dict) and s.get("scene_id")][:AUTO_MAX_SCENES]
    if not scenes:
        raise JobError("bad_input", "no scenes")
    picks: list[dict[str, Any]] = []
    n = len(scenes)
    cfg = data.get("photo_check")
    gemini = _GeminiCheck(ctx, cfg) if isinstance(cfg, dict) else None
    for i, sc in enumerate(scenes, start=1):
        ctx.progress(int(5 + 90 * (i - 1) / n), f"Finding photos — scene {i} of {n}", force=True)
        words = str(sc.get("words") or "").strip()
        small_ok = sc.get("small_ok") is True
        pick: dict[str, Any] = {"scene_id": sc["scene_id"], "slot": sc.get("slot") or "main", "found": False, "tried": 0, "reasons": []}
        if words:
            cands, why = _candidates(words, small_ok)
            pick["reasons"] += why
        else:
            cands = []
            pick["reasons"].append("This scene has no photo words to search with.")
        for cand in cands[:AUTO_MAX_CANDIDATES]:
            pick["tried"] += 1
            dest = ctx.scratch / f"cand-{i}-{pick['tried']}.bin"
            try:
                src = fetch(cand["file_url"], dest, max_bytes=PHOTO_MAX_BYTES)
                checked = check_photo(ctx, src, upload=False)
            except JobError as e:
                pick["reasons"].append(f"{cand['title']}: could not be downloaded ({e.detail or e.code}).")
                continue
            good = checked["gate"] == "pass" or (small_ok and checked["gate"] == "small_only")
            if not good:
                if checked["sharpness"] < 90:
                    why_one = f"too blurry (sharpness {int(checked['sharpness'])}, needs 90)"
                else:
                    why_one = f"too small for full screen ({_px(checked['width'])}, needs {_px(AUTO_MIN_WIDTH)})"
                pick["reasons"].append(f"{cand['title']}: {why_one}.")
                dest.unlink(missing_ok=True)
                continue
            if gemini:
                no = gemini.look(src, words)
                if no:
                    dest.unlink(missing_ok=True)
                    if gemini.stopped:
                        pick["reasons"].insert(0, f"Not picked: {gemini.stopped}.")
                        break
                    pick["reasons"].append(f"{cand['title']}: {no}.")
                    continue
            stored = check_photo(ctx, src, upload=True)
            dest.unlink(missing_ok=True)
            pick.update(
                {
                    "found": True,
                    "result": {k: cand[k] for k in ("source", "title", "file_url", "page_url", "author", "licence", "licence_url", "credit_line")},
                    **{k: stored[k] for k in ("width", "height", "sharpness", "gate", "gate_message", "original_path", "preview_path", "bytes")},
                }
            )
            break
        picks.append(pick)
    ctx.progress(98, "Saving the picks", force=True)
    out: dict[str, Any] = {"picks": picks, "found": sum(1 for p in picks if p["found"]), "scenes": n}
    if gemini:
        out["photo_check"] = {"looks": gemini.looks, "cost_inr": gemini.spent_inr(), "stopped": gemini.stopped}
    return out
