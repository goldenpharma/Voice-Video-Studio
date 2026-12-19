import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";
import { clockText, containedRect, cropProblem, parseClock, sectionProblem, snapBox } from "@/lib/recordings-core";

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  startJob: vi.fn(async () => ({ ok: true, jobId: "00000000-0000-4000-8000-000000000001", sent: true })),
  loadJob: vi.fn(async () => null),
}));

const R = await import("@/lib/recordings");

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const EDITOR = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" } as const;
const P = "11111111-1111-4111-8111-111111111111";
const OTHER = "11111111-1111-4111-8111-111111111112";
const FUTURE = new Date(Date.now() + 20 * 3600_000).toISOString();
const PAST = new Date(Date.now() - 3600_000).toISOString();

function recording(over: Record<string, unknown> = {}, projectId = P, expires = FUTURE) {
  const id = crypto.randomUUID();
  const path = `projects/${projectId}/asset_original/${crypto.randomUUID()}.mp4`;
  db.rows("assets").push({
    id, project_id: projectId, kind: "recording", source: "upload", title: "Run A", source_url: null, page_url: null, author: "", licence: "I have permission", licence_url: null,
    credit_line: "", width: 1920, height: 1080, duration_seconds: 42.5, fps: 30, sharpness: null, gate: "pass", gate_message: "", path, preview_path: null, cutout_path: null, card_path: null,
    crop: null, treatment: null, cutout_tolerance: 18, real_person_owner_supplied: false, private_data_checked_by: null, private_data_checked_at: null, auto_picked: false, for_scene_id: null,
    for_slot: null, fetch_state: "ready", fetch_error: null, job_id: null, proxy_key: null, created_by: "m2", created_at: new Date().toISOString(), updated_at: "",
    ...over,
  });
  db.rows("media_files").push({ id: crypto.randomUUID(), path, kind: "asset_original", retention: "working", expires_at: expires, deleted_at: null });
  return { id, path };
}

beforeEach(() => {
  db = new FakeDb();
  db.rows("projects").push({ id: P, channel_id: "c1", title: "App vs Code", archived_at: null, look: "cards" });
  db.rows("projects").push({ id: OTHER, channel_id: "c1", title: "Dead phones", archived_at: null, look: "doodle" });
});

describe("recordings core", () => {
  it("reads and writes section times", () => {
    expect(parseClock("0:14")).toBe(14);
    expect(parseClock("0:21.5")).toBe(21.5);
    expect(parseClock("21.5")).toBe(21.5);
    expect(parseClock("1:02:03")).toBe(3723);
    expect(parseClock("0:75")).toBeNull();
    expect(parseClock("abc")).toBeNull();
    expect(clockText(21.5)).toBe("0:21.5");
    expect(clockText(74)).toBe("1:14");
  });

  it("checks sections against the recording", () => {
    expect(sectionProblem({ name: "Step 3 — gears", t0: 14, t1: 21.5 }, 42.5)).toBeNull();
    expect(sectionProblem({ name: "", t0: 1, t1: 2 }, 42.5)).toMatch(/Name/);
    expect(sectionProblem({ name: "x", t0: 5, t1: 5.1 }, 42.5)).toMatch(/after the start/);
    expect(sectionProblem({ name: "x", t0: -1, t1: 5 }, 42.5)).toMatch(/before 0:00/);
    expect(sectionProblem({ name: "x", t0: 40, t1: 50 }, 42.5)).toMatch(/after the recording ends/);
  });

  it("checks and snaps close-up boxes", () => {
    expect(cropProblem("anchor", { x0: 600, y0: 200, x1: 1320, y1: 605 }, 1920, 1080)).toBeNull();
    expect(cropProblem("", { x0: 0, y0: 0, x1: 100, y1: 100 }, 1920, 1080)).toMatch(/Name/);
    expect(cropProblem("a", { x0: 0, y0: 0, x1: 10, y1: 10 }, 1920, 1080)).toMatch(/bigger/);
    expect(cropProblem("a", { x0: 1800, y0: 0, x1: 2100, y1: 300 }, 1920, 1080)).toMatch(/inside/);
    const b = snapBox({ x0: 1000, y0: 500, x1: 600, y1: 200 }, 1920, 1080);
    expect(Math.abs((b.x1 - b.x0) / (b.y1 - b.y0) - 16 / 9)).toBeLessThan(0.02);
    expect(b.x0).toBeGreaterThanOrEqual(0);
  });
});

