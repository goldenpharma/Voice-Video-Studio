import { beforeEach, describe, expect, it, vi } from "vitest";

// The job-ended hook and the cron must never break a job callback, even before the run tables exist.

let answer: { data: unknown; error: { code?: string; message: string } | null } = { data: [], error: null };
let throws = false;

function chain(): unknown {
  const target = {
    then(res: (v: unknown) => unknown, rej: (e: unknown) => unknown) {
      if (throws) return Promise.reject(new Error("offline")).then(res, rej);
      return Promise.resolve(answer).then(res, rej);
    },
  };
  return new Proxy(target, { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : () => chain()) });
}

vi.mock("@/lib/supabase/service", () => ({ studioDb: () => ({ from: () => chain() }) }));

const { onJobEnded, advanceAllRunning } = await import("@/lib/auto/engine");
const { afterJobEnded } = await import("@/lib/jobs");

beforeEach(() => {
  answer = { data: [], error: null };
  throws = false;
});

describe("job ended hook", () => {
  it("does nothing for a job without a video", async () => {
    await expect(afterJobEnded({ id: "j", project_id: null })).resolves.toBeUndefined();
  });

  it("never throws when the run tables are missing or the database is down", async () => {
    answer = { data: null, error: { code: "42P01", message: 'relation "studio.auto_runs" does not exist' } };
    await expect(onJobEnded({ id: "j", project_id: "p" })).resolves.toBeUndefined();
    await expect(afterJobEnded({ id: "j", project_id: "p" })).resolves.toBeUndefined();
    throws = true;
    await expect(onJobEnded({ id: "j", project_id: "p" })).resolves.toBeUndefined();
    await expect(afterJobEnded({ id: "j", project_id: "p" })).resolves.toBeUndefined();
  });

  it("the cron answers missing instead of failing before the migration", async () => {
    answer = { data: null, error: { code: "PGRST205", message: "Could not find the table 'studio.auto_runs' in the schema cache" } };
    await expect(advanceAllRunning()).resolves.toEqual({ missing: true });
    answer = { data: [], error: null };
    await expect(advanceAllRunning()).resolves.toEqual({ checked: 0, outcomes: {} });
  });
});
