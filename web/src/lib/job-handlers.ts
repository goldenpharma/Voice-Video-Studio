import "server-only";
import type { JobRow } from "@/lib/jobs-core";
import { onPreviewComplete, onVoiceComplete, onVoiceProgress } from "@/lib/voice-jobs";
import { onListRemoteComplete } from "@/lib/voice-library";
import { onCloneCheckComplete } from "@/lib/voice-clone";
import { onAlignComplete, onIntakeComplete, onSpliceComplete } from "@/lib/voiceovers";
import { onCaptionsPreviewComplete } from "@/lib/captions";
import { onResearchJobComplete } from "@/lib/research";
import { onFactJobComplete } from "@/lib/facts";
import { onScenePlanComplete, onSceneRedoComplete } from "@/lib/scenes";
import { onAssetJobComplete } from "@/lib/assets";
import { onMusicComplete, onPeaksComplete, onRenderComplete, onRenderProgress } from "@/lib/render";
import { onAiComplete } from "@/lib/ai";
import { onEditExportComplete, onEditIngestComplete, onEditRevoiceComplete } from "@/lib/text-edits";
import { onShortsFindComplete, onShortsPickComplete, onShortsRenderComplete, onShortsZipComplete } from "@/lib/shorts";
import { onBitsComplete, onThumbCheckComplete, onThumbCheckFailed, onThumbMakeComplete, onTitlesJobComplete } from "@/lib/upload-pack";
import { onPackZipComplete, onYoutubeUploadComplete, onYoutubeUploadFailed } from "@/lib/uploads";

/**
 * "On complete" handlers, one per job type that needs extra work when it finishes well
 * (save a transcript, update a scene plan...). Files, money and the linked step are handled for every job.
 * Phase 3 jobs (system.ping, system.gpu_check) need none.
 */
export const JOB_COMPLETE_HANDLERS: Record<string, (job: JobRow, result: Record<string, unknown>) => Promise<void>> = {
  "voice.generate": onVoiceComplete,
  "voice.redo_chunk": onVoiceComplete,
  "voice.preview": onPreviewComplete,
  "voice.list_remote": onListRemoteComplete,
  "voice.clone_check": onCloneCheckComplete,
  "voice.intake": onIntakeComplete,
  "align.run": onAlignComplete,
  "voice.splice": onSpliceComplete,
  "captions.preview": onCaptionsPreviewComplete,
  "llm.angles": onResearchJobComplete,
  // Research titles, or the upload pack's "Suggest 3 with Claude" (Phase 15) — told apart by the job input.
  "llm.titles": onTitlesJobComplete,
  "llm.script_part": onResearchJobComplete,
  "llm.rewrite_line": onResearchJobComplete,
  "research.transcripts": onResearchJobComplete,
  "research.similarity": onResearchJobComplete,
  "llm.fact_list": onFactJobComplete,
  "llm.fact_check": onFactJobComplete,
  "llm.scene_plan": onScenePlanComplete,
  "llm.scene_redo": onSceneRedoComplete,
  "asset.ingest": onAssetJobComplete,
  "asset.treat": onAssetJobComplete,
  "asset.auto_pick": onAssetJobComplete,
  "render.sample": onRenderComplete,
  "render.full": onRenderComplete,
  "render.join": onRenderComplete,
  "render.contact_sheet": onRenderComplete,
  "render.remix": onRenderComplete,
  "audio.peaks": onPeaksComplete,
  "music.generate": onMusicComplete,
  "music.ingest": onMusicComplete,
  "ai.picture": onAiComplete,
  "ai.clip": onAiComplete,
  "edit.ingest": onEditIngestComplete,
  "edit.export": onEditExportComplete,
  "edit.revoice": onEditRevoiceComplete,
  "shorts.find": onShortsFindComplete,
  "llm.shorts_pick": onShortsPickComplete,
  "shorts.render": onShortsRenderComplete,
  "shorts.zip": onShortsZipComplete,
  "thumb.check": onThumbCheckComplete,
  "thumb.make": onThumbMakeComplete,
  "llm.description_bits": onBitsComplete,
  "upload.pack_zip": onPackZipComplete,
  "youtube.upload": onYoutubeUploadComplete,
};

/** "On progress" handlers for progress that carries `detail` (Phase 4: one paragraph's state while a voice is made). */
export const JOB_PROGRESS_HANDLERS: Record<string, (job: JobRow, detail: Record<string, unknown>) => Promise<void>> = {
  "voice.generate": onVoiceProgress,
  "voice.redo_chunk": onVoiceProgress,
  "render.sample": onRenderProgress,
  "render.full": onRenderProgress,
};

/** "On failed" handlers: run once when a job ends Failed for good (after its one automatic retry, if any). */
export const JOB_FAILED_HANDLERS: Record<string, (job: JobRow, code: string) => Promise<void>> = {
  "thumb.check": onThumbCheckFailed,
  "youtube.upload": onYoutubeUploadFailed,
};
