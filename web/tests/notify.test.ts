import { describe, expect, it, vi } from "vitest";
import { isWebhookUrl, postWebhook, sendNotification, webhookText, type NotifyDeps } from "@/lib/notify-core";

const URL_OK = "https://hooks.example.com/services/T000/B000/secretpart";

function deps(over: Partial<NotifyDeps> = {}): NotifyDeps & { rows: unknown[] } {
  const rows: unknown[] = [];
  return {
    rows,
    insert: async (r) => {
      rows.push(r);
    },
    webhookUrl: async () => null,
    ...over,
  };
}

describe("notifications", () => {
  it("saves a bell row for the owner and skips the link when none is saved", async () => {
    const d = deps();
    const fetchImpl = vi.fn();
    expect(await sendNotification({ ...d, fetchImpl }, { kind: "run_failed", title: "Stopped", body: "Why", runId: "r", projectId: "p" })).toEqual({ saved: true, sent: false });
    expect(d.rows[0]).toMatchObject({ kind: "run_failed", title: "Stopped", body: "Why", member_id: null, run_id: "r", project_id: "p" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts {text} to the alert link", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok", { status: 200 }));
    const d = deps({ webhookUrl: async () => URL_OK, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await sendNotification(d, { kind: "run_ready", title: "Ready to schedule", body: "Spent ₹42" })).toEqual({ saved: true, sent: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL_OK);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ text: "Ready to schedule — Spent ₹42" });
  });

  it("never throws when the link fails, times out or the row cannot be saved", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const boom = vi.fn(async () => {
      throw new Error(`connect failed ${URL_OK}`);
    });
    await expect(sendNotification(deps({ webhookUrl: async () => URL_OK, fetchImpl: boom as unknown as typeof fetch }), { kind: "cap", title: "x" })).resolves.toEqual({ saved: true, sent: false });

    const bad = vi.fn(async () => new Response("no", { status: 500 }));
    await expect(sendNotification(deps({ webhookUrl: async () => URL_OK, fetchImpl: bad as unknown as typeof fetch }), { kind: "cap", title: "x" })).resolves.toEqual({ saved: true, sent: false });

    const hang = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_res, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted")))));
    await expect(sendNotification(deps({ webhookUrl: async () => URL_OK, fetchImpl: hang as unknown as typeof fetch, timeoutMs: 20 }), { kind: "cap", title: "x" })).resolves.toEqual({ saved: true, sent: false });

    const noTable = deps({
      insert: async () => {
        throw new Error("relation does not exist");
      },
      webhookUrl: async () => {
        throw new Error("vault locked");
      },
    });
    await expect(sendNotification(noTable, { kind: "cap", title: "x" })).resolves.toEqual({ saved: false, sent: false });
    // The link is never written to the console.
    expect(errorLog.mock.calls.flat().join(" ")).not.toContain("secretpart");
    errorLog.mockRestore();
  });

  it("only accepts https links", async () => {
    expect(isWebhookUrl(URL_OK)).toBe(true);
    expect(isWebhookUrl("http://hooks.example.com/x")).toBe(false);
    expect(isWebhookUrl("https://user:pass@example.com/x")).toBe(false);
    expect(isWebhookUrl("not a link")).toBe(false);
    const f = vi.fn();
    expect(await postWebhook("http://insecure.example.com", "x", f as unknown as typeof fetch)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("writes one short line", () => {
    expect(webhookText("Title", "")).toBe("Title");
    expect(webhookText("a", "b".repeat(3000)).length).toBe(1500);
  });
});
