import { describe, expect, it } from "vitest";
import { planVoiceCost, scriptStats, voiceJobCompute } from "@/lib/voice-core";
import { isMostlyTamil, spokenLength, TAMIL_CHARS_PER_MINUTE } from "@/lib/script-length";
import { autoPickWhy, smallPhotoOk } from "@/lib/assets-core";

// Live-test fixes of 11/12/2026 (items 15, 16, 17 and part of 12).

const TAMIL = "வணக்கம் நண்பர்களே இது ஒரு பழைய கைபேசியின் கதை. ".repeat(30).trim();

describe("Tamil script length (15)", () => {
  it("times a Tamil script by characters, not English words a minute", () => {
    expect(isMostlyTamil(TAMIL)).toBe(true);
    const len = spokenLength(TAMIL, 179);
    expect(len.tamil).toBe(true);
    expect(len.seconds).toBe(Math.round((TAMIL.length / TAMIL_CHARS_PER_MINUTE) * 60));
    expect(len.rateLine).toBe("at about 900 Tamil characters a minute");
    // The real take: 1,500 characters read in 1:40.7.
    expect(Math.round((1500 / TAMIL_CHARS_PER_MINUTE) * 60)).toBe(100);
    expect(scriptStats(TAMIL, 179).seconds).toBe(len.seconds);
  });

  it("keeps English at the channel's words a minute", () => {
    const en = "word ".repeat(179);
    expect(isMostlyTamil(en)).toBe(false);
    expect(spokenLength(en, 179)).toMatchObject({ words: 179, seconds: 60, tamil: false, rateLine: "at 179 words a minute" });
  });
});

describe("paid voice badge (16)", () => {
  const prices = { "sarvam.tts": { inrPerChar: 0.002, freeChars: 0 }, "google.chirp3": { inrPerChar: 0.00285, freeChars: 1_000_000 } };
  it("Google's free characters never make Sarvam free", () => {
    const p = planVoiceCost({ provider: "sarvam", chars: 1500, prices, freeCharsLeft: 999_000, confirmOverInr: 50 });
    expect(p.estimateInr).toBe(3);
    const g = planVoiceCost({ provider: "google_chirp", chars: 1500, prices, freeCharsLeft: 999_000, confirmOverInr: 50 });
    expect(g.estimateInr).toBe(0);
  });
});

describe("Tamil speech check pool (17)", () => {
  it("runs Tamil voice jobs on the GPU and leaves English where it was", () => {
    expect(voiceJobCompute("sarvam", "ta")).toBe("gpu");
    expect(voiceJobCompute("google_chirp", "en-US")).toBe("cpu");
    expect(voiceJobCompute("kokoro", "en-US")).toBe("gpu");
  });
});

describe("photo finder helpers (12)", () => {
  it("lets only scenes that show a photo smaller take a narrower one", () => {
    expect(smallPhotoOk("photo_full")).toBe(false);
    expect(smallPhotoOk("money_photo")).toBe(false);
    expect(smallPhotoOk("photo_pair")).toBe(true);
    expect(smallPhotoOk("doodle")).toBe(true);
  });
  it("turns the worker's reasons into one line", () => {
    expect(autoPickWhy(["a.", "b.", "c.", "d.", "e."])).toBe("Not found automatically: a. b. c. d. (and 1 more)");
    expect(autoPickWhy([])).toBe("No photo passed the checks.");
    expect(autoPickWhy(null)).toBeNull();
  });
});
