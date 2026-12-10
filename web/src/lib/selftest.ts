import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { studioDb } from "@/lib/supabase/service";
import { getSettings } from "@/lib/settings";
import { getChannelBySlug } from "@/lib/channels";
import { createProject, getProject } from "@/lib/projects";
import type { Project } from "@/lib/projects-core";
import type { Member } from "@/lib/members";
import { getSteps } from "@/lib/steps";
import { loadJob } from "@/lib/jobs";
import type { JobRow } from "@/lib/jobs-core";
import { failureText } from "@/lib/job-errors";
import { workerConnected } from "@/lib/worker-config";
import { withPretend } from "@/lib/pretend";
import { putFile } from "@/lib/storage";
import { addFacts, finishFactCheck, listFacts, markRight, startFindFacts } from "@/lib/facts";
import { acceptChunk, chooseTake, generateTake, loadChunks, loadTake, refreshTakeStatus } from "@/lib/voice-takes";
import { acceptVoiceover, addVoiceover, getAlignment, getVoiceover } from "@/lib/voiceovers";
import { markStep3Done } from "@/lib/timings";
import { approveScenePlan, getPlan, listScenes, sendScenePlan, startScenePlan } from "@/lib/scenes";
import { addUpload, startAutoPick } from "@/lib/assets";
import { addSection, attachRecording } from "@/lib/recordings";
import { paintAllMissing, aiPrices } from "@/lib/ai";
import { approveSample, getRender, markQcDone, startFull, startSample } from "@/lib/render";
import { MANUAL_TICKS } from "@/lib/render-core";
import { addThumbnail, packView, savePack, saveTitles, setTicks } from "@/lib/upload-pack";
import { readUpload, startTestHandoff } from "@/lib/uploads";
import { FIXTURE_SCRIPTS, scriptText } from "@/lib/selftest/fixtures/scripts";
import { FIXTURE_FILES, FIXTURE_UPLOADS } from "@/lib/selftest/fixtures/upload";
import {
  CLAUDE_TEST_USD,
  LOOK_CARDS,
  PAINTED_TEST_PICTURES,
  SELFTEST_LOOKS,
  STEP_TIMEOUT_MS,
  clock,
  estimateLine,
  freshSelftestSteps,
  overall,
  scriptLength,
  spokenScript,
  type SelftestLook,
  type SelftestStatus,
  type SelftestStep,
} from "@/lib/selftest/core";

/**
 * Self-test runner (Phase 17). A run makes one test project (is_test = true) from the fixtures and walks it through
 * steps 1 to 11 with the same code the screens use, as the owner. Each call to advanceSelftest does as much as it
 * can without waiting (starts a job, or checks one that is running) and writes one line per step to
 * studio.selftest_runs. The Self-test page calls it every few seconds while a run is open; the automated suite calls
 * it in a loop. Test videos stop at the hand-off pack: never scheduled, never uploaded.
 */

export type RunRow = {
  id: string;
  look: SelftestLook;
  mode: "pretend" | "real";
  auto_approve: boolean;
  project_id: string | null;
  steps: SelftestStep[];
  state: RunState;
  current_step: number;
  status: SelftestStatus;
  cost_inr: number | null;
  claude_cost_usd: number | null;
  started_by: string | null;
  started_at: string;
  finished_at: string | null;
};

type RunState = {
  short?: boolean;
  stepStartedAt?: Record<string, string>;
  factJob?: string;
  takeId?: string;
  voiceoverId?: string;
  recordings?: Partial<Record<"A" | "B", { assetId: string; jobId: string; attached?: boolean }>>;
  planJob?: string;
  pickJob?: string | null;
  paintJob?: string | null;
  sent1?: boolean;
  sampleRender?: string;
  sampleSent?: boolean;
  fullRender?: string;
  thumbs?: Partial<Record<"A" | "B" | "C", string | null>>;
  zipJob?: string;
};

const RUN_COLUMNS = "id, look, mode, auto_approve, project_id, steps, state, current_step, status, cost_inr, claude_cost_usd, started_by, started_at, finished_at";
const NOTE = "self-test";

