import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";
import type { PhotoResult } from "@/lib/photo-search-core";
import { samePhoneModel } from "@/lib/assets-core";

let db: FakeDb;
let jobSeq = 0;
let connected = true;
const started: { type: string; input: Record<string, unknown>; files?: Record<string, string>; keys?: string[]; spend?: Record<string, unknown> | null }[] = [];
let googleKey = false;
let geminiKey = false;
let settingsOver: Record<string, unknown> = {};

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS, ...settingsOver })) }));
vi.mock("@/lib/secrets", async (orig) => ({ ...(await orig()), secretStatus: vi.fn(async () => [...(googleKey ? [{ name: "google_api_key", connected: true }] : []), ...(geminiKey ? [{ name: "gemini_api_key", connected: true }] : [])]) }));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  startJob: vi.fn(async (req: { type: string; input: Record<string, unknown>; files?: Record<string, string>; keys?: string[]; spend?: Record<string, unknown> | null; projectId: string | null }) => {
    if (!connected) return { ok: false, reason: "not_connected", message: "Not connected yet — add your key in Settings" };
    const id = `00000000-0000-4000-8000-${String(++jobSeq).padStart(12, "0")}`;
    started.push({ type: req.type, input: req.input, files: req.files, keys: req.keys, spend: req.spend });
    db.rows("jobs").push({ id, type: req.type, project_id: req.projectId, status: "running", input: { ...req.input, ...(req.files ? { _files: req.files } : {}) }, result: null, percent: 0, title: "t", created_at: new Date().toISOString(), attempt: 1, error_code: null, error_what: null, error_try: null });
    return { ok: true, jobId: id, sent: true };
  }),
  loadJob: vi.fn(async (id: string) => db.rows("jobs").find((j) => j.id === id) ?? null),
}));

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const EDITOR = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" } as const;

const A = await import("@/lib/assets");

const P = "11111111-1111-4111-8111-111111111111";
const PLAN = "22222222-2222-4222-8222-222222222222";
const S1 = "33333333-3333-4333-8333-333333333331";
const S2 = "33333333-3333-4333-8333-333333333332";
const S3 = "33333333-3333-4333-8333-333333333333";
const FUTURE = new Date(Date.now() + 20 * 3600_000).toISOString();

const RESULT: PhotoResult = {
  id: "wikimedia:9001",
  source: "wikimedia",
  title: "Motorola i1000plus phone",
  fileUrl: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Nextel_i1000plus.jpg",
  pageUrl: "https://commons.wikimedia.org/wiki/File:Nextel_i1000plus.jpg",
  thumbUrl: "https://upload.wikimedia.org/thumb.jpg",
  width: 3872,
  height: 2592,
  mime: "image/jpeg",
  licence: "CC BY-SA 4.0",
  licenceKey: "by-sa",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0",
  author: "Jane Doe",
  creditLine: "forged by the browser",
  description: "",
  tooSmall: false,
};

function seed() {
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Dead phones", archived_at: null, look: "doodle" });
  db.rows("scene_plans").push({ id: PLAN, project_id: P, version: 1, look: "doodle", character_style: "stick", status: "draft", summary_lines: [], counts: {} });
  const scene = (id: string, idx: number, kind: string, spec: Record<string, unknown>, needs: string[]) => ({
    id, project_id: P, plan_id: PLAN, idx, chapter_no: 1, t0: idx * 4 - 4, t1: idx * 4, sentence_from: idx - 1, sentence_to: idx - 1, kind, description: "d", spec, needs, asset_ids: [], prompt: null, style_slug: null, spec_hash: "", thumb_path: null, updated_at: "",
  });
  db.rows("scenes").push(scene(S1, 1, "doodle", { layout: "center", items: [{ type: "sprite", name: "phone" }] }, []));
  db.rows("scenes").push(scene(S2, 2, "photo_full", { photo_query: "Nextel i1000plus", move: "push_in" }, ["photo"]));
  db.rows("scenes").push(scene(S3, 3, "photo_pair", { a_query: "Nokia 3310", b_query: "iPhone 3G" }, ["photo", "attention"]));
}

/** A fetched, checked photo with a live file. */
function readyAsset(over: Record<string, unknown> = {}) {
  const id = crypto.randomUUID();
  const path = `projects/${P}/asset_original/${crypto.randomUUID()}.jpg`;
  db.rows("assets").push({
    id, project_id: P, kind: "photo", source: "wikimedia", title: "Phone", source_url: RESULT.fileUrl, page_url: RESULT.pageUrl, author: "Jane", licence: "CC BY-SA 4.0", licence_url: null,
    credit_line: "Phone — photo by Jane, CC BY-SA 4.0", width: 3872, height: 2592, duration_seconds: null, fps: null, sharpness: 214, gate: "pass", gate_message: "", path, preview_path: null,
    cutout_path: null, card_path: null, crop: null, treatment: null, cutout_tolerance: 18, real_person_owner_supplied: false, private_data_checked_by: null, private_data_checked_at: null,
    auto_picked: false, for_scene_id: S2, for_slot: "main", fetch_state: "ready", fetch_error: null, job_id: null, proxy_key: null, created_by: "m1", created_at: new Date().toISOString(), updated_at: "",
    ...over,
  });
  db.rows("media_files").push({ id: crypto.randomUUID(), path, kind: "asset_original", retention: "working", expires_at: FUTURE, deleted_at: null });
  return id;
}

