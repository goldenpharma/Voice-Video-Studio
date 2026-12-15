"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { LOOKS } from "@/lib/channels-core";
import { getChannelById, listChannels } from "@/lib/channels";
import { createProject, getProject, hasVoiceover, searchProjects, updateProject } from "@/lib/projects";
import { addActivity, getSteps, setStep } from "@/lib/steps";
import { STATUS_LABELS, activityText, checkAction, stepInfo, type ProjectStatus, type Step, type StepAction } from "@/lib/steps-core";
import { createDownloadUrl } from "@/lib/storage";
import { VOICEOVER_TYPES, checkVoiceoverFile } from "@/lib/projects-core";
import { createUploadUrl, registerFile } from "@/lib/storage";
import { publicSupabaseEnv } from "@/lib/env";
import { studioDb } from "@/lib/supabase/service";
import { addVoiceover, onScriptChanged } from "@/lib/voiceovers";
import { onProjectScriptSaved } from "@/lib/research";
import { approveScenePlan, askSceneChanges, hasScenePlan, sendScenePlan } from "@/lib/scenes";
import { askScheduleChanges } from "@/lib/uploads";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function actorOf(m: { id: string; display_name: string; email: string }) {
  return { id: m.id, name: m.display_name || m.email };
}

export type UploadTarget = { projectId: string; path: string; token: string; signedUrl: string; tusEndpoint: string | null };

/** Hands out a signed upload for a new video's voiceover. The project id is chosen now so the file lands in its folder. */
export async function prepareVoiceoverUploadAction(fileName: string, bytes: number): Promise<ActionResult<UploadTarget>> {
  await requireMember();
  const check = checkVoiceoverFile(fileName, bytes);
  if (!check.ok) return fail(check.error, "file");
  try {
    const projectId = crypto.randomUUID();
    const up = await createUploadUrl({ scope: "project", projectId, kind: "voiceover", ext: check.ext });
    const env = publicSupabaseEnv();
    return {
      ok: true,
      data: { projectId, ...up, tusEndpoint: env ? `${env.url.replace(/\/$/, "")}/storage/v1/upload/resumable/sign` : null },
    };
  } catch {
    return fail("Could not get the upload ready. Check your internet and try again.");
  }
}

const createInput = z.object({
  channelId: z.string().regex(UUID, "Pick a channel."),
  title: z.string().trim().min(1, "Type a working title.").max(200, "Keep the title under 200 characters."),
  startMode: z.enum(["script", "voiceover", "research"]),
  look: z.enum(LOOKS),
  scriptText: z.string().max(200_000, "This script is too long."),
  factsAlreadyFixed: z.string().max(10_000),
  plannedPublishAt: z.string().datetime().nullable(),
  voiceover: z
    .object({
      projectId: z.string().regex(UUID),
      path: z.string(),
      bytes: z.number().int().positive(),
      fileName: z.string(),
    })
    .nullable(),
});
export type CreateProjectInput = z.input<typeof createInput>;

async function storedObjectExists(path: string): Promise<boolean> {
  const slash = path.lastIndexOf("/");
  const { data, error } = await studioDb().bucket().list(path.slice(0, slash), { search: path.slice(slash + 1), limit: 1 });
  return !error && Array.isArray(data) && data.some((o: { name: string }) => o.name === path.slice(slash + 1));
}

