import { describe, expect, it } from "vitest";
import {
  blocksFull,
  cleanSound,
  clock,
  deleteCountdown,
  failedSceneText,
  musicCostInr,
  musicUploadProblem,
  qcProblems,
  spellingCheck,
  splitParts,
  timeLeft,
  wordsAt,
  workerScenes,
  DEFAULT_SOUND,
  MANUAL_TICKS,
  type AssetIn,
} from "@/lib/render-core";
import { JOB_TYPES } from "@/lib/job-types";
import { failureText } from "@/lib/job-errors";

const A1 = "aaaaaaaa-0000-4000-8000-000000000001";
const A2 = "aaaaaaaa-0000-4000-8000-000000000002";

function asset(id: string, extra: Partial<AssetIn> = {}): AssetIn {
  return { id, path: `projects/p/asset_original/${id}.jpg`, card_path: null, cutout_path: null, treatment: "full", crop: null, gate: "pass", width: 2600, fetch_state: "ready", kind: "photo", ...extra };
}

const scenes = [
  { id: "s1", idx: 1, chapter_no: 1, t0: 0, t1: 4, kind: "doodle", spec: { layout: "single", items: [{ type: "sprite", name: "phone" }] }, spec_hash: "h1", description: "Phone" },
  { id: "s2", idx: 2, chapter_no: 1, t0: 4, t1: 8, kind: "photo_full", spec: { photo_query: "Nextel" }, spec_hash: "h2", description: "Nextel store photo" },
  { id: "s3", idx: 3, chapter_no: 2, t0: 8, t1: 12, kind: "doodle", spec: { layout: "two_up", items: [{ type: "photo_card" }, { type: "text", text: "$9B" }] }, spec_hash: "h3", description: "Card" },
];

describe("worker scene list", () => {
  it("names each photo by a file key, uses the treated version, and counts what is ready", () => {
    const out = workerScenes(
      scenes,
      [
        { scene_id: "s2", slot: "main", asset_id: A1 },
        { scene_id: "s3", slot: "main", asset_id: A2 },
      ],
      [asset(A1, { crop: { x: 0.1, y: 0, w: 0.8, h: 1 } }), asset(A2, { treatment: "photo_card", card_path: `projects/p/asset_card/${A2}.png`, gate: "small_only" })],
    );
    expect(out.media).toEqual({ needed: 2, ready: 2, missing: [] });
    const s2 = out.scenes[1]!.slots!.main!;
    expect(s2.made).toBe("");
    expect(s2.crop).toEqual({ x: 0.1, y: 0, w: 0.8, h: 1 });
    expect(out.files[s2.file]).toBe(`projects/p/asset_original/${A1}.jpg`);
    const s3 = out.scenes[2]!.slots!.main!;
    expect(s3.made).toBe("photo_card");
    expect(s3.crop).toBeNull(); // the card is already cropped
    expect(out.files[s3.file]).toBe(`projects/p/asset_card/${A2}.png`);
    expect(out.scenes[0]!.slots).toBeUndefined();
    expect(blocksFull(out.media)).toBe(false);
  });

  it("a missing, rejected or deleted photo is left out and blocks the full video", () => {
    const gone = workerScenes(scenes, [{ scene_id: "s2", slot: "main", asset_id: A1 }], [asset(A1)], (p) => p.includes(A1));
    expect(gone.media.missing.map((m) => m.idx)).toEqual([2, 3]);
    expect(gone.scenes[1]!.slots).toBeUndefined();
    expect(blocksFull(gone.media)).toBe(true);
    const rejected = workerScenes(scenes, [{ scene_id: "s2", slot: "main", asset_id: A1 }], [asset(A1, { gate: "reject" })]);
    expect(rejected.media.ready).toBe(0);
  });

  it("AI scenes take only a painted picture / used clip of their own kind; unpainted ones block the full video (Phase 11)", () => {
    const ai = [
      { id: "p1", idx: 1, chapter_no: 1, t0: 0, t1: 4, kind: "ai_picture", spec: { prompt: "a harbour" }, spec_hash: "x1", description: "Harbour" },
      { id: "c1", idx: 2, chapter_no: 1, t0: 4, t1: 8, kind: "ai_clip", spec: { prompt: "waves" }, spec_hash: "x2", description: "Waves" },
      { id: "f1", idx: 3, chapter_no: 1, t0: 8, t1: 12, kind: "photo_full", spec: { photo_query: "Nokia" }, spec_hash: "x3", description: "Photo" },
    ];
    const pic = asset(A1, { kind: "ai_picture", path: `projects/p/ai_picture/${A1}.png` });
    const out = workerScenes(ai, [{ scene_id: "p1", slot: "main", asset_id: A1 }, { scene_id: "f1", slot: "main", asset_id: A1 }], [pic]);
    expect(out.scenes[0]!.slots!.main).toMatchObject({ asset_id: A1, made: "", gate: "pass" });
    expect(out.files[out.scenes[0]!.slots!.main!.file]).toBe(`projects/p/ai_picture/${A1}.png`);
    expect(out.scenes[2]!.slots).toBeUndefined(); // rule 2: an AI picture never fills a real-photo scene
    expect(out.ai).toEqual({ needed: 2, ready: 1, missing: [{ idx: 2, description: "Waves", need: "ai_clip" }] });
    expect(out.media.missing.map((m) => [m.idx, m.need])).toEqual([[3, "photo"]]);
    expect(blocksFull(out.ai)).toBe(true);
    expect(blocksFull({ needed: 1, ready: 0, missing: [{ idx: 1, description: "", need: "ai_picture" }] })).toBe(true);
  });

  it("films over 20 minutes split into two halves at a scene boundary near the middle (A9.7)", () => {
    expect(splitParts([{ t0: 0 }, { t0: 600 }], 1200)).toBeNull();
    const many = Array.from({ length: 10 }, (_, k) => ({ t0: k * 150 }));
    expect(splitParts(many, 1500)).toEqual([
      { no: 1, scene_from: 0, scene_to: 5 },
      { no: 2, scene_from: 5, scene_to: 10 },
    ]);
  });
});