beforeEach(() => {
  db = new FakeDb();
  started.length = 0;
  connected = true;
  googleKey = false;
  geminiKey = false;
  settingsOver = {};
  seed();
});

describe("fetching a search result", () => {
  it("saves the record with the licence and credit worked out on the server, then fetches on the worker", async () => {
    const r = await A.fetchSearchResult(EDITOR, { projectId: P, sceneId: S2, slot: "main" }, RESULT);
    expect(r.ok).toBe(true);
    const a = db.rows("assets")[0]!;
    expect(a).toMatchObject({ source: "wikimedia", licence: "CC BY-SA 4.0", fetch_state: "fetching", for_scene_id: S2 });
    expect(a.credit_line).toBe("Motorola i1000plus phone — photo by Jane Doe, CC BY-SA 4.0, commons.wikimedia.org/wiki/File:Nextel_i1000plus.jpg");
    expect(started[0]).toMatchObject({ type: "asset.ingest", input: { asset_id: a.id, kind: "photo", source_url: RESULT.fileUrl } });
  });

  it("refuses non-commercial licences, small photos and files from other hosts", async () => {
    const t = { projectId: P, sceneId: S2, slot: "main" as const };
    expect(await A.fetchSearchResult(EDITOR, t, { ...RESULT, licence: "CC BY-NC 2.0" })).toMatchObject({ ok: false, error: expect.stringMatching(/licence/) });
    expect(await A.fetchSearchResult(EDITOR, t, { ...RESULT, width: 900 })).toMatchObject({ ok: false });
    expect(await A.fetchSearchResult(EDITOR, t, { ...RESULT, fileUrl: "https://evil.example/a.jpg" })).toMatchObject({ ok: false });
    expect(await A.fetchSearchResult(EDITOR, { ...t, sceneId: S1 }, RESULT)).toMatchObject({ ok: false });
    expect(db.rows("assets")).toHaveLength(0);
  });

  it("says Not connected when the worker is not set up", async () => {
    connected = false;
    const r = await A.fetchSearchResult(EDITOR, { projectId: P, sceneId: S2, slot: "main" }, RESULT);
    expect(r).toEqual({ ok: false, error: "Not connected yet — add your key in Settings" });
  });
});

describe("links and uploads", () => {
  it("needs a credit line and a licence for a pasted link", async () => {
    const t = { projectId: P, sceneId: S2, slot: "main" as const };
    expect(await A.fetchLink(OWNER, t, { url: "https://example.org/phone.jpg", creditLine: " ", licence: "CC BY", pageUrl: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/credit line/) });
    expect(await A.fetchLink(OWNER, t, { url: "https://example.org/phone.jpg", creditLine: "Photo by Ann", licence: "Mine", pageUrl: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/licence/) });
    expect(await A.fetchLink(OWNER, t, { url: "http://127.0.0.1/a.jpg", creditLine: "x", licence: "CC BY", pageUrl: "" })).toMatchObject({ ok: false });
    const ok = await A.fetchLink(OWNER, t, { url: "https://example.org/old_nextel-phone.jpg", creditLine: "Photo by Ann, CC BY", licence: "CC BY", pageUrl: "https://example.org/page" });
    expect(ok.ok).toBe(true);
    expect(db.rows("assets")[0]).toMatchObject({ source: "link", title: "old nextel phone", credit_line: "Photo by Ann, CC BY" });
  });

  it("lets only the owner mark an upload as a real, identifiable person", async () => {
    const path = `projects/${P}/asset_upload/${crypto.randomUUID()}.jpg`;
    const input = { path, bytes: 2000, fileName: "ceo.jpg", realPerson: true };
    const t = { projectId: P, sceneId: S2, slot: "main" as const };
    expect(await A.addUpload(EDITOR, t, input)).toEqual({ ok: false, error: "Photos of real people are added by the owner." });
    const r = await A.addUpload(OWNER, t, input);
    expect(r.ok).toBe(true);
    expect(db.rows("assets")[0]).toMatchObject({ source: "upload", real_person_owner_supplied: true });
    expect(started[0]).toMatchObject({ type: "asset.ingest", files: { original: path } });
    expect(db.rows("media_files").some((f) => f.path === path && f.retention === "working")).toBe(true);
  });

  it("refuses an upload path outside the video's folder and a recording for a photo scene", async () => {
    const t = { projectId: P, sceneId: S2, slot: "main" as const };
    expect(await A.addUpload(OWNER, t, { path: "projects/other/asset_upload/x.jpg", bytes: 10, fileName: "a.jpg", realPerson: false })).toMatchObject({ ok: false });
    expect(await A.addUpload(OWNER, t, { path: `projects/${P}/asset_upload/${crypto.randomUUID()}.mp4`, bytes: 10, fileName: "a.mp4", realPerson: false })).toMatchObject({ ok: false, error: expect.stringMatching(/needs a photo/) });
  });
});

