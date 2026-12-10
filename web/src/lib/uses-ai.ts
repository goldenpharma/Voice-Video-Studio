import "server-only";
import { studioDb } from "@/lib/supabase/service";

/**
 * Altered-content flag (Phase 11; rules 3 and 10): a video that uses an AI picture, AI clip, AI voice (any voice the
 * studio makes — every voice provider is synthetic; an uploaded recording of a person is not) or AI music gets
 * `projects.uses_ai = true`, which the upload phase reads to answer "altered or synthetic content". Never set back here.
 */
export async function markUsesAi(projectId: string | null | undefined): Promise<void> {
  if (!projectId) return;
  await studioDb()
    .from("projects")
    .update({ uses_ai: true })
    .eq("id", projectId)
    .then(
      () => null,
      () => null,
    );
}
