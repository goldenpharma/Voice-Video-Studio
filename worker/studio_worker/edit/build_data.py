"""Writes fillers_data.py from shared/fillers.json (Modal ships only .py files):

    python -m studio_worker.edit.build_data

tests/test_edit_ranges.py fails if the two differ.
"""

from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHARED = HERE.parents[2] / "shared"


def render_module() -> str:
    data = json.loads((SHARED / "fillers.json").read_text(encoding="utf-8"))
    return (
        '"""Copy of shared/fillers.json (made by build_data.py; a test keeps them the same)."""\n\n'
        "import json\n\n"
        f"FILLERS = json.loads({json.dumps(data, sort_keys=True)!r})\n\n\n"
        "def fillers_for(language: str) -> list:\n"
        '    return list(FILLERS["languages"].get(language) or [])\n'
    )


if __name__ == "__main__":
    (HERE / "fillers_data.py").write_text(render_module(), encoding="utf-8")
