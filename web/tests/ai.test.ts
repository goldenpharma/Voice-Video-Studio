import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";
import {
  PROMPT_TAIL,
  assemblePrompt,
  batchFit,
  budgetNote,
  clipCapState,
  clipCost,
  clipSeconds,
  countsAsAttempt,
  paintedEstimate,
  pickStyle,
  pictureCost,
  wouldCross,
  type StylePreset,
} from "@/lib/ai-core";

// Phase 11 tasks 4–5 — the money path and the limits for AI pictures and clips (rules 2, 4, 5), at tiny caps, and the
// prompt assembly (no people/animal wording, no negative prompt, the "no text, no watermark" tail always present).

// ---------------------------------------------------------------- pure

const STYLES: StylePreset[] = [
  { slug: "storybook-ink", name: "Storybook ink", wording: "storybook ink and wash illustration, soft paper texture", seed_wording: "", sample_path: null, enabled: true, sort: 1 },
  { slug: "golden-hour-oil", name: "Golden hour oil", wording: "oil painting, warm golden light, visible brush strokes", seed_wording: "", sample_path: null, enabled: true, sort: 2 },
  { slug: "retro-poster", name: "Retro poster", wording: "flat retro poster art", seed_wording: "", sample_path: null, enabled: false, sort: 3 },
];

describe("prompt assembly", () => {
  it("is style wording, the member's prompt, then the no-text tail", () => {
    const p = assemblePrompt(STYLES[0]!.wording, "a fisherman and his dog on the pier at dawn");
    expect(p).toBe(`storybook ink and wash illustration, soft paper texture, a fisherman and his dog on the pier at dawn, ${PROMPT_TAIL}`);
    expect(p.endsWith("16:9, no text, no captions, no watermark, no logo")).toBe(true);
  });

  it("adds nothing about people, faces or animals and has no negative prompt", () => {
    for (const s of STYLES) {
      const p = assemblePrompt(s.wording, "a crowd of people, a woman's face, a horse and a cat");
      const added = p.replace("a crowd of people, a woman's face, a horse and a cat", "");
      expect(added).not.toMatch(/\b(people|person|persons|human|humans|face|faces|animal|animals|creature|living|figure|figures|no people|no faces|no animals)\b/i);
      expect(p).not.toMatch(/negative|avoid|without (people|faces|animals)/i);
    }
  });

  it("works without a style and never doubles commas", () => {
    expect(assemblePrompt(null, "  a misty valley,  ")).toBe(`a misty valley, ${PROMPT_TAIL}`);
  });

  it("picks the scene's style, else the video's, else the first one switched on", () => {
    expect(pickStyle(STYLES, "golden-hour-oil", null)?.slug).toBe("golden-hour-oil");
    expect(pickStyle(STYLES, undefined, "storybook-ink")?.slug).toBe("storybook-ink");
    expect(pickStyle(STYLES, "retro-poster", null)?.slug).toBe("storybook-ink"); // switched off
  });
});

describe("costs shown before running (rule 4)", () => {
  it("a picture is about ₹0.50 and a 5-second clip about ₹29", () => {
    expect(pictureCost(0.005, 95).inr).toBe(0.5);
    expect(clipCost(5, 0.06, 95).inr).toBe(29);
    expect(clipCost(8, 0.06, 95).inr).toBe(46);
    expect(clipSeconds(30)).toBe(8);
    expect(clipSeconds(1)).toBe(4);
  });

  it("estimates a painted video", () => {
    expect(paintedEstimate(120, 0.5, 940)).toBe("About 120 pictures × ₹0.50 = ₹60. This month's budget left: ₹940.");
  });

  it("fits a batch into what is left of the month", () => {
    expect(batchFit(4, 0.5, 1.2)).toBe(2);
    expect(batchFit(4, 0.5, 0)).toBe(0);
    expect(batchFit(4, 0.5, null)).toBe(4);
    expect(wouldCross(0.5, 999.6, 1000)).toBe(true);
    expect(wouldCross(0.5, 999.5, 1000)).toBe(false);
  });

  it("warns at 80% and stops at 100%", () => {
    expect(budgetNote("warn", 82).line).toBe("You have used 82% of this month's ₹1,000 for paid services.");
    expect(budgetNote("stopped", 100).line).toMatch(/limit is reached\. Paid voices, AI pictures, AI clips and AI music are stopped\. Free tools still work/);
    expect(budgetNote("ok", 10).line).toBeNull();
  });
});

