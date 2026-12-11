import { describe, expect, it } from "vitest";
import { acceptSummary, canAccept, checkRows, replaceInScript, scriptFromWords, signed, statusLine, statusOf, type VoiceoverRow } from "@/lib/voiceover-core";

type Input = Pick<VoiceoverRow, "intake_status" | "duration_seconds" | "lufs" | "clip_points" | "long_silences" | "intake_report">;

function vo(over: Partial<Input> = {}): Input {
  return {
    intake_status: "pass",
    duration_seconds: 561,
    lufs: -16.2,
    clip_points: [],
    long_silences: [],
    intake_report: { minSeconds: 480, channelName: "Handset Graveyard", aligned: true, matchPercent: 96, heardPercent: 98, unmatchedRuns: [] },
    ...over,
  };
}

describe("checkRows", () => {
  it("gives five rows, all fine for a clean voiceover", () => {
    const rows = checkRows(vo());
    expect(rows.map((r) => r.id)).toEqual(["length", "silences", "clipping", "script", "loudness"]);
    expect(rows[0]!.line).toBe("9:21. Minimum for Handset Graveyard is 8:00.");
    expect(rows[1]!.line).toBe("None");
    expect(rows[3]!.level).toBe("ok");
    expect(rows[4]!.line).toBe("−16.2 LUFS (will be evened out in the final video)");
    expect(statusOf(rows)).toBe("pass");
    expect(acceptSummary(561, rows)).toBe("Voiceover is 9:21, no problems");
  });

  it("is red when the voiceover is too short and cannot be accepted", () => {
    const rows = checkRows(vo({ duration_seconds: 470 }));
    expect(rows[0]!.level).toBe("bad");
    expect(rows[0]!.line).toBe("This voiceover is 7:50. It must be above 8:00. Add lines or re-record.");
    expect(statusOf(rows)).toBe("fail");
    expect(canAccept(rows, true).ok).toBe(false);
  });

  it("lists silences, clipping and changed lines as amber items with play times", () => {
    const rows = checkRows(
      vo({
        long_silences: [{ start: 252, end: 255.1, seconds: 3.1, where: "inside" }],
        clip_points: [{ at: 125, runs: 4 }],
        intake_report: { aligned: true, matchPercent: 90, heardPercent: 92, unmatchedRuns: [{ script: "a b c d e f", heard: "x", t0: 60, t1: 64, sentences: [3], words: 6 }] },
      }),
    );
    expect(rows[1]!.line).toBe("3.1 s of silence at 4:12");
    expect(rows[1]!.items[0]!.at).toBe(251);
    expect(rows[2]!.line).toBe("Loud distortion at 2:05");
    expect(rows[3]!.line).toBe("92% of the script heard. 1 line changed or missing.");
    expect(statusOf(rows)).toBe("warn");
    expect(canAccept(rows, false)).toEqual({ ok: false, reason: "Tick “I have listened to these” first." });
    expect(canAccept(rows, true).ok).toBe(true);
    expect(acceptSummary(561, rows)).toBe("Voiceover is 9:21, 3 items listened to and accepted");
  });

  it("waits while measuring and flags a low match", () => {
    const waiting = checkRows(vo({ duration_seconds: null, lufs: null, intake_report: {} }));
    expect(statusOf(waiting)).toBe("checking");
    expect(canAccept(waiting, true).ok).toBe(false);
    const low = checkRows(vo({ intake_report: { aligned: true, matchPercent: 22, heardPercent: 30, unmatchedRuns: [] } }));
    expect(low[3]!.level).toBe("warn");
    expect(low[3]!.line).toContain("Low match");
  });

  it("says when the script was made from the voice", () => {
    const rows = checkRows(vo({ intake_report: { scriptFromVoice: true } }));
    expect(rows[3]!.line).toBe("Script made from the voiceover — please read it once and fix names.");
  });
});

describe("helpers", () => {
  it("uses a real minus sign", () => {
    expect(signed(-14)).toBe("−14.0");
    expect(signed(2.25, 2)).toBe("2.25");
  });

  it("names the state", () => {
    expect(statusLine("warn", null)).toBe("Checked — listen to the amber items");
    expect(statusLine("pass", "2026-12-09T00:00:00Z")).toBe("Accepted");
  });

  it("replaces changed words across line breaks", () => {
    expect(replaceInScript("The phone was\nlaunched in 2003.", "was launched", "came out")).toBe("The phone came out in 2003.");
    expect(replaceInScript("Hello there.", "missing words", "x")).toBeNull();
  });

  it("builds paragraphs from heard words at long pauses after a sentence end", () => {
    const words = [
      { w: "One.", s: 0, e: 0.4 },
      { w: "Two", s: 0.6, e: 0.9 },
      { w: "three.", s: 1, e: 1.3 },
      { w: "Four.", s: 2.6, e: 3 },
    ];
    expect(scriptFromWords(words)).toBe("One. Two three.\n\nFour.");
  });
});

describe("owner override on a failed length check (11/12/2026)", () => {
  const bad = [{ key: "length", level: "bad" }] as unknown as Parameters<typeof canAccept>[0];
  it("blocks a too-short voiceover unless the owner overrides", () => {
    expect(canAccept(bad, true).ok).toBe(false);
    expect(canAccept(bad, true, { ownerOverride: true }).ok).toBe(true);
  });
  it("the override does not skip the listen tick or a check still running", () => {
    const warn = [...bad, { key: "x", level: "warn" }] as unknown as Parameters<typeof canAccept>[0];
    expect(canAccept(warn, false, { ownerOverride: true }).ok).toBe(false);
    const wait = [...bad, { key: "y", level: "wait" }] as unknown as Parameters<typeof canAccept>[0];
    expect(canAccept(wait, true, { ownerOverride: true }).ok).toBe(false);
  });
});
