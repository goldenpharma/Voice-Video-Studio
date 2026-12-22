/**
 * Fixes from the full prompt-to-video test (22/12/2026).
 * - A run ends at "Ready to schedule" when only step 11 (the owner's schedule) is waiting — that is not "a step is
 *   waiting for the owner".
 * - The voice offered for a channel speaks the channel's language (a Tamil video was given an English voice).
 */
import { describe, expect, it } from "vitest";
import { waitingOnlyForSchedule } from "@/lib/auto/stages/ready";
import { defaultVoiceFor, voicesFor, type ChannelChoice, type VoiceChoice } from "@/components/auto/AutoNewForm";

const steps = (states: Record<number, string>) => Array.from({ length: 13 }, (_, k) => ({ step_no: k + 1, state: states[k + 1] ?? "todo" }));
const doneTo = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, k) => [k + 1, k === 0 ? "skipped" : "done"]));

describe("ready: waiting only for the schedule", () => {
  it("is ready when 1–10 are finished and step 11 waits for the owner", () => {
    expect(waitingOnlyForSchedule(steps({ ...doneTo(10), 11: "needs_owner" }))).toBe(true);
    expect(waitingOnlyForSchedule(steps({ ...doneTo(10) }))).toBe(true);
  });
  it("is not ready when an earlier step is unfinished or waiting", () => {
    expect(waitingOnlyForSchedule(steps({ ...doneTo(9), 11: "needs_owner" }))).toBe(false);
    expect(waitingOnlyForSchedule(steps({ ...doneTo(10), 6: "needs_owner", 11: "needs_owner" }))).toBe(false);
    expect(waitingOnlyForSchedule(steps({ ...doneTo(10), 10: "failed" }))).toBe(false);
  });
});

const ch = (language: string, voiceId: string | null = null): ChannelChoice => ({ id: "c", name: "C", slug: "c", language, look: "cards", voiceId, minutes: 8, wordsPerMinute: 150 });
const VOICES: VoiceChoice[] = [
  { id: "k1", name: "Heart", provider: "kokoro", language: "en-US", isPaid: false },
  { id: "g1", name: "Kore", provider: "google_chirp", language: "en-US", isPaid: true },
  { id: "gt", name: "Tamil Google", provider: "google_chirp", language: "ta", isPaid: true },
  { id: "st", name: "Gokul", provider: "sarvam", language: "ta", isPaid: true },
];

describe("prompt form: the voice speaks the channel's language", () => {
  it("English channels get the free Kokoro voice", () => {
    expect(defaultVoiceFor(ch("en-US"), VOICES)).toBe("k1");
    expect(voicesFor(ch("en-US"), VOICES).map((v) => v.id)).toEqual(["k1", "g1"]);
  });
  it("Tamil channels get a Tamil voice (Sarvam first), never an English one", () => {
    expect(defaultVoiceFor(ch("ta"), VOICES)).toBe("st");
    expect(voicesFor(ch("ta"), VOICES).map((v) => v.id)).toEqual(["gt", "st"]);
  });
  it("keeps the channel's own voice when it speaks the language", () => {
    expect(defaultVoiceFor(ch("ta", "gt"), VOICES)).toBe("gt");
    expect(defaultVoiceFor(ch("ta", "k1"), VOICES)).toBe("st");
  });
  it("no voice in the language → none picked", () => {
    expect(defaultVoiceFor(ch("ta"), VOICES.filter((v) => v.language !== "ta"))).toBeNull();
  });
});
