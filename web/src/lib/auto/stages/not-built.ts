import { NOT_BUILT_YET, STAGE_TEXT, type StageDef, type StageId } from "@/lib/auto/stages-core";

/**
 * A stage that later phases (A2–A6) have not filled in yet. It fails straight away so nothing passes silently:
 * after its 3 tries the run stops with "This stage is not built yet" and the owner is told.
 */
export function notBuiltStage(id: StageId): StageDef {
  return {
    id,
    label: STAGE_TEXT[id].label,
    tryInstead: "Finish this step by hand in the video for now. It will run by itself in a later update.",
    async start() {
      return { fail: NOT_BUILT_YET };
    },
    async poll() {
      return { fail: NOT_BUILT_YET };
    },
  };
}
