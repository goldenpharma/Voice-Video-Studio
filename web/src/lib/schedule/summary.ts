/**
 * Step 11 (STOP 3) and step 12 texts. Pure — used by the server at approval and by the screen.
 *
 * - The settings summary is exactly 10 short lines (build decisions: plans shown for approval are at most 10 lines).
 * - The hand-off checklist follows YouTube Studio's order (docs/reference/skills/video-upload-skill): rule 13 — the A/B
 *   test is set in Studio, the API cannot; rule 14 — subtitles go through Auto-sync, no SRT is pushed.
 */
import { formatBytes, formatDate, formatDuration } from "@/lib/format";
import { clock12, istLine, studioDate } from "@/lib/schedule/slots";

export type SummaryParts = {
  channelName: string;
  titleA: string;
  languageLabel: string;
  madeForKids: boolean;
  alteredText: string;
  thumbs: { A: boolean; B: boolean; C: boolean };
  chapters: number;
  firstAtZero: boolean;
  tags: number;
  comments: string;
  category: string;
  transcript: boolean;
  video: { seconds: number; bytes: number | null; countdown: string | null } | null;
};

const lower = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** The 10 lines the owner reads before pressing Schedule. Always exactly 10. */
export function summaryLines(p: SummaryParts, publishAt: Date): string[] {
  const kept = (["B", "C"] as const).filter((s) => p.thumbs[s]);
  const thumbLine = `Thumbnail A ${p.thumbs.A ? "ready" : "missing"}${kept.length ? ` · ${kept.join(" and ")} kept for the A/B test` : " · no B or C for the A/B test"}`;
  const video = p.video
    ? `Video: ${formatDuration(p.video.seconds)}${p.video.bytes ? ` · ${formatBytes(p.video.bytes)}` : ""}${p.video.countdown ? ` · ${lower(p.video.countdown).replace(/^deleted in/, "deleted from the studio in")}` : ""}`
    : "Video: not found — build it again first";
  const lines = [
    `Channel: ${p.channelName}`,
    `Title A: ${p.titleA || "(missing)"}`,
    `Publish: ${istLine(publishAt)}`,
    `Language: ${p.languageLabel} · ${p.madeForKids ? "Made for kids" : "Not made for kids"}`,
    `Altered or synthetic content: ${p.alteredText}`,
    thumbLine,
    `Chapters: ${p.chapters}${p.firstAtZero ? ", first at 0:00" : ""}`,
    `Tags: ${p.tags} · Comments ${p.comments.toLowerCase()} · Category: ${p.category}`,
    `Subtitles: ${p.transcript ? "Auto-sync with the saved transcript (after upload)" : "no transcript yet"}`,
    video,
  ];
  return lines.map((l) => l.slice(0, 200));
}

// ---------------------------------------------------------------- the hand-off checklist (YouTube Studio order)

export type CopyItem = { label: string; text: string };
export type ChecklistItem = { n: number; title: string; help: string; copies: CopyItem[] };

export type HandoffInput = {
  channelName: string;
  videoFileName: string;
  titles: { A: string; B: string; C: string };
  description: string;
  tags: string[];
  languageLabel: string;
  madeForKids: boolean;
  altered: boolean;
  transcriptParts: string[];
  pinned: string;
  publishAt: Date;
  thumbsKept: ("B" | "C")[];
};

/** "dead phones, nokia, phone history," — one string ending with a comma so the last tag commits (upload skill). */
export function tagString(tags: string[]): string {
  return tags.length ? `${tags.join(", ")},` : "";
}

