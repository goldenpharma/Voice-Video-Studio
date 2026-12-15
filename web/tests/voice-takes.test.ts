import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import type { Member } from "@/lib/members";

let db: FakeDb;
let saved: Record<string, string | null>;
let spentInr = 0;
const started: Record<string, unknown>[] = [];

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
vi.mock("@/lib/settings", () => ({
  getSettings: vi.fn(async () => ({ budget_cap_inr: 10, budget_warn_percent: 80, usd_inr_rate: 95, confirm_cost_over_inr: 50, claude_cap_usd: 100, working_files_keep_hours: 24 })),
}));
vi.mock("@/lib/secrets", () => ({
  getSecret: vi.fn(async (name: string) => saved[name] ?? null),
  secretStatus: vi.fn(async () => Object.entries(saved).map(([name, v]) => ({ name, connected: Boolean(v), last4: null, savedAt: null }))),
}));
vi.mock("@/lib/jobs", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    startJob: vi.fn(async (req: Record<string, unknown>) => {
      started.push(req);
      if (req.spend) {
        const amt = Number((req.spend as { amountInr: number }).amountInr);
        if (spentInr + amt > 10) return { ok: false, reason: "cap_reached", message: "x" };
        spentInr += amt;
      }
      const id = crypto.randomUUID();
      db.rows("jobs").push({ id, type: req.type, status: "running", input: req.input, project_id: req.projectId ?? null, ledger_id: null, attempt: 1, created_at: new Date().toISOString() });
      return { ok: true, jobId: id, sent: true };
    }),
    retryJob: vi.fn(async (oldId: string) => {
      const old = db.rows("jobs").find((j) => j.id === oldId) as Record<string, unknown> | undefined;
      const id = crypto.randomUUID();
      db.rows("jobs").push({ ...old, id, status: "queued", attempt: 1, created_at: new Date().toISOString() });
      return { ok: true, jobId: id, sent: true };
    }),
  };
});

const takes = await import("@/lib/voice-takes");
const handlers = await import("@/lib/voice-jobs");

const OWNER: Member = { id: "m-owner", email: "o@x.com", display_name: "Sidfiy", role: "owner", user_id: "u1", active: true };
const EDITOR: Member = { id: "m-ed", email: "e@x.com", display_name: "Ed", role: "editor", user_id: "u2", active: true };
const KOKORO = "aaaaaaaa-0000-4000-8000-000000000001";
const SARVAM = "aaaaaaaa-0000-4000-8000-000000000002";
const CLONE = "aaaaaaaa-0000-4000-8000-000000000003";
const PROJECT = "bbbbbbbb-0000-4000-8000-000000000001";
const CHANNEL = "cccccccc-0000-4000-8000-000000000001";

function voice(id: string, provider: string, pvid: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    provider,
    provider_voice_id: pvid,
    name: pvid,
    style: "",
    accent: "",
    language: provider === "sarvam" ? "ta" : "en-US",
    category: "Documentary",
    is_paid: provider === "sarvam",
    is_clone: provider === "chatterbox",
    sample_path: null,
    preview_path: null,
    consent_text: null,
    consent_by: null,
    consent_at: null,
    default_settings: {},
    enabled: true,
    created_by: null,
    created_at: "2026-12-09T00:00:00Z",
    ...extra,
  };
}

beforeEach(() => {
  db = new FakeDb();
  saved = { worker_url: "https://w", worker_shared_secret: "s".repeat(64) };
  spentInr = 0;
  started.length = 0;
  db.rows("voices").push(
    voice(KOKORO, "kokoro", "af_heart"),
    voice(SARVAM, "sarvam", "vijay"),
    voice(CLONE, "chatterbox", "clone-1", { sample_path: "tools/voice/sample.wav" }),
  );
  db.rows("price_table").push({ key: "sarvam.tts", price_inr: 0.0015, price_usd: null, free_units_per_month: 0 });
  db.rows("projects").push({ id: PROJECT, channel_id: CHANNEL, archived_at: null, script_text: "" });
  db.rows("pronunciations").push({ id: "p1", channel_id: CHANNEL, written: "iDEN", spoken: "eye den" }, { id: "p2", channel_id: null, written: "RAZR", spoken: "razor" });
  db.rpcHandlers.month_spend = () => spentInr;
});

