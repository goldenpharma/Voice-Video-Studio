import "server-only";
import { z } from "zod";
import { studioDb } from "@/lib/supabase/service";
import { listChannels, getChannelById } from "@/lib/channels";
import { LOOKS, LOOK_LABELS, LANGUAGE_LABELS } from "@/lib/channels-core";
import { listVoiceCards } from "@/lib/voices";
import { getVoiceRow, signedUrlForPath } from "@/lib/voices";
import { getProject, listProjects } from "@/lib/projects";
import { countWords } from "@/lib/projects-core";
import { STATUS_LABELS, stepLine } from "@/lib/steps-core";
import { readMeters } from "@/lib/meters";
import { getSettings } from "@/lib/settings";
import { getWorkerConfig } from "@/lib/worker-config";
import { workerHealth } from "@/lib/worker-client";
import { formatDateTime, formatDuration, formatINR } from "@/lib/format";
import { generateTake, getTakeView, listTakes, takeAudioUrl } from "@/lib/voice-takes";
import { cancelRun, getRunView, listRuns, pauseRun, resumeRun, startRun } from "@/lib/auto/engine";
import { finishedVideos, markVideoDownloaded } from "@/lib/retention";
import { defineTool, type Tool, type ToolAnswer } from "@/lib/mcp/protocol";

/*
 * What Claude can do in the studio. Every tool goes through the same library functions as the website's buttons,
 * so the same rules hold: the monthly cap, the per-video cap, cost confirmation, owner-only actions and the keep rules.
 * Left out on purpose: scheduling, uploading or publishing to YouTube, the three owner approvals, Settings, keys,
 * budget limits, team members, and anything that deletes.
 */

const id = (what: string) => z.string().uuid(`Send the ${what} id from the list tool.`);
const ok = (text: string, data?: Record<string, unknown>): ToolAnswer => ({ text, data });
const no = (text: string, data?: Record<string, unknown>): ToolAnswer => ({ text, data, isError: true });
const when = (d: string | null | undefined) => (d ? `${formatDateTime(d)} IST` : null);

