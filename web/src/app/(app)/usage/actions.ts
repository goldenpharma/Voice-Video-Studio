"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { savePrice } from "@/lib/usage";
import { writeAudit } from "@/lib/audit";

const priceSchema = z
  .object({
    key: z.string().regex(/^[a-z0-9_.]{2,60}$/),
    price_usd: z.number().min(0).max(100_000).nullable(),
    price_inr: z.number().min(0).max(1_00_00_000).nullable(),
    free_units_per_month: z.number().min(0).max(1_000_000_000),
  })
  .refine((v) => (v.price_usd === null) !== (v.price_inr === null), { message: "one_price" });

/** Prices editor (owner only): the new price is used for every cost worked out from now on. */
export async function savePriceAction(input: unknown): Promise<ActionResult> {
  let me;
  try {
    me = await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return fail("Only the owner can change prices.");
    throw e;
  }
  const parsed = priceSchema.safeParse(input);
  if (!parsed.success) return fail("Give one price, in dollars or in rupees, and a number of free units (0 or more).");
  try {
    const ok = await savePrice(parsed.data, me.id);
    if (!ok) return fail("That price is not here any more. Reload the page.");
    await writeAudit(me.id, "price.changed", { key: parsed.data.key, price_usd: parsed.data.price_usd, price_inr: parsed.data.price_inr, free_units_per_month: parsed.data.free_units_per_month });
    revalidatePath("/usage");
    return { ok: true, message: "Saved. New costs use this price from now on." };
  } catch {
    return fail("Could not save the price. Try again.");
  }
}
