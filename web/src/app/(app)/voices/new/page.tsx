import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Lock } from "lucide-react";
import { requireMember } from "@/lib/auth";
import { isOwner } from "@/lib/members";
import { workerConnected } from "@/lib/worker-config";
import { PageHeader } from "@/components/shell/PageHeader";
import { CreateVoiceForm } from "@/components/voice/CreateVoiceForm";

export const metadata: Metadata = { title: "Create a Voice" };
export const dynamic = "force-dynamic";

export default async function NewVoicePage() {
  const member = await requireMember();
  const owner = isOwner(member);
  const workerOn = owner ? await workerConnected() : false;
  return (
    <div>
      <Link href="/voices" className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Voices
      </Link>
      <PageHeader title="Create a Voice" line="Make a voice from a 30-second recording of your own voice." />
      {owner ? (
        <CreateVoiceForm workerOn={workerOn} />
      ) : (
        <div className="flex max-w-2xl items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-100 p-4 text-sm dark:border-zinc-800 dark:bg-zinc-900/60">
          <Lock className="h-4 w-4 shrink-0" aria-hidden />
          <p>Only the owner can create a voice.</p>
        </div>
      )}
    </div>
  );
}
