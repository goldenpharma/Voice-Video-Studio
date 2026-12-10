"""Free photo search for "Find photos for all" (Phase 8). Mirrors web/src/lib/photo-search-core.ts exactly; both
are checked against the recorded answers in shared/photo-search/.

- Keeps only public domain, CC0, CC BY and CC BY-SA (no NC, ND, GFDL-only or fair use).
- Hides Commons files categorised as a portrait of a named person. Nothing else about people, faces or animals is
  filtered (rule 1 was removed by the owner).
- Neither source needs a key. A generic User-Agent, no personal details.
"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlencode

import httpx

from . import fetch as fetch_mod

MIN_RESULT_WIDTH = 1200
RESULTS_WANTED = 30
SOURCES = ("wikimedia", "openverse")
SOURCE_NAMES = {"wikimedia": "Wikimedia Commons", "openverse": "Openverse"}
_BITMAP = re.compile(r"^image/(jpeg|png|webp|tiff)$")
_ENTITIES = {"amp": "&", "quot": '"', "#39": "'", "apos": "'", "nbsp": " ", "lt": "<", "gt": ">"}


def strip_html(v: Any) -> str:
    s = "" if v is None else str(v)
    s = re.sub(r"<[^>]*>", " ", s)
    s = re.sub(r"&(amp|quot|#39|apos|nbsp|lt|gt);", lambda m: _ENTITIES.get(m.group(1), ""), s)
    s = re.sub(r"&#(\d+);", lambda m: chr(int(m.group(1))), s)
    return re.sub(r"\s+", " ", s).strip()


def licence_of(short_name: str, code: str = "", non_free: bool = False) -> tuple[str, str] | None:
    """(key, label) or None when the licence does not allow use in a monetised video."""
    s = f"{short_name} {code}".lower()
    if non_free or re.search(r"fair use|non-free|nonfree", s):
        return None
    if re.search(r"(^|[\s-])nc([\s-]|$)|noncommercial|non-commercial", s):
        return None
    if re.search(r"(^|[\s-])nd([\s-]|$)|noderiv|no-deriv", s):
        return None
    m = re.search(r"(\d+(?:\.\d+)?)", s)
    version = m.group(1) if m else None
    if re.search(r"cc0|cc-zero|publicdomain/zero", s):
        return ("cc0", "CC0")
    if re.search(r"public domain|(^|\s)pd($|[\s-])|(^|\s)pdm($|\s)", s):
        return ("pd", "Public domain")
    if re.search(r"by-sa|by sa", s):
        return ("by-sa", f"CC BY-SA {version}" if version else "CC BY-SA")
    if re.search(r"(^|\s)(cc[- ])?by($|[\s-])", s):
        return ("by", f"CC BY {version}" if version else "CC BY")
    return None


def is_named_person_portrait(categories: str, description: str) -> bool:
    cats = [c.strip().lower() for c in categories.split("|")]
    if any("births" in c or "deaths" in c or c.startswith("portraits of") or "people by name" in c for c in cats):
        return True
    return re.search(r"\bportrait of\b", description, re.IGNORECASE) is not None


def short_url(url: str) -> str:
    return re.sub(r"^//", "", re.sub(r"^https?://", "", url, flags=re.IGNORECASE))


def credit_line(title: str, author: str, licence: str, page_url: str, source_name: str) -> str:
    who = f"photo by {author}" if author else f"photo from {source_name}"
    parts = [f"{title} — {who}", licence, short_url(page_url) if page_url else ""]
    return ", ".join(p for p in parts if p)[:500]


def _file_title(raw: str) -> str:
    s = re.sub(r"^File:", "", raw, flags=re.IGNORECASE)
    s = re.sub(r"\.[a-z0-9]{2,5}$", "", s, flags=re.IGNORECASE)
    return s.replace("_", " ").strip()


def _num(v: Any) -> int | None:
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    return round(n) if n > 0 and n == n and n != float("inf") else None


def _empty() -> dict[str, Any]:
    return {"results": [], "hidden_licence": 0, "hidden_people": 0}


def parse_wikimedia(data: Any) -> dict[str, Any]:
    pages = ((data or {}).get("query") or {}).get("pages") or {}
    out = _empty()
    for p in sorted(pages.values(), key=lambda x: x.get("index") or 0):
        infos = p.get("imageinfo") or []
        if not infos:
            continue
        info = infos[0]
        mime = str(info.get("mime") or "")
        if not _BITMAP.match(mime):
            continue
        meta = info.get("extmetadata") or {}

        def m(k: str) -> str:
            return strip_html((meta.get(k) or {}).get("value"))

        description = m("ImageDescription")
        if is_named_person_portrait(m("Categories"), description):
            out["hidden_people"] += 1
            continue
        lic = licence_of(m("LicenseShortName"), m("License"), m("NonFree") == "true")
        if not lic:
            out["hidden_licence"] += 1
            continue
        title = (m("ObjectName") or _file_title(str(p.get("title") or "")))[:300]
        author = m("Artist")[:300]
        page_url = str(info.get("descriptionurl") or "")
        width = _num(info.get("width"))
        out["results"].append(
            {
                "id": f"wikimedia:{p.get('pageid', title)}",
                "source": "wikimedia",
                "title": title,
                "file_url": str(info.get("url") or ""),
                "page_url": page_url,
                "width": width,
                "height": _num(info.get("height")),
                "licence": lic[1],
                "licence_key": lic[0],
                "licence_url": m("LicenseUrl") or None,
                "author": author,
                "credit_line": credit_line(title, author, lic[1], page_url, SOURCE_NAMES["wikimedia"]),
                "too_small": width is not None and width < MIN_RESULT_WIDTH,
            }
        )
    return out


def parse_openverse(data: Any) -> dict[str, Any]:
    items = (data or {}).get("results") or []
    out = _empty()
    for it in items:
        ft = str(it.get("filetype") or "").lower()
        if ft and ft not in ("jpg", "jpeg", "png", "webp", "tif", "tiff"):
            continue
        code = str(it.get("license") or "").lower()
        version = str(it.get("license_version") or "")
        lic = licence_of("public domain" if code == "pdm" else f"cc {code} {version}", "")
        if not lic:
            out["hidden_licence"] += 1
            continue
        title = (strip_html(it.get("title")) or "Untitled photo")[:300]
        author = strip_html(it.get("creator"))[:300]
        page_url = str(it.get("foreign_landing_url") or "")
        width = _num(it.get("width"))
        out["results"].append(
            {
                "id": f"openverse:{it.get('id', title)}",
                "source": "openverse",
                "title": title,
                "file_url": str(it.get("url") or ""),
                "page_url": page_url,
                "width": width,
                "height": _num(it.get("height")),
                "licence": lic[1],
                "licence_key": lic[0],
                "licence_url": str(it["license_url"]) if it.get("license_url") else None,
                "author": author,
                "credit_line": credit_line(title, author, lic[1], page_url, SOURCE_NAMES["openverse"]),
                "too_small": width is not None and width < MIN_RESULT_WIDTH,
            }
        )
    return out


def search_url(source: str, words: str) -> str:
    q = words.strip()[:120]
    if source == "wikimedia":
        params = {
            "action": "query",
            "format": "json",
            "formatversion": "1",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrsearch": f"{q} filetype:bitmap",
            "gsrlimit": str(RESULTS_WANTED),
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
            "iiurlwidth": "440",
            "origin": "*",
        }
        return f"https://commons.wikimedia.org/w/api.php?{urlencode(params)}"
    return f"https://api.openverse.org/v1/images/?{urlencode({'q': q, 'license_type': 'commercial', 'page_size': str(RESULTS_WANTED)})}"


def parse_for(source: str, data: Any) -> dict[str, Any]:
    return parse_wikimedia(data) if source == "wikimedia" else parse_openverse(data)


def search(source: str, words: str) -> dict[str, Any] | None:
    """One search; None when the site does not answer (auto-pick then tries the next source)."""
    if not words.strip():
        return _empty()
    try:
        with fetch_mod.api_client() as http:
            res = http.get(search_url(source, words), headers={"User-Agent": fetch_mod.USER_AGENT}, timeout=20.0)
            if res.status_code >= 400:
                return None
            return parse_for(source, res.json())
    except (httpx.HTTPError, ValueError):
        return None

