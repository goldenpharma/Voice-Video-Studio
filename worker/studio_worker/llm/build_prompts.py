"""Writes prompts_data.py from prompts/*.md (Modal ships only .py files). Run after editing a prompt:

    python -m studio_worker.llm.build_prompts

tests/test_llm_prompts.py fails if the two differ.
"""

from __future__ import annotations

from pathlib import Path

HERE = Path(__file__).resolve().parent


def render_module() -> str:
    lines = ['"""Prompt texts (copy of prompts/*.md, made by build_prompts.py; a test keeps them the same)."""', "", "PROMPTS: dict[str, str] = {"]
    for p in sorted((HERE / "prompts").glob("*.md")):
        lines.append(f"    {p.stem!r}: {p.read_text(encoding='utf-8')!r},")
    lines.append("}")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    (HERE / "prompts_data.py").write_text(render_module(), encoding="utf-8")