export async function createProjectAction(input: CreateProjectInput): Promise<ActionResult<{ id: string }>> {
  const me = await requireMember();
  const parsed = createInput.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = String(issue?.path[0] ?? "");
    const msg = issue?.message && /^[A-Z][a-z]/.test(issue.message) && !issue.message.startsWith("Invalid") ? issue.message : "Check this field.";
    return fail(msg, field);
  }
  const v = parsed.data;
  if (v.startMode === "script" && !v.scriptText.trim()) return fail("Paste the script first.", "scriptText");
  if (v.startMode === "voiceover" && !v.voiceover) return fail("Choose the voiceover file first.", "file");

  try {
    const channel = await getChannelById(v.channelId);
    if (!channel) return fail("Pick a channel.", "channelId");

    let projectId: string | undefined;
    if (v.startMode === "voiceover" && v.voiceover) {
      const vo = v.voiceover;
      const check = checkVoiceoverFile(vo.fileName, vo.bytes);
      if (!check.ok) return fail(check.error, "file");
      const shape = new RegExp(`^projects/${vo.projectId}/voiceover/[0-9a-f-]{36}\\.${check.ext}$`);
      if (!shape.test(vo.path)) return fail("Upload the voiceover again.", "file");
      if (!(await storedObjectExists(vo.path))) return fail("The voiceover did not finish uploading. Press Resume.", "file");
      projectId = vo.projectId;
    }

    const actor = actorOf(me);
    const id = await createProject(
      {
        id: projectId,
        channelId: channel.id,
        title: v.title,
        startMode: v.startMode,
        look: v.look,
        scriptText: v.scriptText,
        factsAlreadyFixed: v.factsAlreadyFixed.trim(),
        plannedPublishAt: v.plannedPublishAt,
      },
      actor,
    );

    if (v.startMode === "voiceover" && v.voiceover) {
      const ext = v.voiceover.fileName.split(".").pop()!.toLowerCase();
      await registerFile({
        path: v.voiceover.path,
        kind: "voiceover",
        retention: "working",
        projectId: id,
        bytes: v.voiceover.bytes,
        contentType: VOICEOVER_TYPES[ext] ?? null,
        userId: me.id,
      });
      // Phase 5: the uploaded voiceover is checked straight away (best effort; the Voice tab can start it again).
      await addVoiceover(actor, id, { source: "upload", path: v.voiceover.path, name: v.voiceover.fileName }).catch(() => null);
    }
    revalidatePath("/");
    return { ok: true, data: { id } };
  } catch {
    return fail("Could not create the video. Check your internet and try again.");
  }
}

// ---------------------------------------------------------------- Rename / archive

const titleSchema = z.string().trim().min(1, "Type a title.").max(200, "Keep the title under 200 characters.");

export async function renameProjectAction(id: string, title: string): Promise<ActionResult> {
  const me = await requireMember();
  const parsed = titleSchema.safeParse(title);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Type a title.", "title");
  try {
    const project = await getProject(id);
    if (!project) return fail("That video is not here.");
    if (project.title === parsed.data) return { ok: true };
    await updateProject(id, { title: parsed.data });
    await addActivity(id, me.id, `${actorOf(me).name} renamed the video to “${parsed.data}”.`);
    revalidatePath("/");
    revalidatePath(`/projects/${id}`);
    return { ok: true, message: "Renamed." };
  } catch {
    return fail("Could not rename. Try again.");
  }
}

export async function archiveProjectAction(id: string, archive: boolean): Promise<ActionResult> {
  const me = await requireMember();
  try {
    const project = await getProject(id);
    if (!project) return fail("That video is not here.");
    await updateProject(id, { archived_at: archive ? new Date().toISOString() : null });
    await addActivity(id, me.id, `${actorOf(me).name} ${archive ? "archived" : "restored"} the video.`);
    revalidatePath("/");
    revalidatePath(`/projects/${id}`);
    return { ok: true, message: archive ? "Archived." : "Restored." };
  } catch {
    return fail(archive ? "Could not archive. Try again." : "Could not restore. Try again.");
  }
}

// ---------------------------------------------------------------- Steps and approvals

const STEP_ACTIONS: StepAction[] = ["done", "skip", "approve", "changes", "send", "retry"];

/**
 * One button on the task list. Order and role rules are checked here on the server
 * (an editor's approve call is refused even if the button is forced on).
 */
/** The steps as saved, sent back so the task list shows the change at once even if the page refresh lags. */
async function savedSteps(projectId: string): Promise<{ steps: Step[] } | undefined> {
  try {
    return { steps: await getSteps(projectId) };
  } catch {
    return undefined;
  }
}

