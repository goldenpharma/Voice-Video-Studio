import "server-only";
import { studioDb, type StudioDb } from "@/lib/supabase/service";
import { rowsByPath } from "@/lib/media-lookup";
import { runPurge, type PurgeDeps, type PurgeResult, type StoredObject } from "@/lib/purge-core";
import { finishedVideos, takeAudioPathsFor, voiceoverPathsFor } from "@/lib/retention";
import { TAKE_AUDIO_KINDS, type RetainedFile } from "@/lib/retention-core";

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
        .select("id, path, kind, project_id, downloaded_at")
        .is("deleted_at", null)
        .lte("expires_at", nowIso)
        .order("expires_at", { ascending: true })
        .limit(limit);
      if (error) throw new Error("Could not read expired files");
      return (data ?? []) as RetainedFile[];
    },
    async holdContext(files) {
      const voicePaths = await voiceoverPathsFor(db, files.map((f) => f.path));
      const projects = [...new Set([...files.map((f) => f.project_id), ...voicePaths.values()].filter((p): p is string => Boolean(p)))];
      const videos = await finishedVideos(db, projects);
      const takePaths = await takeAudioPathsFor(
        db,
        files.filter((f) => TAKE_AUDIO_KINDS.has(f.kind)).map((f) => f.path),
      );
      return { voicePaths, finishedProjects: new Set(videos.keys()), latestVideos: new Set(videos.values()), takePaths };
    },
    async extendExpiry(ids, untilIso) {
      const { error } = await db.from("media_files").update({ expires_at: untilIso }).in("id", ids);
      if (error) throw new Error("Could not keep held files");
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
      const data = await rowsByPath(paths, (batch) => db.from("media_files").select("path").in("path", batch));
      return new Set((data as { path: string }[]).map((r) => r.path));
    },
  };
}

export async function purgeExpiredFiles(): Promise<PurgeResult> {
  return runPurge(purgeDepsFromDb(studioDb()));
}
