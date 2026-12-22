import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { loadJob, startJob, timeOutSilentJob, NOT_CONNECTED_MESSAGE } from "@/lib/jobs";
import { getProject } from "@/lib/projects";
import { getChannelById } from "@/lib/channels";
import { getSettings } from "@/lib/settings";
import { addActivity, getSteps, refreshStatus, setStep } from "@/lib/steps";
import { claudeConnected } from "@/lib/research";
import { profile } from "@/lib/facts";
import { quoteClaude } from "@/lib/claude-money";
import { autoScriptMaxTokens } from "@/lib/claude-core";
import { guardContent } from "@/lib/content-check-server";
import { saveProjectScript } from "@/lib/script-save";
import { generateTake, loadChunks, loadTake, redoChunk, refreshTakeStatus, SAVE_GRACE_MS } from "@/lib/voice-takes";
import { acceptVoiceover, addVoiceover, checkAgain, getAlignment, getCurrentVoiceover } from "@/lib/voiceovers";
import { tickStep3, transcriptView } from "@/lib/timings";
import { getVoiceRow } from "@/lib/voices";
import { PROVIDERS } from "@/lib/voice-core";
import { effectiveSentences } from "@/lib/timings-core";
import { AUTO_PASSED } from "@/lib/auto/voice-check-core";
import type { Member } from "@/lib/members";
import type { StageActor, StageContext } from "@/lib/auto/stages-core";
import type { JobState, ScriptDeps } from "@/lib/auto/stages/script";
import type { TakeState, VoiceDeps } from "@/lib/auto/stages/voice";
import type { SceneDeps } from "@/lib/auto/stages/scenes";
import { applyScenePlanJob, approveScenePlan, autoSceneFacts, projectCharacterStyle, startScenePlan, switchToDrawn } from "@/lib/scenes";
import type { PhotoDeps } from "@/lib/auto/stages/photos";
import { autoPhotoFacts, NOTHING_TO_FIND, startAutoPick, syncAssetJob } from "@/lib/assets";
import { judgeScenePlan, sceneFailureText } from "@/lib/auto/scene-check-core";
import type { BuildDeps } from "@/lib/auto/stages/build";
import { emptyScenes, sceneName } from "@/lib/auto/photos-core";
import { approveSample, autoRenderState, autoStartRender, markQcDone } from "@/lib/render";
import type { PackageDeps } from "@/lib/auto/stages/package";
import { waitingOnlyForSchedule, type ReadyDeps } from "@/lib/auto/stages/ready";
import { autoTickThumbs, onBitsComplete, onThumbMakeComplete, onTitlesJobComplete, packView, startThumbMake, suggestBits, suggestTitles } from "@/lib/upload-pack";
import { checkHook, checkPackChapters } from "@/lib/upload/description";
import { spendBreakdown, thumbWords, type LedgerRow, type SpendBreakdown } from "@/lib/auto/package-core";
import { notify } from "@/lib/notify";

/**
 * Real wiring for the Phase A2 stages (script, voice, voice_check), the Phase A3 stages (scenes, scene_check), the
 * Phase A4 stage (photos), the Phase A5 stages (sample, sample_check, full, full_check) and the Phase A6 stages
 * (package, ready):
 * every call goes through the app's own paths.
 */

const MEMBER_COLUMNS = "id, email, display_name, role, user_id, active, created_at";

/** The owner who started the run, as a Member (the stages act on their behalf, G6). */
async function memberOf(actor: StageActor): Promise<Member | null> {
  if (!actor.id) return null;
  const { data } = await studioDb().from("members").select(MEMBER_COLUMNS).eq("id", actor.id).maybeSingle();
  const m = data as Member | null;
  return m && m.active ? m : null;
}

const NO_OWNER = "The owner who started this run is no longer a member";

