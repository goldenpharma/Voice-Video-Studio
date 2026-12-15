"use server";

import { revalidatePath } from "next/cache";
import { checkClaudeModel } from "@/lib/claude-model-check";
import { z } from "zod";
import { requireOwner, ForbiddenError } from "@/lib/auth";
import { fail, type ActionResult } from "@/lib/action-result";
import { isSecretName, type SecretStatus } from "@/lib/secret-names";
import { removeSecret, saveSecret } from "@/lib/secrets";
import { getSettings, saveSettings } from "@/lib/settings";
import { writeAudit } from "@/lib/audit";
import { settingsSchema } from "@/lib/settings-schema";
import { normaliseEmail, wouldRemoveLastOwner } from "@/lib/members";
import { findMemberByEmail, insertMember, listMembers, updateMember } from "@/lib/team";
import { createLoginIfMissing } from "@/lib/auth-admin";
import { MIN_PASSWORD } from "@/lib/setup";
import { NotConfiguredError } from "@/lib/env";
import { isWebhookUrl } from "@/lib/notify-core";

async function owner() {
  try {
    return await requireOwner();
  } catch (e) {
    if (e instanceof ForbiddenError) return null;
    throw e;
  }
}
const NOT_OWNER = fail("Only the owner can do this.");

function plainError(e: unknown, fallback: string) {
  if (e instanceof NotConfiguredError) return fail("Not connected yet — the key unlock setting is missing on the server.");
  return fail(fallback);
}

// ---------------------------------------------------------------- Keys

export async function saveKeyAction(name: string, value: string): Promise<ActionResult<SecretStatus>> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  if (!isSecretName(name)) return fail("Unknown key.");
  if (!value.trim()) return fail("Paste the key first.", name);
  if (name === "notify_webhook_url" && !isWebhookUrl(value.trim())) return fail("Paste a link that starts with https://", name);
  try {
    const status = await saveSecret(name, name === "notify_webhook_url" ? value.trim() : value, me.user_id);
    await writeAudit(me.id, "key.saved", { name });
    revalidatePath("/settings");
    return { ok: true, message: "Saved.", data: status };
  } catch (e) {
    return plainError(e, "Could not save the key. Try again.");
  }
}

export async function removeKeyAction(name: string): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  if (!isSecretName(name)) return fail("Unknown key.");
  try {
    await removeSecret(name);
    await writeAudit(me.id, "key.removed", { name });
    revalidatePath("/settings");
    return { ok: true, message: "Removed." };
  } catch (e) {
    return plainError(e, "Could not remove the key. Try again.");
  }
}

// ---------------------------------------------------------------- Budget

const budgetInput = settingsSchema.pick({
  budget_cap_inr: true,
  budget_warn_percent: true,
  usd_inr_rate: true,
  claude_cap_usd: true,
  ai_clips_per_video: true,
  per_video_cap_inr: true,
}).partial({ per_video_cap_inr: true });

export async function saveBudgetAction(input: z.input<typeof budgetInput>): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  const parsed = budgetInput.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = String(issue?.path[0] ?? "");
    return fail("This number is outside the allowed range.", field);
  }
  try {
    const before = await getSettings();
    await saveSettings(parsed.data, me.user_id);
    const changes = Object.fromEntries(
      (Object.keys(parsed.data) as (keyof typeof parsed.data)[])
        .filter((k) => before[k] !== parsed.data[k])
        .map((k) => [k, { from: before[k], to: parsed.data[k] }]),
    );
    if (Object.keys(changes).length > 0) await writeAudit(me.id, "budget.changed", changes);
    revalidatePath("/", "layout");
    return { ok: true, message: "Saved." };
  } catch {
    return fail("Could not save. Try again.");
  }
}

const geminiInput = settingsSchema.pick({
  gemini_photo_check: true,
  gemini_model: true,
  gemini_price_in_usd_per_mtok: true,
  gemini_price_out_usd_per_mtok: true,
});

/** Settings → Budget → Gemini photo check (G3): on or off, the model and its prices (used for the cost tag and settling). */
export async function saveGeminiAction(input: z.input<typeof geminiInput>): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  const parsed = geminiInput.safeParse(input);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    return fail(field === "gemini_model" ? "Type a model name like gemini-2.5-flash (small letters, numbers, dots and dashes)." : "This price is outside the allowed range.", field);
  }
  try {
    const before = await getSettings();
    await saveSettings(parsed.data, me.user_id);
    const changes = Object.fromEntries(
      (Object.keys(parsed.data) as (keyof typeof parsed.data)[])
        .filter((k) => before[k] !== parsed.data[k])
        .map((k) => [k, { from: before[k], to: parsed.data[k] }]),
    );
    if (Object.keys(changes).length > 0) await writeAudit(me.id, "budget.changed", changes);
    revalidatePath("/", "layout");
    return { ok: true, message: parsed.data.gemini_photo_check ? "Saved. Gemini checks photos before they are auto-picked." : "Saved. Photos are auto-picked without the Gemini check." };
  } catch {
    return fail("Could not save. Try again.");
  }
}

const claudePricesInput = settingsSchema.pick({
  claude_model: true,
  claude_price_in_usd_per_mtok: true,
  claude_price_out_usd_per_mtok: true,
  claude_search_usd_per_1000: true,
});