describe("sound settings and music money", () => {
  it("keeps sound settings inside what the database allows; music is off by default", () => {
    expect(DEFAULT_SOUND.musicEnabled).toBe(false);
    expect(cleanSound({ ...DEFAULT_SOUND, musicUnderDb: -20 })).toEqual(DEFAULT_SOUND);
    expect(cleanSound({ ...DEFAULT_SOUND, musicUnderDb: -30 })).toBeNull();
    expect(cleanSound({ ...DEFAULT_SOUND, sfxLevelDb: -10 })).toBeNull();
    expect(cleanSound({ ...DEFAULT_SOUND, fadeIn: 60 })).toBeNull();
    expect(cleanSound("loud")).toBeNull();
  });

  it("prices AI music per minute in ₹ before it runs (rule 4)", () => {
    expect(musicCostInr(60, 0.5, 95)).toEqual({ usd: 0.5, inr: 47.5 });
    expect(musicCostInr(500, 0.5, 95).usd).toBe(1); // clamped to 120 s
  });

  it("uploads need the rights tick, a title, a licence and a credit", () => {
    const meta = { title: "Calm", artist: "Me", licence: "CC BY 4.0", credit: "Calm by Me" };
    expect(musicUploadProblem("a.mp3", 100, false, meta)).toMatch(/rights/);
    expect(musicUploadProblem("a.mp3", 100, true, { ...meta, credit: " " })).toMatch(/credit/);
    expect(musicUploadProblem("a.flac", 100, true, meta)).toMatch(/MP3/);
    expect(musicUploadProblem("a.wav", 100, true, meta)).toBeNull();
  });
});