describe("clip limits per video (rule 5)", () => {
  it("refuses a second clip while the limit is 1", () => {
    const s = clipCapState({ cap: 1, usedElsewhere: 1, usedHere: false, attempts: 1, attemptCap: 3 });
    expect(s.canMake).toBe(false);
    expect(s.reason).toBe("This video already has its 1 AI clip. Remove it or ask the owner to raise the limit.");
    expect(s.usedLine).toBe("AI clips in this video: 1 of 1 allowed");
  });

  it("allows making again for the scene that already uses the clip, until the paid attempts run out", () => {
    expect(clipCapState({ cap: 1, usedElsewhere: 0, usedHere: true, attempts: 2, attemptCap: 3 })).toMatchObject({ canMake: true, attemptsLeft: 1, attemptsLine: "Attempts left: 1" });
    expect(clipCapState({ cap: 1, usedElsewhere: 0, usedHere: true, attempts: 3, attemptCap: 3 })).toMatchObject({ canMake: false, reason: "This video has used its 3 paid clip attempts." });
  });

  it("limit 0 switches clips off", () => {
    expect(clipCapState({ cap: 0, usedElsewhere: 0, usedHere: false, attempts: 0, attemptCap: 3 }).reason).toMatch(/switched off/);
  });

  it("only clips that were sent count as paid attempts", () => {
    expect(countsAsAttempt({ kind: "clip", status: "done", cost_inr: 29 })).toBe(true);
    expect(countsAsAttempt({ kind: "clip", status: "running", cost_inr: null })).toBe(true);
    expect(countsAsAttempt({ kind: "clip", status: "refused", cost_inr: null })).toBe(false);
    expect(countsAsAttempt({ kind: "clip", status: "failed", cost_inr: 0 })).toBe(false);
    expect(countsAsAttempt({ kind: "picture", status: "done", cost_inr: 0.5 })).toBe(false);
  });
});

// ---------------------------------------------------------------- server

let db: FakeDb;
let runpodSaved = true;
let capInr = 1000;
let spentInr = 0;
let jobSeq = 0;
const started: { type: string; input: Record<string, unknown>; files?: Record<string, string>; spend: { amountInr: number; action: string } | null; keys?: string[] }[] = [];

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })) }));
vi.mock("@/lib/secrets", () => ({ secretStatus: async () => [{ name: "runpod_api_key", connected: runpodSaved }] }));
vi.mock("@/lib/channels", () => ({ getChannelById: async () => ({ id: "c1", name: "Handset Graveyard", brand_terms: ["iDEN"] }) }));
vi.mock("@/lib/voiceovers", () => ({ signedUrlFor: async (p: string | null) => (p ? `https://signed/${p}` : null) }));
vi.mock("@/lib/budget", () => ({
  budgetStatus: async () => {
    const percent = capInr > 0 ? (spentInr / capInr) * 100 : 100;
    return { level: spentInr >= capInr ? "stopped" : percent >= 80 ? "warn" : "ok", percent, spentInr, capInr };
  },
}));
vi.mock("@/lib/jobs", () => ({
  NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings",
  // The real startJob reserves first and refuses at the cap (tested in jobs-callbacks); the same rule here.
  startJob: vi.fn(async (req: { type: string; input: Record<string, unknown>; files?: Record<string, string>; spend: { amountInr: number; action: string } | null; projectId: string; keys?: string[] }) => {
    if (req.spend && spentInr + req.spend.amountInr > capInr + 1e-9) return { ok: false, reason: "cap_reached", message: "This would go over your monthly limit, so it was stopped. The owner can raise the limit in Settings." };
    if (req.spend) spentInr += req.spend.amountInr;
    const id = `00000000-0000-4000-8000-${String(++jobSeq).padStart(12, "0")}`;
    started.push({ type: req.type, input: req.input, files: req.files, spend: req.spend ?? null, keys: req.keys });
    db.rows("jobs").push({ id, type: req.type, project_id: req.projectId, status: "running", input: req.input, result: null, ledger_id: `l-${id}`, created_by: "m2", attempt: 1 });
    return { ok: true, jobId: id, sent: true };
  }),
  loadJob: vi.fn(async (id: string) => db.rows("jobs").find((j) => j.id === id) ?? null),
}));