/** Settings → Budget → Claude model and prices (used for every Claude cost tag and for settling). */
export async function saveClaudePricesAction(input: z.input<typeof claudePricesInput>): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  const parsed = claudePricesInput.safeParse(input);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    return fail(field === "claude_model" ? "Type a model name like claude-sonnet-5-5 (small letters, numbers, dots and dashes)." : "This price is outside the allowed range.", field);
  }
  // A model name Claude does not know would make every Claude job fail (bad_model): check it before saving.
  const check = await checkClaudeModel(parsed.data.claude_model);
  if (check === "unknown_model") {
    return fail(`Claude does not know the model "${parsed.data.claude_model}". Check the name, for example claude-sonnet-5-5.`, "claude_model");
  }
  try {
    const before = await getSettings();
    await saveSettings(parsed.data, me.user_id);
    const changes = Object.fromEntries(
      (Object.keys(parsed.data) as (keyof typeof parsed.data)[])
        .filter((k) => before[k] !== parsed.data[k])
        .map((k) => [k, { from: before[k], to: parsed.data[k] }]),
    );
    if (Object.keys(changes).length > 0) await writeAudit(me.id, "budget.changed", changes);
    revalidatePath("/", "layout");
    const note =
      check === "ok"
        ? "Saved. Claude knows this model."
        : check === "no_key"
          ? "Saved. Add the Claude key in Settings → Keys so the model name can be checked."
          : check === "bad_key"
            ? "Saved, but Claude refused the key, so the model name was not checked."
            : "Saved, but Claude did not answer, so the model name was not checked.";
    return { ok: true, message: note };
  } catch {
    return fail("Could not save. Try again.");
  }
}

// ---------------------------------------------------------------- Files

export async function saveKeepHoursAction(hours: number): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  const parsed = settingsSchema.shape.working_files_keep_hours.safeParse(hours);
  if (!parsed.success) return fail("Choose 24 hours, 3 days, 7 days or 10 days.");
  try {
    await saveSettings({ working_files_keep_hours: parsed.data }, me.user_id);
    await writeAudit(me.id, "files.keep_changed", { hours: parsed.data });
    revalidatePath("/settings");
    return { ok: true, message: "Saved." };
  } catch {
    return fail("Could not save. Try again.");
  }
}

// ---------------------------------------------------------------- Team

const addMemberInput = z.object({
  name: z.string().trim().min(1, "Type a name.").max(80),
  email: z.string().trim().email("Type a real email."),
  role: z.enum(["owner", "editor"]),
  tempPassword: z.string().min(MIN_PASSWORD, `Temporary password must be at least ${MIN_PASSWORD} characters.`),
});

export async function addMemberAction(input: z.input<typeof addMemberInput>): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  const parsed = addMemberInput.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(issue?.message ?? "Check the form.", String(issue?.path[0] ?? ""));
  }
  const email = normaliseEmail(parsed.data.email);
  try {
    const existing = await findMemberByEmail(email);
    if (existing?.active) return fail("This email is already in the studio.", "email");

    const login = await createLoginIfMissing(email, parsed.data.tempPassword);
    if (!login.ok && !login.exists) return fail("Could not create the login. Try again.");

    if (existing) {
      await updateMember(existing.id, { active: true, role: parsed.data.role, display_name: parsed.data.name });
    } else {
      await insertMember({ email, display_name: parsed.data.name, role: parsed.data.role, created_by: me.user_id });
    }
    await writeAudit(me.id, "member.added", { email, role: parsed.data.role, new_login: login.ok });
    revalidatePath("/settings");
    return {
      ok: true,
      message: login.ok
        ? `${parsed.data.name} added. Give them the temporary password.`
        : `${parsed.data.name} added. This email already has a login, so they sign in with their own password.`,
    };
  } catch {
    return fail("Could not add the member. Try again.");
  }
}

export async function changeRoleAction(memberId: string, role: "owner" | "editor"): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  if (role !== "owner" && role !== "editor") return fail("Unknown role.");
  try {
    const members = await listMembers();
    const target = members.find((m) => m.id === memberId);
    if (!target) return fail("Member not found.");
    if (role === "editor" && wouldRemoveLastOwner(members, memberId)) return fail("The studio needs at least one owner.");
    await updateMember(memberId, { role });
    await writeAudit(me.id, "member.role_changed", { email: target.email, from: target.role, to: role });
    revalidatePath("/settings");
    return { ok: true, message: "Role changed." };
  } catch {
    return fail("Could not change the role. Try again.");
  }
}

export async function removeMemberAction(memberId: string): Promise<ActionResult> {
  const me = await owner();
  if (!me) return NOT_OWNER;
  try {
    const members = await listMembers();
    const target = members.find((m) => m.id === memberId);
    if (!target) return fail("Member not found.");
    if (wouldRemoveLastOwner(members, memberId)) return fail("The last owner cannot be removed.");
    await updateMember(memberId, { active: false });
    await writeAudit(me.id, "member.removed", { email: target.email });
    revalidatePath("/settings");
    return { ok: true, message: `${target.display_name || target.email} removed.` };
  } catch {
    return fail("Could not remove the member. Try again.");
  }
}