describe("the gate on the server", () => {
  it("never attaches a rejected photo, and never puts a small photo full screen", async () => {
    const t = { projectId: P, sceneId: S2, slot: "main" as const };
    const blurry = readyAsset({ gate: "reject", sharpness: 62 });
    expect(await A.attachAsset(EDITOR, t, blurry, { treatment: "photo_card", creditLine: "c", privacyChecked: false })).toMatchObject({ ok: false, error: expect.stringMatching(/too blurry/) });
    const narrow = readyAsset({ gate: "small_only", width: 1600 });
    expect(await A.attachAsset(EDITOR, t, narrow, { treatment: "full", creditLine: "c", privacyChecked: false })).toMatchObject({ ok: false, error: expect.stringMatching(/too narrow/) });
    expect(await A.treatAsset(EDITOR, narrow, { treatment: "full", crop: null, tolerance: 18 })).toMatchObject({ ok: false, error: expect.stringMatching(/too narrow/) });
    expect(db.rows("scene_assets")).toHaveLength(0);
  });

  it("asks for the private-details tick on uploads", async () => {
    const up = readyAsset({ source: "upload" });
    const t = { projectId: P, sceneId: S2, slot: "main" as const };
    expect(await A.attachAsset(EDITOR, t, up, { treatment: "full", creditLine: "Own photo", privacyChecked: false })).toMatchObject({ ok: false, error: expect.stringMatching(/private details/) });
    expect((await A.attachAsset(EDITOR, t, up, { treatment: "full", creditLine: "Own photo", privacyChecked: true })).ok).toBe(true);
    expect(db.rows("assets").find((a) => a.id === up)).toMatchObject({ private_data_checked_by: "m2" });
  });

  it("attaching fills the slot, clears the need and keeps other needs; removing brings it back", async () => {
    const id = readyAsset();
    const t = { projectId: P, sceneId: S2, slot: "main" as const };
    const r = await A.attachAsset(EDITOR, t, id, { treatment: "full", creditLine: "Phone — photo by Jane", privacyChecked: false });
    expect(r).toMatchObject({ ok: true, message: "Attached to scene 2." });
    expect(db.rows("scenes").find((s) => s.id === S2)).toMatchObject({ needs: [], asset_ids: [id] });
    // A pair needs both photos before its need clears; "attention" stays.
    const left = readyAsset({ for_scene_id: S3, for_slot: "a" });
    await A.attachAsset(EDITOR, { projectId: P, sceneId: S3, slot: "a" }, left, { treatment: "photo_card", creditLine: "c", privacyChecked: false });
    expect(db.rows("scenes").find((s) => s.id === S3)!.needs).toEqual(["photo", "attention"]);
    await A.removeFromScene(EDITOR, t);
    expect(db.rows("scenes").find((s) => s.id === S2)).toMatchObject({ needs: ["photo"], asset_ids: [] });
  });

  it("refuses a photo whose file was deleted by the 10-day cleanup", async () => {
    const id = readyAsset();
    db.rows("media_files")[0]!.deleted_at = new Date().toISOString();
    const r = await A.attachAsset(EDITOR, { projectId: P, sceneId: S2, slot: "main" }, id, { treatment: "full", creditLine: "c", privacyChecked: false });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Fetch again/) });
  });
});

