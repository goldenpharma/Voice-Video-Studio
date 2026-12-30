import { afterEach, describe, expect, it, vi } from "vitest";
import { errorLine, logError, logged, redact } from "@/lib/log";

afterEach(() => vi.restoreAllMocks());

describe("the error log", () => {
  it("writes where it happened, the error's name, message and the top of the stack", () => {
    const line = errorLine("auto.advance", new TypeError("Cannot read properties of undefined (reading 'id')"), { runId: "r1", stage: "voice" });
    expect(line).toMatchObject({ where: "auto.advance", name: "TypeError", message: "Cannot read properties of undefined (reading 'id')", context: { runId: "r1", stage: "voice" } });
    expect(line.stack.length).toBeGreaterThan(0);
    expect(line.stack.length).toBeLessThanOrEqual(6);
  });

  it("hides anything that looks like a key, a token or a signed link (rule 8)", () => {
    const secret = "sk-ant-api03-" + "A1b2C3d4".repeat(8);
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJlc2lnbmF0dXJl";
    const text = `fetch failed for https://x.supabase.co/storage/v1/object/sign/studio-media/a.mp3?token=${jwt} with Bearer ${secret} and ${"ab12".repeat(16)}`;
    const out = redact(text);
    expect(out).not.toContain(secret);
    expect(out).not.toContain(jwt);
    expect(out).not.toContain("ab12".repeat(16));
    expect(out).toContain("?token=[hidden]");
    const line = errorLine("x", new Error(text), { link: text });
    expect(JSON.stringify(line)).not.toContain(secret);
    expect(JSON.stringify(line)).not.toContain(jwt);
  });

  it("keeps ordinary words, ids and file names readable", () => {
    const text = "Could not save the job 22222222-2222-4222-8222-222222222222 at src/lib/jobs.ts:84";
    expect(redact(text)).toBe(text);
  });

  it("handles things that are not errors, and never throws", () => {
    expect(errorLine("x", "plain text").message).toBe("plain text");
    expect(errorLine("x", { code: "42P01" }).message).toBe('{"code":"42P01"}');
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    vi.spyOn(console, "error").mockImplementation(() => {
      throw new Error("log is broken");
    });
    expect(() => logError("x", loop)).not.toThrow();
  });

  it("logged() writes the error and gives back the fallback", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await Promise.reject(new Error("boom")).catch(logged("jobs.settle", false, { jobId: "j1" }));
    expect(r).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0]![0])).toContain('"where":"jobs.settle"');
    expect(String(spy.mock.calls[0]![0])).toContain("boom");
  });
});

describe("logEvent", () => {
  it("writes ids and a short note as one line", async () => {
    const { logEvent } = await import("@/lib/log");
    const spy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    logEvent("worker.job.failed", { jobId: "j1", code: "job_error", detail: "KeyError at align.py:41 run < runner.py:150 run_job", skipped: undefined });
    const line = String(spy.mock.calls[0]![0]);
    expect(line).toContain('"where":"worker.job.failed"');
    expect(line).toContain("KeyError at align.py:41 run");
    expect(line).not.toContain("skipped");
  });
});
