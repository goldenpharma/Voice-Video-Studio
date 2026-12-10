"use server";

import { revalidatePath } from "next/cache";
import { fail, type ActionResult } from "@/lib/action-result";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { purgeExpiredFiles } from "@/lib/purge";
import { writeAudit } from "@/lib/audit";

/** "Run cleanup now" on the Files tab: the same cleaner the hourly job runs. */
export async function runCleanupNowAction(): Promise<ActionResult> {
  let memberId: string;
  try {
    memberId = (await requireOwner()).id;
  } catch (e) {
    if (e instanceof ForbiddenError) return fail("Only the owner can do this.");
    throw e;
  }
  try {
    const r = await purgeExpiredFiles();
    await writeAudit(memberId, "cleanup.run", { source: "manual", ...r });
    revalidatePath("/settings");
    const total = r.expiredDeleted + r.orphansDeleted;
    if (r.failedBatches > 0) return fail("Some files could not be deleted. The hourly cleanup will try again.");
    return { ok: true, message: total === 0 ? "Cleanup done. Nothing was due." : `Cleanup done. ${total} file${total === 1 ? "" : "s"} deleted.` };
  } catch {
    return fail("Cleanup could not run. Try again in a minute.");
  }
}
