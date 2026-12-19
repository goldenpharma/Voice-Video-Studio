import { describe, expect, it } from "vitest";
import { websiteLabel, workerLabel } from "@/lib/version-core";

describe("version mark", () => {
  it("shows the website commit and build time in IST", () => {
    const s = websiteLabel("3754935abcdef", "2026-12-15T14:40:00Z");
    expect(s).toMatch(/^Website 3754935 · 15\/12\/2026/);
    expect(s).toMatch(/8:10 PM/);
  });
  it("falls back to local with no build info", () => {
    expect(websiteLabel(undefined, undefined)).toBe("Website local");
  });
  it("shows the worker version and deploy commit", () => {
    expect(workerLabel({ state: "ok", version: "0.3.0", build: "abcdef123" })).toBe("Worker v0.3.0 (abcdef1)");
    expect(workerLabel({ state: "ok", version: "0.3.0", build: null })).toBe("Worker v0.3.0");
    expect(workerLabel({ state: "asleep" })).toBe("Worker asleep");
    expect(workerLabel({ state: "off" })).toBe("Worker not connected");
    expect(workerLabel(null)).toBe("Worker …");
  });
});
