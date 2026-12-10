"use server";

import { z } from "zod";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { saveSettings } from "@/lib/settings";
import { advanceSelfTest, approveSelfTestPack, startSelfTest } from "@/lib/selftest/runner";
import { runSystemChecks, type SystemCheck } from "@/lib/selftest/checks";
import { toRunView, type RunView } from "@/lib/selftest/view";

async function owner() {
  try {
    return await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}

const LOOK = z.enum(["doodle", "cards", "maps", "painted"]);
const UUID = z.string().uuid();
const SWITCH = z.object({ key: z.enum(["selftest_pretend", "selftest_auto_approve"]), on: z.boolean() });

export async function saveSelftestSwitchAction(input: unknown): Promise<ActionResult> {
  const me = await owner();
  if (!me) return fail("Only the owner can change the self-test.");
  const p = SWITCH.safeParse(input);
  if (!p.success) return fail("That switch is not here.");
  try {
    await saveSettings({ [p.data.key]: p.data.on }, me.id);
    return { ok: true, message: "Saved." };
  } catch {
    return fail("Could not save. Try again.");
  }
}

export async function runSelfTestAction(look: unknown): Promise<ActionResult<RunView>> {
  const me = await owner();
  if (!me) return fail("Only the owner can run the self-test.");
  const p = LOOK.safeParse(look);
  if (!p.success) return fail("Pick one of the four looks.");
  try {
    const r = await startSelfTest(me, p.data);
    if (!r.ok) return fail(r.error);
    const run = await advanceSelfTest(me, r.data.runId);
    return { ok: true, data: run ? toRunView(run) : undefined, message: "Test started." };
  } catch {
    return fail("Could not start the test. Try again.");
  }
}

export async function advanceSelfTestAction(runId: unknown): Promise<ActionResult<RunView>> {
  const me = await owner();
  if (!me) return fail("Only the owner can run the self-test.");
  const p = UUID.safeParse(runId);
  if (!p.success) return fail("That test is not here.");
  try {
    const run = await advanceSelfTest(me, p.data);
    return run ? { ok: true, data: toRunView(run) } : fail("That test is not here.");
  } catch {
    return fail("Could not check the test. It will try again.");
  }
}

export async function approveSelfTestPackAction(runId: unknown): Promise<ActionResult> {
  const me = await owner();
  if (!me) return fail("Only the owner can approve this.");
  const p = UUID.safeParse(runId);
  if (!p.success) return fail("That test is not here.");
  const r = await approveSelfTestPack(me, p.data).catch(() => ({ ok: false as const, error: "Could not approve. Try again." }));
  return r.ok ? { ok: true, message: r.message } : fail(r.error);
}

export async function runSystemChecksAction(): Promise<ActionResult<SystemCheck[]>> {
  const me = await owner();
  if (!me) return fail("Only the owner can run the checks.");
  try {
    return { ok: true, data: await runSystemChecks() };
  } catch {
    return fail("Could not run the checks. Try again.");
  }
}
