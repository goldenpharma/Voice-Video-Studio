import "server-only";
import { studioDb } from "@/lib/supabase/service";

/**
 * Supabase data sent out (Assumed A17.2): one row per signed download link handed out, with the file's size.
 * Used by the Usage page to estimate this month's egress against the 250 GB allowance. Never fails the caller.
 */
export type TransferWho = "browser" | "worker";

export type TransferInput = {
  who: TransferWho;
  /** A media_files row id (when known) … */
  mediaFileId?: string | null;
  /** … or its storage path (the size is read from media_files). */
  path?: string | null;
  bytes?: number | null;
  memberId?: string | null;
  jobId?: string | null;
};

/** Many links handed out in one page load (e.g. every photo preview): one insert, sizes already known. */
export async function logTransfers(inputs: { who: TransferWho; mediaFileId: string | null; bytes: number | null; memberId?: string | null }[]): Promise<void> {
  if (!inputs.length) return;
  try {
    await studioDb()
      .from("transfer_log")
      .insert(
        inputs.map((i) => {
          const n = Number(i.bytes ?? 0);
          return { media_file_id: i.mediaFileId, bytes: Number.isFinite(n) && n > 0 ? Math.round(n) : 0, who: i.who, member_id: i.memberId ?? null, job_id: null };
        }),
      );
  } catch {
    // Information only.
  }
}

export async function logTransfer(input: TransferInput): Promise<void> {
  try {
    const db = studioDb();
    let id = input.mediaFileId ?? null;
    let bytes = input.bytes ?? null;
    if (bytes === null || id === null) {
      const q = db.from("media_files").select("id, bytes");
      const { data } = await (id ? q.eq("id", id) : q.eq("path", String(input.path ?? ""))).maybeSingle();
      const row = data as { id: string; bytes: number | string | null } | null;
      if (row) {
        id = row.id;
        if (bytes === null) bytes = Number(row.bytes ?? 0);
      }
    }
    const n = Number(bytes ?? 0);
    await db.from("transfer_log").insert({
      media_file_id: id,
      bytes: Number.isFinite(n) && n > 0 ? Math.round(n) : 0,
      who: input.who,
      member_id: input.memberId ?? null,
      job_id: input.jobId ?? null,
    });
  } catch {
    // Information only.
  }
}
