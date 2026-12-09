"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { appBaseUrl, isSupabaseConfigured } from "@/lib/env";
import { createSessionClient } from "@/lib/supabase/server";
import { dbMemberLookup } from "@/lib/auth";
import { normaliseEmail, resolveMember } from "@/lib/members";
import { LOGIN_MESSAGES, isRateLimited } from "@/lib/login-messages";

export type FormState = { error?: string; info?: string } | null;

const signInSchema = z.object({ email: z.string().trim().email(), password: z.string().min(1) });

export async function signInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signInSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: LOGIN_MESSAGES.wrong };
  if (!isSupabaseConfigured()) return { error: LOGIN_MESSAGES.notConfigured };

  const email = normaliseEmail(parsed.data.email);
  try {
    const lookup = dbMemberLookup();
    const member = await lookup.findByEmail(email);
    if (!member || !member.active) return { error: LOGIN_MESSAGES.wrong };

    const supabase = await createSessionClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: parsed.data.password });
    if (error) return { error: isRateLimited(error) ? LOGIN_MESSAGES.tooMany : LOGIN_MESSAGES.wrong };

    const decision = await resolveMember(data.user, lookup);
    if (!decision.ok) {
      await supabase.auth.signOut();
      return { error: LOGIN_MESSAGES.wrong };
    }
  } catch {
    return { error: LOGIN_MESSAGES.failed };
  }
  redirect("/");
}

export async function magicLinkAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z.string().trim().email().safeParse(formData.get("email"));
  if (!parsed.success) return { error: "Type your email first." };
  if (!isSupabaseConfigured()) return { error: LOGIN_MESSAGES.notConfigured };

  const email = normaliseEmail(parsed.data);
  try {
    const member = await dbMemberLookup().findByEmail(email);
    if (member && member.active) {
      const supabase = await createSessionClient();
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: false, emailRedirectTo: `${appBaseUrl()}/auth/callback` },
      });
      if (error && isRateLimited(error)) return { error: LOGIN_MESSAGES.linkFailed };
    }
  } catch {
    // Same answer either way, so nobody learns who is a member.
  }
  return { info: LOGIN_MESSAGES.checkInbox };
}
