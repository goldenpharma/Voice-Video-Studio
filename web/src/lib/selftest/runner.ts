import "server-only";
import { randomUUID } from "node:crypto";
import { studioDb } from "@/lib/supabase/service";
import { getSettings } from "@/lib/settings";
import { listChannels } from "@/lib/channels";
import { writeAudit } from "@/lib/audit";
import { createProject } from "@/lib/projects";
import { getSteps, addActivity } from "@/lib/steps";
import { addFacts, finishFactCheck, listFacts, markRight, startCheckFacts, applyFactJob } from "@/lib/facts";
import { chooseTake, generateTake, loadTake, refreshTakeStatus } from "@/lib/voice-takes";
import { acceptVoiceover, addVoiceover, getAlignment, getCurrentVoiceover } from "@/lib/voiceovers";
import { markStep3Done } from "@/lib/timings";
import { approveScenePlan, getPlan, listScenes, saveTestPlan, sendScenePlan, startScenePlan, applyScenePlanJob } from "@/lib/scenes";
import { addUpload, attachAsset, getAsset, startAutoPick } from "@/lib/assets";
import { attachRecording, addSection, saveSide } from "@/lib/recordings";
import { aiReadiness, paintAllMissing } from "@/lib/ai";
import { approveSample, checkView, markQcDone, setTick, startFull, startSample } from "@/lib/render";
import { addThumbnail, packChapters, saveTitles, savePack, setTicks, updateThumbnail } from "@/lib/upload-pack";
import { approveTestHandoff, readUpload } from "@/lib/uploads";
import { loadJob } from "@/lib/jobs";
import { isActive } from "@/lib/jobs-core";
import { effectiveSentences } from "@/lib/timings-core";
import { MANUAL_TICKS } from "@/lib/render-core";
import { chapterRuleLine } from "@/lib/upload/description";
import { formatDuration } from "@/lib/format";
import { getWorkerConfig } from "@/lib/worker-config";
import { inPretend } from "@/lib/selftest/pretend";
import { FIXTURE_FILES, FIXTURES, cannedPlan, readFixtureFile, scriptText, spokenText, type ParagraphSlot, type ScriptSize, type SelftestLook } from "@/lib/selftest/fixtures";
import { freshRows, ROW_NAMES, summaryOf, type RowState, type RunRow, type SelftestStatus, type StepRow } from "@/lib/selftest/core";
import type { Member } from "@/lib/members";

/**
 * The Self-test runner (Phase 17). A test video goes through all 13 steps with the real app code. It is a small state
 * machine kept in `selftest_runs.cursor`: each call to `advanceSelfTest` does what can be done now and returns —
 * the Self-test page calls it every few seconds while a test runs (and the builder suite calls it in a loop), so no
 * long work ever runs on Vercel. Waiting is only ever for the worker's jobs.
 */

type Stage =
  | "facts"
  | "facts_wait"
  | "voice"
  | "voice_wait"
  | "intake_wait"
  | "plan"
  | "plan_wait"
  | "media"
  | "media_wait"
  | "stop1"
  | "sample"
  | "sample_wait"
  | "stop2"
  | "full"
  | "full_wait"
  | "qc"
  | "pack"
  | "pack_wait"
  | "stop3"
  | "zip_wait"
  | "done";

export type Cursor = {
  stage: Stage;
  size: ScriptSize;
  autoApprove: boolean;
  stageAt: string;
  jobId?: string | null;
  takeId?: string | null;
  sampleAt?: string | null;
  fullAt?: string | null;
  recordings?: Record<string, string>;
};

const RUN_COLUMNS = "id, look, mode, project_id, steps, cursor, status, cost_inr, claude_cost_usd, started_by, started_at, finished_at";
/** A wait longer than this fails the step (the worker is stuck or gone). */
const STAGE_LIMIT_MS = 45 * 60_000;

type Fail = { ok: false; error: string };
type Ok<T = undefined> = { ok: true; data: T; message?: string };

function actorName(me: Member): string {
  return me.display_name || me.email;
}

async function loadRun(id: string): Promise<RunRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await studioDb().from("selftest_runs").select(RUN_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the self-test");
  return (data as RunRow | null) ?? null;
}

export async function listRuns(limit = 20): Promise<RunRow[]> {
  const { data, error } = await studioDb().from("selftest_runs").select(RUN_COLUMNS).order("started_at", { ascending: false }).limit(limit);
  if (error) throw new Error("Could not read the self-tests");
  return (data ?? []) as RunRow[];
}

