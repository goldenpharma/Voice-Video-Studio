import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requireMember } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { RetryError } from "@/components/projects/RetryError";
import { VoiceLibrary } from "@/components/voice/VoiceLibrary";
import { listVoiceCards, providerConnections } from "@/lib/voices";
import { voiceMoneyInfo } from "@/lib/voice-money";

export const metadata: Metadata = { title: "Voices" };
export const dynamic = "force-dynamic";

export default async function VoicesPage() {
  const member = await requireMember();
  const isOwner = member.role === "owner";
  let data;
  try {
    const [voices, connections, money] = await Promise.all([listVoiceCards(member.id), providerConnections(), voiceMoneyInfo()]);
    data = { voices, connections, money };
  } catch {
    return <RetryError reason="Could not load the voices." fix="Reload the page. If it keeps happening, check the database settings on the server." />;
  }
  return (
    <div>
      <PageHeader
        title="Voices"
        line="Free stock voices, paid voices and your own voice. Press Preview to hear one."
        action={
          isOwner ? (
            <Link
              href="/voices/new"
              className="inline-flex min-h-11 items-center gap-2 self-start rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500 sm:self-auto"
            >
              <Plus className="h-4 w-4" aria-hidden /> Create a Voice
            </Link>
          ) : null
        }
      />
      <VoiceLibrary isOwner={isOwner} {...data} />
    </div>
  );
}
