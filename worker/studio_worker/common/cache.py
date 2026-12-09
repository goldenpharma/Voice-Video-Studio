"""Rule 6 on the worker's own disk: anything in the scratch/cache volume older than 24 hours is deleted."""

from __future__ import annotations

import os
import time
from pathlib import Path

MAX_AGE_HOURS = 24


def purge_older_than(root: Path, hours: float = MAX_AGE_HOURS, now: float | None = None) -> int:
    """Deletes files older than `hours` under `root` (and folders left empty). Returns files deleted."""
    if not root.exists():
        return 0
    cutoff = (now if now is not None else time.time()) - hours * 3600
    deleted = 0
    for dirpath, dirnames, filenames in os.walk(root, topdown=False):
        d = Path(dirpath)
        for name in filenames:
            p = d / name
            try:
                if p.is_symlink() or p.stat().st_mtime < cutoff:
                    p.unlink()
                    deleted += 1
            except FileNotFoundError:
                continue
        if d != root:
            try:
                if not any(d.iterdir()) and d.stat().st_mtime < cutoff:
                    d.rmdir()
            except OSError:
                pass
    return deleted