async function saveRun(run: RunRow): Promise<void> {
  const { error } = await studioDb()
    .from("selftest_runs")
    .update({ steps: run.steps, cursor: run.cursor, status: run.status, cost_inr: run.cost_inr, claude_cost_usd: run.claude_cost_usd, finished_at: run.finished_at })
    .eq("id", run.id);
  if (error) throw new Error("Could not save the self-test");
}

// ---------------------------------------------------------------- start

/** "Run test" (owner only). Makes the TEST video and the run; the page then keeps calling `advanceSelfTest`. */
export async function startSelfTest(me: Member, lookIn: string, opts: { size?: ScriptSize } = {}): Promise<Ok<{ runId: string; projectId: string }> | Fail> {
  if (me.role !== "owner") return { ok: false, error: "Only the owner can run the self-test." };
  const look = lookIn as SelftestLook;
  const f = FIXTURES[look];
  if (!f) return { ok: false, error: "Pick one of the four looks." };
  const settings = await getSettings();
  const pretend = settings.selftest_pretend !== false;
  if (!(await getWorkerConfig())) return { ok: false, error: "Not connected yet — add the worker address and secret in Settings." };
  const db = studioDb();
  const { data: busy } = await db.from("selftest_runs").select("id").eq("look", look).eq("status", "running");
  if ((busy ?? []).length) return { ok: false, error: "This test is already running." };
  const channel = (await listChannels()).find((c) => c.name === f.channel);
  if (!channel) return { ok: false, error: `The channel ${f.channel} is not set up.` };
  const size = opts.size ?? "full";
  const projectId = await createProject(
    { channelId: channel.id, title: `TEST — ${f.title}`, startMode: "script", look, scriptText: scriptText(f, size), factsAlreadyFixed: "", plannedPublishAt: null },
    { id: me.id, name: actorName(me) },
  );
  await db.from("projects").update({ is_test: true }).eq("id", projectId);
  const cursor: Cursor = { stage: "facts", size, autoApprove: settings.selftest_auto_approve !== false, stageAt: new Date().toISOString() };
  const { data, error } = await db
    .from("selftest_runs")
    .insert({ look, mode: pretend ? "pretend" : "real", project_id: projectId, steps: freshRows(), cursor, status: "running", cost_inr: 0, claude_cost_usd: 0, started_by: me.id })
    .select("id")
    .single();
  if (error || !data) {
    await db.from("projects").update({ archived_at: new Date().toISOString() }).eq("id", projectId);
    return { ok: false, error: "This test is already running." };
  }
  await writeAudit(me.id, "selftest.started", { look, mode: pretend ? "pretend" : "real", project_id: projectId }).catch(() => null);
  await addActivity(projectId, me.id, `${actorName(me)} started the ${f.label} self-test (${pretend ? "pretend services" : "real services"}).`);
  return { ok: true, data: { runId: (data as { id: string }).id, projectId } };
}

// ---------------------------------------------------------------- advance

/** Moves the run on as far as it can go now. Safe to call again at any time. */
export async function advanceSelfTest(me: Member, runId: string): Promise<RunRow | null> {
  if (me.role !== "owner") return null;
  const run = await loadRun(runId);
  if (!run || run.status !== "running" || !run.project_id) return run;
  const work = async () => {
    for (let k = 0; k < 12; k++) {
      const before = run.cursor.stage;
      try {
        await step(me, run);
      } catch (e) {
        failRow(run, rowOfStage(run.cursor.stage), "Something went wrong in this step.", e instanceof Error && /^[A-Z][^{}]{0,120}$/.test(e.message) ? e.message : "Open the test video and look at this step.");
      }
      if (run.status !== "running" || run.cursor.stage === before) break;
    }
    if (run.status === "running" && Date.now() - Date.parse(run.cursor.stageAt) > STAGE_LIMIT_MS) {
      failRow(run, rowOfStage(run.cursor.stage), "This step took too long.", "Check that the worker is running, then run the test again.");
    }
    await settleCosts(run);
    await saveRun(run);
    return run;
  };
  return run.mode === "pretend" ? inPretend({ projectId: run.project_id, heardText: spokenText(FIXTURES[run.look], (run.cursor.size ?? "full") as ScriptSize) }, work) : work();
}

