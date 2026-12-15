import { STAGE_ORDER, type StageDef, type StageId } from "@/lib/auto/stages-core";
import { notBuiltStage } from "@/lib/auto/stages/not-built";
import { makeScriptStage } from "@/lib/auto/stages/script";
import { makeVoiceStage } from "@/lib/auto/stages/voice";
import { makeVoiceCheckStage } from "@/lib/auto/stages/voice-check";
import { makeScenesStage } from "@/lib/auto/stages/scenes";
import { makeSceneCheckStage } from "@/lib/auto/stages/scene-check";
import { makePhotosStage } from "@/lib/auto/stages/photos";
import { photoDeps, sceneDeps, scriptDeps, voiceDeps } from "@/lib/auto/stages/wiring";

/**
 * The stage registry the engine runs. Each phase replaces its entries with a real stage in its own file
 * (A2: script, voice, voice_check; A3: scenes, scene_check; A4: photos). Stages not built yet fail as "not built yet", so nothing passes silently.
 */
const BUILT: Partial<Record<StageId, StageDef>> = {
  script: makeScriptStage(scriptDeps),
  voice: makeVoiceStage(voiceDeps),
  voice_check: makeVoiceCheckStage(voiceDeps),
  scenes: makeScenesStage(sceneDeps),
  scene_check: makeSceneCheckStage(sceneDeps),
  photos: makePhotosStage(photoDeps),
};

export const STAGES: Record<StageId, StageDef> = Object.fromEntries(STAGE_ORDER.map((id) => [id, BUILT[id] ?? notBuiltStage(id)])) as Record<StageId, StageDef>;
