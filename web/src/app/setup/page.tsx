import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/brand/AuthCard";
import { isSupabaseConfigured } from "@/lib/env";
import { listOwners } from "@/lib/auth-admin";
import { pendingOwner, SETUP_MESSAGES } from "@/lib/setup";
import { SetupForm } from "./SetupForm";

export const metadata: Metadata = { title: "Owner setup" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  let message: string | null = null;
  let email: string | null = null;
  if (!isSupabaseConfigured() || !process.env.SETUP_CODE) {
    message = SETUP_MESSAGES.not_configured;
  } else {
    try {
      email = pendingOwner(await listOwners())?.email ?? null;
      if (!email) message = SETUP_MESSAGES.closed;
    } catch {
      message = SETUP_MESSAGES.failed;
    }
  }
  return (
    <AuthCard line="One-time setup of the owner login.">
      {email && !message ? (
        <SetupForm email={email} />
      ) : (
        <div className="space-y-4">
          <p className="text-sm">{message}</p>
          <Link href="/login" className="inline-flex min-h-11 items-center text-indigo-600 hover:underline dark:text-indigo-400">
            Go to sign in
          </Link>
        </div>
      )}
    </AuthCard>
  );
}