export async function jobState(jobId: string): Promise<JobState> {
  let job = await loadJob(jobId);
  if (!job) return { state: "failed", message: "The job is gone" };
  // A job the worker never started (6 min) or went quiet on (10 min) is failed (or tried again once) here too, as it
  // is when someone opens it — otherwise a lost job held the run until the stage's 3-hour limit.
  if (job.status === "queued" || job.status === "running") {
    await timeOutSilentJob(job.id).catch(() => null);
    job = (await loadJob(jobId)) ?? job;
  }
  if (job.status === "queued" || job.status === "running") return { state: "running" };
  if (job.status === "done") return { state: "done", result: (job.result ?? {}) as Record<string, unknown> };
  if (job.status === "cancelled") return { state: "failed", message: "The job was stopped" };
  return { state: "failed", message: job.error_what || "The job failed" };
}

// ---------------------------------------------------------------- script

export const scriptDeps: ScriptDeps = {
  async context(projectId) {
    const p = await getProject(projectId);
    if (!p || p.archived_at) return null;
    const ch = await getChannelById(p.channel_id);
    if (!ch) return null;
    return { channel: { name: ch.name, wordsPerMinute: ch.words_per_minute || 179 }, title: p.title };
  },
  async startScriptJob(ctx, brief) {
    if (!(await claudeConnected())) return { ok: false, error: NOT_CONNECTED_MESSAGE };
    const p = await getProject(ctx.projectId);
    const ch = p ? await getChannelById(p.channel_id) : null;
    if (!p || !ch) return { ok: false, error: "The video for this run is gone" };
    const input = { channel: profile(ch), topic: brief.topic, title: brief.title, target_minutes: brief.targetMinutes, hint: brief.hint ?? "", language: ch.language === "ta" ? "ta" : "en-US" };
    const maxTokens = autoScriptMaxTokens(brief.targetWords);
    const quote = await quoteClaude("llm.auto_script", { promptChars: JSON.stringify(input).length + 6000, maxTokens });
    if (!quote.ok) return { ok: false, error: quote.message };
    const s = await getSettings();
    const r = await startJob({
      type: "llm.auto_script",
      projectId: ctx.projectId,
      title: `Script — ${p.title}`.slice(0, 200),
      input: {
        ...input,
        model: quote.prices.model,
        prices: { in_per_mtok: quote.prices.inPerMtok, out_per_mtok: quote.prices.outPerMtok, search_per_1000: quote.prices.searchPer1000 },
        usd_inr_rate: s.usd_inr_rate,
        max_tokens: maxTokens,
      },
      keys: ["anthropic_api_key"],
      spend: quote.spend,
      actor: ctx.actor,
    });
    if (!r.ok) return { ok: false, error: r.message };
    return { ok: true, jobId: r.jobId };
  },
  jobState,
  async contentCheck(projectId, actor, script) {
    const g = await guardContent({ projectId, memberId: actor.id || null, fields: [{ where: "the script", text: script }], products: [] });
    return g.ok ? { ok: true } : { ok: false, error: g.error };
  },
  async saveScript(projectId, script, actor, words) {
    const p = await getProject(projectId);
    if (!p) throw new Error("The video is gone");
    await saveProjectScript(p, script, actor, `Claude wrote the script for the automatic video (${words.toLocaleString("en-IN")} words).`);
  },
  async saveFacts(projectId, facts) {
    if (!facts.length) return;
    const db = studioDb();
    const { data } = await db.from("fact_items").select("idx, claim").eq("project_id", projectId);
    const rows = (data ?? []) as { idx: number; claim: string }[];
    const seen = new Set(rows.map((r) => r.claim.trim().toLowerCase()));
    let idx = rows.reduce((m, r) => Math.max(m, r.idx), 0) + 1;
    const fresh = facts.filter((f) => !seen.has(f.claim.toLowerCase()));
    if (!fresh.length) return;
    await db
      .from("fact_items")
      .insert(fresh.map((f) => ({ project_id: projectId, idx: idx++, claim: f.claim.slice(0, 2000), script_line: f.line.slice(0, 2000), status: "unchecked", source_urls: [] })));
    await addActivity(projectId, null, `Claude listed ${fresh.length} fact${fresh.length === 1 ? "" : "s"} to check. The automatic video does not check them; open Fact check on the Script tab to check them yourself.`);
  },
  async skipFactCheck(projectId, actor, reason) {
    const s1 = (await getSteps(projectId)).find((s) => s.step_no === 1);
    if (s1 && (s1.state === "done" || s1.state === "skipped")) return;
    await setStep(projectId, 1, "skipped", null, { actor, skipReason: reason });
  },
};

