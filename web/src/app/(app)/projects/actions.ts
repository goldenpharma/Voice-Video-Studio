"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { LOOKS } from "@/lib/channels-core";
import { getChannelById } from "@/lib/channels";
import { createProject, getProject, updateProject } from "@/lib/projects";
import { addActivity } from "@/lib/steps";
import { VOICEOVER_TYPES, checkVoiceoverFile } from "@/lib/projects-core";
import { createUploadUrl, registerFile } from "@/lib/storage";
import { publicSupabaseEnv } from "@/lib/env";
import { studioDb } from "@/lib/supabase/service";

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
