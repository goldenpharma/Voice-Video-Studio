import { describe, expect, it } from "vitest";
import { audioExt, downloadFileName, stemFromScript } from "@/lib/audio-download-core";

describe("audio download names", () => {
  it("keeps the real extension of the file", () => {
    expect(audioExt("projects/p/voiceover/abc.m4a")).toBe("m4a");
    expect(audioExt("take.WAV")).toBe("wav");
    expect(audioExt("projects/p/voiceover/abc.exe")).toBe("mp3");
    expect(audioExt(null)).toBe("mp3");
  });
  it("makes a safe, readable file name", () => {
    expect(downloadFileName("My Voice.mp3", "mp3")).toBe("My-Voice.mp3");
    expect(downloadFileName("../../etc/passwd\r\n", "wav")).toBe("etc-passwd.wav");
    expect(downloadFileName("ஒரு தமிழ் குரல", "mp3")).toBe("voiceover.mp3");
    expect(downloadFileName("", "mp3")).toBe("voiceover.mp3");
    expect(downloadFileName("a".repeat(200), "mp3").length).toBeLessThanOrEqual(64);
  });
  it("names a take from the first words of its script", () => {
    expect(stemFromScript("The phone that changed everything about how we talk to each other")).toBe("The phone that changed everything about");
    expect(downloadFileName(stemFromScript("Hello, world! This is a test of the voice"), "mp3")).toBe("Hello-world-This-is-a-test.mp3");
  });
});