// ---------------------------------------------------------------- voice

async function takeState(takeId: string): Promise<TakeState | null> {
  let take = await loadTake(takeId);
  if (!take) return null;
  if (take.status === "making" && take.job_id) {
    // A finished job saves the joined take a moment later; after the grace time, work the status out again.
    const job = await loadJob(take.job_id);
    if (job && job.status !== "queued" && job.status !== "running" && job.finished_at && Date.now() - Date.parse(job.finished_at) > SAVE_GRACE_MS) {
      await refreshTakeStatus(takeId);
      take = (await loadTake(takeId)) ?? take;
    }
  }
  const chunks = await loadChunks(takeId);
  return {
    id: take.id,
    status: take.status,
    jobId: take.job_id,
    hasFull: Boolean(take.wav_path && take.mp3_path),
    chunks: chunks.map((c) => ({ idx: c.idx, paragraph: c.paragraph, status: c.status, hasAudio: Boolean(c.audio_path) })),
  };
}

async function attachTake(ctx: StageContext, takeId: string): Promise<{ ok: true; voiceoverId: string } | { ok: false; error: string }> {
  const take = await loadTake(takeId);
  if (!take || take.project_id !== ctx.projectId) return { ok: false, error: "The voice take is missing" };
  if (!take.wav_path) return { ok: false, error: "The joined voice file is missing" };
  // Voice Studio's "Use this voiceover" (chooseTake + addVoiceover). The run's own checker stands in for the person
  // who would accept paragraphs marked "Check this", so the take does not have to be Ready first.
  const db = studioDb();
  await db.from("voice_takes").update({ chosen: false }).eq("project_id", ctx.projectId);
  await db.from("voice_takes").update({ chosen: true }).eq("id", takeId);
  await addActivity(ctx.projectId, ctx.actor.id || null, `${ctx.actor.name}'s automatic video chose the voiceover from Voice Studio.`);
  const added = await addVoiceover(ctx.actor, ctx.projectId, {
    source: "take",
    takeId,
    path: take.wav_path,
    name: `Automatic video voice (${new Date(take.created_at).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" })})`,
  });
  if (!added.ok) return { ok: false, error: added.error };
  if (!added.data?.jobId) return { ok: false, error: added.message ?? "The voice check could not start" };
  return { ok: true, voiceoverId: added.data.voiceoverId };
}