export function studioTools(origin: string): Tool[] {
  const page = (path: string) => `${origin}${path}`;

  return [
    defineTool({
      name: "studio_overview",
      title: "Studio overview",
      description: "Who is connected, this month's spending against each limit, whether the rented computer (worker) is awake, and the videos being made right now. Call this first.",
      input: z.object({}),
      readOnly: true,
      async run(member) {
        const settings = await getSettings();
        const [meters, runs, worker] = await Promise.all([
          readMeters(settings),
          listRuns({ activeOnly: true, limit: 10 }).catch(() => null),
          (async () => {
            try {
              const cfg = await getWorkerConfig();
              if (!cfg) return "Not connected yet";
              const h = await workerHealth(cfg.url, 5_000);
              return h.ok ? `Awake${h.version ? ` (version ${h.version})` : ""}` : "Asleep (it wakes up when a job starts)";
            } catch {
              return "Not connected yet";
            }
          })(),
        ]);
        const line = (name: string, m: { spentInr: number; capInr: number | null; level: string }) =>
          `${name}: ${formatINR(m.spentInr)}${m.capInr === null ? "" : ` of ${formatINR(m.capInr)}`}${m.level === "stopped" ? " (limit reached, paid steps are stopped)" : m.level === "warn" ? " (close to the limit)" : ""}`;
        const active = (runs ?? []).map((r) => ({ id: r.id, title: r.projectTitle, status: r.statusText, stage: r.stageLabel, percent: r.percent }));
        const text = [
          `Connected as ${member.display_name || member.email} (${member.role}).`,
          "This month:",
          `- ${line("Paid services", meters.paid)}`,
          `- ${line("Claude inside the studio", meters.claude)}`,
          `- ${line("Rented computer", meters.modal)}`,
          `Most one video may spend: ${formatINR(settings.per_video_cap_inr)}.`,
          `Rented computer: ${worker}.`,
          active.length ? `Videos being made: ${active.map((a) => `${a.title} (${a.status}, ${a.percent}%)`).join("; ")}.` : "No video is being made right now.",
        ].join("\n");
        return ok(text, { member: { name: member.display_name || member.email, role: member.role }, meters, perVideoCapInr: settings.per_video_cap_inr, worker, activeAutoVideos: active, studioLink: page("/") });
      },
    }),

    defineTool({
      name: "list_channels",
      title: "List channels",
      description: "The YouTube channels set up in the studio, with the id needed to start a video for one.",
      input: z.object({}),
      readOnly: true,
      async run() {
        const channels = (await listChannels()).map((c) => ({
          id: c.id,
          name: c.name,
          handle: c.handle,
          language: LANGUAGE_LABELS[c.language],
          usualLook: c.default_look,
          usualLookName: LOOK_LABELS[c.default_look],
          usualVoiceId: c.default_voice_id,
          targetMinutes: `${Math.round(c.target_min_seconds / 60)}–${Math.round(c.target_max_seconds / 60)}`,
        }));
        return ok(channels.map((c) => `${c.name} (${c.language}, ${c.usualLookName}) — id ${c.id}`).join("\n") || "No channels yet.", { channels });
      },
    }),

    defineTool({
      name: "list_voices",
      title: "List voices",
      description: "Voices that can be used right now. Free voices cost nothing; paid ones show their cost before they run.",
      input: z.object({ language: z.enum(["en-US", "ta"]).optional().describe("Only voices in this language: en-US (English) or ta (Tamil).") }),
      readOnly: true,
      async run(member, input) {
        const cards = (await listVoiceCards(member.id)).filter((v) => v.connected && (!input.language || v.language === input.language));
        const voices = cards.map((v) => ({ id: v.id, name: v.name, style: v.style, accent: v.accent, language: v.language, paid: v.isPaid, ownVoice: v.isClone, favourite: v.favourite }));
        const text = voices.map((v) => `${v.name} — ${[v.style, v.accent].filter(Boolean).join(", ")} (${v.language}, ${v.paid ? "paid" : "free"}${v.ownVoice ? ", own voice" : ""}) — id ${v.id}`).join("\n");
        return ok(text || "No voices are ready. Check the Voices page in the studio.", { voices });
      },
    }),

    defineTool({
      name: "list_videos",
      title: "List videos",
      description: "The videos (projects) in the studio, newest change first, with where each one stands.",
      input: z.object({ channel_id: id("channel").optional(), limit: z.number().int().min(1).max(100).optional() }),
      readOnly: true,
      async run(_member, input) {
        const [projects, channels] = await Promise.all([listProjects({ channelId: input.channel_id ?? null }), listChannels()]);
        const names = new Map(channels.map((c) => [c.id, c.name]));
        const videos = projects.slice(0, input.limit ?? 30).map((p) => ({
          id: p.id,
          title: p.title,
          channel: names.get(p.channel_id) ?? "Channel",
          status: STATUS_LABELS[p.status] ?? p.status,
          step: stepLine(p.current_step),
          changed: when(p.updated_at),
          link: page(`/projects/${p.id}`),
        }));
        return ok(videos.map((v) => `${v.title} — ${v.channel}, ${v.status}, ${v.step} — id ${v.id}`).join("\n") || "No videos yet.", { videos, total: projects.length });
      },
    }),

    defineTool({
      name: "get_video",
      title: "Open one video",
      description: "One video's details: channel, status, step, its script, and whether a finished video file is waiting. Use get_video_file for a link to the finished file.",
      input: z.object({ video_id: id("video") }),
      readOnly: true,
      async run(_member, input) {
        const p = await getProject(input.video_id);
        if (!p) return no("That video is not here.");
        const [channel, finished] = await Promise.all([getChannelById(p.channel_id).catch(() => null), finishedVideos(studioDb(), [p.id]).catch(() => new Map<string, string>())]);
        const script = p.script_text ?? "";
        const video = {
          id: p.id,
          title: p.title,
          channel: channel?.name ?? "Channel",
          look: LOOK_LABELS[p.look] ?? p.look,
          status: STATUS_LABELS[p.status] ?? p.status,
          step: stepLine(p.current_step),
          plannedPublish: when(p.planned_publish_at),
          archived: Boolean(p.archived_at),
          scriptWords: countWords(script),
          script: script.length > 30_000 ? `${script.slice(0, 30_000)}…` : script,
          finishedVideoReady: finished.has(p.id),
          link: page(`/projects/${p.id}`),
        };
        const text = [
          `${video.title} — ${video.channel}`,
          `${video.status}, ${video.step}. Look: ${video.look}.`,
          video.plannedPublish ? `Planned for ${video.plannedPublish}.` : "",
          video.finishedVideoReady ? "A finished video file is ready." : "No finished video file yet.",
          video.scriptWords ? `Script (${video.scriptWords.toLocaleString("en-IN")} words):\n${video.script}` : "No script yet.",
        ]
          .filter(Boolean)
          .join("\n");
        return ok(text, { video });
      },
    }),

    defineTool({
      name: "get_video_file",
      title: "Link to a finished video",
      description:
        "A one-hour link to a video's finished file. With save set to true the link saves the file, and the studio counts the video as downloaded, which lets its normal 10-day cleanup delete it later; only do that when the person asks to download it.",
      input: z.object({ video_id: id("video"), save: z.boolean().optional().describe("True to get a save link and mark the video as downloaded.") }),
      readOnly: false,
      async run(member, input) {
        const p = await getProject(input.video_id);
        if (!p) return no("That video is not here.");
        const path = (await finishedVideos(studioDb(), [p.id])).get(p.id) ?? null;
        if (!path) return no("This video has no finished file yet.");
        const name = `${p.title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 80) || "video"}.mp4`;
        const url = await signedUrlForPath(path, input.save ? name : undefined);
        if (!url) return no("The finished file is no longer kept. Build the video again in the studio.");
        if (input.save) await markVideoDownloaded(path, member.id).catch(() => undefined);
        return ok(`${input.save ? "Save" : "Watch"} link for "${p.title}" (works for one hour):\n${url}`, { url, saved: Boolean(input.save) });
      },
    }),

    defineTool({
      name: "make_voiceover",
      title: "Make a voiceover",
      description:
        "Turns a script into a voiceover with one of the studio's voices. It starts the job and answers at once; check it with get_voiceover. A paid voice first answers with its cost in rupees; call again with confirm_cost true only after the person agrees.",
      input: z.object({
        script: z.string().min(1, "Send the script.").max(60_000, "This is very long. Split it into two voiceovers."),
        voice_id: id("voice"),
        video_id: id("video").optional().describe("Attach the voiceover to this video. Leave out for a voiceover on its own."),
        confirm_cost: z.boolean().optional().describe("True only after the person agreed to the cost shown."),
      }),
      readOnly: false,
      async run(member, input) {
        const voice = await getVoiceRow(input.voice_id);
        if (!voice || !voice.enabled) return no("Pick a voice from list_voices.");
        const r = await generateTake(member, { script: input.script, voiceId: voice.id, language: voice.language, settings: {}, projectId: input.video_id ?? null, confirmed: Boolean(input.confirm_cost) });
        if (!r.ok) {
          if (r.reason === "confirm") {
            const cost = formatINR(r.estimateInr ?? 0);
            return ok(`This voiceover costs about ${cost}. Nothing has started. Ask the person, then call make_voiceover again with confirm_cost set to true.`, { needsConfirm: true, estimateInr: r.estimateInr ?? 0 });
          }
          return no(r.error, r.reason ? { reason: r.reason } : undefined);
        }
        return ok(`Started the voiceover with ${voice.name}. Check it with get_voiceover (id ${r.takeId}). It usually takes a few minutes.`, { voiceoverId: r.takeId, link: page("/voice") });
      },
    }),

    defineTool({
      name: "get_voiceover",
      title: "Check a voiceover",
      description:
        "Progress of a voiceover and, once it is finished, a one-hour link to listen. With download_as (mp3 or wav) the link saves the file and the studio counts the voiceover as downloaded, which lets its normal cleanup delete it later; only do that when the person asks to download it.",
      input: z.object({ voiceover_id: id("voiceover"), download_as: z.enum(["mp3", "wav"]).optional() }),
      readOnly: false,
      async run(member, input) {
        const t = await getTakeView(member, input.voiceover_id);
        if (!t) return no("That voiceover is not here.");
        const working = t.job && (t.job.status === "queued" || t.job.status === "running");
        const toCheck = t.chunks.filter((c) => (c.status === "check" || c.status === "failed") && !c.accepted).length;
        const data: Record<string, unknown> = {
          id: t.id,
          status: t.status,
          voice: t.voice?.name ?? null,
          seconds: t.duration,
          costInr: t.costInr,
          paragraphs: t.chunks.length,
          percent: t.job?.percent ?? null,
          progress: t.job?.message ?? null,
          keptUntil: when(t.expiresAt),
        };
        if (working) return ok(`Still being made: ${t.job?.percent ?? 0}%${t.job?.message ? ` — ${t.job.message}` : ""}. Check again in a minute.`, data);
        if (!t.hasFull) {
          const why = t.job?.errorWhat ? `${t.job.errorWhat}${t.job.errorTry ? ` ${t.job.errorTry}` : ""}` : `Status: ${t.status}.`;
          return ok(`The voiceover is not finished. ${why}${toCheck ? ` ${toCheck} paragraph(s) need a look in the studio's Voice page.` : ""}`, data);
        }
        const url = await takeAudioUrl(member, t.id, input.download_as ?? "mp3", undefined, Boolean(input.download_as));
        if (!url) return no("The audio file is no longer kept.", data);
        return ok(
          `Voiceover ready${t.duration ? `, ${formatDuration(t.duration)} long` : ""}${t.costInr ? `, cost ${formatINR(t.costInr)}` : ""}.${toCheck ? ` ${toCheck} paragraph(s) were flagged by the check; listen before using it.` : ""}\n${input.download_as ? "Save" : "Listen"} link (works for one hour):\n${url}`,
          { ...data, url, saved: Boolean(input.download_as) },
        );
      },
    }),

    defineTool({
      name: "list_voiceovers",
      title: "List voiceovers",
      description: "Recent voiceovers: those attached to one video, or (without video_id) the ones this person made on their own in the Voice page.",
      input: z.object({ video_id: id("video").optional() }),
      readOnly: true,
      async run(member, input) {
        const takes = (await listTakes(member, input.video_id ?? null)).map((t) => ({
          id: t.id,
          firstWords: t.firstWords,
          voice: t.voiceName,
          status: t.status,
          seconds: t.duration,
          made: when(t.createdAt),
          chosenForVideo: t.chosen,
          keptUntilDownloaded: t.keptUntilDownloaded,
        }));
        return ok(takes.map((t) => `"${t.firstWords}" — ${t.voice}, ${t.status}, ${t.made} — id ${t.id}`).join("\n") || "No voiceovers yet.", { voiceovers: takes });
      },
    }),

    defineTool({
      name: "start_auto_video",
      title: "Make a video from one idea",
      description:
        "Starts an automatic run: the studio writes the script, makes the voice, plans scenes, finds photos and builds the finished video, inside the per-video spending limit. Owner only. It never schedules or uploads; the finished video waits for the owner. Ask the person to confirm the idea, channel and length before calling.",
      input: z.object({
        idea: z.string().trim().min(10, "Describe the video in at least 10 characters.").max(2000, "Keep the idea under 2,000 characters."),
        channel_id: id("channel"),
        minutes: z.number().int().min(1).max(60).describe("Target length in whole minutes."),
        voice_id: id("voice").optional().describe("Leave out to use the channel's usual voice."),
        look: z.enum(LOOKS).optional().describe("Leave out to use the channel's usual look."),
      }),
      readOnly: false,
      ownerOnly: true,
      async run(member, input) {
        const channel = await getChannelById(input.channel_id);
        if (!channel) return no("Pick a channel from list_channels.");
        const r = await startRun(member, { prompt: input.idea, channelId: channel.id, targetMinutes: input.minutes, voiceId: input.voice_id ?? null, look: input.look ?? channel.default_look });
        if (!r.ok) return no(r.error);
        return ok(`Started. Follow it with get_auto_video (id ${r.runId}) or at ${page(`/auto/${r.runId}`)}. A full video takes a while; the studio tells the owner when it is ready or stuck.`, { autoVideoId: r.runId, link: page(`/auto/${r.runId}`) });
      },
    }),

    defineTool({
      name: "list_auto_videos",
      title: "List automatic runs",
      description: "Videos made from one idea, newest first, with status and progress.",
      input: z.object({ active_only: z.boolean().optional() }),
      readOnly: true,
      async run(_member, input) {
        const runs = await listRuns({ activeOnly: Boolean(input.active_only), limit: 30 });
        if (runs === null) return no("Videos from one idea are not set up in this studio yet.");
        const list = runs.map((r) => ({ id: r.id, title: r.projectTitle, status: r.statusText, stage: r.stageLabel, percent: r.percent, started: when(r.createdAt), link: page(`/auto/${r.id}`) }));
        return ok(list.map((r) => `${r.title} — ${r.status}, ${r.stage}, ${r.percent}% — id ${r.id}`).join("\n") || "No automatic runs yet.", { autoVideos: list });
      },
    }),

    defineTool({
      name: "get_auto_video",
      title: "Check an automatic run",
      description: "Where one automatic run stands: stage, progress, money spent against its limit, what went wrong if it stopped, and its latest notes.",
      input: z.object({ auto_video_id: id("automatic run") }),
      readOnly: true,
      async run(_member, input) {
        const v = await getRunView(input.auto_video_id);
        if (!v) return no("That run is not here.");
        const text = [
          `${v.projectTitle}${v.channelName ? ` — ${v.channelName}` : ""}`,
          `${v.statusText}. Stage: ${v.stageLabel} (try ${v.attempt}). ${v.percent}% done.`,
          v.job ? `Now: ${v.job.message ?? "working"} (${v.job.percent}%).` : "",
          `Spent ${formatINR(v.spentInr)} of ${formatINR(v.capInr)} for this video.`,
          v.failWhat ? `Stopped: ${v.failWhat}${v.failTry ? ` ${v.failTry}` : ""}` : "",
          v.ready ? v.ready.message : "",
          v.events.length ? `Latest notes:\n${v.events.slice(0, 8).map((e) => `- ${formatDateTime(e.at)}: ${e.message}`).join("\n")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        return ok(text, {
          id: v.id,
          videoId: v.projectId,
          title: v.projectTitle,
          status: v.status,
          statusText: v.statusText,
          stage: v.stageLabel,
          percent: v.percent,
          spentInr: v.spentInr,
          capInr: v.capInr,
          stages: v.stages,
          stopped: v.failWhat,
          whatToTry: v.failTry,
          ready: Boolean(v.ready),
          link: page(`/auto/${v.id}`),
        });
      },
    }),

    defineTool({
      name: "control_auto_video",
      title: "Pause, resume or stop a run",
      description: "Pause an automatic run, resume it (also used to try again after it stopped on a problem), or stop it for good. Owner only. Stopping cannot be undone, so ask the person first.",
      input: z.object({ auto_video_id: id("automatic run"), action: z.enum(["pause", "resume", "stop"]) }),
      readOnly: false,
      ownerOnly: true,
      async run(member, input) {
        const fn = input.action === "pause" ? pauseRun : input.action === "resume" ? resumeRun : cancelRun;
        const r = await fn(input.auto_video_id, member);
        return r.ok ? ok(r.message) : no(r.message);
      },
    }),
  ];
}
