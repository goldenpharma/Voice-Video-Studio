import "server-only";
import { studioDb } from "@/lib/supabase/service";

/**
 * Data-out estimate (Phase 17, A17.2): every signed download link the app hands out is logged once with the file's
 * size, for the browser or for the worker. The Usage page sums the month against the 250 GB Supabase allowance.
 * Best effort: logging never stops a download.
 */
export type TransferWho = "browser" | "worker";

export type TransferEntry = {
  /** Storage path of the file (looked up in media_files for its id and size). */
  path?: string | null;
  fileId?: string | null;
  /** Known size; skips the lookup. */
  bytes?: number | null;
  who: TransferWho;
  memberId?: string | null;
  jobId?: string | null;
};

type FileInfo = { id: string; path: string; bytes: number | null };

export async function logTransfers(entries: TransferEntry[]): Promise<number> {
  const list = entries.filter((e) => e.path || e.fileId);
  if (list.length === 0) return 0;
  try {
    const db = studioDb();
    const paths = [...new Set(list.map((e) => e.path).filter(Boolean))] as string[];
    const ids = [...new Set(list.map((e) => e.fileId).filter(Boolean))] as string[];
    const found: FileInfo[] = [];
    if (paths.length) {
      const { data } = await db.from("media_files").select("id, path, bytes").in("path", paths);
      found.push(...((data ?? []) as FileInfo[]));
    }
    if (ids.length) {
      const { data } = await db.from("media_files").select("id, path, bytes").in("id", ids);
      found.push(...((data ?? []) as FileInfo[]));
    }
    const byPath = new Map(found.map((f) => [f.path, f]));
    const byId = new Map(found.map((f) => [f.id, f]));
    const rows = list.map((e) => {
      const f = (e.fileId ? byId.get(e.fileId) : undefined) ?? (e.path ? byPath.get(e.path) : undefined);
      const bytes = Number(e.bytes ?? f?.bytes ?? 0);
      return {
        media_file_id: f?.id ?? null,
        bytes: Number.isFinite(bytes) && bytes > 0 ? Math.round(bytes) : 0,
        who: e.who,
        member_id: e.memberId ?? null,
        job_id: e.jobId ?? null,
      };
    });
    const { error } = await db.from("transfer_log").insert(rows);
    return error ? 0 : rows.length;
  } catch {
    return 0;
  }
}

export async function logTransfer(entry: TransferEntry): Promise<void> {
  await logTransfers([entry]);
}