export const voiceDeps: VoiceDeps = {
  async context(projectId) {
    const p = await getProject(projectId);
    if (!p || p.archived_at) return null;
    const ch = await getChannelById(p.channel_id);
    if (!ch) return null;
    return { script: p.script_text, language: ch.language, channelVoiceId: ch.default_voice_id };
  },
  async pickVoice(ctx, language, channelVoiceId) {
    const usable = (v: { enabled: boolean; language: string; provider: string; sample_path: string | null } | null) =>
      Boolean(v && v.enabled && v.language === language && (v.provider !== "chatterbox" || v.sample_path));
    if (ctx.options.voice_id) {
      const v = await getVoiceRow(ctx.options.voice_id).catch(() => null);
      return v && usable(v) ? { id: v.id, name: v.name } : null;
    }
    // No voice picked: a free one (owner plan A2: free Kokoro by default).
    if (channelVoiceId) {
      const v = await getVoiceRow(channelVoiceId).catch(() => null);
      if (v && usable(v) && !PROVIDERS[v.provider].paid) return { id: v.id, name: v.name };
    }
    const { data } = await studioDb().from("voices").select("id, name, provider, language, enabled, sample_path").eq("enabled", true).eq("language", language).order("name", { ascending: true }).limit(200);
    const rows = ((data ?? []) as { id: string; name: string; provider: string; language: string; enabled: boolean; sample_path: string | null }[]).filter(
      (v) => v.provider in PROVIDERS && usable(v) && !PROVIDERS[v.provider as keyof typeof PROVIDERS].paid,
    );
    const pick = rows.find((v) => v.provider === "kokoro") ?? rows[0];
    return pick ? { id: pick.id, name: pick.name } : null;
  },
  async makeTake(ctx, req) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    // confirmed: the owner picked the voice (and saw its cost) when starting the run; the per-video cap still applies.
    const r = await generateTake(me, { script: req.script, voiceId: req.voiceId, language: req.language, settings: {}, projectId: ctx.projectId, confirmed: true });
    if (!r.ok) return { ok: false, error: r.error };
    const take = await loadTake(r.takeId);
    return { ok: true, takeId: r.takeId, jobId: take?.job_id ?? null };
  },
  takeState,
  jobState,
  async redoChunk(ctx, takeId, idx) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await redoChunk(me, takeId, idx, true);
    if (!r.ok) return { ok: false, error: r.error };
    const take = await loadTake(takeId);
    return { ok: true, jobId: take?.job_id ?? null };
  },
  attachTake,
  async voiceFacts(projectId, targetMinutes) {
    const vo = await getCurrentVoiceover(projectId);
    if (!vo) return { state: "failed", message: "The video has no voiceover" };
    const report = vo.intake_report ?? {};
    if (vo.job_id) {
      const job = await loadJob(vo.job_id);
      if (job && job.status === "failed") return { state: "failed", message: `The voice check did not finish: ${(job.error_what || "it failed").replace(/\.$/, "")}` };
      if (job && job.status === "cancelled") return { state: "failed", message: "The voice check was stopped" };
      if (job && (job.status === "queued" || job.status === "running")) return { state: "waiting" };
      // The check finished but the timing never started (for example no words were heard): nothing more will come.
      const stale = job?.finished_at ? Date.now() - Date.parse(job.finished_at) > SAVE_GRACE_MS : false;
      if (job?.type === "voice.intake" && !report.aligned && !report.alignFailed && stale) return { state: "failed", message: "The voice could not be matched to the script (no words were heard)" };
    }
    if (vo.intake_status === "checking" && !report.alignFailed) return { state: "waiting" };
    if (!report.aligned && !report.alignFailed) return { state: "waiting" };
    const al = await getAlignment(projectId);
    const sentences = al && al.voiceover_id === vo.id ? effectiveSentences(al.sentences, al.overrides) : [];
    const chunks = vo.take_id ? await loadChunks(vo.take_id) : [];
    return {
      state: "ready",
      voiceoverId: vo.id,
      takeId: vo.take_id,
      facts: {
        duration: vo.duration_seconds == null ? null : Number(vo.duration_seconds),
        minSeconds: Number(report.minSeconds ?? 0) || 0,
        targetMinutes,
        longSilences: Array.isArray(vo.long_silences) ? vo.long_silences : [],
        clipPoints: Array.isArray(vo.clip_points) ? vo.clip_points : [],
        report,
        sentences: sentences.map((s) => ({ i: s.i, para: s.para, t0: Number(s.t0), t1: Number(s.t1) })),
        chunks: chunks.map((c) => ({ idx: c.idx, paragraph: c.paragraph, status: c.status })),
      },
    };
  },
  async checkAgain(ctx) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const vo = await getCurrentVoiceover(ctx.projectId);
    if (!vo) return { ok: false, error: "The video has no voiceover" };
    const r = await checkAgain(me, vo.id);
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, jobId: r.data?.jobId ?? null };
  },
  async accept(ctx, voiceoverId, summary) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await acceptVoiceover(me, voiceoverId, true, false, { summary });
    if (!r.ok) return { ok: false, error: r.error };
    // Step 3: the clean transcript for subtitles was made by the timing, as for any video.
    const view = await transcriptView(ctx.projectId);
    if (!view) return { ok: false, error: "The clean transcript is missing" };
    const left = view.issues.filter((i) => i.kind === "check").length;
    await tickStep3(
      ctx.projectId,
      { id: me.id, name: me.display_name || me.email },
      left ? `Clean transcript ready (${left} item${left === 1 ? "" : "s"} left for you to look at). ${AUTO_PASSED}` : `Clean transcript ready, no issues left. ${AUTO_PASSED}`,
      false,
    );
    return { ok: true };
  },
};

