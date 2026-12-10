"""Writes schema_data.py from shared/scene-schema/*.json, shared/sfx.json and shared/device-brands.json (Modal ships only .py files):

    python -m studio_worker.scenes.build_data

tests/test_scene_schema.py fails if the two differ.
"""

from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHARED = HERE.parents[2] / "shared"
FILES = ["common", "doodle", "cards", "maps", "painted"]


def load_shared() -> dict:
    schemas = {name: json.loads((SHARED / "scene-schema" / f"{name}.json").read_text(encoding="utf-8")) for name in FILES}
    sfx = json.loads((SHARED / "sfx.json").read_text(encoding="utf-8"))
    devices = json.loads((SHARED / "device-brands.json").read_text(encoding="utf-8"))
    return {"schemas": schemas, "sfx": sfx, "devices": devices}


def render_module() -> str:
    data = load_shared()
    return (
        '"""Copy of shared/scene-schema/*.json and shared/sfx.json (made by build_data.py; a test keeps them the same)."""\n\n'
        "import json\n\n"
        f"SCHEMAS = json.loads({json.dumps(data['schemas'], sort_keys=True)!r})\n"
        f"SFX = json.loads({json.dumps(data['sfx'], sort_keys=True)!r})\n"
        f"DEVICES = json.loads({json.dumps(data['devices'], sort_keys=True)!r})\n"
    )


if __name__ == "__main__":
    (HERE / "schema_data.py").write_text(render_module(), encoding="utf-8")