const SCRIPT = "The iDEN phone was tough.\n\nThe RAZR was thin.";

describe("generate a take", () => {
  it("makes the take, one Waiting row per paragraph, and sends the job with the spoken text", async () => {
    const r = await takes.generateTake(EDITOR, { script: SCRIPT, voiceId: KOKORO, language: "en-US", settings: { speed: 1.1 }, projectId: PROJECT, confirmed: false });
    expect(r.ok).toBe(true);
    const take = db.rows("voice_takes")[0]!;
    expect(take).toMatchObject({ project_id: PROJECT, status: "making", created_by: EDITOR.id, chars: "The eye den phone was tough.".length + "The razor was thin.".length });
    expect(db.rows("voice_chunks").map((c) => [c.idx, c.status, c.text])).toEqual([
      [0, "waiting", "The iDEN phone was tough."],
      [1, "waiting", "The RAZR was thin."],
    ]);
    const job = started[0]!;
    expect(job).toMatchObject({ type: "voice.generate", projectId: PROJECT, compute: "gpu", keys: [], spend: null });
    const input = job.input as Record<string, unknown>;
    expect(input).toMatchObject({ provider: "kokoro", voice: "af_heart", language: "en-US", pause: 0.35, take_id: take.id });
    expect((input.chunks as { spoken: string }[]).map((c) => c.spoken)).toEqual(["The eye den phone was tough.", "The razor was thin."]);
    expect(input.settings).toEqual({ speed: 1.1, stability: 50, similarity: 75, style: 0 });
    expect(take.job_id).toBe((db.rows("jobs")[0] as { id: string }).id);
  });

  it("refuses an empty or very long script", async () => {
    expect(await takes.generateTake(EDITOR, { script: "  ", voiceId: KOKORO, language: "en-US", settings: {}, projectId: null, confirmed: false })).toMatchObject({ ok: false, error: "Paste your script first." });
    expect(await takes.generateTake(EDITOR, { script: "a".repeat(60_001), voiceId: KOKORO, language: "en-US", settings: {}, projectId: null, confirmed: false })).toMatchObject({
      ok: false,
      error: "This is very long. Split it into two takes.",
    });
  });

  it("a paid voice without its key says Not connected yet and starts nothing", async () => {
    const r = await takes.generateTake(EDITOR, { script: "வணக்கம்.", voiceId: SARVAM, language: "ta", settings: {}, projectId: null, confirmed: false });
    expect(r).toMatchObject({ ok: false, reason: "not_connected", error: "Not connected yet — add your key in Settings" });
    expect(started).toHaveLength(0);
    expect(db.rows("voice_takes")).toHaveLength(0);
  });

  it("a paid voice reserves its cost, sends its key name and (Tamil, for its speech check) runs on the GPU pool; at the cap it stops and free voices still work", async () => {
    saved.sarvam_api_key = "sv-key-not-real-000";
    const text = "வணக்கம் ".repeat(400).trim(); // 3,199 characters → about ₹4.80, reserve ₹5.76
    const r = await takes.generateTake(EDITOR, { script: text, voiceId: SARVAM, language: "ta", settings: {}, projectId: null, confirmed: false });
    expect(r.ok).toBe(true);
    const job = started[0]!;
    expect(job).toMatchObject({ compute: "gpu", keys: ["sarvam_api_key"], spend: { meter: "paid", provider: "sarvam", action: "voice.generate", amountInr: 5.76 } });
    expect((job.input as Record<string, unknown>).pricing).toEqual({ inr_per_char: 0.0015, free_chars: 0 });
    expect((job.input as Record<string, unknown>).char_budget).toBeGreaterThanOrEqual(3830); // ceil(chars × 1.2); spaces between chunks are not spoken
    // ₹5.76 used of ₹10: the same again would cross the cap.
    const again = await takes.generateTake(EDITOR, { script: text, voiceId: SARVAM, language: "ta", settings: {}, projectId: null, confirmed: false });
    expect(again).toMatchObject({ ok: false, reason: "cap_reached" });
    expect((again as { error: string }).error).toContain("limit is reached");
    spentInr = 10;
    const blocked = await takes.generateTake(EDITOR, { script: "வணக்கம்.", voiceId: SARVAM, language: "ta", settings: {}, projectId: null, confirmed: false });
    expect(blocked).toMatchObject({ ok: false, reason: "cap_reached", error: "This month's ₹10 limit is reached. Use a free voice or ask the owner to raise the limit." });
    const free = await takes.generateTake(EDITOR, { script: "Hello.", voiceId: KOKORO, language: "en-US", settings: {}, projectId: null, confirmed: false });
    expect(free.ok).toBe(true);
  });

  it("the cloned voice sends its sample", async () => {
    await takes.generateTake(OWNER, { script: "Hi.", voiceId: CLONE, language: "en-US", settings: {}, projectId: null, confirmed: false });
    expect(started[0]).toMatchObject({ files: { sample: "tools/voice/sample.wav" }, compute: "gpu" });
  });

  it("a voice in the wrong language is refused", async () => {
    const r = await takes.generateTake(EDITOR, { script: "Hi.", voiceId: KOKORO, language: "ta", settings: {}, projectId: null, confirmed: false });
    expect(r).toMatchObject({ ok: false });
  });
});

