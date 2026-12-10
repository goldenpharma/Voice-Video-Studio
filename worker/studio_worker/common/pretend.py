"""Pretend mode for the Self-test (Phase 17): one job at a time can ask for every paid or keyed service to be
replaced by its free mock, without switching the whole worker to mocks. The app sets `"pretend": true` in the job
input only for test projects whose self-test run is in pretend mode; the runner turns that into this flag for the
job's thread. Nothing is spent and no key is needed while it is on."""

from __future__ import annotations

import contextvars
import os
from contextlib import contextmanager
from typing import Iterator

_PRETEND: contextvars.ContextVar[bool] = contextvars.ContextVar("dhamaka_pretend", default=False)


def on() -> bool:
    """True while the current job runs in pretend mode."""
    return _PRETEND.get()


def mocked(env_name: str) -> bool:
    """A mock switch: the process-wide env flag (tests, builder machines) or this job's pretend mode."""
    return os.environ.get(env_name) == "1" or on()


@contextmanager
def scope(enabled: bool) -> Iterator[None]:
    token = _PRETEND.set(bool(enabled))
    try:
        yield
    finally:
        _PRETEND.reset(token)