function rowOfStage(stage: Stage): number {
  const map: Record<Stage, number> = {
    facts: 1,
    facts_wait: 1,
    voice: 2,
    voice_wait: 2,
    intake_wait: 2,
    plan: 4,
    plan_wait: 4,
    media: 4,
    media_wait: 4,
    stop1: 4,
    sample: 5,
    sample_wait: 5,
    stop2: 5,
    full: 6,
    full_wait: 6,
    qc: 7,
    pack: 8,
    pack_wait: 8,
    stop3: 11,
    zip_wait: 11,
    done: 13,
  };
  return map[stage];
}

function setRow(run: RunRow, no: number, state: RowState, line: string, fix?: string): void {
  run.steps = run.steps.map((r) => (r.no === no ? { ...r, state, line: line.slice(0, 300), ...(fix ? { fix: fix.slice(0, 300) } : { fix: undefined }) } : r));
}

function failRow(run: RunRow, no: number, line: string, fix: string): void {
  setRow(run, no, "failed", line, fix);
  run.status = "failed";
  run.finished_at = new Date().toISOString();
}

function go(run: RunRow, stage: Stage, extra: Partial<Cursor> = {}): void {
  run.cursor = { ...run.cursor, ...extra, stage, stageAt: new Date().toISOString() };
}

function seconds(fromIso: string | null | undefined): string {
  if (!fromIso) return "";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(fromIso)) / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}

/** A job the step waits on: "done", "failed" (with its message) or "running". */
async function jobState(id: string | null | undefined): Promise<{ state: "done" | "failed" | "running"; message: string }> {
  if (!id) return { state: "running", message: "" };
  const j = await loadJob(id);
  if (!j) return { state: "failed", message: "The job is gone." };
  if (j.status === "done") return { state: "done", message: "" };
  if (isActive(j.status)) return { state: "running", message: j.message ?? "" };
  return { state: "failed", message: j.message || "The job stopped." };
}

async function putFile(path: string, name: string, contentType: string): Promise<number> {
  const bytes = await readFixtureFile(name);
  const { error } = await studioDb().bucket().upload(path, bytes, { contentType, upsert: true });
  if (error) throw new Error("Could not store the test file");
  return bytes.length;
}

