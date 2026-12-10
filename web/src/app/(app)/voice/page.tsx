import type { Metadata } from "next";
import { requireMember } from "@/lib/auth";
import { PageHeader } from "@/components/shell/PageHeader";
import { RetryError } from "@/components/projects/RetryError";
import { VoiceStudio } from "@/components/voice/VoiceStudio";
import { loadVoiceStudio } from "@/lib/voice-studio-data";

export const metadata: Metadata = { title: "Voice Studio" };
export const dynamic = "force-dynamic";

export default async function VoicePage({ searchParams }: { searchParams: Promise<{ take?: string; voice?: string }> }) {
  const member = await requireMember();
  const { take, voice } = await searchParams;
  let props;
  try {
    props = await loadVoiceStudio(member, { takeId: take ?? null, voiceId: voice ?? null });
  } catch {
    return <RetryError reason="Could not load Voice Studio." fix="Reload the page. If it keeps happening, check the database settings on the server." />;
  }
  return (
    <div>
      <PageHeader title="Voice Studio" line="Paste a script, pick a voice and get a checked voiceover. Free voices first." />
      <VoiceStudio {...props} />
    </div>
  );
}
