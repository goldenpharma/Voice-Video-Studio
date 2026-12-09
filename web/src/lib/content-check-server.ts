import "server-only";
import { studioDb } from "@/lib/supabase/service";
import { firstProblem } from "@/lib/content-check";

/**
 * Server side of content check v2 (Phase 7). Every save or generate that carries typed text calls this; the
 * screen's live check is only a help. A blocked text is refused and an event is written for the owner's review
 * (only the matched terms are kept, never the whole prompt). No check exists for people, faces or animals.
 */
export type GuardResult = { ok: true } | { ok: false; error: string; products: string[]; where: string };

export async function guardContent(opts: {
  projectId: string | null;
  memberId: string | null;
  fields: { where: string; text: string; ai?: boolean }[];
  products: string[];
}): Promise<GuardResult> {
  const p = firstProblem(opts.fields, opts.products);
  if (!p) return { ok: true };
  const matched = [...new Set([...p.check.hits.map((h) => h.term.toLowerCase()), ...p.check.products])].slice(0, 20);
  await studioDb()
    .from("content_check_events")
    .insert({ project_id: opts.projectId, where_text: p.where.slice(0, 200), matched, created_by: opts.memberId })
    .then(
      () => null,
      () => null,
    );
  const error = p.check.message ?? p.check.productMessage ?? "This text cannot be used.";
  return { ok: false, error: `${p.where[0]!.toUpperCase()}${p.where.slice(1)}: ${error}`, products: p.check.products, where: p.where };
}
