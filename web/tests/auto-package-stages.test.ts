import { describe, expect, it, vi } from "vitest";
import { advanceRun, type EngineDeps, type RunRow } from "@/lib/auto/engine-core";
import { STAGE_ORDER, type StageContext, type StageDef, type StageId } from "@/lib/auto/stages-core";
import { READY_TAIL, bestPhotos, readyMessage, spendBreakdown, spendBucket, thumbWords, type LedgerRow, type PhotoChoice } from "@/lib/auto/package-core";
import { makePackageStage, type PackFacts, type PackageDeps } from "@/lib/auto/stages/package";
import { makeReadyStage, type ReadyDeps } from "@/lib/auto/stages/ready";
import type { JobState } from "@/lib/auto/stages/script";

// Phase A6 — stage package (titles, description, thumbnails) and stage ready ("Ready to schedule — spent ₹X").

// ---------------------------------------------------------------- the pure parts

describe("thumbnail words from a title", () => {
  it("2–4 big words, small words left out, in the title's order", () => {
    expect(thumbWords("Why LG Quit Phones")).toBe("WHY LG QUIT PHONES");
    expect(thumbWords("The Rise and Fall of the Nokia N-Gage")).toBe("RISE FALL NOKIA N-GAGE");
    expect(thumbWords("Every Failed LG Phone: The Full Story")).toBe("EVERY FAILED LG PHONE");
    expect(thumbWords("The 7 Phones That Killed BlackBerry in 2013")).toBe("7 PHONES BLACKBERRY 2013");
  });

  it("keeps numbers and names first when a title is long, and never fewer than two words", () => {
    const w = thumbWords("How a tiny startup in Finland built the Nokia 3310 and changed phones forever").split(" ");
    expect(w.length).toBeGreaterThanOrEqual(2);
    expect(w.length).toBeLessThanOrEqual(4);
    expect(w).toContain("3310");
    expect(w).toContain("NOKIA");
    expect(thumbWords("Gone").split(" ")).toHaveLength(1);
    expect(thumbWords("The End")).toBe("THE END");
  });
});

describe("photos for the thumbnails", () => {
  const p = (over: Partial<PhotoChoice>): PhotoChoice => ({ assetId: "a", path: "projects/p/photo/a.jpg", firstScene: 1, width: 2400, sharpness: 200, gate: "pass", kind: "photo", source: "wikimedia", ...over });
  it("real photos only (never an AI picture), full-frame passes first, then widest and sharpest, at most 3", () => {
    const list = [
      p({ assetId: "small", gate: "small_only", width: 4000 }),
      p({ assetId: "ai", kind: "ai_picture", source: "ai", width: 6000 }),
      p({ assetId: "big", width: 4000 }),
      p({ assetId: "mid", width: 2600 }),
      p({ assetId: "rej", gate: "reject", width: 9000 }),
      p({ assetId: "low", width: 2400, sharpness: 95 }),
    ];
    expect(bestPhotos(list).map((x) => x.assetId)).toEqual(["big", "mid", "low"]);
    expect(bestPhotos([p({ assetId: "small", gate: "small_only" })]).map((x) => x.assetId)).toEqual(["small"]);
  });
});

