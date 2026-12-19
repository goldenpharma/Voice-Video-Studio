/** Storage paths and expiry rules for the studio-media bucket (conventions C5). */

export type Retention = "final" | "working" | "keep";

const SEGMENT = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const EXT = /^[a-z0-9]{1,8}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function seg(v: string, what: string): string {
  if (!SEGMENT.test(v)) throw new Error(`Bad ${what}`);
  return v;
}

export type PathSpec =
  | { scope: "project"; projectId: string; kind: string; ext: string }
  | { scope: "tool"; tool: string; ext: string }
  | { scope: "voice"; voiceId: string; file: string };

export function mediaPath(spec: PathSpec, id: string = crypto.randomUUID()): string {
  if (spec.scope === "voice") {
    const [name, ext] = spec.file.split(/\.(?=[^.]+$)/);
    if (!name || !ext || !EXT.test(ext)) throw new Error("Bad file name");
    return `voices/${seg(spec.voiceId, "voice")}/${seg(name, "file name")}.${ext}`;
  }
  const ext = spec.ext.toLowerCase();
  if (!EXT.test(ext)) throw new Error("Bad extension");
  if (!UUID.test(id)) throw new Error("Bad id");
  if (spec.scope === "project") {
    if (!UUID.test(spec.projectId)) throw new Error("Bad project");
    return `projects/${spec.projectId}/${seg(spec.kind, "kind")}/${id}.${ext}`;
  }
  return `tools/${seg(spec.tool, "tool")}/${id}.${ext}`;
}

/** Only paths shaped like the ones above may be signed or registered. */
export function isStudioPath(path: string): boolean {
  return /^(projects|tools|voices)\/[a-z0-9][a-z0-9/_.-]*$/.test(path) && !path.includes("..") && !path.includes("//");
}

/** Normal keep time: 10 days (owner, 15/12/2026; was 24 hours). Keep rules in retention-core.ts can hold a file longer. */
export const FINAL_HOURS = 240;

/** final: always 10 days. working: the owner's setting (24 h / 3 / 7 / 10 days). keep: never auto-deleted. */
export function expiresAtFor(retention: Retention, workingKeepHours: number, now: Date = new Date()): Date | null {
  if (retention === "keep") return null;
  const hours = retention === "final" ? FINAL_HOURS : [24, 72, 168, 240].includes(workingKeepHours) ? workingKeepHours : FINAL_HOURS;
  return new Date(now.getTime() + hours * 3600_000);
}
