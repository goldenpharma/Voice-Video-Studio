import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";

// Phase 15 — the upload pack on the app side: thumbnails checked from the stored file's real size (rule 13), the
// worker's thumb.check results, steps 8/9/10 ticking and un-ticking, Claude titles filling empty boxes only, and the
// Tamil channels' altered-content switch being owner-only (rule 10).

let db: FakeDb;
let jobSeq = 0;
let claudeOn = true;
let alteredRule: "yes" | "if_ai_narration" = "yes";
let realSize: { w: number; h: number } | null = { w: 1280, h: 720 };
let realBytes = 300_000;
const started: { type: string; input: Record<string, unknown>; files?: Record<string, string> }[] = [];
const stepCalls: { no: number; state: string; summary: string }[] = [];

const P = "11111111-1111-4111-8111-111111111111";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
vi.mock("@/lib/worker-config", () => ({ workerConnected: vi.fn(async () => true) }));
vi.mock("@/lib/research", () => ({ claudeConnected: vi.fn(async () => claudeOn), onResearchJobComplete: vi.fn(async () => undefined) }));
vi.mock("@/lib/projects", () => ({ getProject: vi.fn(async (id: string) => (id === P ? { id: P, title: "N-Gage", channel_id: "c1", script_text: "Script.", archived_at: null } : null)) }));
vi.mock("@/lib/channels", () => ({
  getChannelById: vi.fn(async () => ({
    id: "c1",
    name: "Handset Graveyard",
    slug: "handset-graveyard",
    language: "en-US",
    title_pattern: "Why the X Failed",
    title_max_chars: 90,
    title_must_include: [],
    default_tags: ["dead phones", "nokia", "phone history"],
    description_footer: "Watch the next one.\nSubscribe for more dead phones.",
    altered_content: alteredRule,
    made_for_kids: false,
    category_id: 28,
  })),
}));
vi.mock("@/lib/steps", () => ({
  getSteps: vi.fn(async () => db.rows("project_steps")),
  setStep: vi.fn(async (_p: string, no: number, state: string, summary: string) => {
    stepCalls.push({ no, state, summary });
    const s = db.rows("project_steps").find((x) => x.step_no === no);
    if (s) Object.assign(s, { state, summary });
  }),
  addActivity: vi.fn(async () => undefined),
}));
vi.mock("@/lib/storage", () => ({ registerFile: vi.fn(async () => undefined) }));
vi.mock("@/lib/voices", () => ({ deleteStoredFiles: vi.fn(async () => undefined) }));
vi.mock("@/lib/voiceovers", () => ({
  getCurrentVoiceover: vi.fn(async () => ({ id: "vo1", source: "take" })),
  getAlignment: vi.fn(async () => ({
    voiceover_id: "vo1",
    duration_seconds: 90,
    overrides: {},
    sentences: [
      { i: 0, text: "One.", t0: 0, t1: 30 },
      { i: 1, text: "Two.", t0: 30, t1: 60 },
      { i: 2, text: "Three.", t0: 60, t1: 90 },
    ],
  })),
  getChapters: vi.fn(async () => [
    { id: "ch1", sentence_index: 0, title: "Intro" },
    { id: "ch2", sentence_index: 1, title: "Launch" },
    { id: "ch3", sentence_index: 2, title: "End" },
  ]),
  fileState: vi.fn(async () => ({ expires_at: new Date(Date.now() + 20 * 3600_000).toISOString(), deleted_at: null })),
  fileGone: vi.fn(() => false),
  signedUrlFor: vi.fn(async (p: string | null) => (p ? `https://signed/${p}` : null)),
  writeChapters: vi.fn(async () => undefined),
}));
vi.mock("@/lib/timings", () => ({ renameChapter: vi.fn(async () => ({ ok: true, data: undefined })) }));
vi.mock("@/lib/assets", () => ({ projectCredits: vi.fn(async () => [{ assetId: "a1", firstScene: 1, title: "Nokia N-Gage", creditLine: "Nokia N-Gage — Jane, CC BY 2.0", licence: "CC BY 2.0", pageUrl: null }]) }));
vi.mock("@/lib/scenes", () => ({ getPlan: vi.fn(async () => null), listScenes: vi.fn(async () => []) }));
vi.mock("@/lib/claude-money", () => ({
  claudeMeter: vi.fn(async () => ({ prices: { model: "m", inPerMtok: 3, outPerMtok: 15, searchPer1000: 10, usdInrRate: 95 } })),
  quoteClaude: vi.fn(async (action: string) => ({
    ok: true,
    usd: 0.02,
    inr: 1.9,
    line: "About ₹2",
    spend: { meter: "claude", provider: "anthropic", action, amountInr: 1.9, amountUsd: 0.02 },
    prices: { model: "m", inPerMtok: 3, outPerMtok: 15, searchPer1000: 10 },
  })),
}));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  startJob: vi.fn(async (req: { type: string; input: Record<string, unknown>; files?: Record<string, string>; projectId: string | null }) => {
    const id = `00000000-0000-4000-8000-${String(++jobSeq).padStart(12, "0")}`;
    started.push({ type: req.type, input: req.input, files: req.files });
    db.rows("jobs").push({ id, type: req.type, project_id: req.projectId, status: "running", input: req.input, result: null, percent: 0, title: "t", created_at: "", attempt: 1, created_by: "m1" });
    return { ok: true, jobId: id, sent: true };
  }),
  loadJob: vi.fn(async (id: string) => db.rows("jobs").find((j) => j.id === id) ?? null),
}));