describe("spend split and the Ready message", () => {
  const rows: LedgerRow[] = [
    { meter: "claude", provider: "anthropic", action: "llm.auto_script", amount_inr: 18.4, status: "final" },
    { meter: "claude", provider: "anthropic", action: "llm.titles", amount_inr: "2.10", status: "reserved" },
    { meter: "paid", provider: "elevenlabs", action: "voice.generate", amount_inr: 120, status: "final" },
    { meter: "paid", provider: "elevenlabs", action: "elevenlabs.music", amount_inr: 30, status: "final" },
    { meter: "paid", provider: "gemini", action: "gemini.photo_check", amount_inr: 4.5, status: "final" },
    { meter: "paid", provider: "runpod", action: "runpod.video", amount_inr: 60, status: "released" },
    { meter: "modal", provider: "modal", action: "render.full", amount_inr: 9, status: "final" },
  ];

  it("paid + Claude, reserved and final; released and the free worker meter left out", () => {
    expect(spendBreakdown(rows)).toEqual({ total: 175, voice: 120, claude: 20.5, photos: 4.5, other: 30 });
    expect(spendBucket({ meter: "paid", provider: "sarvam", action: "voice.generate" })).toBe("voice");
    expect(spendBucket({ meter: "paid", provider: "runpod", action: "runpod.image" })).toBe("other");
  });

  it("the message, word for word, in ₹ with Indian grouping", () => {
    expect(readyMessage("Why LG Quit Phones", spendBreakdown(rows), 500)).toBe(
      "Ready to schedule: Why LG Quit Phones. Spent ₹175 of ₹500 (voice ₹120, Claude ₹20.50, photos ₹4.50, other ₹30). Open the Upload tab to schedule — nothing is scheduled until you say yes.",
    );
    expect(readyMessage("T", { total: 1250, voice: 1250, claude: 0, photos: 0, other: 0 }, 150000)).toContain("Spent ₹1,250 of ₹1,50,000 (voice ₹1,250, Claude ₹0, photos ₹0, other ₹0)");
    expect(READY_TAIL).toBe("Open the Upload tab to schedule — nothing is scheduled until you say yes.");
  });
});

// ---------------------------------------------------------------- stage package, with fakes

type Pack = {
  titles: { slot: "A" | "B" | "C"; title: string }[];
  titlesBad: boolean;
  hook: boolean;
  tags: boolean;
  pinned: boolean;
  chaptersOk: boolean;
  thumbs: "none" | "checking" | "ok" | "bad";
  ticked: boolean;
};

function fakePack(opts: { titlesComeOutBad?: number; bitsFail?: boolean; thumbsFail?: string; startTitlesFails?: string; ownerThumbs?: boolean; chaptersOk?: boolean } = {}) {
  const pack: Pack = { titles: [], titlesBad: false, hook: false, tags: false, pinned: false, chaptersOk: opts.chaptersOk ?? true, thumbs: opts.ownerThumbs ? "ok" : "none", ticked: false };
  const jobs = new Map<string, { type: string; state: JobState }>();
  const calls: string[] = [];
  let seq = 0;
  let badTitlesLeft = opts.titlesComeOutBad ?? 0;
  const newJob = (type: string) => {
    const id = `${type}-${++seq}`;
    jobs.set(id, { type, state: { state: "running" } });
    return id;
  };
  const deps: PackageDeps = {
    async packFacts(): Promise<PackFacts> {
      const titlesOk = pack.titles.length === 3 && !pack.titlesBad;
      const descOk = pack.hook && pack.tags && pack.pinned && pack.chaptersOk;
      const want: ("hook" | "tags" | "pinned")[] = [];
      if (!pack.hook) want.push("hook");
      if (!pack.tags) want.push("tags");
      if (!pack.pinned) want.push("pinned");
      return {
        titles: { ok: titlesOk, problems: titlesOk ? [] : pack.titles.length ? ["A: 104 characters — keep it to 90."] : ["Write a title."], titles: pack.titles },
        description: { ok: descOk, problems: descOk ? [] : ["Write a two-line hook."], blocking: pack.chaptersOk ? [] : ["YouTube needs at least 3 chapters."], want },
        thumbs: {
          ok: pack.thumbs === "ok" && pack.ticked,
          problems: pack.thumbs === "bad" ? ["Thumbnail A must be exactly 1280 × 720, JPG or PNG, up to 2 MB."] : pack.ticked ? [] : ["Tick “I checked the spelling on each thumbnail”."],
          checking: pack.thumbs === "checking",
          picturesOk: pack.thumbs === "ok",
          ticked: pack.ticked,
        },
      };
    },
    async startTitles() {
      calls.push("titles");
      if (opts.startTitlesFails) return { ok: false, error: opts.startTitlesFails };
      return { ok: true, jobId: newJob("titles") };
    },
    async startBits(_ctx, want) {
      calls.push(`bits:${want.join(",")}`);
      return { ok: true, jobId: newJob("bits") };
    },
    async startThumbs(_ctx, titles) {
      calls.push(`thumbs:${titles.map((t) => thumbWords(t.title)).join("|")}`);
      if (opts.ownerThumbs) return { ok: true, jobId: null };
      return { ok: true, jobId: newJob("thumbs") };
    },
    async jobState(id) {
      return jobs.get(id)!.state;
    },
    async applyJob(id) {
      const j = jobs.get(id)!;
      calls.push(`apply:${id}`);
      if (j.type === "titles") {
        pack.titles = [
          { slot: "A", title: "Why LG Quit Phones" },
          { slot: "B", title: "The Last LG Phone Ever Made" },
          { slot: "C", title: "LG Wing: The Phone That Ended It" },
        ];
        pack.titlesBad = badTitlesLeft-- > 0;
      }
      if (j.type === "bits") Object.assign(pack, { hook: true, tags: true, pinned: true });
      if (j.type === "thumbs") pack.thumbs = opts.thumbsFail === "bad" ? "bad" : "checking";
    },
    async tickThumbs() {
      calls.push("tick");
      pack.ticked = true;
    },
  };
  const finish = (state: JobState = { state: "done", result: {} }) => {
    for (const j of jobs.values()) if (j.state.state === "running") j.state = state;
  };
  return { deps, pack, calls, jobs, finish };
}

