import { describe, expect, it } from "vitest";
import { advanceRun, type EngineDeps, type RunRow } from "@/lib/auto/engine-core";
import type { StageContext, StageDef, StagePoll } from "@/lib/auto/stages-core";
import { drawnInstead, emptyScenes, licenceProblems, photosSummary, shorterPhotoWords, tooManyEmpty, type PhotoFacts, type PhotoSlotFact } from "@/lib/auto/photos-core";
import { makePhotosStage, type PhotoDeps, type PickStart, type SwitchResult } from "@/lib/auto/stages/photos";
import type { JobState } from "@/lib/auto/stages/script";

// Auto video A4: the `photos` stage — find photos, search again with shorter words, switch the rest to drawn scenes,
// stop only on a licence problem or more than 10% of photo slots still empty.

const PHOTO = { source: "wikimedia", title: "Nextel i1000plus", licence: "CC BY-SA 4.0", creditLine: "Nextel i1000plus — photo by A, CC BY-SA 4.0, commons.wikimedia.org/wiki/File:N.jpg" };

function slot(n: number, filled = true, over: Partial<PhotoSlotFact["asset"]> = {}): PhotoSlotFact {
  return { sceneId: `s${n}`, idx: n, t0: (n - 1) * 5, slot: "main", asset: filled ? { ...PHOTO, ...over } : null };
}

type Fake = {
  deps: PhotoDeps;
  starts: { shorter: boolean }[];
  switched: string[];
  notes: string[];
  summaries: string[];
  approvedAgain: number;
  facts: PhotoFacts;
  /** What the next pick job fills, by scene id. */
  fills: string[][];
  jobs: Record<string, JobState>;
  switchResult: (sceneId: string) => SwitchResult;
  pickStart: () => PickStart | null;
};

function fake(slots: PhotoSlotFact[]): Fake {
  const f: Fake = {
    starts: [],
    switched: [],
    notes: [],
    summaries: [],
    approvedAgain: 0,
    facts: { slots, geminiSkipped: null },
    fills: [],
    jobs: {},
    switchResult: () => ({ ok: true, kind: "text_card", reopened: false }),
    pickStart: () => null,
    deps: null as unknown as PhotoDeps,
  };
  f.deps = {
    async photoFacts() {
      return { slots: f.facts.slots.map((s) => ({ ...s })), geminiSkipped: f.facts.geminiSkipped };
    },
    async startPick(_ctx, opts) {
      const forced = f.pickStart();
      if (forced) return forced;
      if (!f.facts.slots.some((s) => !s.asset)) return { ok: false, nothingToDo: true };
      f.starts.push(opts);
      const id = `job-${f.starts.length}`;
      f.jobs[id] = { state: "done", result: {} };
      return { ok: true, jobId: id };
    },
    async jobState(jobId) {
      return f.jobs[jobId] ?? { state: "failed", message: "The job is gone" };
    },
    async applyPick(jobId) {
      const n = Number(jobId.split("-")[1]);
      const fill = f.fills[n - 1] ?? [];
      f.facts.slots = f.facts.slots.map((s) => (fill.includes(s.sceneId) && !s.asset ? { ...s, asset: { ...PHOTO } } : s));
    },
    async switchToDrawn(_ctx, sceneId) {
      const r = f.switchResult(sceneId);
      if (r.ok) {
        f.switched.push(sceneId);
        f.facts.slots = f.facts.slots.filter((s) => s.sceneId !== sceneId);
      }
      return r;
    },
    async approveAgain() {
      f.approvedAgain++;
      return { ok: true };
    },
    async note(_ctx, message) {
      f.notes.push(message);
    },
    async done(_ctx, summary) {
      f.summaries.push(summary);
    },
  };
  return f;
}

function ctx(over: Partial<StageContext> = {}): StageContext {
  return {
    runId: "run-1",
    projectId: "p1",
    prompt: "Every failed Nextel phone",
    options: { channel_id: "c1", target_minutes: 8, voice_id: null, look: "doodle", music_on: false },
    attempt: 1,
    jobId: null,
    detail: {},
    lastFailure: null,
    actor: { id: "owner-1", name: "Sidfiy" },
    ...over,
  };
}