async function madeTake() {
  await takes.generateTake(EDITOR, { script: SCRIPT, voiceId: KOKORO, language: "en-US", settings: {}, projectId: PROJECT, confirmed: false });
  const take = db.rows("voice_takes")[0]! as { id: string; job_id: string };
  const job = db.rows("jobs")[0]! as Record<string, unknown>;
  return { take, job };
}

const F = `projects/${PROJECT}`;

describe("start again after Stop", () => {
  it("a stopped voiceover starts again as a fresh job that the take follows", async () => {
    const r = await takes.generateTake(EDITOR, { script: SCRIPT, voiceId: KOKORO, language: "en-US", settings: {}, projectId: PROJECT, confirmed: false });
    expect(r.ok).toBe(true);
    const take = db.rows("voice_takes")[0]!;
    const firstJob = take.job_id as string;
    const row = db.rows("jobs").find((j) => j.id === firstJob)!;
    row.status = "running";
    expect(await takes.retryTake(EDITOR, take.id as string)).toMatchObject({ ok: false, error: "Only a voiceover that stopped can be tried again." });
    row.status = "cancelled";
    expect(await takes.takeIdForJob(firstJob)).toBe(take.id);
    const again = await takes.retryTake(EDITOR, take.id as string);
    expect(again.ok).toBe(true);
    const newId = again.ok ? again.jobId : "";
    expect(newId).not.toBe(firstJob);
    expect(db.rows("voice_takes")[0]).toMatchObject({ job_id: newId, status: "making" });
    expect(await takes.takeIdForJob(firstJob)).toBeNull();
  });
});