// ---------------------------------------------------------------- scenes (Phase A3)

export const sceneDeps: SceneDeps = {
  async startPlan(ctx, hint) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await startScenePlan(me, ctx.projectId, {
      look: ctx.options.look,
      characterStyle: await projectCharacterStyle(ctx.projectId),
      musicOn: Boolean(ctx.options.music_on),
      notes: "",
      hint,
    });
    if (!r.ok) return { ok: false, error: r.error.replace(/\.$/, "") };
    return { ok: true, jobId: r.data.jobId };
  },
  jobState,
  async applyPlan(jobId) {
    await applyScenePlanJob(jobId);
  },
  async planFacts(projectId) {
    const f = await autoSceneFacts(projectId);
    return f.state === "ready" ? { state: "ready", facts: f.facts } : f;
  },
  async approve(ctx, summary) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await approveScenePlan(me, ctx.projectId, { summary });
    if (!r.ok) return { ok: false, error: r.error.replace(/\.$/, "") };
    return { ok: true };
  },
};

// ---------------------------------------------------------------- photos (Phase A4)

export const photoDeps: PhotoDeps = {
  photoFacts: autoPhotoFacts,
  async startPick(ctx, opts) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await startAutoPick(me, ctx.projectId, { shorter: opts.shorter });
    if (r.ok) return { ok: true, jobId: r.data.jobId };
    if (r.error === NOTHING_TO_FIND) return { ok: false, nothingToDo: true };
    return { ok: false, error: r.error.replace(/\.$/, "") };
  },
  jobState,
  async applyPick(jobId) {
    await syncAssetJob(jobId);
  },
  async switchToDrawn(ctx, sceneId) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await switchToDrawn(me, ctx.projectId, sceneId);
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, kind: r.data.kind, reopened: r.data.reopened };
  },
  async approveAgain(ctx) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const f = await autoSceneFacts(ctx.projectId);
    if (f.state !== "ready") return { ok: false, error: f.state === "failed" ? f.message : "The scene plan is still being saved" };
    const v = judgeScenePlan(f.facts);
    if (!v.pass) return { ok: false, error: sceneFailureText(v.problems) };
    const r = await approveScenePlan(me, ctx.projectId, { summary: `${v.summary.replace(/\.$/, "")}; scenes with no photo were switched to drawn scenes` });
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  },
  async note(ctx, message) {
    await studioDb().from("auto_run_events").insert({ run_id: ctx.runId, stage: "photos", kind: "note", message: message.slice(0, 1000) });
  },
  async done(ctx, summary) {
    await addActivity(ctx.projectId, ctx.actor.id || null, `${ctx.actor.name}'s automatic video found the photos: ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`);
  },
};

// ---------------------------------------------------------------- build (Phase A5)

async function runNote(ctx: StageContext, stage: string, message: string): Promise<void> {
  await studioDb().from("auto_run_events").insert({ run_id: ctx.runId, stage, kind: "note", message: message.slice(0, 1000) });
}

