import { describe, expect, it } from "vitest";
import { takeBusy, takeSaving } from "@/components/voice/VoiceStudio";

/**
 * Bug 15/12/2026: the job turns Done a moment before its joined take is saved. The screen used to stop checking
 * at Done, so it never saw the full take: no player, no Download MP3. It now keeps checking while the take is saving.
 */
type T = Parameters<typeof takeBusy>[0];
const job = (status: string) => ({ id: "j", status, percent: 100, message: null, errorWhat: null, errorTry: null }) as never;
const take = (status: string, jobStatus: string | null): T => ({ status, job: jobStatus ? job(jobStatus) : null }) as never;

describe("Voice Studio keeps checking until the full take is saved", () => {
  it("running job: busy", () => {
    expect(takeBusy(take("making", "running"))).toBe(true);
    expect(takeSaving(take("making", "running"))).toBe(false);
  });
  it("job Done but the take not saved yet: saving (keeps checking)", () => {
    expect(takeBusy(take("making", "done"))).toBe(false);
    expect(takeSaving(take("making", "done"))).toBe(true);
  });
  it("job Done and the take saved: neither", () => {
    expect(takeSaving(take("ready", "done"))).toBe(false);
    expect(takeSaving(take("review", "done"))).toBe(false);
  });
  it("a failed or stopped job never looks busy or saving", () => {
    for (const s of ["failed", "cancelled"]) {
      expect(takeBusy(take("making", s))).toBe(false);
      expect(takeSaving(take("making", s))).toBe(false);
    }
  });
  it("no take: neither", () => {
    expect(takeBusy(null)).toBe(false);
    expect(takeSaving(null)).toBe(false);
  });
});
