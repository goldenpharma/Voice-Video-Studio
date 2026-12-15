import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";

// Phase A2 wiring against the in-memory database: the script is saved the way a pasted script is, Claude's facts are
// kept, step 1 is skipped with the reason, and the voice picked by default is a free one.

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
const startJob = vi.fn();
vi.mock("@/lib/jobs", () => ({ startJob: (...a: unknown[]) => startJob(...a), loadJob: async () => null, NOT_CONNECTED_MESSAGE: "Not connected yet — add your key in Settings" }));
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ usd_inr_rate: 95, working_files_keep_hours: 24 })) }));
vi.mock("@/lib/channels", () => ({
  getChannelById: async () => ({ id: "c1", name: "Handset Graveyard", language: "en-US", min_length_seconds: 480, words_per_minute: 179, brand_terms: [], default_voice_id: null }),
}));
vi.mock("@/lib/research", () => ({ claudeConnected: async () => true, onProjectScriptSaved: vi.fn() }));
vi.mock("@/lib/claude-money", () => ({
  quoteClaude: vi.fn(async (action: string) => ({
    ok: true,
    usd: 0.1,
    inr: 9.5,
    line: "About ₹9.50 from your Claude credit",
    spend: { meter: "claude", provider: "anthropic", action, amountInr: 9.5, amountUsd: 0.1 },
    prices: { model: "claude-sonnet", inPerMtok: 3, outPerMtok: 15, searchPer1000: 10, usdInrRate: 95 },
  })),
}));

const { scriptDeps, voiceDeps } = await import("@/lib/auto/stages/wiring");

const P = "11111111-1111-4111-8111-111111111111";
const owner = { id: "o1", name: "Sidfiy" };
const ctx = { runId: "r", projectId: P, prompt: "Every failed LG phone", options: { channel_id: "c1", target_minutes: 9, voice_id: null, look: "doodle", music_on: false }, attempt: 1, jobId: null, detail: {}, lastFailure: null, actor: owner };

beforeEach(() => {
  db = new FakeDb();
  startJob.mockReset();
  startJob.mockResolvedValue({ ok: true, jobId: "j1", sent: true });
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Every failed LG phone", script_text: "", script_version: 1, start_mode: "script", archived_at: null, status: "draft", current_step: 1, planned_publish_at: null });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s });
});

describe("script wiring", () => {
  it("starts llm.auto_script with the Claude money reserved first (per-video cap applies)", async () => {
    const r = await scriptDeps.startScriptJob(ctx, { topic: "Every failed LG phone", title: "T", targetMinutes: 9, targetWords: 1611, hint: "The script was 900 words; it needs about 1,611" });
    expect(r).toEqual({ ok: true, jobId: "j1" });
    const call = startJob.mock.calls[0]![0] as Record<string, unknown>;
    expect(call).toMatchObject({ type: "llm.auto_script", projectId: P, keys: ["anthropic_api_key"], spend: { meter: "claude", action: "llm.auto_script" } });
    expect(call.input).toMatchObject({ topic: "Every failed LG phone", target_minutes: 9, hint: "The script was 900 words; it needs about 1,611", channel: { name: "Handset Graveyard", words_per_minute: 179 } });
  });

  it("saves the script as the video's script (new version, activity line)", async () => {
    await scriptDeps.saveScript(P, "# One\n\nHello there.", owner, 2);
    expect(db.rows("projects")[0]).toMatchObject({ script_text: "# One\n\nHello there.", script_version: 2 });
    expect(db.rows("project_activity").map((a) => a.text)).toContain("Claude wrote the script for the automatic video (2 words).");
  });

  it("keeps Claude's facts unchecked (once) and skips step 1 with the reason", async () => {
    await scriptDeps.saveFacts(P, [{ claim: "LG left phones in 2021", line: "In 2021 LG left." }], owner);
    await scriptDeps.saveFacts(P, [{ claim: "LG left phones in 2021", line: "In 2021 LG left." }], owner);
    expect(db.rows("fact_items")).toHaveLength(1);
    expect(db.rows("fact_items")[0]).toMatchObject({ idx: 1, status: "unchecked", claim: "LG left phones in 2021" });
    await scriptDeps.skipFactCheck(P, owner, "Automatic video: fact check not run");
    expect(db.rows("project_steps").find((s) => s.step_no === 1)).toMatchObject({ state: "skipped", skip_reason: "Automatic video: fact check not run" });
  });

  it("the content check blocks a script that breaks the content rules", async () => {
    const r = await scriptDeps.contentCheck(P, owner, "# One\n\nThey opened a casino and served beer to everyone.");
    expect(r.ok).toBe(false);
    expect(await scriptDeps.contentCheck(P, owner, "# One\n\nThe phone sold well.")).toEqual({ ok: true });
  });
});

describe("voice wiring", () => {
  beforeEach(() => {
    db.rows("voices").push(
      { id: "aaaaaaaa-0000-4000-8000-000000000001", name: "Adam", provider: "elevenlabs", language: "en-US", enabled: true, sample_path: null },
      { id: "aaaaaaaa-0000-4000-8000-000000000002", name: "Bella", provider: "kokoro", language: "en-US", enabled: true, sample_path: null },
      { id: "aaaaaaaa-0000-4000-8000-000000000003", name: "Anbu", provider: "sarvam", language: "ta", enabled: true, sample_path: null },
    );
  });

  it("with no voice picked, uses a free Kokoro voice (never a paid one)", async () => {
    expect(await voiceDeps.pickVoice(ctx, "en-US", null)).toEqual({ id: "aaaaaaaa-0000-4000-8000-000000000002", name: "Bella" });
    expect(await voiceDeps.pickVoice(ctx, "ta", null)).toBeNull();
  });
});
