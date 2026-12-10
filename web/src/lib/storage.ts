import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { getSettings } from "@/lib/settings";
import { expiresAtFor, isStudioPath, mediaPath, type PathSpec, type Retention } from "@/lib/media-paths";
import { logTransfer, type TransferWho } from "@/lib/transfer-log";

export const DOWNLOAD_URL_SECONDS = 3600;

/** Signed upload URL for the browser (or worker) to put a file straight into studio-media. */
export async function createUploadUrl(spec: PathSpec): Promise<{ path: string; token: string; signedUrl: string }> {
  const path = mediaPath(spec);
  const { data, error } = await studioDb().bucket().createSignedUploadUrl(path);
  if (error || !data) throw new Error("Could not prepare the upload");
  return { path, token: data.token, signedUrl: data.signedUrl };
}

export type SignOpts = { who: TransferWho; memberId?: string | null; jobId?: string | null; download?: string; bytes?: number | null };

/**
 * The one way to hand out a signed download link for a studio-media file (Phase 17): makes the link and logs its
 * size once in studio.transfer_log for the data-out estimate. Null when storage refuses.
 */
export async function signedDownloadUrl(path: string, seconds: number, opts: SignOpts): Promise<string | null> {
  const bucket = studioDb().bucket();
  const s = opts.download ? await bucket.createSignedUrl(path, seconds, { download: opts.download }) : await bucket.createSignedUrl(path, seconds);
  if (s.error || !s.data) return null;
  await logTransfer({ path, who: opts.who, memberId: opts.memberId ?? null, jobId: opts.jobId ?? null, bytes: opts.bytes ?? null });
  return s.data.signedUrl;
}

/** Signed download/preview URL valid for 1 hour. Counts one download. Null if the file is gone. */
export async function createDownloadUrl(fileId: string, memberId?: string | null): Promise<{ url: string; expiresAt: string | null } | null> {
  const db = studioDb();
  const { data, error } = await db.from("media_files").select("id, path, bytes, deleted_at, expires_at").eq("id", fileId).maybeSingle();
  if (error) throw new Error("Could not read the file record");
  const row = data as { id: string; path: string; bytes: number | null; deleted_at: string | null; expires_at: string | null } | null;
  if (!row || row.deleted_at) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;
  const url = await signedDownloadUrl(row.path, DOWNLOAD_URL_SECONDS, { who: "browser", memberId: memberId ?? null, bytes: row.bytes });
  if (!url) return null;
  await db.rpc("count_download", { p_id: row.id });
  return { url, expiresAt: row.expires_at };
}

export type RegisterFileInput = {
  path: string;
  kind: string;
  retention: Retention;
  projectId?: string | null;
  bytes?: number | null;
  contentType?: string | null;
  userId?: string | null;
};

export type MediaFileRow = {
  path: string;
  kind: string;
  retention: Retention;
  project_id: string | null;
  bytes: number | null;
  content_type: string | null;
  created_by: string | null;
  expires_at: string | null;
};

/** Builds the media_files row; expires_at comes from the retention class. */
export function buildFileRow(input: RegisterFileInput, workingKeepHours: number, now: Date = new Date()): MediaFileRow {
  if (!isStudioPath(input.path)) throw new Error("Bad storage path");
  const expires = expiresAtFor(input.retention, workingKeepHours, now);
  return {
    path: input.path,
    kind: input.kind,
    retention: input.retention,
    project_id: input.projectId ?? null,
    bytes: input.bytes ?? null,
    content_type: input.contentType ?? null,
    created_by: input.userId ?? null,
    expires_at: expires ? expires.toISOString() : null,
  };
}

/** Records a stored file so the hourly cleanup can delete it on time. */
export async function registerFile(input: RegisterFileInput): Promise<{ id: string; expiresAt: string | null }> {
  const settings = await getSettings();
  const row = buildFileRow(input, settings.working_files_keep_hours);
  const { data, error } = await studioDb().from("media_files").upsert(row, { onConflict: "path" }).select("id, expires_at").single();
  if (error || !data) throw new Error("Could not record the file");
  const saved = data as { id: string; expires_at: string | null };
  return { id: saved.id, expiresAt: saved.expires_at };
}

/**
 * Server-side upload of a small file the app itself holds (Phase 17 self-test: the bundled test recordings and
 * placeholder thumbnails). Uses a signed upload link like the browser does; never used for large media.
 */
export async function putFile(spec: PathSpec, body: Uint8Array, contentType: string): Promise<{ path: string; bytes: number }> {
  const u = await createUploadUrl(spec);
  const res = await fetch(u.signedUrl, { method: "PUT", headers: { "content-type": contentType, "x-upsert": "false" }, body: body as unknown as BodyInit });
  if (!res.ok) throw new Error("Could not store the file");
  return { path: u.path, bytes: body.byteLength };
}
