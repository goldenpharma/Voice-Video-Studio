import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { getProject, hasVoiceover, updateProject } from "@/lib/projects";
import { getChannelById } from "@/lib/channels";
import { addActivity, setStep, getSteps, type Actor } from "@/lib/steps";
import { getAlignment, getCurrentVoiceover, onScriptChanged, reopenVoiceSteps } from "@/lib/voiceovers";
import { applyResearchJob, claudeConnected, onProjectScriptSaved, startClaudeJob } from "@/lib/research";
import { claudeMeter } from "@/lib/claude-money";
import { CLAUDE_MAX_TOKENS, estimateClaudeInr, factCheckPlan } from "@/lib/claude-core";
import { canFinish, applyFix, FACT_COLUMNS, factSummary, parseFactList, spokenIn, whatChanged, type FactItem, type FactStatus } from "@/lib/facts-core";
import type { Channel } from "@/lib/channels-core";
import type { JobRow } from "@/lib/jobs-core";
import type { Member } from "@/lib/members";

/** Project → Script tab → Fact check panel (Phase 6, step 1). Callers check login; these check the video is open. */

type Fail = { ok: false; error: string };
type Ok<T = undefined> = { ok: true; data: T; message?: string };

function actorOf(me: Pick<Member, "id" | "display_name">): Actor {
  return { id: me.id, name: me.display_name };
}

export async function listFacts(projectId: string): Promise<FactItem[]> {
  const { data, error } = await studioDb().from("fact_items").select(FACT_COLUMNS).eq("project_id", projectId).order("idx", { ascending: true });
  if (error) throw new Error("Could not read the facts");
  return ((data ?? []) as FactItem[]).map((f) => ({ ...f, source_urls: Array.isArray(f.source_urls) ? f.source_urls : [] }));
}

async function openProject(projectId: string) {
  const p = await getProject(projectId);
  if (!p) return { error: "That video is not here." } as const;
  if (p.archived_at) return { error: "This video is archived. Restore it first." } as const;
  return { p } as const;
}

export function profile(ch: Channel): Record<string, unknown> {
  return {
    name: ch.name,
    script_rules: ch.script_rules,
    title_pattern: ch.title_pattern,
    title_max_chars: ch.title_max_chars,
    title_must_include: ch.title_must_include,
    chapter_rules: ch.chapter_rules,
    min_length_seconds: ch.min_length_seconds,
    target_min_seconds: ch.target_min_seconds,
    target_max_seconds: ch.target_max_seconds,
    min_words: ch.min_words,
    words_per_minute: ch.words_per_minute,
    brand_terms: ch.brand_terms,
  };
}

// ---------------------------------------------------------------- what the panel shows

export type FactPanel = {
  items: FactItem[];
  summary: string;
  changes: { old: string; new: string }[];
  finish: { ok: true } | { ok: false; reason: string };
  stepDone: boolean;
  claude: { connected: boolean; stopped: boolean; line: { tone: "amber" | "red"; text: string } | null };
  costs: { find: number; check: number; checkSearches: number; one: number };
  /** Find / check job still running or failed (their progress card shows). */
  jobs: { fact_list?: string; fact_check?: string };
  hasVoiceover: boolean;
};

async function latestRunJob(projectId: string, kind: "fact_list" | "fact_check"): Promise<string | undefined> {
  const { data } = await studioDb()
    .from("research_runs")
    .select("job_id, status, created_at")
    .eq("project_id", projectId)
    .eq("kind", kind)
    .order("created_at", { ascending: false })
    .limit(1);
  const row = ((data ?? []) as { job_id: string | null; status: string }[])[0];
  return row && row.job_id && row.status !== "done" ? row.job_id : undefined;
}

