import { describe, expect, it } from "vitest";
import { runPurge, type PurgeDeps } from "@/lib/purge-core";
import { holdReason, keptMessages, HOLD_GRACE_HOURS, type HoldContext, type RetainedFile } from "@/lib/retention-core";
import { expiresAtFor, FINAL_HOURS } from "@/lib/media-paths";
import { buildFileRow } from "@/lib/storage";
import { deleteCountdown } from "@/lib/render-core";

/**
 * Keep rules (owner, 15/12/2026): files are kept 10 days, and
 *   1. a voiceover is never deleted while its project has no finished full video;
 *   2. a finished full video is never deleted until it is marked as downloaded.
 */

const P = "11111111-1111-4111-8111-111111111111";
const VOICE = `projects/${P}/voiceover/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp3`;
const VIDEO = `projects/${P}/render_full/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4`;
const OLD_VIDEO = `projects/${P}/render_full/cccccccc-cccc-4ccc-8ccc-cccccccccccc.mp4`;
const PHOTO = `projects/${P}/asset_original/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg`;

type Row = RetainedFile & { expires_at: string | null; deleted_at: string | null };

function world(nowIso: string) {
  const clock = { now: new Date(nowIso) };
  const stored = new Set<string>();
  const rows: Row[] = [];
  const finished = new Map<string, string>(); // project → latest finished full video
  const voicePaths = new Map<string, string>();
  const deps: PurgeDeps = {
    now: () => clock.now,
    async listExpired(iso, limit) {
      return rows.filter((r) => !r.deleted_at && r.expires_at && new Date(r.expires_at) <= new Date(iso)).slice(0, limit);
    },
    async holdContext() {
      return { finishedProjects: new Set(finished.keys()), latestVideos: new Set(finished.values()), voicePaths };
    },
    async extendExpiry(ids, untilIso) {
      for (const r of rows) if (ids.includes(r.id)) r.expires_at = untilIso;
    },
    async removeObjects(paths) {
      for (const p of paths) stored.delete(p);
    },
    async markDeleted(ids, iso) {
      for (const r of rows) if (ids.includes(r.id)) r.deleted_at = iso;
    },
    async listAllObjects() {
      return [];
    },
    async knownPaths(paths) {
      return new Set(rows.filter((r) => paths.includes(r.path)).map((r) => r.path));
    },
  };
  const add = (id: string, path: string, kind: string, expires: string) => {
    stored.add(path);
    rows.push({ id, path, kind, project_id: P, downloaded_at: null, expires_at: expires, deleted_at: null });
  };
  const row = (id: string) => rows.find((r) => r.id === id)!;
  return { clock, stored, rows, finished, voicePaths, deps, add, row };
}

const ctx = (over: Partial<HoldContext> = {}): HoldContext => ({ finishedProjects: new Set(), latestVideos: new Set(), voicePaths: new Map(), ...over });
const file = (over: Partial<RetainedFile>): RetainedFile => ({ id: "f", path: VOICE, kind: "voiceover", project_id: P, downloaded_at: null, ...over });

describe("keep time is 10 days", () => {
  it("final and default working files expire 240 hours after they are made", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    expect(FINAL_HOURS).toBe(240);
    expect(expiresAtFor("final", 24, now)!.toISOString()).toBe("2026-12-25T00:00:00.000Z");
    expect(expiresAtFor("working", 240, now)!.toISOString()).toBe("2026-12-25T00:00:00.000Z");
    expect(expiresAtFor("working", 999, now)!.toISOString()).toBe("2026-12-25T00:00:00.000Z");
    expect(expiresAtFor("keep", 240, now)).toBeNull();
    expect(buildFileRow({ path: VIDEO, kind: "render_full", retention: "final" }, 240, now).expires_at).toBe("2026-12-25T00:00:00.000Z");
  });

  it("the countdown reads in days when more than two days are left", () => {
    const now = Date.parse("2026-12-15T00:00:00Z");
    expect(deleteCountdown("2026-12-24T23:00:00Z", now)).toBe("Deleted in 9 days 23 h");
    expect(deleteCountdown("2026-12-15T23:50:00Z", now)).toBe("Deleted in 23 h 50 min");
  });
});

describe("rule 1: a voiceover is kept while its project has no finished video", () => {
  it("holds an uploaded voiceover, and lets it go once a full video is finished", () => {
    expect(holdReason(file({}), ctx())).toBe("voiceover_until_video");
    expect(holdReason(file({}), ctx({ finishedProjects: new Set([P]) }))).toBeNull();
  });

  it("also holds a voice made in the app that is stored outside the project folder", () => {
    const take = file({ path: "voices/own/take-1.mp3", kind: "voice_mp3", project_id: null });
    expect(holdReason(take, ctx())).toBeNull(); // not anyone's voiceover
    expect(holdReason(take, ctx({ voicePaths: new Map([["voices/own/take-1.mp3", P]]) }))).toBe("voiceover_until_video");
  });

  it("does not hold other working files", () => {
    expect(holdReason(file({ path: PHOTO, kind: "asset_original" }), ctx())).toBeNull();
  });

  it("the cleaner keeps the voiceover past 10 days, then deletes it after the video is finished", async () => {
    const w = world("2026-12-25T01:00:00Z");
    w.add("vo", VOICE, "voiceover", "2026-12-25T00:00:00Z"); // 10 days are up
    w.add("ph", PHOTO, "asset_original", "2026-12-25T00:00:00Z");

    const r1 = await runPurge(w.deps);
    expect(r1).toMatchObject({ expiredDeleted: 1, held: 1 });
    expect(w.stored.has(VOICE)).toBe(true);
    expect(w.row("vo").deleted_at).toBeNull();
    expect(w.row("vo").expires_at).toBe(new Date(Date.parse("2026-12-25T01:00:00Z") + HOLD_GRACE_HOURS * 3600_000).toISOString());
    expect(w.stored.has(PHOTO)).toBe(false);

    // A week later, still no video: still kept.
    w.clock.now = new Date("2027-01-01T00:00:00Z");
    expect((await runPurge(w.deps)).held).toBe(1);
    expect(w.stored.has(VOICE)).toBe(true);

    // The full video is finished: the voiceover goes at its next due time.
    w.finished.set(P, VIDEO);
    w.clock.now = new Date("2027-01-03T00:00:00Z");
    const r3 = await runPurge(w.deps);
    expect(r3).toMatchObject({ expiredDeleted: 1, held: 0 });
    expect(w.stored.has(VOICE)).toBe(false);
    expect(w.row("vo").deleted_at).not.toBeNull();
  });
});