describe("worker reports", () => {
  it("progress moves one paragraph's pill; completion saves results and the joined take", async () => {
    const { take, job } = await madeTake();
    await handlers.onVoiceProgress(job as never, { chunk: { idx: 0, status: "making", attempt: 1 } });
    expect(db.rows("voice_chunks")[0]!.status).toBe("making");
    await handlers.onVoiceProgress(job as never, { chunk: { idx: 0, status: "exploded" } });
    expect(db.rows("voice_chunks")[0]!.status).toBe("making");

    await handlers.onVoiceComplete(job as never, {
      take_id: take.id,
      chunks: [
        { idx: 0, status: "good", audio_path: `${F}/voice_chunk/a.wav`, duration: 2.1, md5: "x", heard: "The eye den phone was tough.", match_percent: 100, note: null, attempt: 1 },
        { idx: 1, status: "check", audio_path: `${F}/voice_chunk/b.wav`, duration: 1.4, md5: "y", heard: "The razor was thin", match_percent: 60, note: "Only 60% of the words matched what was heard.", attempt: 2 },
      ],
      wav_path: `${F}/voice_wav/t.wav`,
      mp3_path: `${F}/voice_mp3/t.mp3`,
      duration: 3.85,
      peaks: [0.1, 0.5, 2],
    });
    const t = db.rows("voice_takes")[0]!;
    expect(t).toMatchObject({ status: "review", wav_path: `${F}/voice_wav/t.wav`, duration_seconds: 3.85, peaks: [0.1, 0.5, 1] });
    expect(db.rows("projects")[0]!.uses_ai).toBe(true); // Phase 11: a studio-made voice is an AI voice
    expect(db.rows("voice_chunks")[1]).toMatchObject({ status: "check", check_note: "Only 60% of the words matched what was heard.", attempt: 2 });

    // Accept anyway → every paragraph is Good or accepted → ready.
    db.rows("jobs")[0]!.status = "done";
    expect((await takes.acceptChunk(EDITOR, take.id, 1)).ok).toBe(true);
    expect(db.rows("voice_takes")[0]!.status).toBe("ready");
    const view = await takes.getTakeView(EDITOR, take.id);
    expect(view?.chunks.map((c) => [c.status, c.accepted])).toEqual([
      ["good", false],
      ["check", true],
    ]);
    expect(view?.hasFull).toBe(true);
  });

  it("refuses paths outside the job's folder", async () => {
    const { take, job } = await madeTake();
    await handlers.onVoiceComplete(job as never, {
      take_id: take.id,
      chunks: [{ idx: 0, status: "good", audio_path: "projects/other/voice_chunk/a.wav" }],
      wav_path: "tools/x/t.wav",
    });
    expect(db.rows("voice_chunks")[0]!.audio_path).toBeNull();
    expect(db.rows("voice_takes")[0]!.wav_path).toBeNull();
  });

  it("a failed job leaves its unfinished paragraphs Failed, not stuck on Making", async () => {
    const { take } = await madeTake();
    db.rows("jobs")[0]!.status = "failed";
    db.rows("voice_chunks")[0]!.status = "making";
    const view = await takes.getTakeView(EDITOR, take.id);
    expect(view?.chunks.map((c) => c.status)).toEqual(["failed", "failed"]);
    expect(view?.status).toBe("review");
  });
});

