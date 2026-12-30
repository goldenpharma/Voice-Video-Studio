/**
 * The one place the website writes errors down (code review 24/12/2026, finding 1). Before this, a failure was
 * turned into a plain message for the screen and the reason was thrown away, so a stuck video left no trace.
 *
 * What is written: where it happened, the error's name, its message and the top of its stack, as one line in the
 * server log (Vercel → Logs). What is never written: request bodies, keys or signed links (rule 8) — anything that
 * looks like one is hidden, the same way the worker's log does it.
 */

const HIDDEN = "[hidden]";

const PATTERNS: [RegExp, boolean][] = [
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, false],
  [/\b(?:sk|pk|rk|xi|key|api|tok|secret)[-_][A-Za-z0-9._-]{8,}/gi, false],
  [/([?&](?:token|key|sig|signature|secret|apikey|api_key)=)[^&\s"']+/gi, true],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?/g, false],
  [/\b[0-9a-fA-F]{40,}\b/g, false],
  [/[A-Za-z0-9+_-]{48,}={0,2}/g, false],
];

/** Hides anything that looks like a key, a token or a signed link. */
export function redact(text: string): string {
  let out = text;
  for (const [pattern, keepLabel] of PATTERNS) out = out.replace(pattern, (_m, label: string) => (keepLabel ? label + HIDDEN : HIDDEN));
  return out;
}

export type ErrorLine = { where: string; name: string; message: string; stack: string[]; context?: Record<string, string | number | boolean | null> };

/** The line that is written, without writing it (so it can be tested). */
export function errorLine(where: string, error: unknown, context?: Record<string, string | number | boolean | null | undefined>): ErrorLine {
  const e = error instanceof Error ? error : null;
  const raw = e ? e.message : typeof error === "string" ? error : safeJson(error);
  const stack = e?.stack
    ? e.stack
        .split("\n")
        .slice(1, 7)
        .map((l) => redact(l.trim()).slice(0, 200))
    : [];
  const ctx: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(context ?? {})) {
    if (v === undefined) continue;
    ctx[k] = typeof v === "string" ? redact(v).slice(0, 200) : v;
  }
  return {
    where,
    name: e?.name ?? "Error",
    message: redact(String(raw ?? "")).slice(0, 500),
    stack,
    ...(Object.keys(ctx).length ? { context: ctx } : {}),
  };
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

/**
 * Writes one error line to the server log. Never throws. `context` is for ids only (job id, run id, stage) —
 * never a request body, a key or a link.
 */
export function logError(where: string, error: unknown, context?: Record<string, string | number | boolean | null | undefined>): void {
  try {
    console.error(`[studio] ${JSON.stringify(errorLine(where, error, context))}`);
  } catch {
    // Writing the log must never break the work it reports on.
  }
}

/**
 * Writes one line about something that went wrong without an error object — for example the worker reporting that
 * a job failed, with its code and where in the worker it happened. Never throws; ids and short notes only.
 */
export function logEvent(where: string, context: Record<string, string | number | boolean | null | undefined>): void {
  try {
    const ctx: Record<string, string | number | boolean | null> = {};
    for (const [k, v] of Object.entries(context)) {
      if (v === undefined) continue;
      ctx[k] = typeof v === "string" ? redact(v).slice(0, 500) : v;
    }
    console.warn(`[studio] ${JSON.stringify({ where, ...ctx })}`);
  } catch {
    // Writing the log must never break the work it reports on.
  }
}

/** For `.catch(...)`: logs, then gives back the fallback. `promise.catch(logged("jobs.settle", false))`. */
export function logged<T>(where: string, fallback: T, context?: Record<string, string | number | boolean | null | undefined>): (error: unknown) => T {
  return (error) => {
    logError(where, error, context);
    return fallback;
  };
}
