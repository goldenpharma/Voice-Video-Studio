import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/brand/AuthCard";
import { isSupabaseConfigured } from "@/lib/env";
import { currentMember } from "@/lib/auth";
import { listOwners } from "@/lib/auth-admin";
import { pendingOwner } from "@/lib/setup";
import { safeNext } from "@/lib/login-next";
import { LOGIN_MESSAGES } from "@/lib/login-messages";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reason?: string; next?: string }> }) {
  const { reason, next: rawNext } = await searchParams;
  const next = safeNext(rawNext);
  let setupOpen = false;
  const configured = isSupabaseConfigured();
  if (configured) {
    let signedIn = false;
    try {
      signedIn = (await currentMember()) !== null;
      setupOpen = Boolean(process.env.SETUP_CODE) && pendingOwner(await listOwners()) !== null;
    } catch {
      // Database not reachable: still show the form.
    }
    if (signedIn) redirect(next ?? "/");
  }
  const initialMessage = !configured
    ? LOGIN_MESSAGES.notConfigured
    : reason === "not_member"
      ? LOGIN_MESSAGES.signedOut
      : reason === "link_expired"
        ? LOGIN_MESSAGES.linkExpired
        : undefined;

  return (
    <AuthCard line={next ? "Sign in to connect Claude to the studio." : "Private studio. Sign in with the email the owner added."}>
      <LoginForm initialMessage={initialMessage} next={next ?? undefined} />
      {setupOpen ? (
        <p className="mt-4 text-center text-sm">
          <Link href="/setup" className="inline-flex min-h-11 items-center text-indigo-600 hover:underline dark:text-indigo-400">
            First time here? Set up the owner login
          </Link>
        </p>
      ) : null}
    </AuthCard>
  );
}
