/**
 * "If a step fails twice, say what failed and what to try instead — never loop." (conventions C7)
 * A job is retried automatically at most once, and only for these error codes.
 */
export const RETRYABLE_CODES = ["worker_timeout", "network", "provider_5xx"] as const;

export function isRetryable(code: string | null | undefined): boolean {
  return Boolean(code) && (RETRYABLE_CODES as readonly string[]).includes(code!);
}

export type FailureText = { what: string; try: string };

/** Error text table shared by every job type (Phase 3). Later phases add rows or per-type overrides. */
export const FAILURE_TEXT: Record<string, FailureText> = {
  worker_unreachable: {
    what: "The worker did not answer.",
    try: "Try again in a minute. If it keeps failing, open Settings and press Test on the Worker card.",
  },
  worker_timeout: { what: "The job took too long and was stopped.", try: "Try a shorter piece, or try again." },
  bad_signature: {
    what: "The worker and the app do not share the same secret.",
    try: "Ask the owner to paste the worker secret again in Settings.",
  },
  worker_quiet: {
    what: "The worker went quiet.",
    try: "Try again. If it happens again, open Settings and press Test on the Worker card.",
  },
  network: { what: "The worker lost its connection while working.", try: "Try again in a minute." },
  provider_5xx: { what: "An outside service was having trouble.", try: "Try again in a few minutes." },
  no_gpu: { what: "The worker could not find its graphics card.", try: "Try again in a few minutes." },
  bad_result: { what: "The worker sent back files the app could not accept.", try: "Try again. If it happens again, the worker needs an update." },
  missing_key: { what: "A key this job needs is not saved.", try: "Ask the owner to add the key in Settings." },
  unknown_job: { what: "The worker does not know this kind of job yet.", try: "The worker needs an update. Ask the owner to deploy the latest worker." },
};

const GENERIC: FailureText = { what: "The job did not finish.", try: "Try again. If it fails again, open the Jobs page and tell the owner." };

/** Per-type overrides: `{ "voice.generate": { provider_5xx: {...} } }`. Empty in Phase 3. */
export const FAILURE_TEXT_BY_TYPE: Record<string, Record<string, FailureText>> = {};

export function failureText(type: string, code: string | null | undefined): FailureText {
  if (!code) return GENERIC;
  return FAILURE_TEXT_BY_TYPE[type]?.[code] ?? FAILURE_TEXT[code] ?? GENERIC;
}