describe("job results, view and credits", () => {
  it("saves the worker's numbers and recomputes the lines, and deletes the raw upload", async () => {
    const t = { projectId: P, sceneId: S2, slot: "main" as const };
    const raw = `projects/${P}/asset_upload/${crypto.randomUUID()}.jpg`;
    db.storage.objects.add(raw);
    await A.addUpload(OWNER, t, { path: raw, bytes: 2000, fileName: "phone.jpg", realPerson: false });
    const job = db.rows("jobs")[0]!;
    const asset = db.rows("assets")[0]!;
    await A.onAssetJobComplete(job as never, { asset_id: asset.id, width: 1600, height: 1000, sharpness: 150.2, gate: "small_only", original_path: `projects/${P}/asset_original/x.jpg`, preview_path: `projects/${P}/asset_preview/x.jpg` });
    expect(db.rows("assets")[0]).toMatchObject({ fetch_state: "ready", gate: "small_only", width: 1600 });
    expect(db.rows("assets")[0]!.gate_message).toContain("Width 1,600 px — too narrow for full screen");
    expect(db.storage.removed).toContain(raw);
  });

  it("marks a photo whose fetch job failed, with what to try instead", async () => {
    await A.fetchSearchResult(EDITOR, { projectId: P, sceneId: S2, slot: "main" }, RESULT);
    Object.assign(db.rows("jobs")[0]!, { status: "failed", error_code: "download_failed", error_what: "Could not download this photo.", error_try: "Open the source page, save the original file and upload it." });
    const view = await A.photosView(P);
    const tried = view!.scenes.find((s) => s.id === S2)!.tried[0]!;
    expect(tried.fetchState).toBe("failed");
    expect(tried.failure).toEqual({ what: "Could not download this photo.", try: "Open the source page, save the original file and upload it." });
    expect(tried.canFetchAgain).toBe(true);
  });

  it("lists only scenes that need media, counts done ones, and orders credits by first use", async () => {
    const a1 = readyAsset({ title: "Pair left", credit_line: "Left — photo by Ann" });
    const a2 = readyAsset({ title: "Phone", credit_line: "" });
    await A.attachAsset(EDITOR, { projectId: P, sceneId: S3, slot: "a" }, a1, { treatment: "photo_card", creditLine: "Left — photo by Ann", privacyChecked: false });
    await A.attachAsset(EDITOR, { projectId: P, sceneId: S2, slot: "main" }, a2, { treatment: "full", creditLine: "Phone credit", privacyChecked: false });
    const view = await A.photosView(P);
    expect(view!.scenes.map((s) => s.idx)).toEqual([2, 3]);
    expect(view!.total).toBe(2);
    expect(view!.done).toBe(1);
    expect(view!.scenes[1]!.slots.map((s) => s.state)).toEqual(["picked", "to_find"]);
    expect(view!.credits.map((c) => [c.firstScene, c.creditLine])).toEqual([
      [2, "Phone credit"],
      [3, "Left — photo by Ann"],
    ]);
  });

  it("marks a slot 'Owner photo needed' only while it is empty", async () => {
    const t = { projectId: P, sceneId: S2, slot: "main" as const };
    expect((await A.markOwnerNeeded(EDITOR, t, true)).ok).toBe(true);
    expect((await A.photosView(P))!.scenes[0]!.slots[0]!.state).toBe("owner_needed");
    const id = readyAsset();
    await A.attachAsset(EDITOR, t, id, { treatment: "full", creditLine: "c", privacyChecked: false });
    expect(db.rows("scene_assets")).toHaveLength(1);
    expect(db.rows("scene_assets")[0]).toMatchObject({ state: "attached", asset_id: id });
    expect(await A.markOwnerNeeded(EDITOR, t, true)).toMatchObject({ ok: false });
  });

  it("fetches a sourced photo again, but not an upload", async () => {
    const id = readyAsset();
    const r = await A.fetchAgain(EDITOR, id);
    expect(r.ok).toBe(true);
    expect(started.at(-1)).toMatchObject({ type: "asset.ingest", input: { source_url: RESULT.fileUrl } });
    const up = readyAsset({ source: "upload", source_url: null });
    expect(await A.fetchAgain(EDITOR, up)).toMatchObject({ ok: false, error: expect.stringMatching(/Upload the file again/) });
  });

  it("starts the cut-out on the worker with the slider's tolerance and the crop", async () => {
    const id = readyAsset();
    const r = await A.treatAsset(EDITOR, id, { treatment: "cutout", crop: { x: 0.1, y: 0, w: 0.8, h: 1 }, tolerance: 30 });
    expect(r).toMatchObject({ ok: true, data: { jobId: expect.any(String) } });
    expect(started.at(-1)).toMatchObject({ type: "asset.treat", input: { treatment: "cutout", tolerance: 30, crop: { x: 0.1, y: 0, w: 0.8, h: 1 } } });
    // Full screen needs no worker job.
    expect(await A.treatAsset(EDITOR, id, { treatment: "full", crop: { x: 0.1, y: 0, w: 0.8, h: 1 }, tolerance: 30 })).toMatchObject({ ok: true, data: { jobId: null } });
  });
});

describe("Find photos for all", () => {
  it("searches only empty photo slots, with each slot's own words", async () => {
    db.rows("scene_assets").push({ scene_id: S3, slot: "b", project_id: P, asset_id: null, state: "owner_needed", created_by: "m1" });
    const r = await A.startAutoPick(EDITOR, P);
    expect(r.ok).toBe(true);
    expect(started[0]!.type).toBe("asset.auto_pick");
    expect(started[0]!.input.scenes).toEqual([
      { scene_id: S2, slot: "main", words: "Nextel i1000plus", small_ok: false },
      { scene_id: S3, slot: "a", words: "Nokia 3310", small_ok: true },
    ]);
    expect(await A.startAutoPick(EDITOR, P)).toMatchObject({ ok: false, error: expect.stringMatching(/Already finding/) });
  });

  it("says Not connected when the worker is not set up", async () => {
    connected = false;
    expect(await A.startAutoPick(EDITOR, P)).toEqual({ ok: false, error: "Not connected yet — add your key in Settings" });
  });

  it("marks passing picks 'please check', never replaces a photo attached meanwhile, and is safe to run twice", async () => {
    const r = await A.startAutoPick(EDITOR, P);
    const job = db.rows("jobs").find((j) => j.id === (r.ok ? r.data.jobId : ""))!;
    const pick = (scene: string, slot: string, over: Record<string, unknown> = {}) => ({
      scene_id: scene, slot, found: true, width: 2600, height: 1700, sharpness: 214.5,
      original_path: `projects/${P}/asset_original/${crypto.randomUUID()}.jpg`, preview_path: `projects/${P}/asset_preview/${crypto.randomUUID()}.jpg`,
      result: { source: "wikimedia", title: "Phone tower in Texas", file_url: RESULT.fileUrl, page_url: RESULT.pageUrl, author: "Unknown author", licence: "Public domain", licence_url: null, credit_line: "ignored" },
      ...over,
    });
    // Someone attaches a photo to scene 3 slot A while the job runs.
    const mine = readyAsset({ for_scene_id: S3, for_slot: "a" });
    db.rows("scene_assets").push({ scene_id: S3, slot: "a", project_id: P, asset_id: mine, state: "attached", created_by: "m2" });
    const result = { picks: [pick(S2, "main"), pick(S3, "a"), pick(S3, "b", { sharpness: 40 }), { scene_id: S3, slot: "b", found: false }] };
    job.status = "done";
    job.result = result;
    await A.onAssetJobComplete(job as never, result);
    await A.onAssetJobComplete(job as never, result);
    const picked = db.rows("assets").filter((a) => a.auto_picked);
    expect(picked).toHaveLength(1);
    expect(picked[0]).toMatchObject({ for_scene_id: S2, gate: "pass", treatment: "full", fetch_state: "ready", licence: "Public domain" });
    expect(picked[0]!.credit_line).toBe("Phone tower in Texas — photo by Unknown author, Public domain, commons.wikimedia.org/wiki/File:Nextel_i1000plus.jpg");
    expect(db.rows("scene_assets").find((x) => x.scene_id === S2)).toMatchObject({ state: "auto_picked", asset_id: picked[0]!.id });
    expect(db.rows("scene_assets").find((x) => x.scene_id === S3 && x.slot === "a")!.asset_id).toBe(mine);
    expect(db.rows("scene_assets").some((x) => x.scene_id === S3 && x.slot === "b")).toBe(false);
    expect(db.rows("scenes").find((s) => s.id === S2)!.needs).toEqual([]);
  });
});