describe("rule 2: a finished video is kept until it is downloaded", () => {
  it("holds the latest full video until downloaded_at is set", () => {
    const latest = ctx({ finishedProjects: new Set([P]), latestVideos: new Set([VIDEO]) });
    expect(holdReason(file({ path: VIDEO, kind: "render_full" }), latest)).toBe("video_until_downloaded");
    expect(holdReason(file({ path: VIDEO, kind: "render_full", downloaded_at: "2026-12-16T10:00:00Z" }), latest)).toBeNull();
  });

  it("does not hold an older build that a newer one replaced", () => {
    const latest = ctx({ finishedProjects: new Set([P]), latestVideos: new Set([VIDEO]) });
    expect(holdReason(file({ path: OLD_VIDEO, kind: "render_full" }), latest)).toBeNull();
  });

  it("the cleaner keeps the video past 10 days, then deletes it once it is downloaded", async () => {
    const w = world("2026-12-25T01:00:00Z");
    w.finished.set(P, VIDEO);
    w.add("v", VIDEO, "render_full", "2026-12-25T00:00:00Z");
    w.add("old", OLD_VIDEO, "render_full", "2026-12-25T00:00:00Z");

    const r1 = await runPurge(w.deps);
    expect(r1).toMatchObject({ expiredDeleted: 1, held: 1 });
    expect(w.stored.has(VIDEO)).toBe(true);
    expect(w.stored.has(OLD_VIDEO)).toBe(false);

    w.clock.now = new Date("2027-01-10T00:00:00Z");
    expect((await runPurge(w.deps)).held).toBe(1);
    expect(w.stored.has(VIDEO)).toBe(true);

    // Someone presses "Download video".
    w.row("v").downloaded_at = "2027-01-10T00:30:00Z";
    w.clock.now = new Date("2027-01-12T00:00:00Z");
    const r3 = await runPurge(w.deps);
    expect(r3).toMatchObject({ expiredDeleted: 1, held: 0 });
    expect(w.stored.has(VIDEO)).toBe(false);
  });
});

describe("rule 3: a Voice Studio take is kept until it is downloaded", () => {
  const TAKE_MP3 = "tools/voice/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.mp3";
  const TAKE_WAV = "tools/voice/ffffffff-ffff-4fff-8fff-ffffffffffff.wav";
  const OLD_JOIN = "tools/voice/99999999-9999-4999-8999-999999999999.mp3";

  it("holds a take's current MP3 and WAV until downloaded_at is set; not an old join or a paragraph", () => {
    const c = ctx({ takePaths: new Set([TAKE_MP3, TAKE_WAV]) });
    expect(holdReason(file({ path: TAKE_MP3, kind: "voice_mp3", project_id: null }), c)).toBe("take_until_downloaded");
    expect(holdReason(file({ path: TAKE_WAV, kind: "voice_wav", project_id: null }), c)).toBe("take_until_downloaded");
    expect(holdReason(file({ path: TAKE_MP3, kind: "voice_mp3", project_id: null, downloaded_at: "2026-12-16T10:00:00Z" }), c)).toBeNull();
    expect(holdReason(file({ path: OLD_JOIN, kind: "voice_mp3", project_id: null }), c)).toBeNull();
    expect(holdReason(file({ path: "tools/voice/c.wav", kind: "voice_chunk", project_id: null }), c)).toBeNull();
    // Older callers that give no take paths hold nothing extra.
    expect(holdReason(file({ path: TAKE_MP3, kind: "voice_mp3", project_id: null }), ctx())).toBeNull();
  });

  it("the cleaner keeps the take past 10 days, then deletes it once it is downloaded", async () => {
    const w = world("2026-12-25T13:00:00Z");
    const deps = { ...w.deps, holdContext: async () => ({ ...(await w.deps.holdContext([])), takePaths: new Set([TAKE_MP3]) }) };
    w.add("t", TAKE_MP3, "voice_mp3", "2026-12-25T12:11:00Z");
    expect((await runPurge(deps)).held).toBe(1);
    expect(w.stored.has(TAKE_MP3)).toBe(true);

    w.row("t").downloaded_at = "2026-12-26T09:00:00Z";
    w.clock.now = new Date("2026-12-27T00:00:00Z");
    expect(await runPurge(deps)).toMatchObject({ expiredDeleted: 1, held: 0 });
    expect(w.stored.has(TAKE_MP3)).toBe(false);
  });
});

describe("Voice tab message", () => {
  it("says plainly which file is kept", () => {
    expect(keptMessages({ voiceoverKept: false, videoKept: false })).toEqual([]);
    expect(keptMessages({ voiceoverKept: true, videoKept: false })[0]).toMatch(/voiceover is kept until the full video is built/);
    expect(keptMessages({ voiceoverKept: false, videoKept: true })[0]).toMatch(/kept until someone downloads it/);
  });
});
