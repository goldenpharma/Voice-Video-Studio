import "server-only";
import { studioDb } from "@/lib/supabase/service";
import type { JobRow } from "@/lib/jobs-core";

/** captions.preview finished: the job result already holds the file list; nothing else to store. */
export async function onCaptionsPreviewComplete(job: JobRow, result: Record<string, unknown>): Promise<void> {
  void studioDb;
  void job;
  void result;
}