async function step(me: Member, run: RunRow): Promise<void> {
  const pid = run.project_id!;
  const f = FIXTURES[run.look];
  const c = run.cursor;
  const pretend = run.mode === "pretend";
  switch (c.stage) {
    case "facts": {
      setRow(run, 1, "running", "Listing two facts and checking them");
      const added = await addFacts(me, pid, f.facts.map((x) => ({ claim: x.claim, line: x.line })));
      if (!added.ok) return failRow(run, 1, added.error, "Open the test video's Script tab.");
      const r = await startCheckFacts(me, pid);
      if (!r.ok) return failRow(run, 1, r.error, "Check the Claude key in Settings, or switch pretend services on.");
      return go(run, "facts_wait", { jobId: r.data.jobId });
    }
    case "facts_wait": {
      const j = await jobState(c.jobId);
      if (j.state === "running") return;
      if (j.state === "failed") return failRow(run, 1, `Fact check failed: ${j.message}`, "Open the test video's Script tab.");
      await applyFactJob(c.jobId!).catch(() => false);
      for (const item of await listFacts(pid)) {
        if (item.status !== "right") await markRight(me, pid, item.id, "Self-test: the built-in test script is right.");
      }
      const done = await finishFactCheck(me, pid);
      if (!done.ok) return failRow(run, 1, done.error, "Open the test video's Script tab.");
      setRow(run, 1, "done", `${f.facts.length} facts checked`);
      return go(run, "voice", { jobId: null });
    }
    case "voice": {
      setRow(run, 2, "running", "Making the voiceover");
      const { data } = await studioDb().from("voices").select("id, provider, language, enabled").eq("language", "en-US").eq("enabled", true);
      const voices = (data ?? []) as { id: string; provider: string }[];
      const voice = voices.find((v) => v.provider === "kokoro") ?? (pretend ? voices[0] : undefined);
      if (!voice) return failRow(run, 2, "No free English voice is switched on.", "Switch a Kokoro voice on in Voices.");
      const r = await generateTake(me, { script: spokenText(f, c.size), voiceId: voice.id, language: "en-US", settings: { pause: 0.6 }, projectId: pid, confirmed: true });
      if (!r.ok) return failRow(run, 2, r.error, "Open Voice Studio and try the take by hand.");
      return go(run, "voice_wait", { takeId: r.takeId });
    }
    case "voice_wait": {
      const status = await refreshTakeStatus(c.takeId!);
      if (status === "failed") return failRow(run, 2, "The voiceover could not be made.", "Open Voice Studio and look at the take.");
      if (status !== "ready") return;
      const chosen = await chooseTake(me, c.takeId!);
      if (!chosen.ok) return failRow(run, 2, chosen.error, "Open Voice Studio and look at the take.");
      const take = await loadTake(c.takeId!);
      if (!take?.wav_path) return failRow(run, 2, "The voiceover file is missing.", "Run the test again.");
      const added = await addVoiceover({ id: me.id, name: actorName(me) }, pid, { source: "take", takeId: take.id, path: take.wav_path, name: "Self-test voiceover" });
      if (!added.ok) return failRow(run, 2, added.error, "Open the test video's Voice tab.");
      setRow(run, 2, "running", "Checking the voiceover");
      return go(run, "intake_wait");
    }
    case "intake_wait": {
      const vo = await getCurrentVoiceover(pid);
      if (!vo) return failRow(run, 2, "The voiceover is missing.", "Run the test again.");
      if (vo.job_id) {
        const j = await jobState(vo.job_id);
        if (j.state === "failed") return failRow(run, 2, `Voiceover check failed: ${j.message}`, "Open the test video's Voice tab.");
      }
      const align = await getAlignment(pid);
      if (!align || align.voiceover_id !== vo.id || vo.intake_status === "checking") return;
      const ok = await acceptVoiceover(me, vo.id, true);
      if (!ok.ok) return failRow(run, 2, ok.error, "Open the test video's Voice tab.");
      setRow(run, 2, "done", `Voiceover ${formatDuration(Number(vo.duration_seconds ?? 0))}, ${ok.message?.toLowerCase().includes("no problem") ? "no problems" : "accepted"}`);
      const t = await markStep3Done(me, pid);
      if (!t.ok) return failRow(run, 3, t.error, "Open the test video's Voice tab.");
      const words = effectiveSentences(align.sentences, align.overrides).reduce((n, s) => n + (s.words?.length ?? 0), 0);
      setRow(run, 3, "done", `Transcript ready, ${words.toLocaleString("en-IN")} words`);
      return go(run, "plan");
    }
    case "plan": {
      setRow(run, 4, "running", "Planning the scenes");
      if (pretend) {
        const align = (await getAlignment(pid))!;
        const sentences = effectiveSentences(align.sentences, align.overrides);
        const slots: ParagraphSlot[] = [];
        const perChapter = new Map<number, number>();
        for (const s of sentences) {
          const last = slots[slots.length - 1];
          if (last && sentences[last.sentenceTo]?.para === s.para) {
            last.sentenceTo = s.i;
            last.t1 = Number(s.t1);
            last.text += ` ${s.text}`;
            continue;
          }
          const ch = Number(s.chapter_no ?? last?.chapterNo ?? 1) || 1;
          const inChapter = perChapter.get(ch) ?? 0;
          perChapter.set(ch, inChapter + 1);
          slots.push({ chapterNo: ch, inChapter, text: s.text, sentenceFrom: s.i, sentenceTo: s.i, t0: Number(s.t0), t1: Number(s.t1) });
        }
        const pauses = (align.pauses ?? []).map(([a, b]) => [Number(a), Number(b)] as [number, number]);
        const duration = Number(align.duration_seconds) || slots[slots.length - 1]!.t1;
        const r = await saveTestPlan(me, pid, run.look, cannedPlan(run.look, slots, pauses, duration));
        if (!r.ok) return failRow(run, 4, r.error, "Open the test video's Scenes tab.");
        if (r.data.blocking) return failRow(run, 4, `The plan has a red check: ${r.data.blocking}`, "Open the test video's Scenes tab.");
        setRow(run, 4, "running", `${r.data.count} scenes planned`);
        return go(run, "media");
      }
      const r = await startScenePlan(me, pid, { look: run.look, characterStyle: "stick", musicOn: false, notes: "Self-test video." });
      if (!r.ok) return failRow(run, 4, r.error, "Check the Claude key in Settings, or switch pretend services on.");
      return go(run, "plan_wait", { jobId: r.data.jobId });
    }
    case "plan_wait": {
      const j = await jobState(c.jobId);
      if (j.state === "running") return;
      if (j.state === "failed") return failRow(run, 4, `Scene planning failed: ${j.message}`, "Open the test video's Scenes tab.");
      await applyScenePlanJob(c.jobId!).catch(() => false);
      const plan = await getPlan(pid);
      const count = plan ? (await listScenes(plan.id)).length : 0;
      if (!count) return failRow(run, 4, "No scenes were planned.", "Open the test video's Scenes tab.");
      setRow(run, 4, "running", `${count} scenes planned`);
      return go(run, "media", { jobId: null });
    }
    case "media": {
      const plan = (await getPlan(pid))!;
      const scenes = await listScenes(plan.id);
      setRow(run, 4, "running", `${scenes.length} scenes planned — adding photos and pictures`);
      const photoScenes = scenes.filter((s) => (s.needs ?? []).includes("photo"));
      if (photoScenes.length) {
        if (pretend) {
          for (const [k, s] of photoScenes.entries()) {
            const name = FIXTURE_FILES.photos[k % FIXTURE_FILES.photos.length]!;
            const path = `projects/${pid}/asset_upload/${randomUUID()}.jpg`;
            const bytes = await putFile(path, name, "image/jpeg");
            const r = await addUpload(me, { projectId: pid, sceneId: s.id, slot: "main" }, { path, bytes, fileName: `self-test-${name}`, realPerson: false, creditLine: "Test pattern made by the studio" });
            if (!r.ok) return failRow(run, 4, r.error, "Open the test video's Photos tab.");
          }
        } else {
          const r = await startAutoPick(me, pid);
          if (!r.ok) return failRow(run, 4, r.error, "Open the test video's Photos tab.");
        }
      }
      const recordings: Record<string, string> = {};
      for (const side of f.sides ?? []) {
        const path = `projects/${pid}/asset_upload/${randomUUID()}.mp4`;
        const bytes = await putFile(path, side.file, "video/mp4");
        const r = await addUpload(me, { projectId: pid, sceneId: null, slot: "main" }, { path, bytes, fileName: `${side.name}.mp4`, realPerson: false, creditLine: "Test recording made by the studio" });
        if (!r.ok) return failRow(run, 4, r.error, "Open the test video's Recordings tab.");
        recordings[side.slot] = r.data.assetId;
      }
      if (scenes.some((s) => s.kind === "ai_picture")) {
        const r = await paintAllMissing(me, pid);
        if (!r.ok) return failRow(run, 4, r.error, "Check the RunPod key in Settings, or switch pretend services on.");
      }
      return go(run, "media_wait", { recordings });
    }
    case "media_wait": {
      const plan = (await getPlan(pid))!;
      const scenes = await listScenes(plan.id);
      const db = studioDb();
      // Recordings: once checked, attach them to their sides with one marked section.
      for (const [slot, assetId] of Object.entries((c.recordings ?? {}) as Record<string, string>)) {
        const a = await getAsset(assetId);
        if (!a || a.fetch_state === "failed") return failRow(run, 4, `Recording ${slot} could not be checked.`, "Open the test video's Recordings tab.");
        if (a.fetch_state !== "ready") return;
      }
      if (Object.keys(c.recordings ?? {}).length) {
        for (const side of f.sides ?? []) {
          const assetId = c.recordings![side.slot]!;
          const saved = await saveSide(me, pid, side.slot, { name: side.name, colour: side.slot === "A" ? "blue" : "red" });
          if (!saved.ok) return failRow(run, 4, saved.error, "Open the test video's Recordings tab.");
          const att = await attachRecording(me, pid, side.slot, assetId, true);
          if (!att.ok) return failRow(run, 4, att.error, "Open the test video's Recordings tab.");
          const a = await getAsset(assetId);
          const sec = await addSection(me, pid, side.slot, { name: "Answer", t0: 0, t1: Math.min(20, Number(a?.duration_seconds ?? 20)) });
          if (!sec.ok) return failRow(run, 4, sec.error, "Open the test video's Recordings tab.");
        }
        run.cursor = { ...run.cursor, recordings: {} };
      }
      // Photos: every photo scene has its photo attached and ready.
      const photoScenes = scenes.filter((s) => (s.needs ?? []).includes("photo"));
      if (photoScenes.length) {
        const { data } = await db.from("scene_assets").select("scene_id, asset_id, state").eq("project_id", pid).eq("slot", "main");
        const slots = (data ?? []) as { scene_id: string; asset_id: string | null; state: string }[];
        for (const s of photoScenes) {
          const slot = slots.find((x) => x.scene_id === s.id && x.asset_id);
          if (!slot) {
            // An upload for this scene that finished checking but is not attached yet is attached here.
            const { data: up } = await db.from("assets").select("id, fetch_state, gate").eq("project_id", pid).eq("for_scene_id", s.id);
            const ready = ((up ?? []) as { id: string; fetch_state: string; gate: string | null }[]).find((x) => x.fetch_state === "ready");
            const failed = ((up ?? []) as { fetch_state: string }[]).find((x) => x.fetch_state === "failed");
            if (failed && !ready) return failRow(run, 4, `The photo for scene ${s.idx} could not be checked.`, "Open the test video's Photos tab.");
            if (!ready) return;
            const r = await attachAsset(me, { projectId: pid, sceneId: s.id, slot: "main" }, ready.id, { treatment: "full", creditLine: "Test pattern made by the studio", privacyChecked: true });
            if (!r.ok) return failRow(run, 4, r.error, "Open the test video's Photos tab.");
            continue;
          }
          const a = await getAsset(slot.asset_id!);
          if (!a || a.fetch_state !== "ready") return;
        }
      }
      const ai = scenes.some((s) => s.kind === "ai_picture") ? await aiReadiness(pid) : null;
      if (ai && ai.ready < ai.needed) {
        if (ai.painting === 0) {
          const { data: failed } = await db.from("ai_generations").select("id").eq("project_id", pid).eq("status", "failed");
          if ((failed ?? []).length) return failRow(run, 4, "An AI picture could not be painted.", "Open the test video's Scenes tab.");
        }
        return;
      }
      return go(run, "stop1", { recordings: undefined });
    }
    case "stop1": {
      const steps = await getSteps(pid);
      const s4 = steps.find((s) => s.step_no === 4);
      const plan = (await getPlan(pid))!;
      const count = (await listScenes(plan.id)).length;
      if (s4?.state === "done") {
        setRow(run, 4, "done", `${count} scenes planned, approved`);
        return go(run, "sample");
      }
      if (!c.autoApprove) {
        if (s4?.state !== "needs_owner") {
          const r = await sendScenePlan(me, pid);
          if (!r.ok) return failRow(run, 4, r.error, "Open the test video's Scenes tab.");
        }
        setRow(run, 4, "running", `${count} scenes planned — waiting for you to approve (STOP 1)`);
        return;
      }
      const r = await approveScenePlan(me, pid);
      if (!r.ok) return failRow(run, 4, r.error, "Open the test video's Scenes tab.");
      setRow(run, 4, "done", `${count} scenes planned, approved by the self-test`);
      return go(run, "sample");
    }
    case "sample": {
      setRow(run, 5, "running", "Building the sample");
      const r = await startSample(me, pid);
      if (!r.ok) return failRow(run, 5, r.error, "Open the test video's Build tab.");
      return go(run, "sample_wait", { jobId: r.data.jobId, sampleAt: new Date().toISOString() });
    }
    case "sample_wait": {
      const j = await jobState(c.jobId);
      if (j.state === "failed") return failRow(run, 5, `The sample failed: ${j.message}`, "Open the test video's Build tab.");
      const { data } = await studioDb().from("renders").select("id, status, kind").eq("project_id", pid).eq("kind", "sample").order("created_at", { ascending: false }).limit(1);
      const r = ((data ?? []) as { status: string }[])[0];
      if (!r || r.status === "building") return;
      if (r.status === "failed") return failRow(run, 5, "The sample failed.", "Open the test video's Build tab.");
      setRow(run, 5, "running", `Sample built in ${seconds(c.sampleAt)}`);
      return go(run, "stop2", { jobId: null });
    }
    case "stop2": {
      const steps = await getSteps(pid);
      const s5 = steps.find((s) => s.step_no === 5);
      if (s5?.state !== "done") {
        if (!c.autoApprove) {
          setRow(run, 5, "running", "Sample built — waiting for you to approve it (STOP 2)");
          return;
        }
        const r = await approveSample(me, pid);
        if (!r.ok) return failRow(run, 5, r.error, "Open the test video's Build tab.");
      }
      setRow(run, 5, "done", run.steps.find((x) => x.no === 5)!.line.replace(/ — waiting.*$/, "") + (c.autoApprove ? ", approved by the self-test" : ", approved"));
      return go(run, "full");
    }
    case "full": {
      setRow(run, 6, "running", "Building the full video");
      const r = await startFull(me, pid);
      if (!r.ok) return failRow(run, 6, r.error, "Open the test video's Build tab.");
      return go(run, "full_wait", { jobId: r.data.jobId, fullAt: new Date().toISOString() });
    }
    case "full_wait": {
      const { data } = await studioDb().from("renders").select("id, status, duration_video").eq("project_id", pid).eq("kind", "full").order("created_at", { ascending: false }).limit(1);
      const r = ((data ?? []) as { status: string; duration_video: number | null }[])[0];
      const j = await jobState(c.jobId);
      if (j.state === "failed" && (!r || r.status !== "ready")) return failRow(run, 6, `The full video failed: ${j.message}`, "Open the test video's Build tab.");
      if (!r || r.status === "building") return;
      if (r.status === "failed") return failRow(run, 6, "The full video failed.", "Open the test video's Build tab.");
      setRow(run, 6, "done", `Full video ${formatDuration(Number(r.duration_video ?? 0))} built in ${seconds(c.fullAt)}`);
      return go(run, "qc", { jobId: null });
    }
    case "qc": {
      const view = await checkView(pid);
      if (!view?.render) return failRow(run, 7, "There is no finished video to check.", "Open the test video's Check tab.");
      const bad = view.render.auto_checks.filter((x) => !x.ok);
      if (bad.length) return failRow(run, 7, bad.map((x) => x.line).join(" · "), "Open the test video's Check tab to see the frames.");
      for (const t of MANUAL_TICKS) await setTick(me, pid, view.render.id, t.key, true);
      await addActivity(pid, me.id, "The self-test filled in the manual quality ticks (self-test).");
      const done = await markQcDone(me, pid);
      if (!done.ok) return failRow(run, 7, done.error, "Open the test video's Check tab.");
      const loud = view.render.auto_checks.find((x) => x.key === "loudness") as { lufs?: number } | undefined;
      const size = view.render.auto_checks.find((x) => x.key === "size") as { width?: number; height?: number } | undefined;
      const sync = view.render.auto_checks.find((x) => x.key === "av_sync") as { gap?: number } | undefined;
      setRow(
        run,
        7,
        "done",
        [
          typeof loud?.lufs === "number" ? `Loudness ${loud.lufs.toFixed(1).replace("-", "−")} LUFS` : null,
          typeof sync?.gap === "number" ? `sync ${sync.gap.toFixed(2)} s` : null,
          size?.width ? `${size.width}×${size.height}` : null,
          "all checks green",
        ]
          .filter(Boolean)
          .join(", "),
      );
      return go(run, "pack");
    }
    case "pack": {
      setRow(run, 8, "running", "Adding the three TEST thumbnails");
      for (const slot of ["A", "B", "C"] as const) {
        const path = `projects/${pid}/thumbnail/${randomUUID()}.png`;
        const bytes = await putFile(path, FIXTURE_FILES.thumbs[slot], "image/png");
        const r = await addThumbnail(me, pid, { slot, path, bytes, fileName: `test-${slot}.png`, madeWith: "other", width: 1280, height: 720 });
        if (!r.ok) return failRow(run, 8, r.error, "Open the test video's Upload tab.");
        if (r.data.problem) return failRow(run, 8, r.data.problem, "Open the test video's Upload tab.");
        await updateThumbnail(me, pid, slot, { words: f.thumbWords });
      }
      const t = await saveTitles(me, pid, { titles: f.titles.map((title, k) => ({ slot: (["A", "B", "C"] as const)[k]!, title })), preferred: "A", why: "Self-test titles." });
      if (!t.ok) return failRow(run, 9, t.error, "Open the test video's Upload tab.");
      const p = await savePack(me, pid, { hook: f.hook, tags: f.tags, pinned: f.pinned });
      if (!p.ok) return failRow(run, 10, p.error, "Open the test video's Upload tab.");
      for (const which of ["spelling", "readable"] as const) await setTicks(me, pid, which, true);
      return go(run, "pack_wait");
    }
    case "pack_wait": {
      const { data } = await studioDb().from("thumbnails").select("slot, ok, problem, job_id, checked_at").eq("project_id", pid);
      const thumbs = (data ?? []) as { slot: string; ok: boolean; problem: string | null; job_id: string | null; checked_at: string | null }[];
      for (const th of thumbs) {
        if (th.problem) return failRow(run, 8, `Thumbnail ${th.slot}: ${th.problem}`, "Open the test video's Upload tab.");
        if (th.job_id) {
          const j = await jobState(th.job_id);
          if (j.state === "running") return;
          if (j.state === "failed") return failRow(run, 8, `Thumbnail ${th.slot} could not be checked.`, "Open the test video's Upload tab.");
        }
      }
      const steps = await getSteps(pid);
      const state = (n: number) => steps.find((s) => s.step_no === n)?.state;
      const spans = (await packChapters(pid))?.chapters ?? [];
      const rule = chapterRuleLine(spans);
      setRow(run, 8, state(8) === "done" ? "done" : "failed", state(8) === "done" ? "3 thumbnails (TEST A, B and C)" : "The thumbnails step is not done.");
      setRow(run, 9, state(9) === "done" ? "done" : "failed", state(9) === "done" ? "3 titles saved" : "The titles step is not done.");
      setRow(run, 10, state(10) === "done" && rule.ok ? "done" : "failed", `Chapters: ${spans.length}, first ${spans[0] ? formatDuration(spans[0].t0) : "—"} — ${rule.line}`);
      if ([8, 9, 10].some((n) => run.steps.find((r) => r.no === n)?.state === "failed")) {
        run.status = "failed";
        run.finished_at = new Date().toISOString();
        for (const n of [8, 9, 10]) if (run.steps.find((r) => r.no === n)?.state === "failed") setRow(run, n, "failed", run.steps.find((r) => r.no === n)!.line, "Open the test video's Upload tab.");
        return;
      }
      return go(run, "stop3");
    }
    case "stop3": {
      if (!c.autoApprove) {
        setRow(run, 11, "running", "Pack ready — waiting for you to approve the hand-off pack (STOP 3)");
        return;
      }
      return approveStop3(me, run);
    }
    case "zip_wait": {
      const u = await readUpload(pid);
      const j = await jobState(c.jobId);
      if (u?.handoff_zip_path) {
        setRow(run, 11, "done", "Hand-off pack ready (TEST — never scheduled or uploaded)");
        setRow(run, 12, "skipped", "Skipped for test videos");
        setRow(run, 13, "skipped", "Skipped for test videos");
        run.status = "passed";
        run.finished_at = new Date().toISOString();
        return go(run, "done");
      }
      if (j.state === "failed") return failRow(run, 11, `The hand-off pack failed: ${j.message}`, "Open the test video's Upload tab.");
      return;
    }
    case "done":
      return;
  }
}