describe("sides and recordings", () => {
  it("shows sides A and B for a cards video and nothing for other looks", async () => {
    const v = await R.recordingsView(P);
    expect(v?.sides.map((s) => [s.slot, s.name, s.colour])).toEqual([
      ["A", "SIDE A", "blue"],
      ["B", "SIDE B", "orange"],
    ]);
    expect(v?.anyRecording).toBe(false);
    expect(await R.recordingsView(OTHER)).toBeNull();
  });

  it("saves the side name and colour, and adds and removes side C", async () => {
    expect(await R.saveSide(EDITOR, P, "A", { name: "Claude App", colour: "blue" })).toMatchObject({ ok: true });
    expect(await R.saveSide(EDITOR, P, "B", { name: "", colour: "orange" })).toMatchObject({ ok: false });
    expect(await R.saveSide(EDITOR, P, "B", { name: "Code", colour: "pink" })).toMatchObject({ ok: false, error: expect.stringMatching(/colour/) });
    expect(await R.saveSide(EDITOR, P, "D", { name: "x", colour: "blue" })).toMatchObject({ ok: false });
    expect(await R.addThirdSide(EDITOR, P)).toMatchObject({ ok: true });
    let v = await R.recordingsView(P);
    expect(v?.sides.map((s) => s.slot)).toEqual(["A", "B", "C"]);
    expect(v?.sides[0]!.name).toBe("Claude App");
    expect(await R.removeThirdSide(EDITOR, P)).toMatchObject({ ok: true });
    v = await R.recordingsView(P);
    expect(v?.hasThird).toBe(false);
  });

  it("needs the private-details tick before a recording is attached (server check)", async () => {
    const rec = recording();
    expect(await R.attachRecording(EDITOR, P, "A", rec.id, false)).toEqual({ ok: false, error: expect.stringMatching(/private details/) });
    expect(db.rows("project_sides").find((s) => s.slot === "A")?.asset_id ?? null).toBeNull();
    expect(await R.attachRecording(EDITOR, P, "A", rec.id, true)).toMatchObject({ ok: true });
    const a = db.rows("assets").find((x) => x.id === rec.id)!;
    expect(a.private_data_checked_by).toBe("m2");
    expect(a.private_data_checked_at).toBeTruthy();
    const v = await R.recordingsView(P);
    expect(v?.sides[0]!.recording?.id).toBe(rec.id);
    expect(v?.anyRecording).toBe(true);
  });

  it("refuses photos, other videos' recordings and archived videos", async () => {
    const photo = recording({ kind: "photo" });
    expect(await R.attachRecording(OWNER, P, "A", photo.id, true)).toMatchObject({ ok: false, error: expect.stringMatching(/not a photo/) });
    const theirs = recording({}, OTHER);
    expect(await R.attachRecording(OWNER, P, "A", theirs.id, true)).toMatchObject({ ok: false });
    db.rows("projects")[0]!.archived_at = new Date().toISOString();
    expect(await R.attachRecording(OWNER, P, "A", recording().id, true)).toMatchObject({ ok: false, error: expect.stringMatching(/archived/) });
  });

  it("shows an expired recording as deleted by the 10-day cleanup", async () => {
    const rec = recording({}, P, FUTURE);
    await R.attachRecording(EDITOR, P, "B", rec.id, true);
    db.rows("media_files").find((f) => f.path === rec.path)!.expires_at = PAST;
    const v = await R.recordingsView(P);
    expect(v?.sides[1]!.recording?.fileGone).toBe(true);
    expect(v?.anyRecording).toBe(false);
    const w = await R.sidesForWorker(P);
    expect(w.gone).toEqual(["B"]);
    expect(w.files).toEqual({});
  });
});

