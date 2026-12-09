"use server";

import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/env";
import { createSessionClient } from "@/lib/supabase/server";
import { createLoginIfMissing, linkMemberUser, listOwners } from "@/lib/auth-admin";
import { pendingOwner, runOwnerSetup, SETUP_MESSAGES } from "@/lib/setup";

export type SetupState = { error?: string; info?: string } | null;

export async function ownerSetupAction(_prev: SetupState, formData: FormData): Promise<SetupState> {
  if (!isSupabaseConfigured()) return { error: SETUP_MESSAGES.not_configured };
  const input = {
    code: String(formData.get("code") ?? ""),
    password: String(formData.get("password") ?? ""),
    repeat: String(formData.get("repeat") ?? ""),
  };
  let ownerEmail: string | null = null;
  try {
    const result = await runOwnerSetup(
      {
        setupCode: process.env.SETUP_CODE,
        listOwners: async () => {
          const owners = await listOwners();
          ownerEmail = pendingOwner(owners)?.email ?? null;
          return owners;
        },
        createLogin: createLoginIfMissing,
        linkUser: linkMemberUser,
      },
      input,
    );
    if (result.status === "exists") return { info: SETUP_MESSAGES.exists };
    if (result.status !== "created") return { error: SETUP_MESSAGES[result.status] };
    if (ownerEmail) {
      const supabase = await createSessionClient();
      await supabase.auth.signInWithPassword({ email: ownerEmail, password: input.password });
    }
  } catch {
    return { error: SETUP_MESSAGES.failed };
  }
  redirect("/");
}