describe("change a finished take", () => {
  async function finished() {
    const { take, job } = await madeTake();
    await handlers.onVoiceComplete(job as never, {
      take_id: take.id,
      chunks: [
        { idx: 0, status: "good", audio_path: `${F}/voice_chunk/a.wav`, md5: "a" },
        { idx: 1, status: "good", audio_path: `${F}/voice_chunk/b.wav`, md5: "b" },
      ],
      wav_path: `${F}/voice_wav/t.wav`,
      mp3_path: `${F}/voice_mp3/t.mp3`,
      duration: 3,
    });
    db.rows("jobs")[0]!.status = "done";
    return take;
  }

  it("editing a paragraph marks it Changed and the take back to review", async () => {
    const take = await finished();
    expect((await takes.editChunk(EDITOR, take.id, 1, "The RAZR V3 was very thin.")).ok).toBe(true);
    expect(db.rows("voice_chunks")[1]).toMatchObject({ status: "changed", text: "The RAZR V3 was very thin." });
    expect(db.rows("voice_takes")[0]).toMatchObject({ status: "review", script_text: "The iDEN phone was tough.\n\nThe RAZR V3 was very thin." });
  });

  it("Redo sends only that paragraph plus the other paragraphs' audio to join again", async () => {
    const take = await finished();
    expect((await takes.redoChunk(EDITOR, take.id, 1, false)).ok).toBe(true);
    const job = started[1]!;
    expect(job.type).toBe("voice.redo_chunk");
    expect(job.files).toEqual({ chunk_0: `${F}/voice_chunk/a.wav` });
    expect(job.input).toMatchObject({ take_id: take.id, chunk: { idx: 1, spoken: "The razor was thin." }, others: [{ idx: 0, name: "chunk_0" }], total: 2 });
    expect(db.rows("voice_chunks")[1]!.status).toBe("waiting");
    // While it runs, nothing else can change.
    expect(await takes.acceptChunk(EDITOR, take.id, 0)).toMatchObject({ ok: false, error: "Wait until the voice is finished." });
  });

  it("Use this voiceover marks only this take as chosen, and only when ready", async () => {
    const take = await finished();
    expect((await takes.chooseTake(EDITOR, take.id)).ok).toBe(true);
    expect(db.rows("voice_takes")[0]!.chosen).toBe(true);
    expect(db.rows("project_activity")[0]!.text).toBe("Ed chose a voiceover from Voice Studio.");
    db.rows("voice_takes")[0]!.status = "review";
    expect((await takes.chooseTake(EDITOR, take.id)).ok).toBe(false);
  });

  it("delete removes the take and its audio files", async () => {
    const take = await finished();
    expect((await takes.deleteTake(EDITOR, take.id)).ok).toBe(true);
    expect(db.rows("voice_takes")).toHaveLength(0);
    expect(db.storage.removed.sort()).toEqual([`${F}/voice_chunk/a.wav`, `${F}/voice_chunk/b.wav`, `${F}/voice_mp3/t.mp3`, `${F}/voice_wav/t.wav`]);
  });

  it("standalone takes are private to whoever made them (the owner sees all)", async () => {
    await takes.generateTake(EDITOR, { script: "Hi.", voiceId: KOKORO, language: "en-US", settings: {}, projectId: null, confirmed: false });
    const id = (db.rows("voice_takes")[0] as { id: string }).id;
    expect(await takes.getTakeView({ ...EDITOR, id: "someone-else" }, id)).toBeNull();
    expect(await takes.getTakeView(OWNER, id)).not.toBeNull();
    expect((await takes.listTakes(EDITOR, null)).map((t) => t.firstWords)).toEqual(["Hi."]);
    expect(await takes.listTakes({ ...EDITOR, id: "someone-else" }, null)).toEqual([]);
  });
});

/**
 * Bug 15/12/2026: all paragraphs showed Good but no full take or Download MP3 appeared, and a reload lost it.
 * The job is marked Done a moment before the joined take is saved; the screen stopped checking in between.
 * Owner asked that a finished take stays until it is downloaded.
 */
