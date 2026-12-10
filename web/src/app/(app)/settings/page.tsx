import type { Metadata } from "next";
import { requireMember } from "@/lib/auth";
import { OwnerOnly } from "@/components/shell/OwnerOnly";
import { PageHeader } from "@/components/shell/PageHeader";
import { ErrorState, Tabs } from "@/components/ui";
import { secretStatus } from "@/lib/secrets";
import { getSettings } from "@/lib/settings";
import { readMeters } from "@/lib/meters";
import { listMembers } from "@/lib/team";
import { fileStats, nextHourlyRun } from "@/lib/media-stats";
import { SECRET_NAMES } from "@/lib/secret-names";
import { KeysTab } from "./KeysTab";
import { BudgetTab } from "./BudgetTab";
import { TeamTab } from "./TeamTab";
import { FilesTab } from "./FilesTab";
import { AboutTab } from "./AboutTab";
import { auditSwitchView } from "@/lib/audit-switch";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

const TABS = [
  { id: "keys", label: "Keys" },
  { id: "budget", label: "Budget" },
  { id: "team", label: "Team" },
  { id: "files", label: "Files" },
  { id: "about", label: "About" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const LINES: Record<TabId, string> = {
  keys: "Keys for outside services. They are stored locked on the server and never shown again in full.",
  budget: "Monthly spending limits. Paid actions stop when a limit is reached.",
  team: "People who can sign in to the studio.",
  files: "How long files are kept before they are deleted.",
  about: "About this studio.",
};

async function TabBody({ tab, myMemberId }: { tab: TabId; myMemberId: string }) {
  switch (tab) {
    case "keys": {
      let statuses;
      try {
        statuses = await secretStatus();
      } catch {
        statuses = SECRET_NAMES.map((name) => ({ name, connected: false, last4: null, savedAt: null }));
      }
      return <KeysTab statuses={statuses} />;
    }
    case "budget": {
      const settings = await getSettings();
      const meters = await readMeters(settings).catch(() => null);
      return <BudgetTab settings={settings} meters={meters} />;
    }
    case "team":
      return <TeamTab members={await listMembers()} myMemberId={myMemberId} />;
    case "files": {
      const [settings, stats] = await Promise.all([getSettings(), fileStats().catch(() => null)]);
      return <FilesTab keepHours={settings.working_files_keep_hours} stats={stats} nextRun={nextHourlyRun().toISOString()} />;
    }
    case "about":
      return <AboutTab audit={await auditSwitchView()} />;
  }
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const member = await requireMember();
  if (member.role !== "owner") return <OwnerOnly />;
  const { tab: raw } = await searchParams;
  const tab: TabId = TABS.some((t) => t.id === raw) ? (raw as TabId) : "keys";

  let body: React.ReactNode;
  try {
    body = await TabBody({ tab, myMemberId: member.id });
  } catch {
    body = <ErrorState reason="Could not load this tab." fix="Check the database settings on the server, then reload the page." />;
  }

  return (
    <div>
      <PageHeader title="Settings" line={LINES[tab]} />
      <div className="mb-6">
        <Tabs label="Settings sections" active={tab} items={TABS.map((t) => ({ ...t, href: `/settings?tab=${t.id}` }))} />
      </div>
      {body}
    </div>
  );
}