export async function stepAction(
  projectId: string,
  stepNo: number,
  action: StepAction,
  text?: string,
): Promise<ActionResult<{ steps: Step[] }>> {
  const me = await requireMember();
  if (!STEP_ACTIONS.includes(action) || !Number.isInteger(stepNo) || stepNo < 1 || stepNo > 13) return fail("That step is not here.");
  const note = (text ?? "").trim().slice(0, 1000);
  try {
    const project = await getProject(projectId);
    if (!project) return fail("That video is not here.");
    if (project.archived_at) return fail("This video is archived. Restore it first.");
    const steps = await getSteps(projectId);
    const check = checkAction(steps, stepNo, action, me.role, note);
    if (!check.ok) return fail(check.error);

    // Phase 7: once a scene plan exists, STOP 1 decisions go through the plan's checks (red items block,
    // the summary lines are saved, the plan is marked approved). Owner-only is checked again inside.
    if (stepNo === 4 && (action === "approve" || action === "changes" || action === "send") && (await hasScenePlan(projectId))) {
      const r = action === "approve" ? await approveScenePlan(me, projectId) : action === "changes" ? await askSceneChanges(me, projectId, note) : await sendScenePlan(me, projectId);
      if (!r.ok) return fail(r.error);
      revalidatePath(`/projects/${projectId}`);
      revalidatePath("/");
      return { ok: true, message: r.message, data: await savedSteps(projectId) };
    }

    // Phase 16: steps 11–13 live in the Upload tab. STOP 3 goes through the schedule (time, 6-hour rule, pack and
    // file checks, owner only); steps 12 and 13 are ticked by the after-live checklist and the wrap-up form.
    if (stepNo === 11 && (action === "approve" || action === "send" || action === "done")) {
      return fail("Pick the time and approve it in the Schedule section of the Upload tab.");
    }
    if (stepNo === 11 && action === "changes") {
      const r = await askScheduleChanges(me, projectId, note);
      if (!r.ok) return fail(r.error);
      revalidatePath(`/projects/${projectId}`);
      revalidatePath("/");
      return { ok: true, message: "Sent back with your comment.", data: await savedSteps(projectId) };
    }
    if (stepNo === 12 && action === "done") return fail("Tick the checklist in the Upload tab under \u201cAfter it goes live\u201d.");
    if (stepNo === 13 && action === "done") return fail("Fill in the wrap-up notes in the Upload tab.");

    const actor = actorOf(me);
    const info = stepInfo(stepNo);
    switch (action) {
      case "done":
        await setStep(projectId, stepNo, "done", "Marked done by hand.", { actor, activity: activityText(actor.name, stepNo, "done") });
        break;
      case "skip":
        await setStep(projectId, stepNo, "skipped", `Skipped: ${note}`, { actor, skipReason: note, activity: activityText(actor.name, stepNo, "skip", note) });
        break;
      case "send":
        await setStep(projectId, stepNo, "needs_owner", null, { actor, activity: activityText(actor.name, stepNo, "send") });
        break;
      case "retry":
        await setStep(projectId, stepNo, "todo", null, { actor, activity: activityText(actor.name, stepNo, "retry") });
        break;
      case "approve":
      case "changes": {
        const current = steps.find((s) => s.step_no === stepNo);
        const lines = (current?.summary ?? "")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 10);
        const ins = await studioDb()
          .from("approvals")
          .insert({
            project_id: projectId,
            stop_no: info.stop,
            decision: action === "approve" ? "approved" : "changes",
            summary_lines: lines,
            comment: action === "changes" ? note : note || null,
            decided_by: me.id,
          });
        if (ins.error) throw new Error("approval not saved");
        if (action === "approve") {
          await setStep(projectId, stepNo, "done", `Approved by ${actor.name}.`, { actor, activity: activityText(actor.name, stepNo, "approve") });
        } else {
          await setStep(projectId, stepNo, "todo", `Changes asked: ${note}`, { actor, activity: activityText(actor.name, stepNo, "changes", note) });
        }
        break;
      }
    }
    revalidatePath(`/projects/${projectId}`);
    revalidatePath("/");
    return { ok: true, data: await savedSteps(projectId) };
  } catch {
    return fail("Could not save this step. Check your internet and try again.");
  }
}

