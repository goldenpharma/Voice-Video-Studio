import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { applyFix, canFinish, factSummary, parseFactList, spokenIn, whatChanged } from "@/lib/facts-core";

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));
const setStep = vi.fn(async () => ({}));
vi.mock("@/lib/steps", () => ({ addActivity: async () => undefined, setStep: (...a: unknown[]) => setStep(...(a as [])), getSteps: async () => [] }));
const reopenVoiceSteps = vi.fn(async () => true);
const onScriptChanged = vi.fn(async () => ({ aligning: true }));
let accepted: { id: string; accepted_at: string | null } | null = null;
let alignment: { voiceover_id: string; sentences: { text: string; matched: boolean }[] } | null = null;
vi.mock("@/lib/voiceovers", () => ({
  getCurrentVoiceover: async () => accepted,
  getAlignment: async () => alignment,
  onScriptChanged: (...a: unknown[]) => onScriptChanged(...(a as [])),
  reopenVoiceSteps: (...a: unknown[]) => reopenVoiceSteps(...(a as [])),
}));
const startClaudeJob = vi.fn();
vi.mock("@/lib/research", () => ({
  applyResearchJob: async () => true,
  claudeConnected: async () => true,
  onProjectScriptSaved: async () => undefined,
  startClaudeJob: (...a: unknown[]) => startClaudeJob(...a),
}));
vi.mock("@/lib/claude-money", () => ({ claudeMeter: async () => ({ level: "ok", line: null, prices: { model: "m", inPerMtok: 3, outPerMtok: 15, searchPer1000: 10, usdInrRate: 95 } }) }));
vi.mock("@/lib/channels", () => ({ getChannelById: async () => ({ id: "c1", name: "Handset Graveyard", words_per_minute: 179, title_must_include: [], brand_terms: [] }) }));

const facts = await import("@/lib/facts");

const P = "9e000000-0000-4000-8000-000000000001";
const F1 = "f1000000-0000-4000-8000-000000000001";
const F2 = "f2000000-0000-4000-8000-000000000002";
const me = { id: "m1", display_name: "Faizan", email: "f@example.com", role: "editor" } as never;
const SCRIPT = "The Storm came out in 2008. It sold one million units in a month. Then it vanished.";

function fact(id: string, idx: number, over: Record<string, unknown> = {}) {
  return { id, project_id: P, idx, claim: "c", script_line: "", status: "unchecked", finding: "", source_urls: [], suggested_line: "", applied: false, old_line: null, keep_reason: null, rerecord_needed: false, checked_by_human: null, human_note: null, checked_at: null, ...over };
}

describe("fact check rules (pure)", () => {
  it("writes the summary line", () => {
    const s = (status: string) => ({ status }) as never;
    expect(factSummary([...Array(9).fill(s("right")), s("wrong"), s("wrong"), s("unclear")])).toBe("12 facts to check · 9 right · 2 wrong · 1 unclear");
    expect(factSummary([s("unchecked")])).toBe("1 fact to check · 0 right · 0 wrong · 0 unclear · 1 not checked");
  });

  it("allows Mark fact check done only with nothing unchecked and every wrong fact applied or kept with a reason", () => {
    expect(canFinish([])).toMatchObject({ ok: false });
    expect(canFinish([{ status: "unchecked", applied: false, keep_reason: null }])).toEqual({ ok: false, reason: "1 fact is not checked yet." });
    expect(canFinish([{ status: "wrong", applied: false, keep_reason: " " }])).toEqual({ ok: false, reason: '1 wrong fact needs "Apply to script" or "Keeping as is" with a reason.' });
    expect(canFinish([{ status: "wrong", applied: true, keep_reason: null }, { status: "unclear", applied: false, keep_reason: null }])).toEqual({ ok: true });
    expect(canFinish([{ status: "wrong", applied: false, keep_reason: "The source is the company's own press release." }])).toEqual({ ok: true });
  });

  it("reads a pasted list, applies a fix and finds a spoken line", () => {
    expect(parseFactList("1. First fact here\n- Second fact\n\n• Third one\nx")).toEqual(["First fact here", "Second fact", "Third one"]);
    expect(applyFix(SCRIPT, "It sold one million units in a month.", "It sold 500,000 units in its first month.")).toBe("The Storm came out in 2008. It sold 500,000 units in its first month. Then it vanished.");
    expect(applyFix(SCRIPT, "Not in the script.", "x")).toBeNull();
    const sentences = [{ text: "It sold one million units in a month.", matched: true }, { text: "Then it vanished.", matched: false }];
    expect(spokenIn(sentences, "It sold one million units in a month.")).toBe(true);
    expect(spokenIn(sentences, "Then it vanished.")).toBe(false);
    expect(whatChanged([{ applied: true, old_line: "old", script_line: "new", claim: "c" }])).toEqual([{ old: "old", new: "new" }]);
  });
});