async function approveStop3(me: Member, run: RunRow): Promise<void> {
  const r = await approveTestHandoff(me, run.project_id!);
  if (!r.ok) return failRow(run, 11, r.error, "Open the test video's Upload tab.");
  setRow(run, 11, "running", "Making the hand-off pack");
  go(run, "zip_wait", { jobId: r.data.jobId });
}

/** STOP 3 by hand when "Approve the three stops automatically" is off (the Self-test card's button). */
export async function approveSelfTestPack(me: Member, runId: string): Promise<Ok | Fail> {
  if (me.role !== "owner") return { ok: false, error: "Only the owner can approve this." };
  const run = await loadRun(runId);
  if (!run || run.status !== "running" || run.cursor.stage !== "stop3") return { ok: false, error: "This test is not waiting for the hand-off approval." };
  const work = async () => {
    await approveStop3(me, run);
    await saveRun(run);
  };
  await (run.mode === "pretend" ? inPretend({ projectId: run.project_id! }, work) : work());
  return (run.status as SelftestStatus) === "failed" ? { ok: false, error: run.steps.find((r) => r.no === 11)?.line ?? "The hand-off pack failed." } : { ok: true, data: undefined, message: "Approved. Making the hand-off pack." };
}

/** What the test video spent (paid and Claude meters), from the ledger. Pretend runs stay at ₹0. */
async function settleCosts(run: RunRow): Promise<void> {
  if (!run.project_id) return;
  const { data } = await studioDb().from("cost_ledger").select("meter, amount_inr, amount_usd, status").eq("project_id", run.project_id);
  const rows = ((data ?? []) as { meter: string; amount_inr: number | string; amount_usd: number | string | null; status: string }[]).filter((r) => r.status !== "released");
  run.cost_inr = Math.round(rows.filter((r) => r.meter === "paid").reduce((s, r) => s + Number(r.amount_inr || 0), 0) * 100) / 100;
  run.claude_cost_usd = Math.round(rows.filter((r) => r.meter === "claude").reduce((s, r) => s + Number(r.amount_usd || 0), 0) * 10000) / 10000;
}

export async function getRun(runId: string): Promise<RunRow | null> {
  return loadRun(runId);
}

export { ROW_NAMES, summaryOf, type SelftestStatus, type StepRow };