export function handoffChecklist(h: HandoffInput): ChecklistItem[] {
  const items: Omit<ChecklistItem, "n">[] = [
    { title: "Upload the video file", help: "YouTube Studio → Create → Upload videos → pick the downloaded MP4.", copies: [{ label: "File name", text: h.videoFileName }] },
    { title: "Title A", help: "Click the title box, select all, delete, then paste (typing adds to the file name).", copies: [{ label: "Title A", text: h.titles.A }] },
    { title: "Description", help: "Paste the whole description.", copies: [{ label: "Description", text: h.description }] },
    { title: "Thumbnail A", help: "Upload thumbnail A (1280 × 720).", copies: [] },
    { title: `Made for kids: ${h.madeForKids ? "Yes" : "No"}`, help: "Scroll to \"Is this video made for kids?\".", copies: [] },
    {
      title: `Show advanced settings: altered content ${h.altered ? "Yes" : "No"}`,
      help: "The video is declared as AI-made here; nothing is written on the frames.",
      copies: [],
    },
    { title: "Tags", help: "Paste as one string. It ends with a comma so the last tag is kept.", copies: [{ label: "Tags", text: tagString(h.tags) }] },
    {
      title: `Video language: ${h.languageLabel}`,
      help: h.languageLabel.startsWith("English") ? "Check it says English (United States), not English (United Kingdom)." : `Check it says ${h.languageLabel}.`,
      copies: [],
    },
    {
      title: "Subtitles: Add → Auto-sync",
      help: "Paste the transcript in 3 parts, one after another. Auto-sync may be greyed for 15–60 minutes after the upload — finish the rest and come back.",
      copies: h.transcriptParts.map((t, i) => ({ label: `Transcript part ${i + 1} of ${h.transcriptParts.length}`, text: t })),
    },
    {
      title: "A/B test \"Title and thumbnail\" with all three",
      help: "It says \"Ineligible\" until the video is public — set it again after it goes live, and press Save.",
      copies: [
        { label: "Title B", text: h.titles.B },
        { label: "Title C", text: h.titles.C },
      ].filter((c) => c.text),
    },
    {
      title: "Visibility: Schedule",
      help: "Click the date, type it like this, press Return. Leave the time zone at GMT+05:30.",
      copies: [
        { label: "Date", text: studioDate(h.publishAt) },
        { label: "Time", text: clock12(h.publishAt) },
      ],
    },
    { title: "Stop and check the summary, then press Schedule", help: "Studio shows \"Video scheduled\" with the youtu.be link. Paste that link below.", copies: [] },
    { title: "When it goes live: post and pin the comment", help: "Post this as a comment, then pin it.", copies: [{ label: "Pinned comment", text: h.pinned }] },
  ];
  return items.map((x, i) => ({ ...x, n: i + 1 }));
}

/** One block of plain text for the owner's upload skill in Chrome ("Copy brief for Claude"). */
export function claudeBrief(h: HandoffInput, summary: string[]): string {
  const list = handoffChecklist(h);
  const parts: string[] = [
    `Upload and schedule this video on ${h.channelName} in YouTube Studio (use the video upload skill).`,
    "Do not press Schedule until I say yes.",
    "",
    "Summary:",
    ...summary.map((l) => `- ${l}`),
    "",
    "Steps:",
  ];
  for (const item of list) {
    parts.push(`${item.n}. ${item.title} — ${item.help}`);
    for (const c of item.copies) parts.push(`   ${c.label}:\n${c.text.split("\n").map((l) => `   ${l}`).join("\n")}`);
  }
  return parts.join("\n");
}

/** settings.txt in the hand-off zip. */
export function settingsText(h: HandoffInput, category: string): string {
  return [
    `Channel: ${h.channelName}`,
    `Publish: ${istLine(h.publishAt)} (Studio: ${studioDate(h.publishAt)}, ${clock12(h.publishAt)})`,
    `Video language: ${h.languageLabel}`,
    `Made for kids: ${h.madeForKids ? "Yes" : "No"}`,
    `Altered or synthetic content: ${h.altered ? "Yes" : "No"}`,
    `Category: ${category}`,
    "Comments: On",
    "Subtitles: Add → Auto-sync with transcript.txt (no SRT file).",
    `A/B test: Title and thumbnail with titles A, B and C${h.thumbsKept.length ? ` and thumbnails A, ${h.thumbsKept.join(" and ")}` : ""} (set again after it goes live).`,
  ].join("\n");
}

// ---------------------------------------------------------------- the YouTube link