function ctx(over: Partial<StageContext> = {}): StageContext {
  return {
    runId: "run-1",
    projectId: "proj-1",
    prompt: "Why LG quit phones",
    options: { channel_id: "ch", target_minutes: 9, voice_id: null, look: "doodle", music_on: false },
    attempt: 1,
    jobId: null,
    detail: {},
    lastFailure: null,
    actor: { id: "owner-1", name: "Sidfiy" },
    ...over,
  };
}

function engine(stages: Partial<Record<StageId, StageDef>>, startAt: StageId) {
  let row: RunRow = {
    id: "run-1",
    project_id: "proj-1",
    prompt: "Why LG quit phones",
    options: { channel_id: "ch", target_minutes: 9, voice_id: null, look: "doodle", music_on: false },
    status: "running",
    stage: startAt,
    stage_attempt: 1,
    stage_job_id: null,
    stage_started_at: null,
    stage_detail: {},
    cap_inr: 500,
    fail_what: null,
    fail_try: null,
    lease_until: null,
    created_by: "owner-1",
    created_at: "2026-12-15T00:00:00.000Z",
    updated_at: "2026-12-15T00:00:00.000Z",
    finished_at: null,
  };
  const events: string[] = [];
  const notified: { kind: string; title: string; body: string }[] = [];
  const all = Object.fromEntries(
    STAGE_ORDER.map((id) => [id, stages[id] ?? ({ id, label: id, tryInstead: "x", start: async () => ({}), poll: async () => "done" } satisfies StageDef)]),
  ) as Record<StageId, StageDef>;
  const d: EngineDeps = {
    now: () => new Date("2026-12-15T10:00:00.000Z"),
    async takeLease(_id, _n, until) {
      if (row.status !== "running") return null;
      row = { ...row, lease_until: until.toISOString() };
      return { ...row };
    },
    async releaseLease() {
      row = { ...row, lease_until: null };
    },
    async loadRun() {
      return { ...row };
    },
    async updateRun(_id, patch, only) {
      if (!(Array.isArray(only) ? only : [only]).includes(row.status)) return false;
      row = { ...row, ...patch };
      return true;
    },
    async addEvent(_r, _s, kind, message) {
      events.push(`${kind}: ${message}`);
    },
    async notifyOwner(n) {
      notified.push(n);
    },
    async cancelJob() {},
    async actorFor() {
      return { id: "owner-1", name: "Sidfiy" };
    },
    async projectTitle() {
      return "Why LG quit phones";
    },
    stages: all,
  };
  return { deps: d, run: () => row, events, notified };
}

function fakeReady(over: Partial<ReadyDeps> = {}) {
  const sent: { title: string; body: string }[] = [];
  const deps: ReadyDeps = {
    markReady: vi.fn(async () => "ready"),
    titleA: async () => "Why LG Quit Phones",
    spend: async () => ({ total: 32.6, voice: 0, claude: 28.1, photos: 4.5, other: 0 }),
    capInr: async () => 500,
    alreadyNotified: async () => sent.length > 0,
    notify: vi.fn(async (_c, n) => {
      sent.push(n);
    }),
    ...over,
  };
  return { deps, sent };
}

