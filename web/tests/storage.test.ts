import { describe, expect, it } from "vitest";
import { expiresAtFor, isStudioPath, mediaPath } from "@/lib/media-paths";
import { buildFileRow } from "@/lib/storage";

const NOW = new Date("2026-12-09T00:00:00Z");
const PID = "11111111-2222-4333-8444-555555555555";
const FID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("media paths", () => {
  it("builds the three path shapes", () => {
    expect(mediaPath({ scope: "project", projectId: PID, kind: "voiceover", ext: "WAV" }, FID)).toBe(`projects/${PID}/voiceover/${FID}.wav`);
    expect(mediaPath({ scope: "tool", tool: "shorts", ext: "mp4" }, FID)).toBe(`tools/shorts/${FID}.mp4`);
    expect(mediaPath({ scope: "voice", voiceId: "own-voice", file: "sample.wav" })).toBe("voices/own-voice/sample.wav");
  });
  it("refuses path tricks", () => {
    expect(() => mediaPath({ scope: "project", projectId: "../x", kind: "v", ext: "wav" }, FID)).toThrow();
    expect(() => mediaPath({ scope: "tool", tool: "../../other-bucket", ext: "mp4" }, FID)).toThrow();
    expect(isStudioPath("projects/../secret")).toBe(false);
    expect(isStudioPath("/etc/passwd")).toBe(false);
    expect(isStudioPath(`projects/${PID}/voiceover/${FID}.wav`)).toBe(true);
  });
});

describe("expiry by retention", () => {
  it("final is always 10 days", () => {
    expect(expiresAtFor("final", 168, NOW)?.toISOString()).toBe("2026-12-19T00:00:00.000Z");
  });
  it("working follows the owner's setting", () => {
    expect(expiresAtFor("working", 24, NOW)?.toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(expiresAtFor("working", 72, NOW)?.toISOString()).toBe("2026-12-12T00:00:00.000Z");
    expect(expiresAtFor("working", 240, NOW)?.toISOString()).toBe("2026-12-19T00:00:00.000Z");
    expect(expiresAtFor("working", 999, NOW)?.toISOString()).toBe("2026-12-19T00:00:00.000Z");
  });
  it("keep is never auto-deleted", () => {
    expect(expiresAtFor("keep", 24, NOW)).toBeNull();
  });
  it("registerFile row carries expires_at", () => {
    const row = buildFileRow({ path: `projects/${PID}/final/${FID}.mp4`, kind: "final", retention: "final", bytes: 10 }, 72, NOW);
    expect(row.expires_at).toBe("2026-12-19T00:00:00.000Z");
    expect(() => buildFileRow({ path: "../x", kind: "x", retention: "final" }, 24, NOW)).toThrow();
  });
});