// ---------------------------------------------------------------- Script

export async function saveScriptAction(
  projectId: string,
  text: string,
): Promise<ActionResult<{ version: number; reopened: boolean }>> {
  const me = await requireMember();
  if (text.length > 200_000) return fail("This script is too long.");
  try {
    const project = await getProject(projectId);
    if (!project) return fail("That video is not here.");
    if (project.archived_at) return fail("This video is archived. Restore it first.");
    if (project.script_text === text) return { ok: true, message: "No changes to save.", data: { version: project.script_version, reopened: false } };
    const version = project.script_version + 1;
    await updateProject(projectId, { script_text: text, script_version: version });
    const actor = actorOf(me);
    await addActivity(projectId, me.id, `${actor.name} saved the script (version ${version}).`);

    let reopened = false;
    if (await hasVoiceover(projectId)) {
      const steps = await getSteps(projectId);
      for (const no of [1, 2, 3]) {
        const s = steps.find((x) => x.step_no === no);
        if (s && s.state !== "todo" && s.state !== "running") {
          await setStep(projectId, no, "todo", "Script changed — check again.", { actor, activity: null });
          reopened = true;
        }
      }
      if (reopened) await addActivity(projectId, null, "The script changed after the voiceover, so steps 1 to 3 are open again.");
      // Phase 5: time the sentences again against the new script (needs the voiceover's words).
      await onScriptChanged(projectId, actor).catch(() => null);
    }
    // Phase 6: a video made from Research compares its script with the competitors again (free).
    if (project.start_mode === "research") await onProjectScriptSaved(projectId, text).catch(() => null);
    revalidatePath(`/projects/${projectId}`);
    return {
      ok: true,
      message: reopened ? "The voiceover no longer matches these lines" : "Script saved.",
      data: { version, reopened },
    };
  } catch {
    return fail("Could not save the script. Check your internet and try again.");
  }
}

// ---------------------------------------------------------------- Duplicate / files

export async function duplicateProjectAction(projectId: string): Promise<ActionResult<{ id: string }>> {
  const me = await requireMember();
  try {
    const p = await getProject(projectId);
    if (!p) return fail("That video is not here.");
    const id = await createProject(
      {
        channelId: p.channel_id,
        title: `Copy of ${p.title}`.slice(0, 200),
        // The voiceover file is not copied, so a copy of a voiceover video starts from its script.
        startMode: p.start_mode === "voiceover" ? "script" : p.start_mode,
        look: p.look,
        scriptText: p.script_text,
        factsAlreadyFixed: p.facts_already_fixed,
        plannedPublishAt: null,
      },
      actorOf(me),
    );
    revalidatePath("/");
    return { ok: true, data: { id } };
  } catch {
    return fail("Could not make a copy. Try again.");
  }
}

export async function fileLinkAction(fileId: string): Promise<ActionResult<{ url: string }>> {
  const me = await requireMember();
  if (!UUID.test(fileId)) return fail("That file is not here.");
  try {
    const link = await createDownloadUrl(fileId, me.id);
    if (!link) return fail("This file was deleted by the 10-day cleanup. Upload it again to continue.");
    return { ok: true, data: { url: link.url } };
  } catch {
    return fail("Could not open the file. Try again.");
  }
}

// ---------------------------------------------------------------- Search

export type SearchHit = { id: string; title: string; channel: string; status: string };

/** Sidebar search: titles containing the words typed, across videos that are not archived. */
export async function searchProjectsAction(q: string): Promise<ActionResult<SearchHit[]>> {
  await requireMember();
  if (!q.trim()) return { ok: true, data: [] };
  try {
    const [hits, channels] = await Promise.all([searchProjects(q), listChannels()]);
    const names = new Map(channels.map((c) => [c.id, c.name]));
    return {
      ok: true,
      data: hits.map((h) => ({
        id: h.id,
        title: h.title,
        channel: names.get(h.channel_id) ?? "",
        status: STATUS_LABELS[h.status as ProjectStatus] ?? "",
      })),
    };
  } catch {
    return fail("Could not search. Check your internet and try again.");
  }
}