export async function factPanel(projectId: string): Promise<FactPanel> {
  const [items, meter, connected, voice, steps, project, listJob, checkJob] = await Promise.all([
    listFacts(projectId),
    claudeMeter(),
    claudeConnected(),
    hasVoiceover(projectId),
    getSteps(projectId),
    getProject(projectId),
    latestRunJob(projectId, "fact_list"),
    latestRunJob(projectId, "fact_check"),
  ]);
  const scriptChars = project?.script_text.length ?? 0;
  const toCheck = items.filter((f) => f.status === "unchecked").length || items.length;
  const plan = factCheckPlan(toCheck);
  const one = factCheckPlan(1);
  return {
    items,
    summary: factSummary(items),
    changes: whatChanged(items),
    finish: canFinish(items),
    stepDone: steps.find((s) => s.step_no === 1)?.state === "done",
    claude: { connected, stopped: meter.level === "stopped", line: meter.line },
    costs: {
      find: estimateClaudeInr({ promptChars: scriptChars + 6000, maxTokens: CLAUDE_MAX_TOKENS["llm.fact_list"] }, meter.prices),
      check: estimateClaudeInr({ promptChars: 6000 * plan.batches + toCheck * 400, maxTokens: plan.maxTokens, searches: plan.searches }, meter.prices),
      checkSearches: plan.searches,
      one: estimateClaudeInr({ promptChars: 6400, maxTokens: one.maxTokens, searches: one.searches }, meter.prices),
    },
    jobs: { fact_list: listJob, fact_check: checkJob },
    hasVoiceover: voice,
  };
}

// ---------------------------------------------------------------- adding facts

async function nextIdx(projectId: string): Promise<number> {
  const items = await listFacts(projectId);
  return items.reduce((m, f) => Math.max(m, f.idx), 0) + 1;
}

export async function addFacts(me: Member, projectId: string, claims: { claim: string; line?: string }[]): Promise<Ok<{ added: number }> | Fail> {
  const o = await openProject(projectId);
  if ("error" in o) return { ok: false, error: o.error! };
  const existing = new Set((await listFacts(projectId)).map((f) => f.claim.trim().toLowerCase()));
  const rows = claims
    .map((c) => ({ claim: c.claim.replace(/\s+/g, " ").trim().slice(0, 2000), line: (c.line ?? "").trim().slice(0, 2000) }))
    .filter((c) => c.claim.length >= 3 && !existing.has(c.claim.toLowerCase()));
  if (rows.length === 0) return { ok: false, error: "Type a fact of at least 3 letters (it may already be in the list)." };
  let idx = await nextIdx(projectId);
  const { error } = await studioDb()
    .from("fact_items")
    .insert(rows.map((r) => ({ project_id: projectId, idx: idx++, claim: r.claim, script_line: r.line, status: "unchecked", source_urls: [] })));
  if (error) return { ok: false, error: "Could not add the fact. Try again." };
  await addActivity(projectId, me.id, `${me.display_name} added ${rows.length} fact${rows.length === 1 ? "" : "s"} to check.`);
  return { ok: true, data: { added: rows.length }, message: rows.length === 1 ? "Fact added." : `${rows.length} facts added.` };
}

export async function pasteFacts(me: Member, projectId: string, text: string): Promise<Ok<{ added: number }> | Fail> {
  const claims = parseFactList(text);
  if (claims.length === 0) return { ok: false, error: "Paste one fact per line." };
  return addFacts(me, projectId, claims.map((claim) => ({ claim })));
}

export async function removeFact(projectId: string, factId: string): Promise<Ok | Fail> {
  const o = await openProject(projectId);
  if ("error" in o) return { ok: false, error: o.error! };
  const { data } = await studioDb().from("fact_items").delete().eq("project_id", projectId).eq("id", factId).select("id");
  return data && (data as unknown[]).length ? { ok: true, data: undefined, message: "Fact removed." } : { ok: false, error: "That fact is not here." };
}

// ---------------------------------------------------------------- Claude: find and check

export async function startFindFacts(me: Member, projectId: string): Promise<Ok<{ jobId: string }> | Fail> {
  const o = await openProject(projectId);
  if ("error" in o) return { ok: false, error: o.error! };
  const script = o.p.script_text.trim();
  if (scriptTooShort(script)) return { ok: false, error: "Add the script first (at least a few sentences)." };
  const ch = await getChannelById(o.p.channel_id);
  if (!ch) return { ok: false, error: "The channel for this video is gone." };
  const r = await startClaudeJob(me, {
    type: "llm.fact_list",
    kind: "fact_list",
    session: null,
    projectId,
    title: `Find facts — ${o.p.title}`,
    input: { channel: profile(ch), script },
    maxTokens: CLAUDE_MAX_TOKENS["llm.fact_list"],
  });
  return r.ok ? { ok: true, data: r.data, message: r.message } : r;
}

function scriptTooShort(script: string): boolean {
  return script.split(/\s+/).filter(Boolean).length < 10;
}