const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;
const EDITOR = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Ravi" } as const;
const up = await import("@/lib/upload-pack");

function pngHeader(w: number, h: number): ArrayBuffer {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b.buffer;
}

const thumbPath = (n: number) => `projects/${P}/thumbnail/${String(n).padStart(8, "0")}-0000-4000-8000-000000000000.png`;
const addA = (n = 1, width = 1280, height = 720) => up.addThumbnail(OWNER, P, { slot: "A", path: thumbPath(n), bytes: 300_000, fileName: "a.png", madeWith: "chatgpt", width, height });

beforeEach(() => {
  db = new FakeDb();
  jobSeq = 0;
  claudeOn = true;
  alteredRule = "yes";
  realSize = { w: 1280, h: 720 };
  realBytes = 300_000;
  started.length = 0;
  stepCalls.length = 0;
  for (const no of [7, 8, 9, 10, 11]) db.rows("project_steps").push({ project_id: P, step_no: no, state: no === 7 ? "done" : "todo", summary: "" });
  db.rows("subtitle_texts").push({ project_id: P, clean_text: "One. Two. Three." });
  db.rows("projects").push({ id: P, uses_ai: false });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      realSize ? new Response(pngHeader(realSize.w, realSize.h), { status: 206, headers: { "content-range": `bytes 0-32/${realBytes}` } }) : new Response("nope", { status: 404 }),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("thumbnails", () => {
  it("a correct 1280 × 720 thumbnail is saved and sent to the worker for thumb.check", async () => {
    const r = await addA();
    expect(r.ok && r.data.problem).toBeNull();
    expect(started.map((s) => s.type)).toEqual(["thumb.check"]);
    expect(started[0]!.files).toEqual({ thumb: thumbPath(1) });
    expect(db.rows("thumbnails")[0]).toMatchObject({ slot: "A", width: 1280, height: 720, ok: true });
  });

  it("the stored file's real size wins over what the browser said, and a wrong size is not sent on", async () => {
    realSize = { w: 1024, h: 576 };
    const r = await addA(1, 1280, 720);
    expect(r.ok && r.data.problem).toBe("1024 × 576 — must be exactly 1280 × 720");
    expect(started).toHaveLength(0);
    expect(db.rows("thumbnails")[0]).toMatchObject({ ok: false, width: 1024 });
  });

  it("never trusts the browser's size: when the server cannot read it, the thumbnail is not OK and not checked", async () => {
    realSize = null;
    const r = await addA(1, 1280, 720);
    expect(r.ok && r.data.problem).toBe("Size not read yet — try again");
    expect(started).toHaveLength(0);
    expect(db.rows("thumbnails")[0]).toMatchObject({ ok: false, width: null, height: null });
    expect(stepCalls.filter((s) => s.no === 8 && s.state === "done")).toHaveLength(0);
  });

  it("uses the stored file's real byte size, and refuses and deletes a file over 2 MB whatever the browser said", async () => {
    const { deleteStoredFiles } = await import("@/lib/voices");
    const { registerFile } = await import("@/lib/storage");
    realBytes = 412_345;
    await addA();
    expect(db.rows("thumbnails")[0]).toMatchObject({ bytes: 412_345 });
    expect(vi.mocked(registerFile).mock.calls.at(-1)![0]).toMatchObject({ bytes: 412_345 });
    realBytes = 3 * 1024 * 1024;
    const r = await up.addThumbnail(OWNER, P, { slot: "B", path: thumbPath(2), bytes: 1000, fileName: "a.png", madeWith: "chatgpt", width: 1280, height: 720 });
    expect(r).toMatchObject({ ok: false, error: "Too big for YouTube (3.0 MB). Save it as JPG and upload again." });
    expect(vi.mocked(deleteStoredFiles).mock.calls.at(-1)![0]).toEqual([thumbPath(2)]);
    expect(db.rows("thumbnails").some((t) => t.slot === "B")).toBe(false);
  });

  it("a thumb.check that fails for good clears the OK and says the check did not finish", async () => {
    await addA();
    const job = db.rows("jobs")[0]!;
    await up.onThumbCheckFailed(job as never);
    expect(db.rows("thumbnails")[0]).toMatchObject({ ok: false, problem: "The check did not finish — upload it again." });
  });

  it("refuses a path outside this project's thumbnail folder", async () => {
    const r = await up.addThumbnail(OWNER, P, { slot: "A", path: `projects/${P}/voice/x.png`, bytes: 1, fileName: "a.png", madeWith: "chatgpt", width: 1280, height: 720 });
    expect(r.ok).toBe(false);
  });

  it("thumb.check results store the picture hash and preview; a wrong real size marks it not ok", async () => {
    await addA();
    const job = db.rows("jobs")[0]!;
    const id = String(db.rows("thumbnails")[0]!.id);
    await up.onThumbCheckComplete(job as never, { thumbnail_id: id, width: 1280, height: 720, bytes: 300_000, format: "png", phash: "ffff0000ffff0000", preview_path: `projects/${P}/thumb_preview/p.jpg` });
    expect(db.rows("thumbnails")[0]).toMatchObject({ phash: "ffff0000ffff0000", preview_path: `projects/${P}/thumb_preview/p.jpg`, ok: true });
    await up.onThumbCheckComplete(job as never, { thumbnail_id: id, width: 1280, height: 720, bytes: 300_000, format: "webp", phash: "x", preview_path: "elsewhere/p.jpg" });
    expect(db.rows("thumbnails")[0]).toMatchObject({ phash: null, preview_path: null, ok: false, problem: "Upload a JPG or PNG picture." });
  });
});

describe("steps 8, 9 and 10", () => {
  it("tick when their sections pass, and go back to To do while scheduling has not started", async () => {
    await addA();
    await up.setTicks(OWNER, P, "spelling", true);
    await up.setTicks(OWNER, P, "readable", true);
    expect(stepCalls.filter((s) => s.no === 8).at(-1)).toMatchObject({ state: "done" });

    await up.saveTitles(OWNER, P, {
      titles: [
        { slot: "A", title: "Why the Nokia N-Gage Failed" },
        { slot: "B", title: "The Phone That Wanted to Be a Game Boy" },
        { slot: "C", title: "Taco Phone: A Famous Flop" },
      ],
      preferred: "A",
      why: "Clearest promise.",
    });
    expect(stepCalls.filter((s) => s.no === 9).at(-1)).toMatchObject({ state: "done" });

    await up.savePack(OWNER, P, { hook: "Nokia bet big on gaming.\nIt did not go well.", tags: ["a1", "b2", "c3", "d4", "e5", "f6", "g7", "h8"], pinned: "Did you own one?" });
    expect(stepCalls.filter((s) => s.no === 10).at(-1)).toMatchObject({ state: "done" });
    const pack = db.rows("upload_packs")[0]!;
    expect(String(pack.description_final)).toContain("0:00 Intro\n0:30 Launch\n1:00 End");
    expect(String(pack.description_final)).toContain("Nokia N-Gage");
    expect(String(pack.description_final)).toContain("Watch the next one.\nSubscribe for more dead phones.");

    await up.savePack(OWNER, P, { tags: ["only", "three", "tags"] });
    expect(stepCalls.filter((s) => s.no === 10).at(-1)).toMatchObject({ state: "todo" });
  });

  it("never un-ticks a step a member finished by hand", async () => {
    Object.assign(db.rows("project_steps").find((s) => s.step_no === 9)!, { state: "done", summary: "Done in Studio." });
    await up.savePack(OWNER, P, { hook: "x" });
    expect(stepCalls.filter((s) => s.no === 9)).toHaveLength(0);
  });
});

describe("Claude suggestions", () => {
  it("titles fill empty boxes only unless replace all is ticked", async () => {
    await up.saveTitles(OWNER, P, { titles: [{ slot: "A", title: "My own title" }], preferred: null, why: "" });
    const r = await up.suggestTitles(EDITOR, P, false);
    expect(r.ok).toBe(true);
    expect(started.at(-1)!.input).toMatchObject({ for: "upload_pack", replace_all: false });
    const job = db.rows("jobs").at(-1)!;
    await up.onTitlesJobComplete(job as never, { titles: [{ slot: "A", title: "Claude A" }, { slot: "B", title: "Claude B" }, { slot: "C", title: "Claude C" }], preferred: "B", why: "Curiosity." });
    const t = Object.fromEntries(db.rows("project_titles").map((x) => [x.slot, x.title]));
    expect(t).toEqual({ A: "My own title", B: "Claude B", C: "Claude C" });
  });

  it("shows Not connected without a Claude key", async () => {
    claudeOn = false;
    const r = await up.suggestBits(OWNER, P, "hook");
    expect(r).toMatchObject({ ok: false, error: "Not connected yet — add your key in Settings" });
  });
});

describe("altered content (rule 10)", () => {
  it("is owner-only, and only for the Tamil channels' 'Yes if narration is AI'", async () => {
    alteredRule = "if_ai_narration";
    expect(await up.setAltered(EDITOR, P, false, "")).toMatchObject({ ok: false, error: "Only the owner can change this." });
    expect(await up.setAltered(OWNER, P, false, "Real recording")).toMatchObject({ ok: true });
    const v = await up.packView(P);
    expect(v!.settings.altered).toMatchObject({ value: false, auto: false });
    alteredRule = "yes";
    expect((await up.setAltered(OWNER, P, false, "")).ok).toBe(false);
    expect((await up.packView(P))!.settings.altered.text).toBe("Yes");
  });

  it("an editor may tick 'narration is AI' on, but only the owner can untick it", async () => {
    alteredRule = "if_ai_narration";
    expect(await up.savePack(EDITOR, P, { narrationIsAi: true })).toMatchObject({ ok: true });
    expect(await up.savePack(EDITOR, P, { narrationIsAi: false })).toMatchObject({ ok: false, error: "Only the owner can untick this (it changes altered content to No)." });
    expect(db.rows("upload_packs")[0]).toMatchObject({ narration_is_ai: true });
    expect(await up.savePack(OWNER, P, { narrationIsAi: false })).toMatchObject({ ok: true });
    expect(db.rows("upload_packs")[0]).toMatchObject({ narration_is_ai: false });
  });
});

describe("studio thumbnails (Phase A6, automatic video)", () => {
  const studioPath = (slot: string) => `projects/${P}/thumbnail/${slot === "A" ? "aaaaaaaa" : slot === "B" ? "bbbbbbbb" : "cccccccc"}-0000-4000-8000-000000000000.jpg`;
  const VARIANTS = [
    { slot: "A" as const, words: "WHY LG QUIT" },
    { slot: "B" as const, words: "LAST LG PHONE" },
    { slot: "C" as const, words: "LG WING" },
  ];
  const result = (slots = ["A", "B", "C"]) => ({ thumbnails: slots.map((s) => ({ slot: s, path: studioPath(s), width: 1280, height: 720, bytes: 210_000, format: "jpeg", words: VARIANTS.find((v) => v.slot === s)!.words })) });
  const makeJob = { id: "00000000-0000-4000-8000-0000000000aa", type: "thumb.make", project_id: P, created_by: "m1", input: {}, status: "done" };

  beforeEach(() => {
    db.rows("assets").push({ id: "a1", kind: "photo", source: "wikimedia", path: `projects/${P}/photo/a1.jpg`, width: 3000, sharpness: 210, gate: "pass" });
  });

  it("draws from the video's real photos, for free (no money reserved, no key), with the words for each slot", async () => {
    const r = await up.startThumbMake(OWNER as never, P, VARIANTS);
    expect(r.ok && r.data.slots).toEqual(["A", "B", "C"]);
    expect(started).toEqual([{ type: "thumb.make", input: { look: "doodle", variants: VARIANTS }, files: { photo_1: `projects/${P}/photo/a1.jpg` } }]);
  });

  it("leaves a slot alone when it has the owner's own upload", async () => {
    await addA();
    started.length = 0;
    const r = await up.startThumbMake(OWNER as never, P, VARIANTS);
    expect(r.ok && r.data.slots).toEqual(["B", "C"]);
    expect((started[0]!.input.variants as { slot: string }[]).map((v) => v.slot)).toEqual(["B", "C"]);
  });

  it("saves them as 'Made by the studio' (other, no person as maker), then checks each with thumb.check; safe to repeat", async () => {
    await up.onThumbMakeComplete(makeJob as never, result());
    await up.onThumbMakeComplete(makeJob as never, result());
    const rows = db.rows("thumbnails");
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toMatchObject({ made_with: "other", created_by: null, ok: true, problem: null, width: 1280, height: 720, format: "jpeg" });
    expect(rows.find((r) => r.slot === "A")!.words_on_image).toBe("WHY LG QUIT");
    expect(started.map((s) => s.type)).toEqual(["thumb.check", "thumb.check", "thumb.check"]);
    const v = await up.packView(P);
    expect(v!.thumbs.map((t) => t.byStudio)).toEqual([true, true, true]);
  });

  it("never replaces the owner's own upload; the owner's upload replaces a studio one", async () => {
    await addA();
    await up.onThumbMakeComplete(makeJob as never, result());
    expect(db.rows("thumbnails").find((r) => r.slot === "A")).toMatchObject({ made_with: "chatgpt", created_by: "m1", path: thumbPath(1) });
    await addA(2);
    const b = await up.packView(P);
    expect(b!.thumbs.find((t) => t.slot === "A")!.byStudio).toBe(false);
    expect(b!.thumbs.find((t) => t.slot === "B")!.byStudio).toBe(true);
  });

  it("a picture outside the video's thumbnail folder is ignored", async () => {
    await up.onThumbMakeComplete(makeJob as never, { thumbnails: [{ slot: "A", path: "projects/other/thumbnail/x.jpg", width: 1280, height: 720 }] });
    expect(db.rows("thumbnails")).toHaveLength(0);
  });

  it("the automatic ticks complete step 8 once A is checked", async () => {
    await up.onThumbMakeComplete(makeJob as never, result());
    expect(db.rows("project_steps").find((s) => s.step_no === 8)!.state).toBe("todo");
    await up.autoTickThumbs(OWNER as never, P);
    const pack = db.rows("upload_packs")[0]!;
    expect(pack).toMatchObject({ spelling_ticked_by: "m1", readable_ticked_by: "m1" });
    expect(db.rows("project_steps").find((s) => s.step_no === 8)!.state).toBe("done");
  });

  it("one Claude call can write every description piece the automatic video still needs", async () => {
    const r = await up.suggestBits(OWNER as never, P, ["hook", "tags", "pinned"]);
    expect(r.ok).toBe(true);
    expect(started.at(-1)!.input.want).toEqual(["hook", "tags", "pinned"]);
    expect((await up.suggestBits(OWNER as never, P, [])).ok).toBe(false);
  });
});
