"""Content check v2 for scene plans (Phase 7). Same rules as web/src/lib/content-check.ts.

- Content rules (gambling, alcohol, dating, magic or fortune telling, idol stories, immodest images, riba) block.
- Rule 2: an AI picture/clip prompt naming a real product or brand is blocked (switch the scene to a real photo).
- There is NO check for people, faces or animals.
"""

from __future__ import annotations

import re
from typing import Any

from ..llm.content_rules import find_hits
from .schema_data import DEVICES

DEVICE_TERMS: list[str] = list(DEVICES["terms"])
RIBA_WEB = "riba (interest-based) products"
RIBA_SCREEN = "interest-based (riba) products"

_PATTERNS = [
    re.compile(r"(?<![^\W_])[a-z]+[A-Z][A-Za-z0-9]*(?![^\W_])"),
    re.compile(r"(?<![^\W_])[A-Z][A-Za-z]*-[A-Z][A-Za-z0-9]+(?![^\W_])"),
    re.compile(r"(?<![^\W_])[A-Z]{1,3}\d{1,4}[a-z]?(?![^\W_])"),
    re.compile(r"(?<![^\W_])[A-Z][a-z]+[A-Z][A-Za-z]+(?![^\W_])"),
]


def script_products(script: str) -> list[str]:
    out: list[str] = []
    for rx in _PATTERNS:
        for m in rx.finditer(script or ""):
            if m.group(0) not in out:
                out.append(m.group(0))
    return out[:200]


def product_terms(brand_terms: list[str] | None = None, script: str = "") -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for t in DEVICE_TERMS + [b.strip() for b in (brand_terms or []) if len(b.strip()) >= 2] + script_products(script):
        if t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
    return out


def _term_re(t: str) -> re.Pattern[str]:
    return re.compile(r"(?<![^\W_])" + r"[\s-]+".join(re.escape(w) for w in re.split(r"[\s-]+", t.strip())) + r"(?![^\W_])", re.I)


def find_products(text: str, terms: list[str]) -> list[str]:
    if not (text or "").strip():
        return []
    found: list[str] = []
    for t in sorted(terms, key=len, reverse=True):
        if _term_re(t).search(text) and not any(t.lower() in f.lower() for f in found):
            found.append(t)
    return found


def check_content(text: str, ai: bool = False, products: list[str] | None = None) -> dict[str, Any]:
    hits = find_hits(text or "")
    labels = list(dict.fromkeys(RIBA_SCREEN if h["label"] == RIBA_WEB else h["label"] for h in hits))
    found = find_products(text or "", products if products is not None else DEVICE_TERMS) if ai else []
    return {"blocked": bool(labels or found), "labels": labels, "terms": [h["term"].lower() for h in hits], "products": found}