type Fail = { ok: false; error: string; reason?: "not_connected" | "busy" };
type Ok<T> = { ok: true; data: T };

// ---------------------------------------------------------------- reading

export async function loadRun(id: string): Promise<RunRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await studioDb().from("selftest_runs").select(RUN_COLUMNS).eq("id", id).maybeSingle();
  return (data as RunRow | null) ?? null;
}

async function latestRuns(): Promise<RunRow[]> {
  const { data } = await studioDb().from("selftest_runs").select(RUN_COLUMNS).order("started_at", { ascending: false }).limit(40);
  return (data ?? []) as RunRow[];
}

export type SelftestCard = {
  look: SelftestLook;
  name: string;
  channelName: string;
  note: string | null;
  scriptName: string;
  scriptLength: string;
  estimate: string;
  run: { id: string; status: SelftestStatus; mode: "pretend" | "real"; steps: SelftestStep[]; projectId: string | null; startedAt: string; finishedAt: string | null; costInr: number } | null;
};

export type SelftestView = { pretend: boolean; autoApprove: boolean; workerConnected: boolean; cards: SelftestCard[] };

export async function selftestView(me: Member): Promise<SelftestView | null> {
  if (me.role !== "owner") return null;
  const [s, runs, worker, prices] = await Promise.all([getSettings(), latestRuns(), workerConnected(), aiPrices().catch(() => ({ pictureUsd: 0.005, clipUsdPerSecond: 0.06, rate: 95 }))]);
  const pictureInr = prices.pictureUsd * prices.rate;
  const claudeInr = CLAUDE_TEST_USD * s.usd_inr_rate;
  const cards = SELFTEST_LOOKS.map((look): SelftestCard => {
    const f = FIXTURE_SCRIPTS[look];
    const c = LOOK_CARDS[look];
    const r = runs.find((x) => x.look === look) ?? null;
    return {
      look,
      name: c.name,
      channelName: c.channelName,
      note: c.note,
      scriptName: f.title,
      scriptLength: scriptLength(scriptText(f)),
      estimate: estimateLine(look, s.selftest_pretend, { pictureInr, claudeInr, pictures: PAINTED_TEST_PICTURES }),
      run: r
        ? { id: r.id, status: r.status, mode: r.mode, steps: r.steps, projectId: r.project_id, startedAt: r.started_at, finishedAt: r.finished_at, costInr: Number(r.cost_inr ?? 0) }
        : null,
    };
  });
  return { pretend: s.selftest_pretend, autoApprove: s.selftest_auto_approve, workerConnected: worker, cards };
}

// ---------------------------------------------------------------- starting a run

/** "Run test" (owner only). One running test per look. Older test projects of that look are archived (kept). */
export async function startSelftest(me: Member, look: SelftestLook, opts: { short?: boolean; now?: Date } = {}): Promise<Ok<{ runId: string; projectId: string }> | Fail> {
  if (me.role !== "owner") return { ok: false, error: "Only the owner can run the self-test." };
  if (!SELFTEST_LOOKS.includes(look)) return { ok: false, error: "Pick one of the four looks." };
  if (!(await workerConnected())) return { ok: false, reason: "not_connected", error: "Not connected yet — add your key in Settings" };
  const db = studioDb();
  const { data: busy } = await db.from("selftest_runs").select("id").eq("look", look).eq("status", "running").limit(1);
  if ((busy ?? []).length) return { ok: false, reason: "busy", error: "This test is already running." };
  const s = await getSettings();
  const card = LOOK_CARDS[look];
  const channel = await getChannelBySlug(card.channelSlug);
  if (!channel) return { ok: false, error: `The ${card.channelName} channel is not set up.` };
  const f = FIXTURE_SCRIPTS[look];
  const now = opts.now ?? new Date();

  const { data: old } = await db.from("projects").select("id").eq("is_test", true).eq("look", look).is("archived_at", null);
  const oldIds = ((old ?? []) as { id: string }[]).map((p) => p.id);
  if (oldIds.length) await db.from("projects").update({ archived_at: now.toISOString() }).in("id", oldIds);

  const actor = { id: me.id, name: me.display_name || me.email };
  const projectId = await createProject(
    { channelId: channel.id, title: `TEST — ${f.title}`, startMode: "script", look, scriptText: scriptText(f, Boolean(opts.short)), factsAlreadyFixed: "", plannedPublishAt: null },
    actor,
  );
  await db.from("projects").update({ is_test: true, music_enabled: false }).eq("id", projectId);
  const ins = await db
    .from("selftest_runs")
    .insert({
      look,
      mode: s.selftest_pretend ? "pretend" : "real",
      auto_approve: s.selftest_auto_approve,
      project_id: projectId,
      steps: freshSelftestSteps(),
      state: { short: Boolean(opts.short) },
      current_step: 1,
      status: "running",
      started_by: me.id,
    })
    .select("id")
    .single();
  if (ins.error || !ins.data) return { ok: false, error: "Could not start the test. Try again." };
  return { ok: true, data: { runId: (ins.data as { id: string }).id, projectId } };
}

