/**
 * The cleaner (CLAUDE.md rule 6: 10-day keep time plus the keep rules in retention-core.ts), without wiring so it
 * can be tested with a fake clock.
 */
import { heldIds, holdUntil, type HoldContext, type RetainedFile } from "@/lib/retention-core";

export const PURGE_BATCH = 100;
export const ORPHAN_AGE_HOURS = 25;

export type StoredObject = { path: string; createdAt: string | null };

export type PurgeDeps = {
  now(): Date;
  /** media_files rows not yet deleted whose expires_at has passed. */
  listExpired(nowIso: string, limit: number): Promise<RetainedFile[]>;
  /** What the keep rules need to know about these files' projects: current voiceover audio and finished videos. */
  holdContext(files: RetainedFile[]): Promise<HoldContext>;
  /** Moves held files' expiry ahead, so they are not deleted and the app still sees them as alive. */
  extendExpiry(ids: string[], untilIso: string): Promise<void>;
  /** Removes objects from the studio-media bucket only. Throws on failure. */
  removeObjects(paths: string[]): Promise<void>;
  markDeleted(ids: string[], nowIso: string): Promise<void>;
  /** Every object in the studio-media bucket. */
  listAllObjects(): Promise<StoredObject[]>;
  /** Which of these paths have a media_files row. */
  knownPaths(paths: string[]): Promise<Set<string>>;
};

export type PurgeResult = { expiredDeleted: number; orphansDeleted: number; failedBatches: number; held: number };

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function runPurge(deps: PurgeDeps, opts: { maxBatches?: number } = {}): Promise<PurgeResult> {
  const maxBatches = opts.maxBatches ?? 50;
  const now = deps.now();
  const nowIso = now.toISOString();
  const result: PurgeResult = { expiredDeleted: 0, orphansDeleted: 0, failedBatches: 0, held: 0 };

  // 1. Expired files, 100 at a time.
  for (let i = 0; i < maxBatches; i++) {
    const batch = await deps.listExpired(nowIso, PURGE_BATCH);
    if (batch.length === 0) break;
    try {
      // Keep rules first: a held file gets a later expiry instead of being deleted, so the next page moves on.
      const held = heldIds(batch, await deps.holdContext(batch));
      if (held.size) {
        await deps.extendExpiry([...held], holdUntil(now));
        result.held += held.size;
      }
      const due = batch.filter((b) => !held.has(b.id));
      if (due.length) {
        await deps.removeObjects(due.map((b) => b.path));
        await deps.markDeleted(
          due.map((b) => b.id),
          nowIso,
        );
        result.expiredDeleted += due.length;
      }
    } catch {
      result.failedBatches++;
      break; // try again next hour rather than loop on the same batch
    }
    if (batch.length < PURGE_BATCH) break;
  }

  // 2. Objects with no record, older than 25 hours.
  const cutoff = now.getTime() - ORPHAN_AGE_HOURS * 3600_000;
  const old = (await deps.listAllObjects()).filter((o) => o.createdAt !== null && new Date(o.createdAt).getTime() < cutoff);
  for (const batch of chunks(old, PURGE_BATCH).slice(0, maxBatches)) {
    const known = await deps.knownPaths(batch.map((o) => o.path));
    const orphans = batch.filter((o) => !known.has(o.path)).map((o) => o.path);
    if (orphans.length === 0) continue;
    try {
      await deps.removeObjects(orphans);
      result.orphansDeleted += orphans.length;
    } catch {
      result.failedBatches++;
    }
  }
  return result;
}