/** Runs one try of the stage the way the engine does: start, then poll until it is not waiting. */
async function runTry(stage: StageDef, c: StageContext): Promise<StagePoll> {
  const s = await stage.start(c);
  if ("fail" in s) return { fail: s.fail };
  let cur: StageContext = { ...c, jobId: s.jobId ?? null, detail: { ...(s.detail ?? {}) } };
  for (let i = 0; i < 10; i++) {
    const p = await stage.poll(cur);
    if (p === "waiting") continue;
    if (typeof p === "object" && "waiting" in p) {
      cur = { ...cur, jobId: p.jobId ?? cur.jobId, detail: { ...cur.detail, ...(p.detail ?? {}) } };
      continue;
    }
    return p;
  }
  throw new Error("never finished");
}

describe("photos stage", () => {
  it("passes when Find photos for all fills every slot", async () => {
    const f = fake([slot(1, false), slot(2, false), slot(3)]);
    f.fills = [["s1", "s2"]];
    expect(await runTry(makePhotosStage(f.deps), ctx())).toBe("done");
    expect(f.starts).toEqual([{ shorter: false }]);
    expect(f.switched).toEqual([]);
    expect(f.summaries).toEqual(["3 of 3 photo slots have a real photo with an allowed licence and its credit saved."]);
  });

  it("passes at once when no scene needs a photo, or every slot is already filled", async () => {
    const none = fake([]);
    expect(await runTry(makePhotosStage(none.deps), ctx())).toBe("done");
    expect(none.starts).toEqual([]);
    expect(none.summaries).toEqual(["No scene needs a photo."]);
    const full = fake([slot(1)]);
    expect(await runTry(makePhotosStage(full.deps), ctx())).toBe("done");
    expect(full.starts).toEqual([]);
  });

  it("searches again with shorter words for the slots still empty", async () => {
    const f = fake([slot(1, false), slot(2, false), slot(3)]);
    f.fills = [["s1"], ["s2"]];
    expect(await runTry(makePhotosStage(f.deps), ctx())).toBe("done");
    expect(f.starts).toEqual([{ shorter: false }, { shorter: true }]);
    expect(f.notes).toContain("1 photo slot still empty — searching again with shorter words.");
    expect(f.switched).toEqual([]);
  });

  it("a retry of the stage (try 2) searches the still-empty slots with shorter words straight away", async () => {
    const f = fake([slot(1, false)]);
    f.fills = [["s1"]];
    expect(await runTry(makePhotosStage(f.deps), ctx({ attempt: 2, lastFailure: "Finding photos did not work" }))).toBe("done");
    expect(f.starts[0]).toEqual({ shorter: true });
  });

  it("switches scenes still without a photo to drawn scenes, notes each one, and has the plan approved again when it reopened", async () => {
    const slots = [slot(1, false), ...Array.from({ length: 9 }, (_, i) => slot(i + 2))];
    const f = fake(slots);
    f.fills = [[], []];
    f.switchResult = () => ({ ok: true, kind: "text_card", reopened: true });
    expect(await runTry(makePhotosStage(f.deps), ctx())).toBe("done");
    expect(f.starts).toHaveLength(2);
    expect(f.switched).toEqual(["s1"]);
    expect(f.notes).toContain("Scene 1 (0:00): no photo passed the checks, so it is now a text card.");
    expect(f.approvedAgain).toBe(1);
    expect(f.summaries[0]).toBe("9 of 10 photo slots have a real photo with an allowed licence and its credit saved; 1 scene was switched to a drawn scene.");
  });

  it("fails when more than 10% of photo slots are still empty because switching was impossible", async () => {
    const f = fake([slot(1, false), slot(2, false), ...Array.from({ length: 8 }, (_, i) => slot(i + 3))]);
    f.fills = [[], []];
    f.switchResult = () => ({ ok: false, error: "This look has no drawn scene that fits." });
    const r = await runTry(makePhotosStage(f.deps), ctx());
    expect(r).toEqual({ fail: "2 of 10 photo slots are still empty (more than 10%). Could not switch: Scene 1 (0:00): This look has no drawn scene that fits; Scene 2 (0:05): This look has no drawn scene that fits." });
    expect(f.summaries).toEqual([]);
  });

  it("goes on when 10% or fewer are still empty, and says so", async () => {
    const f = fake([slot(1, false), ...Array.from({ length: 9 }, (_, i) => slot(i + 2))]);
    f.fills = [[], []];
    f.switchResult = () => ({ ok: false, error: "Could not switch" });
    expect(await runTry(makePhotosStage(f.deps), ctx())).toBe("done");
    expect(f.notes.at(-1)).toBe("1 photo slot is still empty (within the 10% allowed). Add it on the Photos tab before the full video.");
  });

  it("fails when a picked photo breaks the licence rule (licence filter)", async () => {
    const f = fake([slot(1, true, { licence: "CC BY-NC 2.0", title: "Shop photo" }), slot(2)]);
    const r = await runTry(makePhotosStage(f.deps), ctx());
    expect(r).toEqual({ fail: 'Some photos break the licence rule: Scene 1 (0:00): "Shop photo" has the licence "CC BY-NC 2.0", which is not allowed (public domain, CC0, CC BY or CC BY-SA only)' });
    expect(f.switched).toEqual([]);
  });

  it("fails when Finding photos fails, and when it cannot start", async () => {
    const f = fake([slot(1, false)]);
    f.pickStart = () => null;
    const stage = makePhotosStage(f.deps);
    const s = await stage.start(ctx());
    f.jobs["job-1"] = { state: "failed", message: "The worker did not answer." };
    expect(await stage.poll(ctx({ jobId: "job-1", detail: (s as { detail: Record<string, unknown> }).detail }))).toEqual({ fail: "Finding photos did not work: The worker did not answer" });
    const g = fake([slot(1, false)]);
    g.pickStart = () => ({ ok: false, error: "Not connected yet — add your key in Settings" });
    expect(await makePhotosStage(g.deps).start(ctx())).toEqual({ fail: "Not connected yet — add your key in Settings" });
  });

  it("writes the Gemini-skipped line on the run once", async () => {
    const f = fake([slot(1, false), slot(2, false)]);
    f.facts.geminiSkipped = "Gemini was skipped: The Gemini photo check could not run. Your Google key is limited to some Google services.";
    f.fills = [["s1"], ["s2"]];
    expect(await runTry(makePhotosStage(f.deps), ctx())).toBe("done");
    expect(f.notes.filter((n) => n.startsWith("Gemini was skipped"))).toHaveLength(1);
  });

  it("runs inside the engine: a pick round that moves on keeps its new job", async () => {
    const f = fake([slot(1, false)]);
    f.fills = [[], ["s1"]];
    const stage = makePhotosStage(f.deps);
    let row: RunRow = {
      id: "run-1", project_id: "p1", prompt: "x", options: ctx().options, status: "running", stage: "photos", stage_attempt: 1, stage_job_id: null, stage_started_at: null,
      stage_detail: null, cap_inr: 500, fail_what: null, fail_try: null, lease_until: null, created_by: "owner-1", created_at: "", updated_at: "", finished_at: null,
    };
    const instant = (id: string): StageDef => ({ id: id as never, label: id, tryInstead: "", start: async () => ({}), poll: async () => "done" });
    const stages = Object.fromEntries(["script", "voice", "voice_check", "scenes", "scene_check", "photos", "sample", "sample_check", "full", "full_check", "package", "ready"].map((id) => [id, id === "photos" ? stage : instant(id)]));
    const deps: EngineDeps = {
      now: () => new Date("2026-12-15T10:00:00Z"),
      takeLease: async () => (row.status === "running" ? row : null),
      releaseLease: async () => undefined,
      loadRun: async () => row,
      updateRun: async (_id: string, patch: Partial<RunRow>) => ((row = { ...row, ...patch }), true),
      addEvent: async () => undefined,
      notifyOwner: async () => undefined,
      cancelJob: async () => undefined,
      actorFor: async () => ({ id: "owner-1", name: "Sidfiy" }),
      projectTitle: async () => "x",
      stages: stages as never,
    } as unknown as EngineDeps;
    let out = await advanceRun(deps, "run-1");
    for (let i = 0; i < 5 && out === "waiting"; i++) out = await advanceRun(deps, "run-1");
    expect(out).toBe("ready");
    expect(f.starts).toEqual([{ shorter: false }, { shorter: true }]);
  });
});