// ---------------------------------------------------------------- moving a run on

type StepOutcome = { state: "wait"; line?: string } | { state: "done"; line: string } | { state: "failed"; what: string; tryThis: string };
type Ctx = { run: RunRow; st: RunState; me: Member; project: Project; now: Date };

const wait = (line?: string): StepOutcome => ({ state: "wait", line });
const done = (line: string): StepOutcome => ({ state: "done", line });
const failed = (what: string, tryThis = "Open the test video, look at this step and try the test again."): StepOutcome => ({ state: "failed", what, tryThis });

/** A job the run is waiting on: "wait", the finished row, or a failure line. */
async function jobOutcome(jobId: string): Promise<"wait" | { done: JobRow } | { failed: string }> {
  const j = await loadJob(jobId).catch(() => null);
  if (!j) return { failed: "The job is missing." };
  if (j.status === "done") return { done: j };
  if (j.status === "failed" || j.status === "cancelled") return { failed: j.status === "cancelled" ? "The job was stopped." : failureText(j.type, j.error_code).what };
  return "wait";
}

/** Moves a run on as far as it can right now (owner only). Safe to call again and again; returns the fresh run. */
export async function advanceSelftest(me: Member, runId: string, budgetMs = 8_000): Promise<RunRow | null> {
  if (me.role !== "owner") return null;
  const run = await loadRun(runId);
  if (!run || run.status !== "running" || !run.project_id) return run;
  const go = () => advanceInner(me, run, budgetMs);
  return run.mode === "pretend" ? withPretend(run.project_id, go) : go();
}

async function advanceInner(me: Member, run: RunRow, budgetMs: number): Promise<RunRow> {
  const started = Date.now();
  const project = await getProject(run.project_id!);
  const st: RunState = { ...(run.state ?? {}) };
  const steps = run.steps.map((s) => ({ ...s }));
  let current = run.current_step;
  if (!project) {
    const row = steps.find((s) => s.no === current);
    if (row) Object.assign(row, { state: "failed", line: "The test video was deleted.", what: "The test video was deleted.", tryThis: "Run the test again." });
    return save(run, steps, st, current);
  }
  while (current <= 11 && Date.now() - started < budgetMs) {
    const row = steps.find((s) => s.no === current)!;
    st.stepStartedAt = { ...(st.stepStartedAt ?? {}) };
    const key = String(current);
    if (!st.stepStartedAt[key]) st.stepStartedAt[key] = new Date().toISOString();
    let out: StepOutcome;
    try {
      out = await STEP_RUNNERS[current]!({ run, st, me, project, now: new Date() });
    } catch {
      out = failed("Something went wrong in this step.", "Try the test again. If it fails again, check the worker in Settings.");
    }
    if (out.state === "wait" && Date.now() - Date.parse(st.stepStartedAt[key]!) > STEP_TIMEOUT_MS) {
      out = failed("This step took more than 30 minutes.", "Check that the worker is running (Settings), then try the test again.");
    }
    if (out.state === "wait") {
      row.state = "running";
      if (out.line) row.line = out.line;
      break;
    }
    if (out.state === "failed") {
      Object.assign(row, { state: "failed", line: out.what, what: out.what, tryThis: out.tryThis });
      break;
    }
    Object.assign(row, { state: "done", line: out.line, what: null, tryThis: null });
    current += 1;
  }
  return save(run, steps, st, current);
}

