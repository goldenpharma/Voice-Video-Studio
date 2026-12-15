import "server-only";
import { hasVoiceover, updateProject } from "@/lib/projects";
import { addActivity, getSteps, setStep, type Actor } from "@/lib/steps";
import { onScriptChanged } from "@/lib/voiceovers";
import { onProjectScriptSaved } from "@/lib/research";
import type { Project } from "@/lib/projects-core";

/**
 * Saving a video's script: the one path for a pasted or typed script (Project → Script → Save) and for the script an
 * automatic video writes (Phase A2). Bumps the version; when a voiceover already exists, steps 1–3 open again and the
 * sentences are timed again; a video made from Research compares its script with the competitors again.
 */
export async function saveProjectScript(
  project: Pick<Project, "id" | "script_text" | "script_version" | "start_mode">,
  text: string,
  actor: NonNullable<Actor>,
  activity?: string,
): Promise<{ version: number; reopened: boolean; unchanged: boolean }> {
  if (project.script_text === text) return { version: project.script_version, reopened: false, unchanged: true };
  const projectId = project.id;
  const version = project.script_version + 1;
  await updateProject(projectId, { script_text: text, script_version: version });
  await addActivity(projectId, actor.id || null, activity ?? `${actor.name} saved the script (version ${version}).`);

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
  return { version, reopened, unchanged: false };
}
