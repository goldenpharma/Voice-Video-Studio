import "server-only";
import type { JobRow } from "@/lib/jobs-core";

/**
 * "On complete" handlers, one per job type that needs extra work when it finishes well
 * (save a transcript, update a scene plan...). Files, money and the linked step are handled for every job.
 * Phase 3 jobs (system.ping, system.gpu_check) need none; later phases add theirs here.
 */
export const JOB_COMPLETE_HANDLERS: Record<string, (job: JobRow, result: Record<string, unknown>) => Promise<void>> = {};

/** "On progress" handlers for progress that carries `detail` (Phase 4: one paragraph's state while a voice is made). */
export const JOB_PROGRESS_HANDLERS: Record<string, (job: JobRow, detail: Record<string, unknown>) => Promise<void>> = {};