async function save(run: RunRow, steps: SelftestStep[], st: RunState, current: number): Promise<RunRow> {
  const status = overall(steps);
  const money = run.project_id ? await projectSpend(run.project_id) : { inr: 0, claudeUsd: 0 };
  const patch = {
    steps,
    state: st,
    current_step: Math.min(Math.max(current, 1), 14),
    status,
    cost_inr: money.inr,
    claude_cost_usd: money.claudeUsd,
    finished_at: status === "running" ? null : new Date().toISOString(),
  };
  await studioDb().from("selftest_runs").update(patch).eq("id", run.id);
  return { ...run, ...patch };
}

/** What a test video really cost (paid and Claude meters; pretend runs stay at zero). */
async function projectSpend(projectId: string): Promise<{ inr: number; claudeUsd: number }> {
  const { data } = await studioDb().from("cost_ledger").select("meter, amount_inr, amount_usd, status").eq("project_id", projectId);
  let inr = 0;
  let usd = 0;
  for (const r of (data ?? []) as { meter: string; amount_inr: number | null; amount_usd: number | null; status: string }[]) {
    if (r.status === "released" || r.meter === "modal") continue;
    inr += Number(r.amount_inr ?? 0);
    if (r.meter === "claude") usd += Number(r.amount_usd ?? 0);
  }
  return { inr: Math.round(inr * 100) / 100, claudeUsd: Math.round(usd * 10000) / 10000 };
}

async function stepState(projectId: string, no: number) {
  return (await getSteps(projectId)).find((s) => s.step_no === no) ?? null;
}

// ---------------------------------------------------------------- the eleven steps

async function stepFacts({ st, me, project }: Ctx): Promise<StepOutcome> {
  if (!st.factJob) {
    const r = await startFindFacts(me, project.id);
    if (!r.ok) return failed(`Could not start the fact list: ${r.error}`, "Check the Claude key in Settings, or use pretend services.");
    st.factJob = r.data!.jobId;
    return wait("Finding facts in the script…");
  }
  const j = await jobOutcome(st.factJob);
  if (j === "wait") return wait("Finding facts in the script…");
  if ("failed" in j) return failed(`Fact list failed: ${j.failed}`, "Check the Claude key in Settings, or use pretend services.");
  let items = await listFacts(project.id);
  if (!items.length) {
    // Nothing found: the run lists two facts from its own script so the check itself is still tested.
    const sentences = spokenScript(project.script_text ?? "").split(/(?<=\.)\s+/).slice(0, 2);
    await addFacts(me, project.id, sentences.map((c) => ({ claim: c })));
    items = await listFacts(project.id);
  }
  for (const f of items) if (f.status !== "right") await markRight(me, project.id, f.id, NOTE);
  const fin = await finishFactCheck(me, project.id);
  if (!fin.ok) return failed(`Fact check could not finish: ${fin.error}`);
  return done(`${items.length} fact${items.length === 1 ? "" : "s"} listed and marked right (${NOTE})`);
}

async function pickVoice(pretend: boolean): Promise<{ id: string } | null> {
  const db = studioDb();
  const { data } = await db.from("voices").select("id, provider, language, enabled, created_at").eq("provider", "kokoro").eq("language", "en-US").eq("enabled", true).order("created_at", { ascending: true }).limit(1);
  const k = ((data ?? []) as { id: string }[])[0];
  if (k || !pretend) return k ?? null;
  const { data: any } = await db.from("voices").select("id, provider, language, enabled, created_at").eq("language", "en-US").eq("enabled", true).order("created_at", { ascending: true }).limit(1);
  return ((any ?? []) as { id: string }[])[0] ?? null;
}

