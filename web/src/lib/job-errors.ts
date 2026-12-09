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
  // Phase 4 — voices
  bad_key: { what: "The voice service refused the key.", try: "Ask the owner to check the key in Settings and press Test." },
  provider_quota: { what: "The voice service account has run out of credit.", try: "Use a free voice, or top up the account and try again." },
  model_missing: { what: "The worker could not load the voice model.", try: "Try again in a few minutes. If it happens again, the worker needs an update." },
  bad_input: { what: "The voice service did not accept this text or voice.", try: "Check the text and the chosen voice, then try again." },
  bad_audio: { what: "The worker could not read the audio.", try: "Try again. For a voice sample, upload a WAV, MP3 or M4A file." },
  input_missing: { what: "A file this job needs is gone (files are deleted after 24 hours).", try: "Make the voiceover again." },
};

const GENERIC: FailureText = { what: "The job did not finish.", try: "Try again. If it fails again, open the Jobs page and tell the owner." };

/** Per-type overrides (Phase 4: voice jobs). */
const VOICE_SERVICE_DOWN: FailureText = {
  what: "The voice service did not answer.",
  try: "Switch to a free voice for this paragraph, or try again later.",
};
export const FAILURE_TEXT_BY_TYPE: Record<string, Record<string, FailureText>> = {
  "voice.generate": { provider_5xx: VOICE_SERVICE_DOWN, network: VOICE_SERVICE_DOWN },
  "voice.redo_chunk": { provider_5xx: VOICE_SERVICE_DOWN, network: VOICE_SERVICE_DOWN },
};

export function failureText(type: string, code: string | null | undefined): FailureText {
  if (!code) return GENERIC;
  return FAILURE_TEXT_BY_TYPE[type]?.[code] ?? FAILURE_TEXT[code] ?? GENERIC;
}
