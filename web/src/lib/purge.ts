import "server-only";
import { studioDb, type StudioDb } from "@/lib/supabase/service";
import { runPurge, type PurgeDeps, type PurgeResult, type StoredObject } from "@/lib/purge-core";

const LIST_PAGE = 1000;

/** Walks the studio-media bucket folder by folder (the storage API lists one folder at a time). */
async function walk(db: StudioDb, prefix: string, out: StoredObject[], depth = 0): Promise<void> {
  if (depth > 6) return;
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await db.bucket().list(prefix, { limit: LIST_PAGE, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error("Could not list stored files");
    const entries = data ?? [];
    for (const e of entries) {
      const path = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.id === null) await walk(db, path, out, depth + 1);
      else out.push({ path, createdAt: e.created_at ?? null });
    }
    if (entries.length < LIST_PAGE) break;
  }
}

export function purgeDepsFromDb(db: StudioDb, now: () => Date = () => new Date()): PurgeDeps {
  return {
    now,
    async listExpired(nowIso, limit) {
      const { data, error } = await db
        .from("media_files")
        .select("id, path")
        .is("deleted_at", null)
        .lte("expires_at", nowIso)
        .order("expires_at", { ascending: true })
        .limit(limit);
      if (error) throw new Error("Could not read expired files");
      return (data ?? []) as { id: string; path: string }[];
    },
    async removeObjects(paths) {
      const { error } = await db.bucket().remove(paths);
      if (error) throw new Error("Could not delete files");
    },
    async markDeleted(ids, nowIso) {
      const { error } = await db.from("media_files").update({ deleted_at: nowIso }).in("id", ids);
      if (error) throw new Error("Could not mark files deleted");
    },
    async listAllObjects() {
      const out: StoredObject[] = [];
      await walk(db, "", out);
      return out;
    },
    async knownPaths(paths) {
      const { data, error } = await db.from("media_files").select("path").in("path", paths);
      if (error) throw new Error("Could not read file records");
      return new Set(((data ?? []) as { path: string }[]).map((r) => r.path));
    },
  };
}

export async function purgeExpiredFiles(): Promise<PurgeResult> {
  return runPurge(purgeDepsFromDb(studioDb()));
}