async function stepVoice({ run, st, me, project }: Ctx): Promise<StepOutcome> {
  if (!st.takeId) {
    const voice = await pickVoice(run.mode === "pretend");
    if (!voice) return failed("No free Kokoro voice is set up.", "Add a Kokoro voice on the Voices page, then try again.");
    const r = await generateTake(me, { script: spokenScript(project.script_text ?? ""), voiceId: voice.id, language: "en-US", settings: {}, projectId: project.id, confirmed: true });
    if (!r.ok) return failed(`Could not make the voice: ${r.error}`, "Check the worker in Settings and try again.");
    st.takeId = r.takeId;
    return wait("Making the voice…");
  }
  if (!st.voiceoverId) {
    const take = await loadTake(st.takeId);
    if (!take) return failed("The voice take is missing.");
    if (take.job_id) {
      const j = await jobOutcome(take.job_id);
      if (j === "wait") return wait("Making the voice…");
      if ("failed" in j) return failed(`Making the voice failed: ${j.failed}`, "Check the worker in Settings and try again.");
    }
    let status = await refreshTakeStatus(st.takeId);
    if (status !== "ready") {
      for (const c of await loadChunks(st.takeId)) if (c.status === "check") await acceptChunk(me, st.takeId, c.idx).catch(() => null);
      status = await refreshTakeStatus(st.takeId);
    }
    if (status !== "ready") return status === "making" ? wait("Making the voice…") : failed("The voice take is not ready.", "Open Voice Studio for the test video to see which paragraph failed.");
    const fresh = (await loadTake(st.takeId))!;
    const chosen = await chooseTake(me, st.takeId);
    if (!chosen.ok) return failed(`Could not use the voice: ${chosen.error}`);
    const added = await addVoiceover({ id: me.id, name: me.display_name || me.email }, project.id, { source: "take", takeId: st.takeId, path: fresh.wav_path!, name: "Self-test voice" });
    if (!added.ok) return failed(`Could not add the voiceover: ${added.error}`);
    st.voiceoverId = added.data!.voiceoverId;
    return wait("Checking the voiceover…");
  }
  const vo = await getVoiceover(st.voiceoverId);
  if (!vo) return failed("The voiceover is missing.");
  if (vo.job_id) {
    const j = await jobOutcome(vo.job_id);
    if (j === "wait") return wait("Checking the voiceover…");
    if ("failed" in j) return failed(`Voiceover check failed: ${j.failed}`, "Check the worker in Settings and try again.");
  }
  const acc = await acceptVoiceover(me, vo.id, true);
  if (!acc.ok) return /wait/i.test(acc.error) ? wait("Checking the voiceover…") : failed(`Voiceover not accepted: ${acc.error}`);
  return done((await stepState(project.id, 2))?.summary ?? acc.message ?? "Voiceover accepted");
}

async function stepTranscript({ me, project }: Ctx): Promise<StepOutcome> {
  const s3 = await stepState(project.id, 3);
  if (s3?.state === "done") return done(firstLine(s3.summary) ?? "Clean transcript ready");
  const align = await getAlignment(project.id);
  if (!align) return wait("Timing every sentence…");
  const r = await markStep3Done(me, project.id);
  if (!r.ok) return /check the voiceover/i.test(r.error) ? wait("Timing every sentence…") : failed(`Transcript step: ${r.error}`);
  const after = await stepState(project.id, 3);
  return after?.state === "done" ? done(firstLine(after.summary) ?? "Clean transcript ready") : wait("Writing the transcript…");
}

function firstLine(s: string | null | undefined): string | null {
  const l = (s ?? "").split("\n")[0]?.trim();
  return l ? l.slice(0, 200) : null;
}

/** Fixture files are read from the web app folder (bundled with the server; see next.config.ts). */
async function fixtureBytes(rel: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(path.join(process.cwd(), rel)));
}

