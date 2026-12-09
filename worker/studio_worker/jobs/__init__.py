"""Job registry: type -> handler(ctx, input) -> result dict. Later phases add their modules here."""

from __future__ import annotations

from typing import Any, Callable

from . import system

Handler = Callable[[Any, dict[str, Any]], dict[str, Any]]

REGISTRY: dict[str, Handler] = {
    "system.ping": system.ping,
    "system.gpu_check": system.gpu_check,
}

# Which pool each job runs on (matches web/src/lib/job-types.ts).
COMPUTE: dict[str, str] = {
    "system.ping": "cpu",
    "system.gpu_check": "gpu",
}