describe("Find photos for all without Gemini (A4)", () => {
  it("applies the free-check picks, marks them 'please check' with the Gemini reason, and says Gemini was skipped", async () => {
    const r = await A.startAutoPick(EDITOR, P);
    const job = db.rows("jobs").find((j) => j.id === (r.ok ? r.data.jobId : ""))!;
    const path = `projects/${P}/asset_original/${crypto.randomUUID()}.jpg`;
    const unchecked = "Picked with the free checks only (size, sharpness, licence) because Gemini did not look at it — please check it. The Gemini photo check could not run. Your Google key is limited to some Google services.";
    const result = {
      picks: [
        {
          scene_id: S2, slot: "main", found: true, width: 2600, height: 1700, sharpness: 214.5, original_path: path, preview_path: null, unchecked,
          result: { source: "wikimedia", title: "Phone tower in Texas", file_url: RESULT.fileUrl, page_url: RESULT.pageUrl, author: "A", licence: "CC BY-SA 4.0", licence_url: null, credit_line: "x" },
        },
      ],
      photo_check: { looks: 0, cost_inr: 0, stopped: "The Gemini photo check could not run. Your Google key is limited to some Google services.", unchecked: 1, note: "Gemini was skipped: The Gemini photo check could not run. Your Google key is limited to some Google services. 1 photo was picked with the free checks only (size, sharpness, licence, credit) — please check them." },
    };
    job.status = "done";
    job.result = result;
    await A.onAssetJobComplete(job as never, result);
    expect(db.rows("scene_assets").find((x) => x.scene_id === S2)).toMatchObject({ state: "auto_picked" });
    const view = (await A.photosView(P))!;
    expect(view.geminiSkipped).toMatch(/^Gemini was skipped: The Gemini photo check could not run\. Your Google key is limited/);
    const slot = view.scenes.find((x) => x.id === S2)!.slots[0]!;
    expect(slot.state).toBe("auto_picked");
    expect(slot.why).toBe(unchecked);
  });
});

describe("automatic video photo facts and shorter words (A4)", () => {
  it("lists every photo slot with the photo on it and its licence", async () => {
    const a = readyAsset({ for_scene_id: S3, for_slot: "a", licence: "CC BY 2.0", credit_line: "Nokia — CC BY 2.0" });
    db.rows("scene_assets").push({ scene_id: S3, slot: "a", project_id: P, asset_id: a, state: "attached", created_by: "m1" });
    const f = await A.autoPhotoFacts(P);
    expect(f.slots.map((s) => [s.idx, s.slot, s.asset?.licence ?? null])).toEqual([
      [2, "main", null],
      [3, "a", "CC BY 2.0"],
      [3, "b", null],
    ]);
    expect(f.slots[1]!.asset).toMatchObject({ source: "wikimedia", creditLine: "Nokia — CC BY 2.0" });
    expect(f.geminiSkipped).toBeNull();
  });

  it("searches with shorter words when asked, and says plainly when there is nothing to find", async () => {
    db.rows("scenes").find((s) => s.id === S2)!.spec = { photo_query: "Nextel phone lying on desk i1000plus", move: "push_in" };
    await A.startAutoPick(EDITOR, P, { shorter: true });
    expect((started.at(-1)!.input.scenes as { words: string }[])[0]!.words).toBe("Nextel phone lying i1000plus");
    db.rows("jobs").length = 0;
    for (const [id, slot] of [[S2, "main"], [S3, "a"], [S3, "b"]] as const) db.rows("scene_assets").push({ scene_id: id, slot, project_id: P, asset_id: null, state: "owner_needed", created_by: "m1" });
    expect(await A.startAutoPick(EDITOR, P)).toEqual({ ok: false, error: A.NOTHING_TO_FIND });
  });
});