async function stepRecordings({ st, me, project }: Ctx): Promise<StepOutcome | null> {
  st.recordings = { ...(st.recordings ?? {}) };
  for (const side of ["A", "B"] as const) {
    const have = st.recordings[side];
    if (!have) {
      const bytes = await fixtureBytes(FIXTURE_FILES.recordings[side]);
      const put = await putFile({ scope: "project", projectId: project.id, kind: "asset_upload", ext: "mp4" }, bytes, "video/mp4");
      const r = await addUpload(me, { projectId: project.id, sceneId: null, slot: "main" }, { path: put.path, bytes: put.bytes, fileName: `test-run-${side}.mp4`, realPerson: false });
      if (!r.ok) return failed(`Could not add test recording ${side}: ${r.error}`);
      st.recordings[side] = { assetId: r.data!.assetId, jobId: r.data!.jobId };
      return wait("Adding the two test recordings…");
    }
    if (have.attached) continue;
    const j = await jobOutcome(have.jobId);
    if (j === "wait") return wait("Checking the test recordings…");
    if ("failed" in j) return failed(`Test recording ${side} check failed: ${j.failed}`);
    const a = await attachRecording(me, project.id, side, have.assetId, true);
    if (!a.ok) return failed(`Could not attach test recording ${side}: ${a.error}`);
    for (const [name, t0, t1] of [["Step 1", 0, 10], ["Step 2", 10, 20]] as const) {
      const s = await addSection(me, project.id, side, { name, t0, t1 });
      if (!s.ok && !/already marked/.test(s.error)) return failed(`Could not mark a section on recording ${side}: ${s.error}`);
    }
    have.attached = true;
  }
  return null;
}

async function stepScenes(ctx: Ctx): Promise<StepOutcome> {
  const { run, st, me, project } = ctx;
  if (run.look === "cards") {
    const rec = await stepRecordings(ctx);
    if (rec) return rec;
  }
  if (!st.planJob) {
    const r = await startScenePlan(me, project.id, { look: run.look, characterStyle: "stick", notes: "", musicOn: false });
    if (!r.ok) return failed(`Could not start the scene plan: ${r.error}`, "Check the Claude key in Settings, or use pretend services.");
    st.planJob = r.data!.jobId;
    return wait("Planning the scenes…");
  }
  const j = await jobOutcome(st.planJob);
  if (j === "wait") return wait("Planning the scenes…");
  if ("failed" in j) return failed(`Scene plan failed: ${j.failed}`, "Check the Claude key in Settings, or use pretend services.");
  const plan = await getPlan(project.id);
  if (!plan) return failed("The scene plan is missing.");
  const scenes = await listScenes(plan.id);
  if (!scenes.length) return failed("The scene plan has no scenes.");

  if (st.pickJob === undefined) {
    const r = await startAutoPick(me, project.id);
    st.pickJob = r.ok ? r.data!.jobId : null;
    if (!r.ok && !/already has a photo|Every photo scene/i.test(r.error)) return failed(`Could not find photos: ${r.error}`);
    if (r.ok) return wait("Finding photos…");
  }
  if (st.pickJob) {
    const p = await jobOutcome(st.pickJob);
    if (p === "wait") return wait("Finding photos…");
    if ("failed" in p) return failed(`Finding photos failed: ${p.failed}`);
  }
  if (run.look === "painted" && st.paintJob === undefined) {
    const r = await paintAllMissing(me, project.id);
    st.paintJob = r.ok ? r.data!.jobId : null;
    if (!r.ok && !/Every AI picture is painted/i.test(r.error)) return failed(`Could not paint the AI pictures: ${r.error}`, "Check the RunPod key and the budget in Settings, or use pretend services.");
    if (r.ok) return wait("Painting the AI pictures…");
  }
  if (st.paintJob) {
    const p = await jobOutcome(st.paintJob);
    if (p === "wait") return wait("Painting the AI pictures…");
    if ("failed" in p) return failed(`Painting failed: ${p.failed}`);
  }

  const s4 = await stepState(project.id, 4);
  if (s4?.state !== "done") {
    if (run.auto_approve) {
      const a = await approveScenePlan(me, project.id);
      if (!a.ok) return failed(`STOP 1 could not be approved: ${a.error}`, "Open the test video's Scenes tab to see what blocks it.");
    } else {
      if (!st.sent1) {
        const s = await sendScenePlan(me, project.id);
        if (!s.ok) return failed(`Could not send the scene plan: ${s.error}`);
        st.sent1 = true;
      }
      return wait("Waiting for you to approve the scene plan (STOP 1) on the test video");
    }
  }
  const { data: slots } = await studioDb().from("scene_assets").select("scene_id").eq("project_id", project.id);
  const pics = (slots ?? []).length;
  return done(`${scenes.length} scenes planned${pics ? `, ${pics} picture${pics === 1 ? "" : "s"} in place` : ""}`);
}

