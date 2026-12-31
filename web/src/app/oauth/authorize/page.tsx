import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/brand/AuthCard";
import { Button } from "@/components/ui";
import { currentMember } from "@/lib/auth";
import { signingKey } from "@/lib/mcp/oauth";
import { checkAuthRequest } from "@/lib/mcp/oauth-core";
import { decideAction } from "./actions";

export const metadata: Metadata = { title: "Connect Claude" };
export const dynamic = "force-dynamic";

const CAN = [
  "See your channels, voices, videos and this month's spending",
  "Make voiceovers (a paid voice shows its cost first)",
  "Give links to finished voiceovers and videos",
];
const OWNER_CAN = "Start, pause or stop a video from one idea, inside your per-video limit";
const CANNOT = ["Schedule, upload or publish to YouTube", "See or change keys, limits or team members", "Delete anything"];

/** The page Claude opens when someone adds the studio as a connector: the member sees what Claude may do and presses Allow. */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const q: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(raw)) q[k] = Array.isArray(v) ? v[0] : v;

  let check;
  try {
    check = checkAuthRequest(q, signingKey());
  } catch {
    return (
      <AuthCard line="Connect Claude to the studio.">
        <p role="alert" className="text-sm text-accent">
          The studio is not set up for this yet. The key encryption value is missing on the server.
        </p>
      </AuthCard>
    );
  }
  if (!check.ok) {
    if (check.redirectTo) redirect(check.redirectTo);
    return (
      <AuthCard line="Connect Claude to the studio.">
        <p role="alert" className="text-sm text-accent">
          {check.error}
        </p>
      </AuthCard>
    );
  }
  const member = await currentMember();
  if (!member) redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${new URLSearchParams(q as Record<string, string>).toString()}`)}`);

  const host = new URL(check.request.redirectUri).host;
  const can = member.role === "owner" ? [...CAN, OWNER_CAN] : CAN;
  return (
    <AuthCard line="Connect Claude to the studio.">
      <p className="text-sm">
        Signed in as <span className="font-medium">{member.display_name || member.email}</span> ({member.role}). Claude will act as you.
      </p>
      <h2 className="mt-4 text-sm font-medium">Claude will be able to</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
        {can.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <h2 className="mt-4 text-sm font-medium">Claude will not be able to</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
        {CANNOT.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-zinc-500 dark:text-zinc-400" data-testid="connect-return-host">
        After you allow, you go back to <span className="font-medium">{host}</span>.
      </p>
      <form action={decideAction} className="mt-4 grid grid-cols-2 gap-3">
        {Object.entries(q).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        <Button type="submit" name="decision" value="cancel" variant="secondary">
          Cancel
        </Button>
        <Button type="submit" name="decision" value="allow" data-testid="connect-allow">
          Allow
        </Button>
      </form>
    </AuthCard>
  );
}