const EDITOR = { id: "m2", user_id: "u2", role: "editor", active: true, email: "e@x.com", display_name: "Faizan" } as const;
const OWNER = { id: "m1", user_id: "u1", role: "owner", active: true, email: "o@x.com", display_name: "Sidfiy" } as const;

const ai = await import("@/lib/ai");

const P = "11111111-1111-4111-8111-111111111111";
const PLAN = "33333333-3333-4333-8333-333333333333";
const sid = (k: number) => `5555555${k}-0000-4000-8000-000000000000`;

function seed(scenes: { kind: string; spec: Record<string, unknown> }[]) {
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Dead phones", script_text: "The Nokia 3310 sold well.", archived_at: null, status: "working", uses_ai: false, painted_style_slug: "golden-hour-oil" });
  db.rows("scene_plans").push({ id: PLAN, project_id: P, version: 1, look: "painted", character_style: "none", status: "draft", created_at: "", updated_at: "" });
  scenes.forEach((s, k) => db.rows("scenes").push({ id: sid(k), project_id: P, plan_id: PLAN, idx: k + 1, chapter_no: 1, t0: k * 4, t1: k * 4 + 4, sentence_from: k, sentence_to: k, needs: ["ai"], asset_ids: [], prompt: String(s.spec.prompt ?? ""), style_slug: null, spec_hash: `h${k}`, thumb_path: null, updated_at: "", description: "", ...s }));
  db.rows("style_presets").push(...STYLES.map((s) => ({ ...s })));
  db.rows("price_table").push({ key: "runpod.image", price_usd: 0.005 }, { key: "runpod.video_second", price_usd: 0.06 });
}

beforeEach(() => {
  db = new FakeDb();
  runpodSaved = true;
  capInr = 1000;
  spentInr = 0;
  jobSeq = 0;
  started.length = 0;
});

describe("Paint with AI", () => {
  it("says Not connected without a RunPod key and sends nothing", async () => {
    seed([{ kind: "ai_picture", spec: { prompt: "a quiet harbour" } }]);
    runpodSaved = false;
    const r = await ai.paintPicture(EDITOR as never, P, sid(0));
    expect(r).toEqual({ ok: false, error: "Not connected yet — add your key in Settings" });
    expect(started).toHaveLength(0);
  });

  it("a prompt with people and animals runs with no warning; ₹0.50 reserved; the style and tail are sent", async () => {
    seed([{ kind: "ai_picture", spec: { prompt: "an old woman feeding pigeons, a boy with his dog" } }]);
    const r = await ai.paintPicture(EDITOR as never, P, sid(0));
    expect(r.ok).toBe(true);
    const job = started[0]!;
    expect(job.type).toBe("ai.picture");
    expect(job.keys).toEqual(["runpod_api_key"]);
    expect(job.spend).toMatchObject({ meter: "paid", provider: "runpod", action: "runpod.image", amountInr: 0.5 });
    const item = (job.input.items as { prompt: string }[])[0]!;
    expect(item.prompt).toBe(`oil painting, warm golden light, visible brush strokes, an old woman feeding pigeons, a boy with his dog, ${PROMPT_TAIL}`);
    const gen = db.rows("ai_generations")[0]!;
    expect(gen).toMatchObject({ kind: "picture", status: "running", style_slug: "golden-hour-oil", job_id: expect.any(String) });
  });

  it("a real product in the prompt is refused and nothing is sent (rule 2)", async () => {
    seed([{ kind: "ai_picture", spec: { prompt: "a Nokia 3310 on a desk" } }]);
    const r = await ai.paintPicture(EDITOR as never, P, sid(0));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/Real products must be real photos, not AI/);
    expect(started).toHaveLength(0);
    expect(db.rows("ai_generations")).toHaveLength(0);
  });

  it("stops at the monthly cap and marks the request failed (rule 4)", async () => {
    seed([{ kind: "ai_picture", spec: { prompt: "a misty valley" } }]);
    capInr = 1;
    spentInr = 0.8;
    const r = await ai.paintPicture(EDITOR as never, P, sid(0));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/over your monthly limit/);
    expect(db.rows("ai_generations")[0]!.status).toBe("failed");
  });

  it("the finished picture becomes an asset, attaches to its scene and marks the video as using AI", async () => {
    seed([{ kind: "ai_picture", spec: { prompt: "a misty valley" } }]);
    const r = await ai.paintPicture(EDITOR as never, P, sid(0));
    const jobId = r.ok ? r.data.jobId : "";
    const gen = db.rows("ai_generations")[0]!;
    const job = db.rows("jobs").find((j) => j.id === jobId)!;
    const result = { items: [{ generation_id: gen.id, scene_id: sid(0), status: "done", path: `projects/${P}/ai_picture/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png`, preview_path: `projects/${P}/ai_preview/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg`, width: 1344, height: 768, cost_usd: 0.005, cost_inr: 0.48 }] };
    Object.assign(job, { status: "done", result });
    await ai.onAiComplete(job as never, result);
    const asset = db.rows("assets")[0]!;
    expect(asset).toMatchObject({ kind: "ai_picture", source: "ai", fetch_state: "ready", credit_line: "" });
    expect(db.rows("scene_assets")[0]).toMatchObject({ scene_id: sid(0), slot: "main", asset_id: asset.id });
    expect(db.rows("ai_generations")[0]).toMatchObject({ status: "done", asset_id: asset.id, cost_inr: 0.48 });
    expect(db.rows("projects")[0]!.uses_ai).toBe(true);
  });
});

