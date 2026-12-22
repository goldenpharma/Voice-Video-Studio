"""Errors a job can end with. The code picks the plain-words text on the app side (web/src/lib/job-errors.ts)."""


class JobError(Exception):
    """A job failed for a known reason. `code` is sent to the app; `detail` is a short safe note (never a key)."""

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code)
        self.code = code
        self.detail = detail[:500]


class JobCancelled(Exception):
    """The job was stopped (by the app, or because it ran out of time)."""


# Error codes the app retries once automatically.
RETRYABLE = ("worker_timeout", "worker_stuck", "network", "provider_5xx")
