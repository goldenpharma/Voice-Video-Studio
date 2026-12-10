import "server-only";
import type { Member } from "@/lib/members";
import { workerConnected } from "@/lib/worker-config";
import { listVoiceCards, listPronunciations } from "@/lib/voices";
import { voiceMoneyInfo } from "@/lib/voice-money";
import { getTakeView, listTakes } from "@/lib/voice-takes";
import { getChannelById } from "@/lib/channels";
import type { VoiceStudioProps } from "@/components/voice/VoiceStudio";
import type { Project } from "@/lib/projects-core";

/** Everything the Voice Studio screen needs, for /voice and for a video's Voice tab. */
export async function loadVoiceStudio(
  member: Member,
  opts: { project?: Project | null; takeId?: string | null; voiceId?: string | null },
): Promise<VoiceStudioProps> {
  const project = opts.project ?? null;
  const channel = project ? await getChannelById(project.channel_id) : null;
  const [voices, money, history, prons, workerOn] = await Promise.all([
    listVoiceCards(member.id),
    voiceMoneyInfo(),
    listTakes(member, project?.id ?? null),
    listPronunciations(channel?.id ?? null),
    workerConnected(),
  ]);
  // Open the take asked for, else (in a video) the latest one.
  const takeId = opts.takeId ?? (project ? (history[0]?.id ?? null) : null);
  const take = takeId ? await getTakeView(member, takeId).catch(() => null) : null;
  const language = channel?.language === "ta" ? "ta" : "en-US";
  return {
    isOwner: member.role === "owner",
    workerOn,
    voices,
    initialVoiceId: opts.voiceId ?? channel?.default_voice_id ?? null,
    initialLanguage: opts.voiceId ? (voices.find((v) => v.id === opts.voiceId)?.language ?? language) : language,
    initialText: project?.script_text ?? "",
    projectId: project?.id ?? null,
    channelId: channel?.id ?? null,
    brandTerms: channel?.brand_terms ?? [],
    pronunciations: prons,
    money,
    history,
    initialTake: take && (!project || take.projectId === project.id) ? take : null,
    wpm: channel?.words_per_minute ?? 179,
  };
}