describe("stage package", () => {
  it("titles → description → thumbnails (then the thumbnail check) → ticks → done; each saved through its job", async () => {
    const f = fakePack();
    const stage = makePackageStage(f.deps);
    const e = engine({ package: stage }, "package");
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(f.calls).toEqual(["titles"]);
    expect(e.run().stage_job_id).toBe("titles-1");

    f.finish();
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(f.calls).toEqual(["titles", "apply:titles-1", "bits:hook,tags,pinned"]);
    expect(e.run().stage_job_id).toBe("bits-2");

    f.finish();
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(f.calls.slice(3)).toEqual(["apply:bits-2", "thumbs:WHY LG QUIT PHONES|LAST LG PHONE EVER|LG WING"]);

    f.finish();
    // The drawn thumbnails are saved; their thumb.check is still going.
    expect(await advanceRun(e.deps, "run-1")).toBe("waiting");
    expect(f.calls.slice(5)).toEqual(["apply:thumbs-3"]);
    f.pack.thumbs = "ok";
    // The checks finished: ticks recorded, the pack is complete, and the run goes on to `ready` (a stub here).
    expect(await advanceRun(e.deps, "run-1")).toBe("ready");
    expect(f.calls.slice(6)).toEqual(["tick"]);
    expect(e.events).toContain("done: Upload details ready");
  });

  it("a slot list fully taken by the owner's own uploads draws nothing; only the ticks are recorded", async () => {
    const f = fakePack({ ownerThumbs: true });
    Object.assign(f.pack, { titles: [{ slot: "A", title: "A b" }, { slot: "B", title: "C d" }, { slot: "C", title: "E f" }], hook: true, tags: true, pinned: true });
    const stage = makePackageStage(f.deps);
    const s = await stage.start(ctx());
    expect(s).toEqual({ detail: { piece: null, titlesJob: null, bitsJob: null, thumbsJob: null, applied: null } });
    expect(f.calls).toEqual(["thumbs:A B|C D|E F", "tick"]);
    expect(await stage.poll(ctx())).toBe("done");
  });

  it("a piece that is already complete is not made (or paid for) again", async () => {
    const f = fakePack();
    Object.assign(f.pack, { titles: [{ slot: "A", title: "Why LG Quit" }, { slot: "B", title: "LG Wing" }, { slot: "C", title: "Last LG" }] });
    const stage = makePackageStage(f.deps);
    await stage.start(ctx());
    expect(f.calls).toEqual(["bits:hook,tags,pinned"]);
  });

  it("titles that fail the checks fail the try; the retry asks Claude again; 3 bad tries stop the run and tell the owner once", async () => {
    const f = fakePack({ titlesComeOutBad: 99 });
    const e = engine({ package: makePackageStage(f.deps) }, "package");
    for (let i = 0; i < 3; i++) {
      await advanceRun(e.deps, "run-1");
      f.finish();
    }
    await advanceRun(e.deps, "run-1");
    expect(f.calls.filter((c) => c === "titles")).toHaveLength(3);
    expect(e.run().status).toBe("failed");
    expect(e.run().fail_what).toBe("Writing titles, thumbnails and description: The titles did not pass the checks: A: 104 characters — keep it to 90");
    expect(e.notified).toHaveLength(1);
    expect(e.notified[0]!.kind).toBe("run_failed");
  });

  it("titles bad once, good on the retry: the run carries on", async () => {
    const f = fakePack({ titlesComeOutBad: 1 });
    const e = engine({ package: makePackageStage(f.deps) }, "package");
    await advanceRun(e.deps, "run-1");
    f.finish();
    await advanceRun(e.deps, "run-1");
    expect(e.run().stage_attempt).toBe(2);
    expect(e.events.some((x) => x.startsWith("retry: Writing titles, thumbnails and description did not work (try 1 of 3): The titles did not pass the checks"))).toBe(true);
    f.finish();
    await advanceRun(e.deps, "run-1");
    expect(f.calls.filter((c) => c.startsWith("bits"))).toHaveLength(1);
  });

  it("a job that fails is a failed try with its own words; Claude not connected stops before anything is made", async () => {
    const f = fakePack();
    const stage = makePackageStage(f.deps);
    const started = await stage.start(ctx());
    expect("jobId" in started && started.jobId).toBe("titles-1");
    f.finish({ state: "failed", message: "Claude did not answer." });
    expect(await stage.poll(ctx({ jobId: "titles-1", detail: (started as { detail: Record<string, unknown> }).detail }))).toEqual({ fail: "The titles could not be made: Claude did not answer" });

    const g = fakePack({ startTitlesFails: "Not connected yet — add your key in Settings" });
    expect(await makePackageStage(g.deps).start(ctx())).toEqual({ fail: "Claude could not start the titles: Not connected yet — add your key in Settings" });
  });

  it("no chapters from the voice: fails before paying Claude for the description", async () => {
    const f = fakePack({ chaptersOk: false });
    Object.assign(f.pack, { titles: [{ slot: "A", title: "A b" }, { slot: "B", title: "C d" }, { slot: "C", title: "E f" }] });
    const r = await makePackageStage(f.deps).start(ctx());
    expect(r).toEqual({ fail: "The description cannot be finished: YouTube needs at least 3 chapters." });
    expect(f.calls).toEqual([]);
  });

  it("drawn thumbnails that fail the size check fail the try (never ticked)", async () => {
    const f = fakePack({ thumbsFail: "bad" });
    Object.assign(f.pack, { titles: [{ slot: "A", title: "A b" }, { slot: "B", title: "C d" }, { slot: "C", title: "E f" }], hook: true, tags: true, pinned: true });
    const stage = makePackageStage(f.deps);
    const s = (await stage.start(ctx())) as { jobId: string; detail: Record<string, unknown> };
    f.finish();
    const r = await stage.poll(ctx({ jobId: s.jobId, detail: s.detail }));
    expect(r).toMatchObject({ fail: "The thumbnails did not pass the checks: Thumbnail A must be exactly 1280 × 720, JPG or PNG, up to 2 MB." });
    expect(f.calls).not.toContain("tick");
  });
});

