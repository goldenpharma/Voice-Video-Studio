/** Version mark (owner, 15/12/2026): plain words for which website and worker build is running. Pure. */
import { formatDateTime } from "@/lib/format";

export type WorkerVersion = { state: "ok"; version: string | null; build: string | null } | { state: "asleep" | "off" };

export function websiteLabel(sha: string | undefined, builtAt: string | undefined): string {
  const id = (sha || "local").slice(0, 7);
  const when = builtAt && !Number.isNaN(Date.parse(builtAt)) ? ` · ${formatDateTime(builtAt)}` : "";
  return `Website ${id}${when}`;
}

export function workerLabel(w: WorkerVersion | null): string {
  if (!w) return "Worker …";
  if (w.state !== "ok") return w.state === "off" ? "Worker not connected" : "Worker asleep";
  const v = w.version ? `v${w.version}` : "";
  const b = w.build ? ` (${w.build.slice(0, 7)})` : "";
  return `Worker ${v}${b}`.trim();
}
