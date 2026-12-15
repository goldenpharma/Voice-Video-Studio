import { STAGE_ORDER, type StageDef, type StageId } from "@/lib/auto/stages-core";
import { notBuiltStage } from "@/lib/auto/stages/not-built";

/**
 * The stage registry the engine runs. Each later phase replaces its entries with a real stage in its own file
 * (for example `script: scriptStage` from ./script.ts in A2). Until then every stage is "not built yet".
 */
const BUILT: Partial<Record<StageId, StageDef>> = {};

export const STAGES: Record<StageId, StageDef> = Object.fromEntries(STAGE_ORDER.map((id) => [id, BUILT[id] ?? notBuiltStage(id)])) as Record<StageId, StageDef>;