describe("stage ready", () => {
  it("marks the video Ready and sends the one message, with the spend split", async () => {
    const r = fakeReady();
    const stage = makeReadyStage(r.deps);
    const s = await stage.start(ctx());
    expect(r.deps.markReady).toHaveBeenCalledTimes(1);
    expect(r.sent).toEqual([
      {
        title: "Ready to schedule: Why LG Quit Phones",
        body: "Ready to schedule: Why LG Quit Phones. Spent ₹32.60 of ₹500 (voice ₹0, Claude ₹28.10, photos ₹4.50, other ₹0). Open the Upload tab to schedule — nothing is scheduled until you say yes.",
      },
    ]);
    expect(s).toMatchObject({ detail: { message: r.sent[0]!.body } });
    expect(await stage.poll(ctx())).toBe("done");
  });

  it("a repeated try never sends the message twice", async () => {
    const r = fakeReady();
    const stage = makeReadyStage(r.deps);
    await stage.start(ctx());
    await stage.start(ctx());
    expect(r.sent).toHaveLength(1);
  });

  it("a video whose steps are not finished is not called ready", async () => {
    const r = fakeReady({ markReady: async () => "needs_attention" });
    expect(await makeReadyStage(r.deps).start(ctx())).toEqual({ fail: "The video is not ready yet: a step failed" });
    expect(r.sent).toHaveLength(0);
  });

  it("the whole run ends as ready (never scheduled): package then ready, one message", async () => {
    const f = fakePack();
    const r = fakeReady();
    const e = engine({ package: makePackageStage(f.deps), ready: makeReadyStage(r.deps) }, "package");
    for (let i = 0; i < 3; i++) {
      await advanceRun(e.deps, "run-1");
      f.finish();
    }
    await advanceRun(e.deps, "run-1");
    f.pack.thumbs = "ok";
    expect(await advanceRun(e.deps, "run-1")).toBe("ready");
    expect(e.run().status).toBe("ready");
    expect(e.run().finished_at).not.toBeNull();
    expect(r.sent).toHaveLength(1);
    expect(await advanceRun(e.deps, "run-1")).toBe("busy");
    expect(r.sent).toHaveLength(1);
  });
});