describe("Find photos for all — smaller photos and reasons (11/12/2026)", () => {
  it("keeps a narrower photo only where the scene shows it smaller, and says why a slot stayed empty", async () => {
    const r = await A.startAutoPick(EDITOR, P);
    const job = db.rows("jobs").find((j) => j.id === (r.ok ? r.data.jobId : ""))!;
    const narrow = (scene: string, slot: string) => ({
      scene_id: scene, slot, found: true, width: 1600, height: 1000, sharpness: 150,
      original_path: `projects/${P}/asset_original/${crypto.randomUUID()}.jpg`, preview_path: null,
      result: { source: "wikimedia", title: "Old phone", file_url: RESULT.fileUrl, page_url: RESULT.pageUrl, author: "A", licence: "Public domain", licence_url: null, credit_line: "x" },
    });
    const result = {
      picks: [
        narrow(S2, "main"), // full-screen scene: 1,600 px is not enough
        narrow(S3, "a"), // one half of a pair: shown smaller, so it is fine
        { scene_id: S3, slot: "b", found: false, reasons: ["Openverse did not answer.", "4 photos too small for a photo card (widest 900 px, needs 1,000 px)."] },
      ],
    };
    job.status = "done";
    job.result = result;
    await A.onAssetJobComplete(job as never, result);
    const picked = db.rows("assets").filter((a) => a.auto_picked);
    expect(picked).toHaveLength(1);
    expect(picked[0]).toMatchObject({ for_scene_id: S3, for_slot: "a", gate: "small_only", treatment: "photo_card" });
    const view = (await A.photosView(P))!;
    const s3 = view.scenes.find((s) => s.id === S3)!;
    expect(s3.slots.find((x) => x.slot === "b")!.why).toBe("Not found automatically: Openverse did not answer. 4 photos too small for a photo card (widest 900 px, needs 1,000 px).");
    expect(s3.slots.find((x) => x.slot === "a")!.why).toBeNull();
  });
});

describe("media library", () => {
  it("lists records across videos, keeps deleted files as records, and says where each is used", async () => {
    const live = readyAsset({ title: "Live phone" });
    const gone = readyAsset({ title: "Old phone" });
    db.rows("media_files").find((f) => f.path === db.rows("assets").find((a) => a.id === gone)!.path)!.deleted_at = new Date().toISOString();
    db.rows("scene_assets").push({ scene_id: S2, slot: "main", project_id: P, asset_id: live, state: "attached", created_by: "m1" });
    const all = await A.libraryView({ projectId: null, kind: null, file: null });
    expect(all.items.map((i) => i.title).sort()).toEqual(["Live phone", "Old phone"]);
    const liveItem = all.items.find((i) => i.id === live)!;
    expect(liveItem.usedIn).toEqual([{ projectId: P, projectTitle: "Dead phones", sceneIdx: 2 }]);
    expect(liveItem.projectTitle).toBe("Dead phones");
    expect((await A.libraryView({ projectId: null, kind: null, file: "deleted" })).items.map((i) => i.id)).toEqual([gone]);
    expect((await A.libraryView({ projectId: null, kind: null, file: "here" })).items.map((i) => i.id)).toEqual([live]);
    expect((await A.libraryView({ projectId: null, kind: "recording", file: null })).items).toEqual([]);
  });

  it("offers only the scenes that take media, with filled slots marked", async () => {
    db.rows("scene_assets").push({ scene_id: S3, slot: "a", project_id: P, asset_id: readyAsset(), state: "attached", created_by: "m1" });
    const r = await A.mediaTargets(P);
    expect(r.ok && r.data.map((t) => [t.idx, t.slots])).toEqual([
      [2, [{ slot: "main", filled: false }]],
      [3, [{ slot: "a", filled: true }, { slot: "b", filled: false }]],
    ]);
  });

  it("uses a library photo from another video, or one not tied to a video yet", async () => {
    const other = readyAsset({ project_id: null, for_scene_id: null, for_slot: null });
    const r = await A.attachAsset(EDITOR, { projectId: P, sceneId: S2, slot: "main" }, other, { treatment: "full", creditLine: "Phone — photo by Jane", privacyChecked: false });
    expect(r.ok).toBe(true);
    expect(db.rows("assets").find((a) => a.id === other)!.project_id).toBe(P);
  });
});

describe("Find photos for all — same phone model reused (fix 24)", () => {
  it("puts a photo already picked for the same phone on a phone scene the search found nothing for", async () => {
    const S4 = "33333333-3333-4333-8333-333333333334";
    const S5 = "33333333-3333-4333-8333-333333333335";
    const S6 = "33333333-3333-4333-8333-333333333336";
    const S7 = "33333333-3333-4333-8333-333333333337";
    const base = db.rows("scenes").find((s) => s.id === S2)!;
    const add = (id: string, idx: number, q: string) => db.rows("scenes").push({ ...base, id, idx, spec: { photo_query: q, move: "push_in" }, needs: ["photo"] });
    add(S4, 4, "LG Prada KE850 phone");
    add(S5, 5, "LG KE850 Prada phone screen");
    add(S6, 6, "LG G Flex phone back");
    add(S7, 7, "LG G Flex smartphone");
    const prada = readyAsset({ for_scene_id: S4 });
    db.rows("scene_assets").push({ scene_id: S4, slot: "main", project_id: P, asset_id: prada, state: "attached", created_by: "m1" });
    // An owner's upload of the G Flex is never reused automatically.
    const upload = readyAsset({ for_scene_id: S7, source: "upload" });
    expect(samePhoneModel("LG G Flex phone back", "LG G Flex smartphone")).toBe(true);
    db.rows("scene_assets").push({ scene_id: S7, slot: "main", project_id: P, asset_id: upload, state: "attached", created_by: "m1" });

    const r = await A.startAutoPick(EDITOR, P);
    const job = db.rows("jobs").find((j) => j.id === (r.ok ? r.data.jobId : ""))!;
    const result = { picks: [{ scene_id: S5, slot: "main", found: false, reasons: ["No free photos found."] }, { scene_id: S6, slot: "main", found: false, reasons: [] }] };
    job.status = "done";
    job.result = result;
    await A.onAssetJobComplete(job as never, result);
    expect(db.rows("scene_assets").find((x) => x.scene_id === S5)).toMatchObject({ state: "auto_picked", asset_id: prada });
    expect(db.rows("scene_assets").some((x) => x.scene_id === S6)).toBe(false);
    expect(db.rows("assets").filter((a) => a.auto_picked)).toHaveLength(0);
  });
});

