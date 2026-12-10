import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fake-db";
import { freshSteps } from "@/lib/steps-core";

let db: FakeDb;
vi.mock("@/lib/supabase/service", () => ({ studioDb: () => db }));

const { timingsView, setChapterStart, renameChapter, removeChapter, nudgeSentence, saveTranscript, markStep3Done, transcriptView, titleFrom, pauseBefore } = await import("@/lib/timings");

const P = "11111111-1111-4111-8111-111111111111";
const VO = "22222222-2222-4222-8222-222222222222";
const me = { id: "m1", display_name: "Faizan", email: "f@example.com", role: "editor" } as never;

function sentence(i: number, t0: number, t1: number, text: string) {
  return { i, para: 0, chapter_no: null, text, t0, t1, matched: true };
}

beforeEach(() => {
  db = new FakeDb();
  db.rows("projects").push({ id: P, channel_id: "c1", title: "Dead phones", script_text: "x", script_version: 2, archived_at: null, status: "draft", current_step: 1, planned_publish_at: null });
  for (const s of freshSteps()) db.rows("project_steps").push({ project_id: P, ...s });
  db.rows("voiceovers").push({ id: VO, project_id: P, is_current: true, accepted_at: "2026-12-09T00:00:00Z", job_id: null, created_at: "2026-12-09T00:00:00Z" });
  db.rows("alignments").push({
    id: "a1",
    project_id: P,
    voiceover_id: VO,
    script_version: 2,
    sentences: [sentence(0, 0, 20, "Intro line."), sentence(1, 20, 45, "The phone launched in two thousand three."), sentence(2, 45, 70, "Then it failed."), sentence(3, 70, 100, "The end.")],
    match_percent: 91,
    unmatched_runs: [],
    overrides: {},
    pauses: [
      [19, 19.9],
      [40, 40.6],
      [44.5, 45.12],
      [52, 53],
    ],
    duration_seconds: 100,
    srt: "",
    created_at: "2026-12-09T00:00:00Z",
  });
  db.rows("chapters").push({ id: "33333333-3333-4333-8333-333333333333", project_id: P, no: 1, title: "Intro", sentence_index: 0, t0: 0, source: "heading" });
});

describe("timings", () => {
  it("shows every sentence with its pause and the chapter check", async () => {
    const v = await timingsView(P);
    expect(v?.sentences).toHaveLength(4);
    expect(v?.sentences[2]!.pauseBefore).toBe(0.62);
    expect(v?.check.ok).toBe(false);
    expect(v?.check.fix).toBe("Add 2 more chapter starts.");
    expect(v?.stale).toBe(false);
    expect(v?.match.line).toContain("91%");
  });

  it("makes chapter starts, renames and removes them, numbering in time order", async () => {
    expect((await setChapterStart(me, P, 2)).ok).toBe(true);
    expect((await setChapterStart(me, P, 1, "Launch")).ok).toBe(true);
    expect(await setChapterStart(me, P, 1)).toEqual({ ok: false, error: "This sentence already starts a chapter." });
    const rows = db.rows("chapters").sort((a, b) => Number(a.no) - Number(b.no));
    expect(rows.map((r) => [r.no, r.title, r.t0])).toEqual([
      [1, "Intro", 0],
      [2, "Launch", 20],
      [3, "Then it failed", 45],
    ]);
    expect((await timingsView(P))?.check.ok).toBe(true);
    const third = rows[2]!.id as string;
    expect((await renameChapter(me, P, third, "  The fall ")).ok).toBe(true);
    expect(db.rows("chapters").find((r) => r.id === third)?.title).toBe("The fall");
    expect((await renameChapter(me, P, third, "")).ok).toBe(false);
    expect((await removeChapter(me, P, third)).ok).toBe(true);
    expect(db.rows("chapters")).toHaveLength(2);
  });

  it("nudges a start to the next pause and moves its chapter with it", async () => {
    await setChapterStart(me, P, 2, "Fall");
    const r = await nudgeSentence(me, P, 2, 1);
    expect(r.ok).toBe(true);
    expect(db.rows("alignments")[0]!.overrides).toEqual({ "2": 52.88 });
    expect(db.rows("chapters").find((c) => c.title === "Fall")?.t0).toBe(52.88);
    const back = await nudgeSentence(me, P, 2, 1);
    expect(back).toEqual({ ok: false, error: "No later pause to move to." });
  });

  it("asks for the voiceover check first when the timings are for another voiceover", async () => {
    db.rows("voiceovers")[0]!.is_current = false;
    expect(await timingsView(P)).toBeNull();
    expect(await setChapterStart(me, P, 1)).toEqual({ ok: false, error: "Check the voiceover first." });
  });

  it("makes short default titles and measures pauses", () => {
    expect(titleFrom("The phone that nobody wanted to buy at all.")).toBe("The phone that nobody wanted to…");
    expect(pauseBefore(45, [[44.5, 45.12]])).toBe(0.62);
    expect(pauseBefore(30, [[44.5, 45.12]])).toBe(0);
  });
});

describe("transcript (step 3)", () => {
  beforeEach(() => {
    db.rows("subtitle_texts").push({ project_id: P, clean_text: "Visit www.example.com TODO.", issues: [{ kind: "fixed", text: "UK spelling fixed: colour → color" }, { kind: "check", text: "A web address…" }, { kind: "check", text: "A placeholder…" }], edited_by: null, updated_at: "2026-12-09T00:00:00Z" });
  });

  it("re-checks an edit and ticks step 3 when nothing is left", async () => {
    const r1 = await saveTranscript(me, P, "Visit  www.example.com now.");
    expect(r1).toMatchObject({ ok: true, left: 1 });
    expect(db.rows("project_steps").find((s) => s.step_no === 3)?.state).not.toBe("done");
    const r2 = await saveTranscript(me, P, "Visit the example site now.");
    expect(r2).toMatchObject({ ok: true, left: 0 });
    const row = db.rows("subtitle_texts")[0]!;
    expect(row.clean_text).toBe("Visit the example site now.");
    expect((row.issues as { kind: string }[]).map((i) => i.kind)).toEqual(["fixed"]);
    expect(db.rows("project_steps").find((s) => s.step_no === 3)?.state).toBe("done");
    expect((await transcriptView(P))?.stepDone).toBe(true);
  });

  it("does not tick step 3 on its own before the voiceover is accepted, but the button does", async () => {
    db.rows("voiceovers")[0]!.accepted_at = null;
    await saveTranscript(me, P, "Clean words.");
    expect(db.rows("project_steps").find((s) => s.step_no === 3)?.state).not.toBe("done");
    expect((await markStep3Done(me, P)).ok).toBe(true);
    expect(db.rows("project_steps").find((s) => s.step_no === 3)?.state).toBe("done");
  });

  it("refuses an empty transcript", async () => {
    expect(await saveTranscript(me, P, "   ")).toEqual({ ok: false, error: "The transcript cannot be empty." });
  });
});