function took(ctx: Ctx, no: number): string {
  const t0 = Date.parse(ctx.st.stepStartedAt?.[String(no)] ?? "");
  if (!Number.isFinite(t0)) return "";
  const s = Math.max(1, Math.round((ctx.now.getTime() - t0) / 1000));
  return s >= 60 ? ` in ${Math.floor(s / 60)} min ${s % 60} s` : ` in ${s} s`;
}

async function stepSample(ctx: Ctx): Promise<StepOutcome> {
  const { run, st, me, project } = ctx;
  if (!st.sampleRender) {
    const r = await startSample(me, project.id);
    if (!r.ok) return failed(`Could not build the sample: ${r.error}`);
    st.sampleRender = r.data!.renderId;
    return wait("Building the 2-minute sample…");
  }
  const r = await getRender(st.sampleRender);
  if (!r) return failed("The sample is missing.");
  if (r.status === "building") return wait("Building the 2-minute sample…");
  if (r.status !== "ready") return failed("The sample did not build.", "Open the test video's Build tab to see the problem.");
  const s5 = await stepState(project.id, 5);
  if (s5?.state !== "done") {
    if (!run.auto_approve) return wait("Waiting for you to approve the sample (STOP 2) on the test video");
    const a = await approveSample(me, project.id);
    if (!a.ok) return failed(`STOP 2 could not be approved: ${a.error}`);
  }
  return done(`Sample built${took(ctx, 5)}`);
}

async function stepFull(ctx: Ctx): Promise<StepOutcome> {
  const { st, me, project } = ctx;
  if (!st.fullRender) {
    const r = await startFull(me, project.id);
    if (!r.ok) return failed(`Could not build the full video: ${r.error}`);
    st.fullRender = r.data!.renderId;
    return wait("Building the full video…");
  }
  const r = await getRender(st.fullRender);
  if (!r) return failed("The full video is missing.");
  if (r.status === "building") return wait("Building the full video…");
  if (r.status !== "ready") return failed("The full video did not build.", "Open the test video's Build tab to see the problem.");
  const lufs = Number(r.lufs);
  const len = Number(r.duration_video);
  const drift = Math.abs(Number(r.duration_video) - Number(r.duration_audio));
  if (!(drift <= 0.05)) return failed(`Video and audio lengths differ by ${Math.round(drift * 1000)} ms (rule 16 allows 50 ms).`);
  if (!(lufs >= -15 && lufs <= -13)) return failed(`Loudness is ${lufs.toFixed(1)} LUFS (rule 16 wants about −14).`);
  return done(`Full video ${clock(len)}, loudness ${lufs.toFixed(1).replace("-", "−")} LUFS${took(ctx, 6)}`);
}

async function stepQc({ st, me, project }: Ctx): Promise<StepOutcome> {
  const r = st.fullRender ? await getRender(st.fullRender) : null;
  if (!r) return failed("The full video is missing.");
  const red = (r.auto_checks ?? []).filter((c) => !c.ok);
  if (red.length) return failed(`Automatic check not green: ${red[0]!.line}`, "Open the test video's Check tab to see the frames.");
  const now = new Date().toISOString();
  await studioDb()
    .from("qc_ticks")
    .upsert(
      MANUAL_TICKS.map((m) => ({ render_id: r.id, key: m.key, ticked_by: me.id, ticked_at: now, override_reason: NOTE })),
      { onConflict: "render_id,key" },
    );
  const d = await markQcDone(me, project.id);
  if (!d.ok) return failed(`Quality check: ${d.error}`);
  return done(`${(r.auto_checks ?? []).length} automatic checks green; manual ticks filled (${NOTE})`);
}

async function packProblem(projectId: string): Promise<string> {
  const v = await packView(projectId);
  const open = v ? Object.values(v.sections).find((x) => !x.done) : null;
  return open?.problems[0] ?? "not finished";
}