describe("reading results", () => {
  it("delete countdown, time left and clock in plain words", () => {
    const now = Date.parse("2026-12-09T00:00:00Z");
    expect(deleteCountdown("2026-12-09T23:50:00Z", now)).toBe("Deleted in 23 h 50 min");
    expect(deleteCountdown("2026-12-09T00:20:00Z", now)).toBe("Deleted in 20 min");
    expect(deleteCountdown(null, now)).toBeNull();
    expect(timeLeft(50, new Date(now - 9 * 60_000).toISOString(), now)).toBe("about 9 minutes left");
    expect(clock(561.36, 2)).toBe("9:21.36");
    expect(clock(125)).toBe("2:05");
  });

  it("names the scene a failed build stopped at", () => {
    expect(failedSceneText(47, "Nextel store photo")).toEqual({
      what: "The video could not be built at scene 47 ('Nextel store photo').",
      try: "Try this instead: open scene 47 and change its photo, or switch it to a text card, then build again.",
    });
  });

  it("gives the words being spoken at a frame", () => {
    const words = "the phone sold two million units in its first year".split(" ").map((w, k) => ({ w, s: k * 0.5, e: k * 0.5 + 0.4 }));
    expect(wordsAt(words, 2.1, 4)).toBe("sold two million units");
    expect(wordsAt([], 3)).toBe("");
  });
});

describe("quality check rules", () => {
  const checks = [
    { key: "av_sync", ok: true, line: "9:21.36 vs 9:21.38 — OK, within 0.05 s" },
    { key: "stills", ok: false, line: "Longer than 12 s: scene 4 (13.0 s)" },
  ];
  const allTicks = MANUAL_TICKS.map((m) => ({ key: m.key, ticked_by: "m1", ticked_at: "", override_reason: null }));

  it("needs every red check overridden with a reason and every manual tick", () => {
    expect(qcProblems(checks, [])).toHaveLength(2);
    expect(qcProblems(checks, allTicks)).toEqual(["Fix or override: No long stills."]);
    expect(qcProblems(checks, [...allTicks, { key: "override_stills", ticked_by: "m1", ticked_at: "", override_reason: "Slow map is fine" }])).toEqual([]);
  });

  it("spelling lists words not in the script with their scene", () => {
    expect(spellingCheck([{ idx: 3, words: [] }]).ok).toBe(true);
    const bad = spellingCheck([{ idx: 3, words: ["Nextle"] }]);
    expect(bad.ok).toBe(false);
    expect(bad.line).toContain("scene 3: Nextle");
  });
});

describe("job types (rule 6: renders deleted by the 10-day cleanup)", () => {
  it("the full video is final (24 h), the sample and everything else working", () => {
    expect(JOB_TYPES["render.full"].uploads.render_full).toBe("final");
    expect(JOB_TYPES["render.join"].uploads.render_full).toBe("final");
    expect(JOB_TYPES["render.sample"].uploads.render_sample).toBe("working");
    expect(JOB_TYPES["render.sample"].stepOnDone).toBe("needs_owner");
    expect(JOB_TYPES["music.generate"].keys).toEqual(["elevenlabs_api_key"]);
    for (const t of ["render.sample", "render.full", "render.join", "render.contact_sheet", "music.generate", "music.ingest"] as const) expect(JOB_TYPES[t].browserStartable).toBe(false);
  });

  it("has plain failure text for the render errors", () => {
    expect(failureText("render.full", "duration_mismatch").try).toContain("Timings panel");
    expect(failureText("render.sample", "asset_missing").try).toContain("Photos tab");
    expect(failureText("music.ingest", "music_unreadable").what).toContain("music track");
    expect(failureText("music.generate", "content_blocked").what).toContain("content rule");
  });
});

describe("downloadName (Phase 9 fix)", () => {
  it("makes a safe file name from the title, marking the sample", async () => {
    const { downloadName } = await import("@/lib/render-core");
    expect(downloadName("Every Dead Phone: Part 2!", "full")).toBe("every-dead-phone-part-2.mp4");
    expect(downloadName("Every Dead Phone", "sample")).toBe("every-dead-phone-sample.mp4");
    expect(downloadName("தமிழ்", "full")).toBe("video.mp4");
  });
});