export const buildDeps: BuildDeps = {
  async fillMissingPhotos(ctx) {
    const facts = await autoPhotoFacts(ctx.projectId);
    let reopened = false;
    for (const s of emptyScenes(facts.slots)) {
      const r = await photoDeps.switchToDrawn(ctx, s.sceneId);
      if (!r.ok) return { ok: false, error: `${sceneName(s)} has no photo and could not be switched to a drawn scene: ${r.error.replace(/\.$/, "")}` };
      reopened = reopened || r.reopened;
      await runNote(ctx, "sample", `${sceneName(s)} still had no photo, so it is now a drawn scene (the sample and the full video cannot use a “Photo missing” card).`);
    }
    if (reopened) {
      const again = await photoDeps.approveAgain(ctx);
      if (!again.ok) return { ok: false, error: `The scenes switched to drawn scenes did not pass the scene check: ${again.error.replace(/\.$/, "")}` };
    }
    return { ok: true };
  },
  async startBuild(ctx, kind) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await autoStartRender(me, ctx.projectId, kind);
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, renderId: r.data.renderId, jobId: r.data.jobId };
  },
  async buildState(ctx, kind, renderId) {
    const b = await autoRenderState(ctx.projectId, kind, renderId);
    if (b.state !== "ready") return b.state === "building" ? { state: "building" } : { state: "failed", message: b.message };
    const r = b.render;
    return {
      state: "ready",
      renderId: r.id,
      facts: {
        kind,
        status: r.status,
        hasFile: Boolean(r.video_path),
        lufs: r.lufs,
        truePeakDb: r.true_peak_db,
        durationVideo: r.duration_video,
        durationAudio: r.duration_audio,
        tEnd: r.t_end,
        autoChecks: r.auto_checks,
        missingMedia: b.missingMedia,
        minSeconds: kind === "full" ? b.minSeconds : 0,
      },
    };
  },
  async approveSample(ctx, renderId, summary) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    // Already approved (a try that stopped right after approving): nothing more to do.
    const b = await autoRenderState(ctx.projectId, "sample", renderId);
    const s5 = (await getSteps(ctx.projectId)).find((s) => s.step_no === 5);
    if (b.state === "ready" && b.render.status === "approved" && s5?.state === "done") return { ok: true };
    const r = await approveSample(me, ctx.projectId, { summary, renderId });
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  },
  async passQualityCheck(ctx, renderId, summary) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const s7 = (await getSteps(ctx.projectId)).find((s) => s.step_no === 7);
    if (s7?.state === "done") return { ok: true };
    const r = await markQcDone(me, ctx.projectId, { summary, renderId });
    return r.ok ? { ok: true } : { ok: false, error: r.error };
  },
};

// ---------------------------------------------------------------- package and ready (Phase A6)