/** The video ID from a youtu.be, watch, shorts or Studio link (or a bare ID). Null when it is not a YouTube link. */
export function youtubeIdFromLink(input: string): string | null {
  const s = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\.|^m\./, "");
  const ok = (id: string | null | undefined) => (id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null);
  if (host === "youtu.be") return ok(u.pathname.split("/")[1]);
  if (host === "youtube.com") {
    if (u.pathname === "/watch") return ok(u.searchParams.get("v"));
    const m = /^\/(shorts|live|embed)\/([^/]+)/.exec(u.pathname);
    return m ? ok(m[2]) : null;
  }
  if (host === "studio.youtube.com") {
    const m = /^\/video\/([^/]+)/.exec(u.pathname);
    return m ? ok(m[1]) : null;
  }
  return null;
}

export const youtubeUrl = (id: string) => `https://youtu.be/${id}`;

// ---------------------------------------------------------------- step 12

export const AFTER_LIVE_KEYS = ["ab_test", "subtitles", "chapters", "language"] as const;
export type AfterLiveKey = (typeof AFTER_LIVE_KEYS)[number];

export function afterLiveItems(languageLabel: string): { key: AfterLiveKey; label: string; help: string }[] {
  return [
    { key: "ab_test", label: "A/B test is running with all 3 titles and thumbnails", help: "If it says Ineligible, set it again and press Save." },
    { key: "subtitles", label: `Auto-synced subtitles show with correct timings (${languageLabel} by you)`, help: "Open the video's Subtitles page; the row should say \"by you\"." },
    { key: "chapters", label: "Chapters appear on the video", help: "The progress bar shows the chapter names." },
    { key: "language", label: `Video language is still ${languageLabel}`, help: "Details → Show more → Video language." },
  ];
}

export type AfterLiveTick = { key: AfterLiveKey; ok: boolean; note: string };

/** "Mark step 12 done" needs every item ticked, or a note for each one that is not. */
export function step12Problem(ticks: AfterLiveTick[]): string | null {
  const missing = AFTER_LIVE_KEYS.filter((k) => {
    const t = ticks.find((x) => x.key === k);
    return !t || (!t.ok && !t.note.trim());
  });
  return missing.length ? "Tick every check, or write a note for each one that is not right yet." : null;
}

/** The 5-line report written from the ticks. */
export function afterLiveReport(ticks: AfterLiveTick[], who: string, when: Date): string[] {
  const t = (k: AfterLiveKey) => ticks.find((x) => x.key === k);
  const line = (k: AfterLiveKey, good: string, bad: string) => {
    const x = t(k);
    return x?.ok ? good : `${bad}${x?.note.trim() ? ` — ${x.note.trim()}` : ""}`;
  };
  return [
    line("ab_test", "A/B test: running with all 3 titles and thumbnails.", "A/B test: not running yet"),
    line("subtitles", "Subtitles: auto-synced, timings correct.", "Subtitles: not right yet"),
    line("chapters", "Chapters: showing on the video.", "Chapters: not showing yet"),
    line("language", "Language: correct.", "Language: needs fixing"),
    `Checked by ${who} on ${formatDate(when)}.`,
  ].map((l) => l.slice(0, 300));
}

// ---------------------------------------------------------------- errors (two-failures rule: what failed + what to try)

export const UPLOAD_ERRORS: Record<string, { what: string; try: string }> = {
  yt_quota: { what: "YouTube's daily limit is used up.", try: "Try after 1:30 PM IST, or use the hand-off pack." },
  yt_auth: { what: "YouTube sign-in has expired.", try: "Ask the owner to reconnect the channel in Channels." },
  yt_rejected: { what: "YouTube did not accept the upload.", try: "Try this instead: use the hand-off pack and upload in YouTube Studio." },
  file_expired: { what: "The video was deleted by the 10-day cleanup.", try: "Rebuild it (only takes a few minutes) and come back." },
  not_connected: { what: "This channel is not connected to YouTube yet.", try: "Connect it in Channels." },
  thumb_gone: { what: "Thumbnail A is not there any more (files are deleted by the 10-day cleanup).", try: "Upload thumbnail A again on the Upload tab, then try again." },
};