describe("Paint all missing", () => {
  it("sends only what fits in the month's budget and says how many are left", async () => {
    seed([0, 1, 2, 3].map((k) => ({ kind: "ai_picture", spec: { prompt: `a painted scene number ${k}` } })));
    capInr = 1.2;
    const q = await ai.paintAllQuote(P);
    expect(q).toMatchObject({ missing: 4, unitInr: 0.5, totalInr: 2, fits: 2 });
    const r = await ai.paintAllMissing(EDITOR as never, P);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({ sent: 2, left: 2 });
    expect(r.message).toMatch(/2 more would go over this month's budget/);
    expect(started[0]!.spend!.amountInr).toBe(1);
    expect((started[0]!.input.items as unknown[]).length).toBe(2);
  });

  it("skips scenes whose prompt names a real product", async () => {
    seed([
      { kind: "ai_picture", spec: { prompt: "a Nokia 3310 lying in the rain" } },
      { kind: "ai_picture", spec: { prompt: "rain on a window" } },
    ]);
    const r = await ai.paintAllMissing(EDITOR as never, P);
    expect(r.ok && r.data.sent).toBe(1);
    expect(r.ok && r.message).toMatch(/Skipped scene 1/);
  });

  it("shows the 80% note on the quote, and two presses at once never paint a scene twice (Phase 11 fix)", async () => {
    seed([0, 1, 2].map((k) => ({ kind: "ai_picture", spec: { prompt: `a painted scene number ${k}` } })));
    spentInr = 850;
    expect((await ai.paintAllQuote(P)).budget).toEqual({ level: "warn", line: expect.stringContaining("You have used 85% of this month's") });
    // The other press wrote its request for scene 2 just before this one wrote its own.
    const from = db.from.bind(db);
    let raced = false;
    db.from = ((table: string) => {
      const q = from(table);
      if (table === "ai_generations" && !raced) {
        const insert = q.insert.bind(q);
        q.insert = ((rows: Record<string, unknown>) => {
          raced = true;
          db.rows("ai_generations").push({ id: "00000000-0000-4000-8000-0000000000bb", project_id: P, scene_id: sid(1), kind: "picture", status: "queued", cost_inr: null, created_at: "2000-01-01T00:00:00.000Z" });
          return insert(rows);
        }) as typeof q.insert;
      }
      return q;
    }) as typeof db.from;
    const r = await ai.paintAllMissing(EDITOR as never, P);
    expect(r.ok && r.data.sent).toBe(2);
    const sent = (started[0]!.input.items as { scene_id: string }[]).map((i) => i.scene_id);
    expect(sent).toEqual([sid(0), sid(2)]);
    expect(started[0]!.spend!.amountInr).toBe(1);
  });

  it("with the budget used up, nothing is sent", async () => {
    seed([{ kind: "ai_picture", spec: { prompt: "rain on a window" } }]);
    capInr = 1;
    spentInr = 1;
    const r = await ai.paintAllMissing(EDITOR as never, P);
    expect(r).toEqual({ ok: false, error: "This month's budget is used up, so no pictures were painted. The owner can raise the limit in Settings." });
  });
});

describe("Make AI clip (rule 5)", () => {
  function clipDone(gen: Record<string, unknown>, assetId: string) {
    db.rows("assets").push({ id: assetId, project_id: P, kind: "ai_clip", fetch_state: "ready", path: `projects/${P}/ai_clip/${assetId}.mp4` });
    Object.assign(gen, { status: "done", asset_id: assetId, cost_inr: 29 });
  }

  it("costs about ₹29 for 5 seconds and never attaches by itself", async () => {
    seed([{ kind: "ai_clip", spec: { prompt: "waves on the harbour wall", seconds: 5 } }]);
    const r = await ai.makeClip(EDITOR as never, P, sid(0), {});
    expect(r.ok).toBe(true);
    expect(started[0]!.spend).toMatchObject({ action: "runpod.video", amountInr: 29 });
    expect(started[0]!.input).toMatchObject({ seconds: 5, endpoints: { t2v: "wan-2-2-t2v-720", i2v: "wan-2-2-i2v-720" } });
    const job = db.rows("jobs")[0]!;
    const gen = db.rows("ai_generations")[0]!;
    const result = { generation_id: gen.id, status: "done", path: `projects/${P}/ai_clip/cccccccc-cccc-4ccc-8ccc-cccccccccccc.mp4`, preview_path: null, width: 1920, height: 1080, fps: 30, duration_seconds: 5, cost_inr: 28.5 };
    await ai.onAiComplete({ ...job, status: "done" } as never, result);
    expect(db.rows("assets")[0]).toMatchObject({ kind: "ai_clip" });
    expect(db.rows("scene_assets")).toHaveLength(0);
    const used = await ai.pickResult(EDITOR as never, P, sid(0), gen.id as string);
    expect(used.ok).toBe(true);
    expect(db.rows("scene_assets")[0]).toMatchObject({ scene_id: sid(0), asset_id: db.rows("assets")[0]!.id });
  });

  it("refuses a second clip in the same video while the limit is 1", async () => {
    seed([
      { kind: "ai_clip", spec: { prompt: "waves on the harbour wall" } },
      { kind: "ai_clip", spec: { prompt: "boats leaving at dawn" } },
    ]);
    await ai.makeClip(EDITOR as never, P, sid(0), {});
    clipDone(db.rows("ai_generations")[0]!, "dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    await ai.pickResult(EDITOR as never, P, sid(0), db.rows("ai_generations")[0]!.id as string);
    const r = await ai.makeClip(EDITOR as never, P, sid(1), {});
    expect(r).toEqual({ ok: false, error: "This video already has its 1 AI clip. Remove it or ask the owner to raise the limit." });
    expect(started).toHaveLength(1);
  });

  it("stops after 3 paid attempts in a video", async () => {
    seed([{ kind: "ai_clip", spec: { prompt: "waves on the harbour wall" } }]);
    for (let k = 0; k < 3; k++) expect((await ai.makeClip(EDITOR as never, P, sid(0), {})).ok).toBe(true);
    const r = await ai.makeClip(EDITOR as never, P, sid(0), {});
    expect(r).toEqual({ ok: false, error: "This video has used its 3 paid clip attempts." });
  });

  it("two tabs at 2 of 3 attempts: only one clip is sent (Phase 11 fix)", async () => {
    seed([{ kind: "ai_clip", spec: { prompt: "waves on the harbour wall" } }]);
    for (let k = 0; k < 2; k++) expect((await ai.makeClip(EDITOR as never, P, sid(0), {})).ok).toBe(true);
    // The other tab passed the same check a moment earlier and wrote its request first.
    const from = db.from.bind(db);
    let raced = false;
    db.from = ((table: string) => {
      const q = from(table);
      if (table === "ai_generations" && !raced) {
        const insert = q.insert.bind(q);
        q.insert = ((rows: Record<string, unknown>) => {
          raced = true;
          db.rows("ai_generations").push({ id: "00000000-0000-4000-8000-0000000000aa", project_id: P, scene_id: sid(0), kind: "clip", status: "queued", cost_inr: null, created_at: "2000-01-01T00:00:00.000Z" });
          return insert(rows);
        }) as typeof q.insert;
      }
      return q;
    }) as typeof db.from;
    const r = await ai.makeClip(EDITOR as never, P, sid(0), {});
    expect(r).toEqual({ ok: false, error: "This video has used its 3 paid clip attempts." });
    expect(started).toHaveLength(2);
    const mine = db.rows("ai_generations").filter((g) => g.id !== "00000000-0000-4000-8000-0000000000aa").pop()!;
    expect(mine.status).toBe("refused");
  });

  it("two Use presses for two scenes at limit 1: the second is put back and refused (Phase 11 fix)", async () => {
    seed([
      { kind: "ai_clip", spec: { prompt: "waves on the harbour wall" } },
      { kind: "ai_clip", spec: { prompt: "boats leaving at dawn" } },
    ]);
    await ai.makeClip(EDITOR as never, P, sid(0), {});
    await ai.makeClip(EDITOR as never, P, sid(1), {});
    const [g0, g1] = db.rows("ai_generations");
    clipDone(g0!, "dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    clipDone(g1!, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
    // Scene 1 was attached by the other tab right after this tab's check passed.
    expect((await ai.pickResult(EDITOR as never, P, sid(0), g0!.id as string)).ok).toBe(true);
    const settingsMod = await import("@/lib/settings");
    const real = vi.mocked(settingsMod.getSettings).getMockImplementation()!;
    let calls = 0;
    vi.mocked(settingsMod.getSettings).mockImplementation(async () => {
      calls += 1;
      // First call is the pre-check: pretend scene 1 was not attached yet by allowing 2 for that one read.
      return calls === 1 ? { ...(await real()), ai_clips_per_video: 2 } : real();
    });
    try {
      const r = await ai.pickResult(EDITOR as never, P, sid(1), g1!.id as string);
      expect(r).toEqual({ ok: false, error: "This video already has its 1 AI clip. Remove it or ask the owner to raise the limit." });
      expect(db.rows("scene_assets").filter((x) => x.scene_id === sid(1))).toHaveLength(0);
      expect(db.rows("scene_assets").filter((x) => x.scene_id === sid(0))).toHaveLength(1);
    } finally {
      vi.mocked(settingsMod.getSettings).mockImplementation(real);
    }
  });

  it("stops at the monthly cap like pictures (rule 4)", async () => {
    seed([{ kind: "ai_clip", spec: { prompt: "waves on the harbour wall" } }]);
    capInr = 20;
    const r = await ai.makeClip(EDITOR as never, P, sid(0), {});
    expect(!r.ok && r.error).toMatch(/over your monthly limit/);
  });
});

describe("RunPod Test", () => {
  it("is for the owner only and costs nothing", async () => {
    expect((await ai.testRunpodKey(EDITOR as never)).ok).toBe(false);
    const r = await ai.testRunpodKey(OWNER as never);
    expect(r.ok).toBe(true);
    expect(started[0]).toMatchObject({ type: "ai.key_test", spend: null });
  });
});

describe("Settings → Styles (owner)", () => {
  it("only the owner edits; wording is checked; one style always stays on; reset brings back the starting words", async () => {
    seed([]);
    for (const s of db.rows("style_presets")) s.seed_wording = `${s.wording} (start)`;
    expect((await ai.saveStyle(EDITOR as never, "storybook-ink", { wording: "pencil sketch", enabled: true })).ok).toBe(false);
    expect(await ai.saveStyle(OWNER as never, "storybook-ink", { wording: "pencil sketch of people and horses", enabled: true })).toMatchObject({ ok: true });
    expect(db.rows("style_presets").find((s) => s.slug === "storybook-ink")!.wording).toBe("pencil sketch of people and horses");
    const banned = await ai.saveStyle(OWNER as never, "storybook-ink", { wording: "an iPhone advert look", enabled: true });
    expect(banned.ok).toBe(false);
    await ai.saveStyle(OWNER as never, "golden-hour-oil", { wording: "oil painting", enabled: false });
    const last = await ai.saveStyle(OWNER as never, "storybook-ink", { wording: "pencil sketch", enabled: false });
    expect(last).toEqual({ ok: false, error: "Keep at least one style switched on." });
    expect(db.rows("style_presets").find((s) => s.slug === "storybook-ink")!.enabled).toBe(true);
    const reset = await ai.resetStyle(OWNER as never, "storybook-ink");
    expect(reset.ok && reset.data.wording).toBe("storybook ink and wash illustration, soft paper texture (start)");
  });
});
