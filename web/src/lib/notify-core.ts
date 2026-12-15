/**
 * Notifications without wiring (auto video A1): a row for the bell, and an optional short message to the owner's
 * alert link (Telegram / Discord / Slack style, JSON body `{"text": "..."}`). Never throws, never logs the link.
 */

export type NotificationKind = "run_failed" | "run_ready" | "run_paused" | "cap";

export type NotifyInput = {
  kind: NotificationKind;
  title: string;
  body?: string;
  /** null = for the owner(s). */
  memberId?: string | null;
  projectId?: string | null;
  runId?: string | null;
};

export type NotifyDeps = {
  insert(row: { kind: NotificationKind; title: string; body: string; member_id: string | null; project_id: string | null; run_id: string | null }): Promise<void>;
  /** The saved alert link, or null. */
  webhookUrl(): Promise<string | null>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export const WEBHOOK_TIMEOUT_MS = 5_000;

/** An https link with a host (the alert link must be one). */
export function isWebhookUrl(v: string): boolean {
  if (v.length > 2000) return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && Boolean(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** The one-message text sent to the alert link. */
export function webhookText(title: string, body?: string): string {
  const b = (body ?? "").trim();
  return (b ? `${title.trim()} — ${b}` : title.trim()).slice(0, 1500);
}

/** POSTs `{text}` to the link with a time limit. True when it answered 2xx. Never throws. */
export async function postWebhook(url: string, text: string, fetchImpl: typeof fetch = fetch, timeoutMs = WEBHOOK_TIMEOUT_MS): Promise<boolean> {
  if (!isWebhookUrl(url)) return false;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      signal: ctl.signal,
      redirect: "error",
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Saves the bell row, then tries the alert link. Returns what happened; never throws. */
export async function sendNotification(deps: NotifyDeps, input: NotifyInput): Promise<{ saved: boolean; sent: boolean }> {
  let saved = false;
  let sent = false;
  try {
    await deps.insert({
      kind: input.kind,
      title: input.title.slice(0, 200),
      body: (input.body ?? "").slice(0, 2000),
      member_id: input.memberId ?? null,
      project_id: input.projectId ?? null,
      run_id: input.runId ?? null,
    });
    saved = true;
  } catch {
    // The bell row is best effort; the alert link is still tried.
  }
  try {
    const url = await deps.webhookUrl();
    if (url) sent = await postWebhook(url, webhookText(input.title, input.body), deps.fetchImpl ?? fetch, deps.timeoutMs ?? WEBHOOK_TIMEOUT_MS);
  } catch {
    sent = false;
  }
  return { saved, sent };
}
