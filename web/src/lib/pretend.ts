import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { studioDb } from "@/lib/supabase/service";

/**
 * Self-test pretend mode (Phase 17). While the self-test runner works on a test project in pretend mode, every
 * "is the key connected?" check says yes and the Claude credit cap is not in the way — because nothing is spent:
 * jobs for that project go to the worker marked `pretend: true` with no cost reservation and no keys, and the worker
 * answers them with its free mocks. Only the runner opens this scope; normal screens never do.
 */
const scope = new AsyncLocalStorage<{ projectId: string }>();

export function withPretend<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  return scope.run({ projectId }, fn);
}

/** True inside the self-test runner's pretend scope. */
export function inPretend(): boolean {
  return Boolean(scope.getStore());
}

/** Whether a project is a self-test project, and whether its jobs run in pretend mode (latest self-test run is a
 * pretend one). Real projects answer { test: false, pretend: false } after one small read. */
export async function testModeOf(projectId: string | null | undefined): Promise<{ test: boolean; pretend: boolean }> {
  const no = { test: false, pretend: false };
  if (!projectId) return no;
  try {
    const db = studioDb();
    const { data: p } = await db.from("projects").select("is_test").eq("id", projectId).maybeSingle();
    if (!(p as { is_test?: boolean } | null)?.is_test) return no;
    const { data: runs } = await db.from("selftest_runs").select("mode, started_at").eq("project_id", projectId).order("started_at", { ascending: false }).limit(1);
    return { test: true, pretend: ((runs ?? []) as { mode: string }[])[0]?.mode === "pretend" };
  } catch {
    return no;
  }
}