/** Check all facts not checked yet (or one fact again). Facts go in batches of 4, up to 3 web searches each. */
export async function startCheckFacts(me: Member, projectId: string, factId?: string): Promise<Ok<{ jobId: string }> | Fail> {
  const o = await openProject(projectId);
  if ("error" in o) return { ok: false, error: o.error! };
  const items = await listFacts(projectId);
  let pick = factId ? items.filter((f) => f.id === factId) : items.filter((f) => f.status === "unchecked");
  if (!factId && pick.length === 0) pick = items;
  if (pick.length === 0) return { ok: false, error: factId ? "That fact is not here." : "No facts listed yet. Press 'Find facts in this script' or add them yourself." };
  const ch = await getChannelById(o.p.channel_id);
  if (!ch) return { ok: false, error: "The channel for this video is gone." };
  const plan = factCheckPlan(pick.length);
  const r = await startClaudeJob(me, {
    type: "llm.fact_check",
    kind: "fact_check",
    session: null,
    projectId,
    title: pick.length === 1 ? `Check a fact — ${o.p.title}` : `Check ${pick.length} facts — ${o.p.title}`,
    input: { channel: profile(ch), facts: pick.map((f) => ({ id: f.id, claim: f.claim, line: f.script_line })) },
    maxTokens: plan.maxTokens,
    searches: plan.searches,
  });
  return r.ok ? { ok: true, data: r.data, message: r.message } : r;
}

/** Lines the accepted voiceover already says (for the red "Re-record this exact line" box). */
async function spokenSentences(projectId: string): Promise<{ text: string; matched: boolean }[] | null> {
  const vo = await getCurrentVoiceover(projectId).catch(() => null);
  if (!vo?.accepted_at) return null;
  const al = await getAlignment(projectId).catch(() => null);
  if (!al || al.voiceover_id !== vo.id) return null;
  return al.sentences;
}

export async function onFactJobComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  await applyFactJob(job.id, job, result);
}