describe("finished take is shown and kept until downloaded", () => {
  async function doneTake() {
    const { take, job } = await madeTake();
    await handlers.onVoiceComplete(job as never, {
      take_id: take.id,
      chunks: [
        { idx: 0, status: "good", audio_path: `${F}/voice_chunk/a.wav`, md5: "a" },
        { idx: 1, status: "good", audio_path: `${F}/voice_chunk/b.wav`, md5: "b" },
      ],
      wav_path: `${F}/voice_wav/t.wav`,
      mp3_path: `${F}/voice_mp3/t.mp3`,
      duration: 3,
    });
    db.rows("jobs")[0]!.status = "done";
    const future = new Date(Date.now() + 10 * 86400_000).toISOString();
    db.rows("media_files").push(
      { id: "f-mp3", path: `${F}/voice_mp3/t.mp3`, kind: "voice_mp3", project_id: PROJECT, expires_at: future, deleted_at: null, downloaded_at: null },
      { id: "f-wav", path: `${F}/voice_wav/t.wav`, kind: "voice_wav", project_id: PROJECT, expires_at: future, deleted_at: null, downloaded_at: null },
    );
    return take;
  }

  it("a finished take is ready with its full audio", async () => {
    const take = await doneTake();
    const view = await takes.getTakeView(EDITOR, take.id);
    expect(view).toMatchObject({ status: "ready", hasFull: true, downloadedAt: null });
  });

  it("Play does not count as a download; Download MP3 gives a saving link and marks the take downloaded", async () => {
    const take = await doneTake();
    const play = await takes.takeAudioUrl(EDITOR, take.id, "mp3");
    expect(play).toBe(`https://signed/${F}/voice_mp3/t.mp3`);
    expect(db.rows("media_files").every((f) => !f.downloaded_at)).toBe(true);
    expect((await takes.listTakes(EDITOR, PROJECT))[0]!.keptUntilDownloaded).toBe(true);

    const url = await takes.takeAudioUrl(EDITOR, take.id, "mp3", undefined, true);
    expect(url).toMatch(/\?download=voiceover-\d{2}-\d{2}-\d{4}-[0-9a-f]{8}\.mp3$/);
    expect(db.rows("media_files").map((f) => [f.id, Boolean(f.downloaded_at), f.downloaded_by])).toEqual([
      ["f-mp3", true, EDITOR.id],
      ["f-wav", true, EDITOR.id],
    ]);
    expect((await takes.getTakeView(EDITOR, take.id))?.downloadedAt).toBeTruthy();
    expect((await takes.listTakes(EDITOR, PROJECT))[0]!.keptUntilDownloaded).toBe(false);
  });

  it("a deleted file gives no link and is not marked downloaded", async () => {
    const take = await doneTake();
    for (const f of db.rows("media_files")) f.deleted_at = new Date().toISOString();
    expect(await takes.takeAudioUrl(EDITOR, take.id, "mp3", undefined, true)).toBeNull();
    expect(db.rows("media_files").every((f) => !f.downloaded_at)).toBe(true);
  });

  it("a take whose saving step never happened does not stay 'being made' forever", async () => {
    const { take } = await madeTake();
    for (const c of db.rows("voice_chunks")) Object.assign(c, { status: "good", audio_path: `${F}/voice_chunk/${c.idx}.wav` });
    const job = db.rows("jobs")[0]!;
    job.status = "done";
    job.finished_at = new Date().toISOString();
    // Just finished: still saving, nothing changes.
    expect((await takes.getTakeView(EDITOR, take.id))?.status).toBe("making");
    job.finished_at = new Date(Date.now() - takes.SAVE_GRACE_MS - 1000).toISOString();
    expect((await takes.getTakeView(EDITOR, take.id))?.status).toBe("review");
  });

  it("takeStuckAfterDone only after the grace time, only for a Done job and a take still Making", () => {
    const now = Date.parse("2026-12-15T12:00:00Z");
    const old = new Date(now - takes.SAVE_GRACE_MS - 1).toISOString();
    expect(takes.takeStuckAfterDone({ status: "making" }, { status: "done", finished_at: old }, now)).toBe(true);
    expect(takes.takeStuckAfterDone({ status: "making" }, { status: "done", finished_at: new Date(now - 1000).toISOString() }, now)).toBe(false);
    expect(takes.takeStuckAfterDone({ status: "ready" }, { status: "done", finished_at: old }, now)).toBe(false);
    expect(takes.takeStuckAfterDone({ status: "making" }, { status: "running", finished_at: null }, now)).toBe(false);
    expect(takes.takeStuckAfterDone({ status: "making" }, null, now)).toBe(false);
  });

  it("download file name uses the IST date", () => {
    expect(takes.takeFileName({ id: "e8ff1532-4491-40f0-be13-9610c52e7e5f", created_at: "2026-12-15T20:00:00Z" }, "mp3")).toBe("voiceover-16-12-2026-e8ff1532.mp3");
  });
});
