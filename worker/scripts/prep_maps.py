"""Makes the bundled map data for the dark maps look (Phase 10) from Natural Earth (public domain).

Run once (by a builder, or at image build): downloads the source files, simplifies them and writes
  worker/assets/maps/countries.json   1:50m countries (outer rings, ~0.03° tolerance)
  worker/assets/maps/admin1.json      1:50m states / provinces of the large countries Natural Earth details there
  worker/assets/maps/places.json      1:10m populated places (~7,300 cities): name, country, lat, lon, population, other spellings
  web/src/lib/shared/maps-places.json  the same places for the scene form's search (compact)
  web/src/lib/shared/maps-regions.json the names the region search offers (countries, states / provinces)

    python worker/scripts/prep_maps.py [--src <folder with the .geojson files already downloaded>]

No online map tiles and no third-party map styles are used anywhere: these shapes are drawn by our own code.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "worker" / "assets" / "maps"
WEB = ROOT / "web" / "src" / "lib" / "shared"
SOURCES = {
    "countries": "ne_50m_admin_0_countries",
    "admin1": "ne_50m_admin_1_states_provinces",
    "places": "ne_10m_populated_places_simple",
}
MIRRORS = [
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/{name}.geojson",
]
TOL = {"countries": 0.03, "admin1": 0.03}


def fetch(name: str, src: Path | None) -> dict:
    if src and (src / f"{name}.geojson").exists():
        return json.loads((src / f"{name}.geojson").read_text(encoding="utf-8"))
    last: Exception | None = None
    for m in MIRRORS:
        try:
            with urllib.request.urlopen(m.format(name=name), timeout=120) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001 - try the next mirror
            last = e
    raise SystemExit(f"could not download {name}: {last}")


def rdp(pts: np.ndarray, tol: float) -> np.ndarray:
    """Ramer–Douglas–Peucker simplification (iterative)."""
    if len(pts) < 4:
        return pts
    keep = np.zeros(len(pts), bool)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        seg = pts[b] - pts[a]
        n = float(np.hypot(*seg))
        rel = pts[a + 1 : b] - pts[a]
        d = np.abs(seg[0] * rel[:, 1] - seg[1] * rel[:, 0]) / n if n > 0 else np.hypot(rel[:, 0], rel[:, 1])
        k = int(np.argmax(d))
        if d[k] > tol:
            keep[a + 1 + k] = True
            stack += [(a, a + 1 + k), (a + 1 + k, b)]
    return pts[keep]


def rings(geom: dict, tol: float) -> list[list[list[float]]]:
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    out = []
    for poly in polys:
        outer = np.array(poly[0], dtype=np.float64)
        s = rdp(outer, tol)
        if len(s) >= 4:
            out.append([[round(float(x), 2), round(float(y), 2)] for x, y in s])
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=None)
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    WEB.mkdir(parents=True, exist_ok=True)

    c = fetch(SOURCES["countries"], a.src)
    countries = []
    for f in c["features"]:
        p = f["properties"]
        r = rings(f["geometry"], TOL["countries"])
        if not r:
            continue
        countries.append({"name": p.get("NAME") or p.get("ADMIN"), "long": p.get("NAME_LONG") or "", "admin": p.get("ADMIN") or "", "iso": p.get("ISO_A3") if p.get("ISO_A3") != "-99" else (p.get("ADM0_A3") or ""), "continent": p.get("CONTINENT") or "", "subregion": p.get("SUBREGION") or "", "label": [round(float(p.get("LABEL_X") or 0), 2), round(float(p.get("LABEL_Y") or 0), 2)], "rings": r})
    countries.sort(key=lambda x: x["name"])
    (OUT / "countries.json").write_text(json.dumps(countries, separators=(",", ":")), encoding="utf-8")

    s = fetch(SOURCES["admin1"], a.src)
    states = []
    for f in s["features"]:
        p = f["properties"]
        r = rings(f["geometry"], TOL["admin1"])
        if r and p.get("name"):
            states.append({"name": p["name"], "country": p.get("admin") or "", "label": [round(float(p.get("longitude") or 0), 2), round(float(p.get("latitude") or 0), 2)], "rings": r})
    states.sort(key=lambda x: (x["country"], x["name"]))
    (OUT / "admin1.json").write_text(json.dumps(states, separators=(",", ":")), encoding="utf-8")

    pl = fetch(SOURCES["places"], a.src)
    places = []
    for f in pl["features"]:
        p = f["properties"]
        name = p.get("nameascii") or p.get("name")
        if not name:
            continue
        alts = sorted({x for x in (p.get("name"), p.get("namealt"), p.get("namepar"), p.get("ls_name")) if x and x != name})
        places.append([name, p.get("adm0name") or "", round(float(p["latitude"]), 3), round(float(p["longitude"]), 3), int(p.get("pop_max") or 0), alts])
    places.sort(key=lambda x: (-x[4], x[0]))
    (OUT / "places.json").write_text(json.dumps(places, separators=(",", ":")), encoding="utf-8")
    (WEB / "maps-places.json").write_text(json.dumps([[n, cn, la, lo] for n, cn, la, lo, _, _ in places], separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    regions = [{"name": x["name"], "kind": "country", "continent": x["continent"]} for x in countries] + [{"name": f"{x['name']}, {x['country']}", "kind": "state", "continent": ""} for x in states]
    (WEB / "maps-regions.json").write_text(json.dumps(regions, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"countries {len(countries)}, states {len(states)}, places {len(places)}", file=sys.stderr)


if __name__ == "__main__":
    main()