describe("photos rules", () => {
  it("licence: public domain, CC0, CC BY and CC BY-SA with a credit line pass; uploads are the owner's; AI pictures never", () => {
    for (const licence of ["Public domain", "CC0", "CC BY 2.0", "CC BY-SA 4.0"]) expect(licenceProblems([slot(1, true, { licence })])).toEqual([]);
    expect(licenceProblems([slot(1, true, { creditLine: "  " })])).toEqual(['Scene 1 (0:00): "Nextel i1000plus" has no credit line saved']);
    expect(licenceProblems([slot(1, true, { licence: "CC BY-ND 4.0" })])[0]).toContain("which is not allowed");
    expect(licenceProblems([slot(1, true, { source: "upload", licence: "", creditLine: "" })])).toEqual([]);
    expect(licenceProblems([slot(1, true, { source: "ai" })])[0]).toContain("is an AI picture, not a real photo");
    expect(licenceProblems(Array.from({ length: 7 }, (_, i) => slot(i + 1, true, { licence: "All rights reserved" })))).toHaveLength(5);
  });

  it("empty scenes once each, and the 10% line", () => {
    const pair = [{ ...slot(2, false), slot: "a" as const }, { ...slot(2, false), slot: "b" as const }, slot(1, false)];
    expect(emptyScenes(pair).map((s) => s.sceneId)).toEqual(["s1", "s2"]);
    expect(tooManyEmpty([slot(1, false), ...Array.from({ length: 9 }, (_, i) => slot(i + 2))])).toBe(false);
    expect(tooManyEmpty([slot(1, false), ...Array.from({ length: 8 }, (_, i) => slot(i + 2))])).toBe(true);
    expect(tooManyEmpty([])).toBe(false);
  });

  it("shorter search words keep the first words and a model number", () => {
    expect(shorterPhotoWords("Nextel phone on a desk i1000plus")).toBe("Nextel phone on i1000plus");
    expect(shorterPhotoWords("LG G5 phone")).toBe("LG G5 phone");
    expect(shorterPhotoWords("old cell tower in the desert at night")).toBe("old cell tower");
  });

  it("the drawn scene fits the look and is never an AI picture (rule 2)", () => {
    expect(drawnInstead("doodle", { kind: "photo_full", spec: { photo_query: "Nextel i1000plus" } }, "Nextel i1000plus")).toEqual({ kind: "text_card", spec: { text: [{ text: "Nextel i1000plus", role: "big" }] } });
    const doodle = { kind: "doodle", spec: { layout: "single", items: [{ type: "photo_card", name: "Nextel phone", slot: 0 }, { type: "sprite", name: "phone", slot: 1 }] } };
    const kept = drawnInstead("doodle", doodle, "Nextel phone")!;
    expect(kept.kind).toBe("doodle");
    expect(kept.spec.items).toEqual([{ type: "sprite", name: "phone", slot: 1 }]);
    expect(drawnInstead("maps", { kind: "photo_pair", spec: {} }, "Route 66")!.kind).toBe("title_card");
    expect(drawnInstead("painted", { kind: "photo_full", spec: {} }, "A ghost town")!.kind).toBe("text_card");
    for (const look of ["doodle", "cards", "maps", "painted"] as const) {
      const d = drawnInstead(look, { kind: "photo_full", spec: {} }, "Nokia 3310");
      if (d) expect(d.kind).not.toMatch(/^ai_/);
    }
  });

  it("summary line", () => {
    expect(photosSummary(4, 4, 0)).toBe("4 of 4 photo slots have a real photo with an allowed licence and its credit saved.");
    expect(photosSummary(0, 0, 0)).toBe("No scene needs a photo.");
  });
});