export const packageDeps: PackageDeps = {
  async packFacts(ctx) {
    const v = await packView(ctx.projectId);
    if (!v) return null;
    const s = v.sections;
    const blocking: string[] = [];
    if (!v.chapters || !v.chapters.length) blocking.push("The voice has no chapter starts (the script needs heading lines)");
    else blocking.push(...checkPackChapters(v.chapters).problems);
    if (v.credits.missing.length) blocking.push(`${v.credits.missing.length === 1 ? "One photo has" : `${v.credits.missing.length} photos have`} no credit line`);
    const want: ("hook" | "tags" | "pinned")[] = [];
    if (!checkHook(v.hook).ok) want.push("hook");
    if (!s.tags.done) want.push("tags");
    if (!s.pinned.done) want.push("pinned");
    const present = v.thumbs.filter((t) => t.id);
    const a = present.find((t) => t.slot === "A");
    return {
      titles: { ok: s.titles.done, problems: s.titles.problems, titles: v.titles },
      description: {
        ok: s.description.done && s.tags.done && s.pinned.done,
        problems: [...s.description.problems, ...s.tags.problems, ...s.pinned.problems],
        blocking,
        want,
      },
      thumbs: {
        ok: s.thumbnails.done,
        problems: [...s.thumbnails.problems, ...present.filter((t) => !t.ok && t.problem).map((t) => `Thumbnail ${t.slot}: ${t.problem}`)],
        checking: present.some((t) => t.job && (t.job.status === "queued" || t.job.status === "running")),
        picturesOk: Boolean(a && a.ok && !a.gone) && present.every((t) => t.ok && !t.gone),
        ticked: v.ticks.spelling && v.ticks.readable,
      },
    };
  },
  async startTitles(ctx) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await suggestTitles(me, ctx.projectId, true);
    return r.ok ? { ok: true, jobId: r.data.jobId } : { ok: false, error: r.error };
  },
  async startBits(ctx, want) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await suggestBits(me, ctx.projectId, want);
    return r.ok ? { ok: true, jobId: r.data.jobId } : { ok: false, error: r.error };
  },
  async startThumbs(ctx, titles) {
    const me = await memberOf(ctx.actor);
    if (!me) return { ok: false, error: NO_OWNER };
    const r = await startThumbMake(
      me,
      ctx.projectId,
      titles.map((t) => ({ slot: t.slot, words: thumbWords(t.title) })),
    );
    if (!r.ok) return { ok: false, error: r.error };
    if (r.data.jobId) await runNote(ctx, "package", r.message ?? "Drawing the thumbnails.");
    return { ok: true, jobId: r.data.jobId };
  },
  jobState,
  async applyJob(jobId) {
    const job = await loadJob(jobId);
    if (!job || job.status !== "done") return;
    const result = (job.result ?? {}) as Record<string, unknown>;
    if (job.type === "llm.titles") await onTitlesJobComplete(job, result);
    else if (job.type === "llm.description_bits") await onBitsComplete(job, result);
    else if (job.type === "thumb.make") await onThumbMakeComplete(job, result);
  },
  async tickThumbs(ctx) {
    const me = await memberOf(ctx.actor);
    if (!me) throw new Error(NO_OWNER);
    await autoTickThumbs(me, ctx.projectId);
  },
};

/** The video's paid + Claude spend (reserved and final), split into voice / Claude / photos / other. */
export async function projectSpend(projectId: string): Promise<SpendBreakdown> {
  const { data } = await studioDb().from("cost_ledger").select("meter, provider, action, amount_inr, status").eq("project_id", projectId).in("meter", ["paid", "claude"]).in("status", ["reserved", "final"]);
  return spendBreakdown((data ?? []) as LedgerRow[]);
}

export const readyDeps: ReadyDeps = {
  async markReady(ctx) {
    const status = await refreshStatus(ctx.projectId);
    // Step 11 (the owner's schedule) waiting is the run's finish line, not "a step is waiting for the owner".
    if (status === "needs_approval" && waitingOnlyForSchedule(await getSteps(ctx.projectId))) return "ready";
    return status;
  },
  async titleA(ctx) {
    const { data } = await studioDb().from("project_titles").select("slot, title").eq("project_id", ctx.projectId).eq("slot", "A").maybeSingle();
    const t = (data as { title?: string } | null)?.title?.trim();
    if (t) return t;
    return (await getProject(ctx.projectId))?.title ?? "Your video";
  },
  spend: (ctx) => projectSpend(ctx.projectId),
  async capInr(ctx) {
    const { data } = await studioDb().from("auto_runs").select("cap_inr").eq("id", ctx.runId).maybeSingle();
    const cap = Number((data as { cap_inr?: number | string } | null)?.cap_inr);
    return Number.isFinite(cap) && cap > 0 ? cap : (await getSettings()).per_video_cap_inr;
  },
  async alreadyNotified(ctx) {
    const { data } = await studioDb().from("notifications").select("id").eq("run_id", ctx.runId).eq("kind", "run_ready").limit(1);
    return (data ?? []).length > 0;
  },
  async notify(ctx, n) {
    await notify({ kind: "run_ready", title: n.title, body: n.body, runId: ctx.runId, projectId: ctx.projectId, memberId: null });
  },
};