/** Saves a finished find/check job into the facts list (once). */
export async function applyFactJob(jobId: string, job?: JobRow, result?: Record<string, unknown>): Promise<boolean> {
  const claimed = await applyResearchJob(jobId, job, result);
  if (!claimed) return false;
  const { data } = await studioDb().from("research_runs").select("project_id, kind, output").eq("job_id", jobId).maybeSingle();
  const run = data as { project_id: string | null; kind: string; output: Record<string, unknown> } | null;
  if (!run?.project_id) return false;
  const projectId = run.project_id;
  const out = run.output ?? {};
  const db = studioDb();

  if (run.kind === "fact_list") {
    const facts = (Array.isArray(out.facts) ? out.facts : []) as { claim: string; line: string }[];
    const existing = new Set((await listFacts(projectId)).map((f) => f.claim.trim().toLowerCase()));
    let idx = await nextIdx(projectId);
    const rows = facts.filter((f) => f.claim && !existing.has(f.claim.trim().toLowerCase())).map((f) => ({ project_id: projectId, idx: idx++, claim: f.claim.slice(0, 2000), script_line: (f.line ?? "").slice(0, 2000), status: "unchecked", source_urls: [] }));
    if (rows.length) await db.from("fact_items").insert(rows);
    await addActivity(projectId, null, `Claude found ${rows.length} fact${rows.length === 1 ? "" : "s"} to check.`);
    return true;
  }
  if (run.kind === "fact_check") {
    const results = (Array.isArray(out.results) ? out.results : []) as { id: string; status: FactStatus; finding: string; sources: string[]; suggested_line: string }[];
    const items = await listFacts(projectId);
    const spoken = await spokenSentences(projectId);
    const now = new Date().toISOString();
    for (const r of results) {
      const f = items.find((x) => x.id === r.id);
      if (!f || !["right", "wrong", "unclear"].includes(r.status)) continue;
      const wrong = r.status === "wrong";
      await db
        .from("fact_items")
        .update({
          status: r.status,
          finding: String(r.finding ?? "").slice(0, 2000),
          source_urls: (r.sources ?? []).slice(0, 3),
          suggested_line: wrong ? String(r.suggested_line ?? "").slice(0, 2000) : "",
          applied: false,
          keep_reason: null,
          rerecord_needed: Boolean(wrong && spoken && spokenIn(spoken, f.script_line)),
          checked_by_human: null,
          human_note: null,
          checked_at: now,
        })
        .eq("id", f.id);
    }
    const after = await listFacts(projectId);
    await addActivity(projectId, null, `Fact check: ${factSummary(after)}.`);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- fixing and finishing

/** Apply to script: swaps the wrong line for the suggested one, bumps the script version, re-opens steps 2–3 when a voiceover exists. */
export async function applyFactToScript(me: Member, projectId: string, factId: string): Promise<Ok<{ reopened: boolean }> | Fail> {
  const o = await openProject(projectId);
  if ("error" in o) return { ok: false, error: o.error! };
  const f = (await listFacts(projectId)).find((x) => x.id === factId);
  if (!f) return { ok: false, error: "That fact is not here." };
  if (f.status !== "wrong" || !f.suggested_line.trim()) return { ok: false, error: "Only a wrong fact with a suggested line can be applied." };
  if (f.applied) return { ok: false, error: "This fix is already in the script." };
  const next = applyFix(o.p.script_text, f.script_line, f.suggested_line);
  if (next === null) return { ok: false, error: "That line is not in the script any more. Change it by hand, then press 'Keeping as is' with a reason." };
  const version = o.p.script_version + 1;
  await updateProject(projectId, { script_text: next, script_version: version });
  await studioDb().from("fact_items").update({ applied: true, old_line: f.script_line, script_line: f.suggested_line.trim() }).eq("id", f.id);
  const actor = actorOf(me);
  await addActivity(projectId, me.id, `${me.display_name} applied a fact fix to the script (version ${version}).`);
  let reopened = false;
  if (await hasVoiceover(projectId)) {
    reopened = await reopenVoiceSteps(projectId, actor, "Script changed by a fact fix — check again.");
    if (reopened) await addActivity(projectId, null, "A fact fix changed the script after the voiceover, so steps 2 and 3 are open again.");
    await onScriptChanged(projectId, actor).catch(() => null);
  }
  if (o.p.start_mode === "research") await onProjectScriptSaved(projectId, next).catch(() => null);
  return { ok: true, data: { reopened }, message: f.rerecord_needed ? "Applied. Re-record the line shown in red." : "Applied to the script." };
}

export async function keepFact(me: Member, projectId: string, factId: string, reason: string): Promise<Ok | Fail> {
  const o = await openProject(projectId);
  if ("error" in o) return { ok: false, error: o.error! };
  const why = reason.replace(/\s+/g, " ").trim().slice(0, 500);
  if (why.length < 3) return { ok: false, error: "Say why you are keeping this line." };
  const { data } = await studioDb().from("fact_items").update({ keep_reason: why }).eq("project_id", projectId).eq("id", factId).eq("status", "wrong").select("id");
  if (!data || (data as unknown[]).length === 0) return { ok: false, error: "Only a wrong fact can be kept as is." };
  await addActivity(projectId, me.id, `${me.display_name} kept a line as is: ${why}`);
  return { ok: true, data: undefined, message: "Kept as is." };
}

export async function markRight(me: Member, projectId: string, factId: string, note: string): Promise<Ok | Fail> {
  const o = await openProject(projectId);
  if ("error" in o) return { ok: false, error: o.error! };
  const why = note.replace(/\s+/g, " ").trim().slice(0, 500);
  if (why.length < 3) return { ok: false, error: "Add a short note: how do you know it is right?" };
  const { data } = await studioDb()
    .from("fact_items")
    .update({ status: "right", checked_by_human: me.id, human_note: why, suggested_line: "", rerecord_needed: false, checked_at: new Date().toISOString() })
    .eq("project_id", projectId)
    .eq("id", factId)
    .select("id");
  if (!data || (data as unknown[]).length === 0) return { ok: false, error: "That fact is not here." };
  await addActivity(projectId, me.id, `${me.display_name} marked a fact as right: ${why}`);
  return { ok: true, data: undefined, message: "Marked as right." };
}

/** Mark fact check done → ticks step 1 (only when the finish rules pass). */
export async function finishFactCheck(me: Member, projectId: string): Promise<Ok | Fail> {
  const o = await openProject(projectId);
  if ("error" in o) return { ok: false, error: o.error! };
  const items = await listFacts(projectId);
  const check = canFinish(items);
  if (!check.ok) return { ok: false, error: check.reason };
  await setStep(projectId, 1, "done", factSummary(items), { actor: actorOf(me) });
  return { ok: true, data: undefined, message: "Fact check done." };
}
