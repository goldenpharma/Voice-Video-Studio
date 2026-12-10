"""The adapter interface every AI picture / clip provider follows (docs/plans/phase-11-ai-painted-clips.md).

    generate_image(prompt, width, height, seed) -> Generated (PNG bytes + usage)
    generate_video(prompt, seconds, start_image?, seed) -> Generated (MP4 bytes + usage)
    price_key(kind) -> "runpod.image" | "runpod.video_second"

Prompts arrive fully assembled by the app (style wording + member prompt + "16:9, no text, no captions, no watermark,
no logo"). Adapters never add anything to them — in particular nothing about people, faces or animals (rule 1 as the
owner changed it) — and never send a negative prompt.

Error codes (web/src/lib/job-errors.ts): provider_unreachable (no answer, timeout, 5xx), provider_refused (the service
refused the prompt), bad_key, provider_quota. Keys are never put into errors or logs.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol


@dataclass
class Usage:
    """What one call cost, when the provider says so (cost_usd None = use the app's price table)."""

    model: str
    cost_usd: float | None = None
    seconds: float | None = None


@dataclass
class Generated:
    data: bytes
    ext: str  # "png" | "mp4"
    usage: Usage
    extra: dict[str, Any] = field(default_factory=dict)


class Adapter(Protocol):
    name: str

    def generate_image(self, prompt: str, width: int, height: int, seed: int | None) -> Generated: ...

    def generate_video(self, prompt: str, seconds: float, start_image: Path | None, seed: int | None) -> Generated: ...

    def price_key(self, kind: str) -> str: ...


def adapter_for(provider: str, key: str | None, endpoints: dict[str, str] | None = None) -> Adapter:
    """`AI_MOCK=1` (local work and tests) or provider "mock" gives the mock adapter; otherwise RunPod with the key."""
    from ..common import pretend

    if os.environ.get("AI_MOCK") == "1" or provider == "mock" or pretend.on():
        from .mock import MockAdapter

        return MockAdapter()
    from .runpod import RunPodAdapter

    return RunPodAdapter(key or "", endpoints or {})