describe('"Use" puts the photo on the scene it was picked for (fix 25)', () => {
  const S4 = "33333333-3333-4333-8333-333333333334";
  const done = (assetId: string, over: Record<string, unknown> = {}) => ({
    asset_id: assetId, width: 1500, height: 1000, sharpness: 704.8, gate: "small_only", original_path: `projects/${P}/asset_original/${assetId}.jpg`, preview_path: `projects/${P}/asset_preview/${assetId}.jpg`, ...over,
  });
  const finish = async (over: Record<string, unknown> = {}) => {
    const job = db.rows("jobs").at(-1)!;
    const asset = db.rows("assets").at(-1)!;
    db.rows("media_files").push({ id: crypto.randomUUID(), path: `projects/${P}/asset_original/${asset.id}.jpg`, kind: "asset_original", retention: "working", expires_at: FUTURE, deleted_at: null });
    job.status = "done";
    job.result = done(String(asset.id), over);
    await A.onAssetJobComplete(job as never, job.result as Record<string, unknown>);
    return { job, asset: db.rows("assets").find((a) => a.id === asset.id)! };
  };

  beforeEach(() => {
    const s1 = db.rows("scenes").find((s) => s.id === S1)!;
    db.rows("scenes").push({ ...s1, id: S4, idx: 60, spec: { layout: "center", items: [{ type: "photo_card", query: "LG G5 Cam Plus" }] }, needs: ["photo"] });
  });

  it("attaches a passing photo to its doodle scene as a photo card, keeping the credit and licence", async () => {
    const r = await A.fetchSearchResult(EDITOR, { projectId: P, sceneId: S4, slot: "main" }, { ...RESULT, title: "LG G5 Cam Plus", width: 1500 });
    expect(r.ok).toBe(true);
    expect(started.at(-1)!.input).toMatchObject({ attach: true });
    const { job, asset } = await finish();
    expect(asset).toMatchObject({ treatment: "photo_card", licence: "CC BY-SA 4.0", fetch_error: null, auto_picked: false });
    expect(asset.credit_line).toContain("photo by Jane Doe, CC BY-SA 4.0");
    expect(db.rows("scene_assets")).toEqual([expect.objectContaining({ scene_id: S4, slot: "main", asset_id: asset.id, state: "attached" })]);
    expect(db.rows("scenes").find((s) => s.id === S4)!.needs).not.toContain("photo");
    // The worker's callback and the page both report the finished job: the second time changes nothing.
    await A.onAssetJobComplete(job as never, job.result as Record<string, unknown>);
    expect(db.rows("assets").find((a) => a.id === asset.id)!.fetch_error).toBeNull();
    const out = await A.pickOutcome(P, String(asset.id));
    expect(out).toMatchObject({ ok: true, data: { state: "attached", sceneIdx: 60, message: "Put on scene 60 as a photo card." } });
    const view = await A.photosView(P);
    expect(view!.scenes.find((s) => s.id === S4)!.slots[0]!.state).toBe("picked");
  });

  it("does not put a narrow photo on a full-screen scene, and says why with the width", async () => {
    await A.fetchSearchResult(EDITOR, { projectId: P, sceneId: S2, slot: "main" }, RESULT);
    const { asset } = await finish();
    expect(db.rows("scene_assets")).toHaveLength(0);
    expect(asset.fetch_error).toMatch(/^Not put on the scene: .*too narrow \(1,500 px wide, needs about 2,400\)/);
    const out = await A.pickOutcome(P, String(asset.id));
    expect(out).toMatchObject({ ok: true, data: { state: "not_attached" } });
    const tried = (await A.photosView(P))!.scenes.find((s) => s.id === S2)!.tried[0]!;
    expect(tried.notAttached).toMatch(/too narrow \(1,500 px wide/);
    expect(tried.failure).toBeNull();
  });

  it("does not attach a blurry photo, and says the sharpness", async () => {
    await A.fetchSearchResult(EDITOR, { projectId: P, sceneId: S4, slot: "main" }, RESULT);
    const { asset } = await finish({ sharpness: 45.3, gate: "reject" });
    expect(db.rows("scene_assets")).toHaveLength(0);
    expect(asset.fetch_error).toContain("too blurry (sharpness 45, needs at least 90)");
  });

  it("never replaces a photo already on the scene", async () => {
    const other = readyAsset({ for_scene_id: S4 });
    db.rows("scene_assets").push({ scene_id: S4, slot: "main", project_id: P, asset_id: other, state: "attached", created_by: "m1" });
    await A.fetchSearchResult(EDITOR, { projectId: P, sceneId: S4, slot: "main" }, RESULT);
    const { asset } = await finish({ width: 3000, gate: "pass" });
    expect(db.rows("scene_assets")).toEqual([expect.objectContaining({ asset_id: other })]);
    expect(asset.fetch_error).toMatch(/Scene 60 already has a photo/);
  });

  it("clears the reason once the photo is attached by hand", async () => {
    await A.fetchSearchResult(EDITOR, { projectId: P, sceneId: S2, slot: "main" }, RESULT);
    const { asset } = await finish();
    const r = await A.attachAsset(EDITOR, { projectId: P, sceneId: S4, slot: "main" }, String(asset.id), { treatment: "photo_card", creditLine: String(asset.credit_line), privacyChecked: false });
    expect(r.ok).toBe(true);
    expect(db.rows("assets").find((a) => a.id === asset.id)!.fetch_error).toBeNull();
  });

  it("leaves uploads to be attached by hand (they need the private-details tick)", async () => {
    const raw = `projects/${P}/asset_upload/${crypto.randomUUID()}.jpg`;
    db.storage.objects.add(raw);
    await A.addUpload(OWNER, { projectId: P, sceneId: S4, slot: "main" }, { path: raw, bytes: 2000, fileName: "phone.jpg", realPerson: false });
    expect(started.at(-1)!.input.attach).toBeUndefined();
    await finish();
    expect(db.rows("scene_assets")).toHaveLength(0);
  });
});

describe("Find photos for all — Gemini photo check (G3)", () => {
  it("sets aside the most it can cost, sends the Google key sealed with the job, and shows the cost first", async () => {
    googleKey = true;
    const view = await A.photosView(P);
    // 2 empty slots (S2 main, S3 a and b → 3): at most 5 looks each at 1,500 in / 300 out tokens.
    expect(view!.photoCheck).toMatchObject({ slots: 3, model: "gemini-2.5-flash" });
    expect(view!.photoCheck!.maxInr).toBeCloseTo(Math.ceil(3 * 5 * ((1500 * 0.3 + 300 * 2.5) / 1e6) * 95 * 100) / 100, 2);
    expect(view!.photoCheck!.typicalInr).toBeLessThan(view!.photoCheck!.maxInr);
    const r = await A.startAutoPick(EDITOR, P);
    expect(r).toMatchObject({ ok: true, message: expect.stringContaining("Gemini checks each photo first") });
    const job = started.at(-1)!;
    expect(job.keys).toEqual(["google_api_key"]);
    expect(job.spend).toMatchObject({ meter: "paid", provider: "gemini", action: "gemini.photo_check", amountInr: view!.photoCheck!.maxInr });
    expect(job.input.photo_check).toEqual({ model: "gemini-2.5-flash", price_in_usd_per_mtok: 0.3, price_out_usd_per_mtok: 2.5, usd_inr_rate: 95, budget_inr: view!.photoCheck!.maxInr, key: "google" });
    expect(JSON.stringify(job.input)).not.toMatch(/google_api_key/);
  });

  it("A4: uses the separate Gemini key when it is saved (before the Google key), and accepts it alone", async () => {
    googleKey = true;
    geminiKey = true;
    await A.startAutoPick(EDITOR, P);
    expect(started.at(-1)!.keys).toEqual(["gemini_api_key"]);
    expect(started.at(-1)!.input.photo_check).toMatchObject({ key: "gemini" });
    db.rows("jobs").length = 0;
    googleKey = false;
    expect((await A.photosView(P))!.photoCheck).toMatchObject({ keyName: "gemini_api_key" });
    await A.startAutoPick(EDITOR, P);
    expect(started.at(-1)!.keys).toEqual(["gemini_api_key"]);
    geminiKey = false;
  });

  it("stays free (no key, no money) when the check is off or the Google key is not saved", async () => {
    settingsOver = { gemini_photo_check: false };
    googleKey = true;
    expect((await A.photosView(P))!.photoCheck).toBeNull();
    await A.startAutoPick(EDITOR, P);
    expect(started.at(-1)).toMatchObject({ keys: undefined, spend: undefined });
    expect(started.at(-1)!.input.photo_check).toBeUndefined();
    db.rows("jobs").length = 0;
    settingsOver = {};
    googleKey = false;
    expect((await A.photosView(P))!.photoCheck).toBeNull();
    await A.startAutoPick(EDITOR, P);
    expect(started.at(-1)!.input.photo_check).toBeUndefined();
  });

  it("says how to keep finding photos for free when the cap is reached", async () => {
    googleKey = true;
    const jobs = await import("@/lib/jobs");
    vi.mocked(jobs.startJob).mockResolvedValueOnce({ ok: false, reason: "cap_reached", message: "This month's cap of ₹1,000 is reached." } as never);
    expect(await A.startAutoPick(EDITOR, P)).toEqual({ ok: false, error: "This month's cap of ₹1,000 is reached. To find photos for free, turn off the Gemini photo check in Settings → Budget." });
  });
});