describe("sections and close-ups", () => {
  async function sideWithRecording() {
    const rec = recording();
    await R.attachRecording(EDITOR, P, "A", rec.id, true);
    return rec;
  }

  it("marks sections inside the recording and removes them", async () => {
    expect(await R.addSection(EDITOR, P, "A", { name: "Step 1", t0: 0, t1: 4 })).toMatchObject({ ok: false, error: expect.stringMatching(/recording first/) });
    await sideWithRecording();
    const ok = await R.addSection(EDITOR, P, "A", { name: "Step 3 — gears", t0: 14, t1: 21.5 });
    expect(ok.ok).toBe(true);
    expect(await R.addSection(EDITOR, P, "A", { name: "step 3 — GEARS", t0: 1, t1: 3 })).toMatchObject({ ok: false, error: expect.stringMatching(/already/) });
    expect(await R.addSection(EDITOR, P, "A", { name: "Late", t0: 40, t1: 60 })).toMatchObject({ ok: false, error: expect.stringMatching(/after the recording ends/) });
    const v = await R.recordingsView(P);
    expect(v?.sides[0]!.sections).toMatchObject([{ name: "Step 3 — gears", t0: 14, t1: 21.5 }]);
    const id = v!.sides[0]!.sections[0]!.id;
    expect(await R.deleteSection(EDITOR, OTHER, id)).toMatchObject({ ok: false });
    expect(await R.deleteSection(EDITOR, P, id)).toMatchObject({ ok: true });
    expect(db.rows("recording_sections")).toHaveLength(0);
  });

  it("saves named close-ups in source pixels and gives the worker everything", async () => {
    const rec = await sideWithRecording();
    expect(await R.addCrop(EDITOR, P, "A", { name: "anchor close-up", box: { x0: 1320, y0: 605, x1: 600, y1: 200 } })).toMatchObject({ ok: true });
    expect(await R.addCrop(EDITOR, P, "A", { name: "huge", box: { x0: 0, y0: 0, x1: 4000, y1: 300 } })).toMatchObject({ ok: false });
    await R.addSection(EDITOR, P, "A", { name: "Step 1", t0: 0, t1: 4 });
    await R.saveSide(EDITOR, P, "A", { name: "Claude App", colour: "green" });
    const w = await R.sidesForWorker(P);
    expect(w.sides[0]).toMatchObject({
      slot: "A",
      name: "Claude App",
      colour: "green",
      asset_id: rec.id,
      file: "side_A",
      width: 1920,
      duration: 42.5,
      sections: [{ name: "Step 1", t0: 0, t1: 4 }],
      crops: [{ name: "anchor close-up", box: { x0: 600, y0: 200, x1: 1320, y1: 605 } }],
    });
    expect(w.sides[1]).toMatchObject({ slot: "B", asset_id: null, sections: [] });
    expect(w.files).toEqual({ side_A: rec.path });
  });
});

describe("crop helper letterboxing", () => {
  it("a 16:9 recording fills the box", () => {
    expect(containedRect(1920, 1080)).toEqual({ left: 0, top: 0, width: 100, height: 100 });
  });
  it("a 4:3 recording is drawn with bars left and right", () => {
    const r = containedRect(1440, 1080);
    expect(r.top).toBe(0);
    expect(r.height).toBe(100);
    expect(r.width).toBeCloseTo(75, 5);
    expect(r.left).toBeCloseTo(12.5, 5);
  });
  it("a very wide recording is drawn with bars top and bottom", () => {
    const r = containedRect(2560, 1080);
    expect(r.left).toBe(0);
    expect(r.width).toBe(100);
    expect(r.height).toBeCloseTo(75, 5);
    expect(r.top).toBeCloseTo(12.5, 5);
  });
});
