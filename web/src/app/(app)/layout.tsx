import type { ReactNode } from "react";
import { AppShell, type ShellMeters } from "@/components/shell/AppShell";
import { requireMember } from "@/lib/auth";
import { readMeters } from "@/lib/meters";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const member = await requireMember();
  let meters: ShellMeters = null;
  try {
    const m = await readMeters();
    meters = { paid: m.paid, claude: m.claude };
  } catch {
    meters = null; // Meters hidden if the ledger cannot be read; pages still work.
  }
  return (
    <AppShell member={{ name: member.display_name, email: member.email, role: member.role }} meters={meters}>
      {children}
    </AppShell>
  );
}