async function stepThumbs({ run, st, me, project }: Ctx): Promise<StepOutcome> {
  st.thumbs = { ...(st.thumbs ?? {}) };
  const words = FIXTURE_UPLOADS[run.look].words;
  for (const [i, slot] of (["A", "B", "C"] as const).entries()) {
    if (st.thumbs[slot] !== undefined) continue;
    const bytes = await fixtureBytes(FIXTURE_FILES.thumbnails[slot]);
    const put = await putFile({ scope: "project", projectId: project.id, kind: "thumbnail", ext: "png" }, bytes, "image/png");
    const r = await addThumbnail(me, project.id, { slot, path: put.path, bytes: put.bytes, fileName: `test-${slot}.png`, madeWith: "other", width: 1280, height: 720 });
    if (!r.ok) return failed(`Thumbnail ${slot}: ${r.error}`);
    if (r.data!.problem) return failed(`Thumbnail ${slot}: ${r.data!.problem}`);
    st.thumbs[slot] = r.data!.jobId;
    await studioDb().from("thumbnails").update({ words_on_image: words[i] }).eq("project_id", project.id).eq("slot", slot);
  }
  for (const slot of ["A", "B", "C"] as const) {
    const jobId = st.thumbs[slot];
    if (!jobId) continue;
    const j = await jobOutcome(jobId);
    if (j === "wait") return wait("Checking the thumbnails…");
    if ("failed" in j) return failed(`Thumbnail ${slot} check failed: ${j.failed}`);
  }
  // The thumbnail ticks a person gives after looking at them (spelling, readable when small), filled by the run.
  await setTicks(me, project.id, "spelling", true);
  await setTicks(me, project.id, "readable", true);
  const s8 = await stepState(project.id, 8);
  if (s8?.state === "done") return done(`3 placeholder thumbnails at 1280 × 720; ticks filled (${NOTE})`);
  return failed(`Thumbnails: ${await packProblem(project.id)}`);
}

async function stepTitles({ run, me, project }: Ctx): Promise<StepOutcome> {
  const f = FIXTURE_UPLOADS[run.look];
  await saveTitles(me, project.id, { titles: f.titles.map((title, i) => ({ slot: (["A", "B", "C"] as const)[i]!, title })), preferred: "A", why: f.why });
  const s9 = await stepState(project.id, 9);
  return s9?.state === "done" ? done("3 titles saved, A preferred") : failed(`Titles: ${await packProblem(project.id)}`);
}

async function stepDescription({ run, me, project }: Ctx): Promise<StepOutcome> {
  const f = FIXTURE_UPLOADS[run.look];
  const r = await savePack(me, project.id, { hook: f.hook, cta: f.cta, tags: f.tags, hashtags: f.hashtags, pinned: f.pinned, narrationIsAi: true });
  if (!r.ok) return failed(`Description: ${r.error}`);
  const s10 = await stepState(project.id, 10);
  if (s10?.state !== "done") return failed(`Description: ${await packProblem(project.id)}`);
  const v = await packView(project.id);
  const ch = v?.chapters ?? [];
  return done(`Chapters: ${ch.length}, first ${ch[0] ? clock(Number((ch[0] as { t0?: number }).t0 ?? 0)) : "0:00"}`);
}

async function stepHandoff({ st, me, project }: Ctx): Promise<StepOutcome> {
  if (!st.zipJob) {
    const r = await startTestHandoff(me, project.id);
    if (!r.ok) return failed(`Hand-off pack: ${r.error}`);
    st.zipJob = r.data!.jobId;
    return wait("Packing the hand-off zip…");
  }
  const j = await jobOutcome(st.zipJob);
  if (j === "wait") return wait("Packing the hand-off zip…");
  if ("failed" in j) return failed(`Hand-off pack failed: ${j.failed}`);
  const u = await readUpload(project.id);
  if (!u?.handoff_zip_path) return failed("The hand-off zip was not saved.");
  return done("Hand-off pack ready (test videos are never scheduled)");
}

const STEP_RUNNERS: Record<number, (c: Ctx) => Promise<StepOutcome>> = {
  1: stepFacts,
  2: stepVoice,
  3: stepTranscript,
  4: stepScenes,
  5: stepSample,
  6: stepFull,
  7: stepQc,
  8: stepThumbs,
  9: stepTitles,
  10: stepDescription,
  11: stepHandoff,
};
