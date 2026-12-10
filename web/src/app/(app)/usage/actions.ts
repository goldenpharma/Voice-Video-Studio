"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError, requireMember } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { isOwner } from "@/lib/members";
import { loadUsage, savePrice } from "@/lib/usage";
import { activityCsv } from "@/lib/usage-core";
import { formatDate, formatTime } from "@/lib/format";

const filterSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional(),
  meter: z.enum(["paid", "claude"]).optional(),
  service: z.string().max(40).optional(),
  project: z.string().max(40).optional(),
  person: z.string().max(40).optional(),
});

/** The activity list as a CSV file (owner only, A17.5). */
export async function activityCsvAction(input: unknown): Promise<ActionResult<{ csv: string; name: string }>> {
  const me = await requireMember();
  if (!isOwner(me)) return fail(new ForbiddenError().message);
  const parsed = filterSchema.safeParse(input);
  if (!parsed.success) return fail("Those filters look wrong. Reload the page.");
  const { month, ...filter } = parsed.data;
  try {
    const v = await loadUsage(me, month ?? null, filter);
    const csv = activityCsv(v.activity ?? [], { date: formatDate, time: (iso) => formatTime(iso).replace(" IST", "") });
    return { ok: true, data: { csv, name: `paid-actions-${v.month.key}.csv` } };
  } catch {
    return fail("Could not make the file. Try again.");
  }
}

const priceSchema = z.object({
  key: z.string().regex(/^[a-z0-9_.]{2,60}$/),
  priceUsd: z.number().nullable(),
  priceInr: z.number().nullable(),
  freeUnits: z.number(),
});

/** Saves one price row (owner only); used for every new cost from then on. */
export async function savePriceAction(input: unknown): Promise<ActionResult> {
  const me = await requireMember();
  if (!isOwner(me)) return fail(new ForbiddenError().message);
  const parsed = priceSchema.safeParse(input);
  if (!parsed.success) return fail("Enter numbers only.");
  const r = await savePrice(me, parsed.data);
  if (!r.ok) return fail(r.error);
  revalidatePath("/usage");
  return { ok: true, message: "Saved. New costs use this price from now on." };
}