describe("fact check (server)", () => {
  beforeEach(() => {
    db = new FakeDb();
    db.rows("projects").push({ id: P, title: "Storm", channel_id: "c1", archived_at: null, script_text: SCRIPT, script_version: 3, start_mode: "script" });
    setStep.mockClear();
    reopenVoiceSteps.mockClear();
    onScriptChanged.mockClear();
    startClaudeJob.mockReset();
    accepted = null;
    alignment = null;
  });

  it("saves check results and asks for a re-record when the accepted voiceover already says the wrong line", async () => {
    db.rows("fact_items").push(fact(F1, 1, { claim: "Sold one million in a month", script_line: "It sold one million units in a month." }), fact(F2, 2, { claim: "Came out in 2008", script_line: "The Storm came out in 2008." }));
    accepted = { id: "vo1", accepted_at: "2026-12-09T00:00:00Z" };
    alignment = { voiceover_id: "vo1", sentences: [{ text: "The Storm came out in 2008.", matched: true }, { text: "It sold one million units in a month.", matched: true }] };
    const jobId = "a0000000-0000-4000-8000-000000000001";
    db.rows("research_runs").push({
      id: "r1",
      job_id: jobId,
      project_id: P,
      kind: "fact_check",
      status: "done",
      output: {
        results: [
          { id: F1, status: "wrong", finding: "RIM said 500,000 in the first month.", sources: ["https://example.com/a"], suggested_line: "It sold 500,000 units in its first month." },
          { id: F2, status: "right", finding: "Released November 2008.", sources: ["https://example.com/b"], suggested_line: "" },
        ],
      },
    });
    expect(await facts.applyFactJob(jobId)).toBe(true);
    const [f1, f2] = db.rows("fact_items");
    expect(f1).toMatchObject({ status: "wrong", rerecord_needed: true, suggested_line: "It sold 500,000 units in its first month.", source_urls: ["https://example.com/a"] });
    expect(f2).toMatchObject({ status: "right", rerecord_needed: false, suggested_line: "" });
  });

  it("Apply to script bumps the script version and re-opens steps 2–3 when a voiceover exists", async () => {
    db.rows("fact_items").push(fact(F1, 1, { status: "wrong", script_line: "It sold one million units in a month.", suggested_line: "It sold 500,000 units in its first month." }));
    db.rows("voiceovers").push({ id: "vo1", project_id: P, is_current: true });
    const r = await facts.applyFactToScript(me, P, F1);
    expect(r).toMatchObject({ ok: true, data: { reopened: true } });
    expect(db.rows("projects")[0]).toMatchObject({ script_version: 4, script_text: "The Storm came out in 2008. It sold 500,000 units in its first month. Then it vanished." });
    expect(db.rows("fact_items")[0]).toMatchObject({ applied: true, old_line: "It sold one million units in a month.", script_line: "It sold 500,000 units in its first month." });
    expect(reopenVoiceSteps).toHaveBeenCalled();
    expect(onScriptChanged).toHaveBeenCalled();
    expect((await facts.applyFactToScript(me, P, F1)).ok).toBe(false);
  });

  it("does not touch the voice steps when there is no voiceover", async () => {
    db.rows("fact_items").push(fact(F1, 1, { status: "wrong", script_line: "Then it vanished.", suggested_line: "Then it was gone by 2010." }));
    expect(await facts.applyFactToScript(me, P, F1)).toMatchObject({ ok: true, data: { reopened: false } });
    expect(reopenVoiceSteps).not.toHaveBeenCalled();
  });

  it("ticks step 1 only when the finish rules pass", async () => {
    db.rows("fact_items").push(fact(F1, 1, { status: "wrong", script_line: "x", suggested_line: "y" }), fact(F2, 2, { status: "right" }));
    expect(await facts.finishFactCheck(me, P)).toEqual({ ok: false, error: '1 wrong fact needs "Apply to script" or "Keeping as is" with a reason.' });
    expect(setStep).not.toHaveBeenCalled();
    expect((await facts.keepFact(me, P, F1, "no")).ok).toBe(false);
    expect((await facts.keepFact(me, P, F1, "The figure is from the company's own report.")).ok).toBe(true);
    expect(await facts.finishFactCheck(me, P)).toMatchObject({ ok: true });
    expect(setStep).toHaveBeenCalledWith(P, 1, "done", "2 facts to check · 1 right · 1 wrong · 0 unclear", expect.anything());
  });

  it("lets a member mark a fact right with a note, and adds pasted facts without repeats", async () => {
    db.rows("fact_items").push(fact(F1, 1, { claim: "Came out in 2008", status: "unclear" }));
    expect((await facts.markRight(me, P, F1, "")).ok).toBe(false);
    expect((await facts.markRight(me, P, F1, "Checked the launch press release.")).ok).toBe(true);
    expect(db.rows("fact_items")[0]).toMatchObject({ status: "right", checked_by_human: "m1", human_note: "Checked the launch press release." });
    const r = await facts.pasteFacts(me, P, "came out in 2008\n2. It cost $199 on contract");
    expect(r).toMatchObject({ ok: true, data: { added: 1 } });
    expect(db.rows("fact_items")[1]).toMatchObject({ idx: 2, claim: "It cost $199 on contract", status: "unchecked" });
  });

  it("checks unchecked facts on the Claude meter with 3 searches each", async () => {
    db.rows("fact_items").push(fact(F1, 1, { claim: "A" }), fact(F2, 2, { claim: "B", status: "right" }));
    startClaudeJob.mockResolvedValue({ ok: true, data: { jobId: "j1" }, message: "About ₹1 from your Claude credit — 3 web searches" });
    const r = await facts.startCheckFacts(me, P);
    expect(r.ok).toBe(true);
    expect(startClaudeJob.mock.calls[0]![1]).toMatchObject({ type: "llm.fact_check", projectId: P, searches: 3, maxTokens: 3000, input: { facts: [{ id: F1, claim: "A" }] } });
  });
});
