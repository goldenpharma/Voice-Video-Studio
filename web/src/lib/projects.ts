import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { LIST_COLUMNS, PROJECT_COLUMNS, likePattern, type Project, type ProjectCard, type StartMode } from "@/lib/projects-core";
import type { Look } from "@/lib/channels-core";
import { addActivity } from "@/lib/steps";

export type NewProject = {
  id?: string;
  channelId: string;
  title: string;
  startMode: StartMode;
  look: Look;
  scriptText: string;
  factsAlreadyFixed: string;
  plannedPublishAt: string | null;
};

/** Makes the project with its 13 "To do" steps and a first activity line. */
export async function createProject(input: NewProject, actor: { id: string; name: string }): Promise<string> {
  const db = studioDb();
  const row: Record<string, unknown> = {
    channel_id: input.channelId,
    title: input.title,
    start_mode: input.startMode,
    look: input.look,
    script_text: input.scriptText,
    facts_already_fixed: input.factsAlreadyFixed,
    planned_publish_at: input.plannedPublishAt,
    status: "draft",
    current_step: 1,
    created_by: actor.id,
  };
  if (input.id) row.id = input.id;
  const { data, error } = await db.from("projects").insert(row).select("id").single();
  if (error || !data) throw new Error("Could not create the video");
  const id = (data as { id: string }).id;
  const steps = await db.rpc("create_project_steps", { p_project: id });
  if (steps.error) {
    await db.from("projects").delete().eq("id", id);
    throw new Error("Could not create the steps");
  }
  await addActivity(id, actor.id, `${actor.name} created this video.`);
  return id;
}

export async function getProject(id: string): Promise<Project | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await studioDb().from("projects").select(PROJECT_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("Could not read the video");
  return (data as Project | null) ?? null;
}

export async function listProjects(opts: { channelId?: string | null; archived?: boolean } = {}): Promise<ProjectCard[]> {
  let q = studioDb().from("projects").select(LIST_COLUMNS);
  q = opts.archived ? q.not("archived_at", "is", null) : q.is("archived_at", null);
  if (opts.channelId) q = q.eq("channel_id", opts.channelId);
  const { data, error } = await q.order("updated_at", { ascending: false }).limit(200);
  if (error) throw new Error("Could not read your videos");
  return (data ?? []) as ProjectCard[];
}

export async function updateProject(id: string, patch: Partial<Project>): Promise<boolean> {
  const { data, error } = await studioDb()
    .from("projects")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("id");
  if (error) throw new Error("Could not save the video");
  return Array.isArray(data) && data.length > 0;
}

/** Title contains the words typed, across videos that are not archived. */
export async function searchProjects(q: string): Promise<{ id: string; title: string; channel_id: string; status: string }[]> {
  const term = q.trim().slice(0, 100);
  if (!term) return [];
  const { data, error } = await studioDb()
    .from("projects")
    .select("id, title, channel_id, status")
    .is("archived_at", null)
    .ilike("title", likePattern(term))
    .order("updated_at", { ascending: false })
    .limit(20);
  if (error) throw new Error("Could not search");
  return (data ?? []) as { id: string; title: string; channel_id: string; status: string }[];
}

export type ActivityRow = { id: string; member_id: string | null; text: string; created_at: string };

export async function listActivity(projectId: string, limit = 30): Promise<ActivityRow[]> {
  const { data, error } = await studioDb()
    .from("project_activity")
    .select("id, member_id, text, created_at")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Could not read activity");
  return (data ?? []) as ActivityRow[];
}

export type ProjectFile = { id: string; kind: string; bytes: number | null; content_type: string | null; expires_at: string | null; created_at: string };

export async function listProjectFiles(projectId: string): Promise<ProjectFile[]> {
  const { data, error } = await studioDb()
    .from("media_files")
    .select("id, kind, bytes, content_type, expires_at, created_at")
    .eq("project_id", projectId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error("Could not read files");
  return (data ?? []) as ProjectFile[];
}

/** True when the project has a voiceover that has not been deleted. */
export async function hasVoiceover(projectId: string): Promise<boolean> {
  const files = await listProjectFiles(projectId);
  const now = Date.now();
  if (files.some((f) => f.kind === "voiceover" && (!f.expires_at || new Date(f.expires_at).getTime() > now))) return true;
  // Phase 5: a current voiceover row counts too (its audio may live under another kind, such as a chosen take).
  const { data, error } = await studioDb().from("voiceovers").select("id").eq("project_id", projectId).eq("is_current", true).limit(1);
  if (error) return false;
  return (data ?? []).length > 0;
}
