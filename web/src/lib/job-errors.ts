/**
 * "If a step fails twice, say what failed and what to try instead — never loop." (conventions C7)
 * A job is retried automatically at most once, and only for these error codes.
 */
export const RETRYABLE_CODES = ["worker_timeout", "worker_stuck", "network", "provider_5xx"] as const;

export function isRetryable(code: string | null | undefined): boolean {
  return Boolean(code) && (RETRYABLE_CODES as readonly string[]).includes(code!);
}

export type FailureText = { what: string; try: string };

/** Error text table shared by every job type (Phase 3). Later phases add rows or per-type overrides. */
const AUDIO_UNREADABLE_TEXT: FailureText = { what: "Could not read this audio file.", try: "Export it again as MP3 or WAV and upload." };

export const FAILURE_TEXT: Record<string, FailureText> = {
  worker_unreachable: {
    what: "The worker did not answer.",
    try: "Try again in a minute. If it keeps failing, open Settings and press Test on the Worker card.",
  },
  worker_timeout: { what: "The job took too long and was stopped.", try: "Try a shorter piece, or try again." },
  // The worker stopped a job that made no progress for 12 minutes; the step it was stuck on is added to "what".
  worker_stuck: { what: "The job got stuck and was stopped.", try: "Try again. If it sticks at the same step again, export the file again as WAV or MP3 and upload it." },
  bad_signature: {
    what: "The worker and the app do not share the same secret.",
    try: "Ask the owner to paste the worker secret again in Settings.",
  },
  worker_no_start: {
    what: "The worker could not start - check Modal.",
    try: "Open your Modal dashboard: the worker may be crashing or out of credit. Then press Test on the Worker card in Settings and try again.",
  },
  worker_quiet: {
    what: "The worker went quiet.",
    try: "Try again. If it happens again, open Settings and press Test on the Worker card.",
  },
  network: { what: "The worker lost its connection while working.", try: "Try again in a minute." },
  provider_5xx: { what: "An outside service was having trouble.", try: "Try again in a few minutes." },
  no_gpu: { what: "The worker could not find its graphics card.", try: "Try again in a few minutes." },
  bad_result: { what: "The worker sent back files the app could not accept.", try: "Try again. If it happens again, the worker needs an update." },
  missing_key: { what: "A key this job needs is not saved.", try: "Ask the owner to add the key in Settings." },
  unknown_job: { what: "The worker does not know this kind of job yet.", try: "The worker needs an update. Ask the owner to deploy the latest worker." },
  // Phase 4 — voices
  bad_key: { what: "The voice service refused the key.", try: "Ask the owner to check the key in Settings and press Test." },
  provider_quota: { what: "The voice service account has run out of credit.", try: "Use a free voice, or top up the account and try again." },
  model_missing: { what: "The worker could not load the voice model.", try: "Try again in a few minutes. If it happens again, the worker needs an update." },
  bad_input: { what: "The voice service did not accept this text or voice.", try: "Check the text and the chosen voice, then try again." },
  bad_audio: { what: "The worker could not read the audio.", try: "Try again. For a voice sample, upload a WAV, MP3 or M4A file." },
  input_missing: { what: "A file this job needs is gone (files are deleted by the 10-day cleanup).", try: "Make the voiceover again." },
  // Phase 5
  audio_unreadable: AUDIO_UNREADABLE_TEXT,
  no_speech: { what: "No speech found in this file.", try: "Check you uploaded the voiceover and not the music or a silent file." },
  render_failed: { what: "Could not draw the picture.", try: "Try again." },
  // Phase 6 — Claude and research
  bad_answer: { what: "Claude did not answer.", try: "Try again in a few minutes, or write this part in Claude chat and paste it." },
  bad_model: { what: "Claude does not know the model name in Settings.", try: "Ask the owner to check the Claude model name in Settings → Budget." },
  refused: { what: "Claude declined to write this.", try: "Change the topic or the wording, or write this part in Claude chat and paste it." },
  cap_reached: { what: "Trying again would go over your monthly limit, so it was stopped.", try: "The owner can raise the limit in Settings, then press Try again." },
  // Auto video G1 — the per-video spend cap.
  video_cap_reached: { what: "This video would go over its spend limit, so it was stopped.", try: "Raise the limit in Settings or stop here." },
  search_first: { what: "Search YouTube first.", try: "Run step 1 (Search YouTube) for this topic, then try again." },
};

const GENERIC: FailureText = { what: "The job did not finish.", try: "Try again. If it fails again, open the Jobs page and tell the owner." };

/** Per-type overrides (Phase 4: voice jobs). */
const VOICE_SERVICE_DOWN: FailureText = {
  what: "The voice service did not answer.",
  try: "Switch to a free voice for this paragraph, or try again later.",
};
// Phase 5 — voiceover check, timings, captions, one-line replacement.
const AUDIO_UNREADABLE: FailureText = { what: "Could not read this audio file.", try: "Export it again as MP3 or WAV and upload." };
const NO_SPEECH: FailureText = { what: "No speech found in this file.", try: "Check you uploaded the voiceover and not the music or a silent file." };
const VOICEOVER_GONE: FailureText = { what: "This voiceover was deleted by the 10-day cleanup.", try: "Upload it again to continue." };
export const FAILURE_TEXT_BY_TYPE: Record<string, Record<string, FailureText>> = {
  "voice.generate": { provider_5xx: VOICE_SERVICE_DOWN, network: VOICE_SERVICE_DOWN },
  "voice.redo_chunk": { provider_5xx: VOICE_SERVICE_DOWN, network: VOICE_SERVICE_DOWN },
  "voice.intake": {
    audio_unreadable: AUDIO_UNREADABLE,
    bad_audio: AUDIO_UNREADABLE,
    no_speech: NO_SPEECH,
    input_missing: VOICEOVER_GONE,
    model_missing: { what: "The worker could not load the speech model.", try: "Try again in a few minutes. If it happens again, the worker needs an update." },
  },
  "align.run": {
    no_speech: NO_SPEECH,
    bad_input: { what: "There is no script to match the voice to.", try: "Paste the script on the Script tab, then press Check again." },
  },
  "voice.splice": {
    audio_unreadable: { what: "Could not read the new line.", try: "Export it again as MP3 or WAV and upload." },
    bad_audio: { what: "Could not read the new line.", try: "Export it again as MP3 or WAV and upload." },
    no_speech: { what: "The new line is silent.", try: "Upload the recording of the line again." },
    input_missing: VOICEOVER_GONE,
    bad_input: { what: "This line could not be replaced.", try: "Press Check again on the voiceover, then try once more." },
  },
  // Phase 13 — Edit by text.
  "edit.ingest": {
    no_speech: { what: "No speech found. Is this the right file?", try: "Check you uploaded the recording with the voice in it, then upload it again." },
    not_media: { what: "This file is not a video or a recording the worker can read.", try: "Export it again as MP4 (or MP3 for sound only) and upload." },
    audio_unreadable: { what: "Could not read the sound in this file.", try: "Export it again as MP4 (or MP3 for sound only) and upload." },
    input_missing: { what: "This recording was deleted by the 10-day cleanup.", try: "Upload it again — your cuts are saved and will be re-applied if the file is the same." },
    model_missing: { what: "The worker could not load the speech model.", try: "Try again in a few minutes. If it happens again, the worker needs an update." },
  },
  "edit.export": {
    render_failed: { what: "The video could not be exported.", try: "Try this instead: restore the last few cuts and export again, or upload the recording as MP4." },
    duration_mismatch: { what: "The video could not be exported.", try: "Try this instead: restore the last few cuts and export again, or upload the recording as MP4." },
    worker_timeout: { what: "The video could not be exported.", try: "Try this instead: restore the last few cuts and export again, or upload the recording as MP4." },
    bad_input: { what: "Everything is cut, so there is nothing to export.", try: "Restore some words, then export again." },
    input_missing: { what: "The recording or a re-voiced line was deleted by the 10-day cleanup.", try: "Upload the recording again — your cuts are saved — or make the re-voiced line again." },
    audio_unreadable: { what: "Could not read the sound in this recording.", try: "Upload the recording as MP4 and try again." },
  },
  "edit.revoice": {
    provider_5xx: VOICE_SERVICE_DOWN,
    network: VOICE_SERVICE_DOWN,
    no_speech: { what: "The new line came out silent.", try: "Try again, or pick another voice." },
    input_missing: { what: "This recording was deleted by the 10-day cleanup.", try: "Upload it again first." },
  },
  "captions.preview": {
    render_failed: { what: "Could not draw the caption preview.", try: "Try again, or pick another style." },
    input_missing: VOICEOVER_GONE,
    bad_input: { what: "There are no timed words for the preview yet.", try: "Check the voiceover first." },
  },
};

// Phase 6 — Claude jobs: plain words about Claude, not about voices.
const CLAUDE_TEXT: Record<string, FailureText> = {
  bad_key: { what: "Claude refused the key.", try: "Ask the owner to check the Claude key in Settings and press Test." },
  provider_quota: { what: "Your Claude account has run out of credit.", try: "Top up the Claude account, then try again." },
  provider_5xx: { what: "Claude did not answer.", try: "Try again in a few minutes, or write this part in Claude chat and paste it." },
  network: { what: "Claude did not answer.", try: "Try again in a few minutes, or write this part in Claude chat and paste it." },
  bad_input: { what: "Claude did not accept this request.", try: "Try again. If it fails again, write this part in Claude chat and paste it." },
  missing_key: { what: "The Claude key is not saved.", try: "Ask the owner to add the Claude key in Settings." },
};
for (const t of ["llm.angles", "llm.titles", "llm.script_part", "llm.auto_script", "llm.rewrite_line", "llm.fact_list", "llm.fact_check", "llm.key_test"]) {
  FAILURE_TEXT_BY_TYPE[t] = CLAUDE_TEXT;
}
// Phase 7 — when the scene plan fails twice, offer the ways that need no Claude.
const PLAN_FAILED: FailureText = { what: "Claude could not finish the plan.", try: "Try this instead: plan one chapter at a time with 'Plan this chapter', or add scenes by hand." };
FAILURE_TEXT_BY_TYPE["llm.scene_plan"] = { ...CLAUDE_TEXT, bad_answer: PLAN_FAILED, worker_timeout: PLAN_FAILED, bad_input: { what: "There are no timed sentences to plan.", try: "Check the voiceover on the Voice tab first." } };
// Phase A2 — the automatic script: the run tries again by itself, so the advice is about the idea or writing it by hand.
FAILURE_TEXT_BY_TYPE["llm.auto_script"] = { ...CLAUDE_TEXT, bad_answer: { what: "Claude could not write a usable script.", try: "Make the idea a little more specific, or start a normal video and paste your own script." } };
FAILURE_TEXT_BY_TYPE["llm.scene_redo"] = { ...CLAUDE_TEXT, bad_answer: { what: "Claude could not plan this scene again.", try: "Try again with a short hint, or edit the scene by hand." } };
// Phase 14 — "Ask Claude to pick" Shorts moments: the free "Find moments" always works instead.
const PICK_FAILED: FailureText = { what: "Claude could not pick the moments.", try: "Try this instead: press Find moments (free), or add your own with 'Add my own'." };
FAILURE_TEXT_BY_TYPE["llm.shorts_pick"] = { ...CLAUDE_TEXT, bad_answer: PICK_FAILED, worker_timeout: PICK_FAILED, no_speech: { what: "This video has no timed words to pick moments from.", try: "Try this instead: add your own moment with 'Add my own'." } };
FAILURE_TEXT_BY_TYPE["research.transcripts"] = {
  bad_input: { what: "No videos were picked.", try: "Tick up to 5 videos, then press Get transcripts." },
};

export function failureText(type: string, code: string | null | undefined): FailureText {
  if (!code) return GENERIC;
  return FAILURE_TEXT_BY_TYPE[type]?.[code] ?? FAILURE_TEXT[code] ?? GENERIC;
}

// Phase 8 — photos & media. The texts the Photos tab shows when fetching or checking a photo fails.
const PHOTO_GONE: FailureText = { what: "This photo was deleted by the 10-day cleanup.", try: "Press 'Fetch again' to get it back, or upload it again." };
const DOWNLOAD_FAILED: FailureText = { what: "Could not download this photo.", try: "Open the source page, save the original file and upload it." };
const ASSET_TEXT: Record<string, FailureText> = {
  download_failed: DOWNLOAD_FAILED,
  network: DOWNLOAD_FAILED,
  provider_5xx: DOWNLOAD_FAILED,
  bad_link: { what: "That address is not a photo on the open internet.", try: "Paste the address of the image itself (it usually ends in .jpg or .png), or upload the file." },
  not_image: { what: "This file is not a photo the app can read.", try: "Upload a JPG, PNG or WebP file." },
  not_video: { what: "This file is not a recording the app can read.", try: "Upload an MP4, MOV or WebM recording." },
  too_large: { what: "This file is too big.", try: "Photos can be up to 60 MB and recordings up to 2 GB. Export a smaller copy and upload it." },
  input_missing: PHOTO_GONE,
  render_failed: { what: "Could not make this version of the photo.", try: "Try again, or pick another treatment." },
  bad_input: { what: "The photo details were not complete.", try: "Pick the photo again." },
};
for (const t of ["asset.ingest", "asset.treat", "asset.auto_pick"]) FAILURE_TEXT_BY_TYPE[t] = ASSET_TEXT;

// Phase 9 — the video builder and background music.
const RENDER_TEXT: Record<string, FailureText> = {
  asset_missing: { what: "A photo or file this video needs is missing or was deleted by the 10-day cleanup.", try: "Open the Photos tab, fetch or upload the missing photos, then build again." },
  render_scene_failed: { what: "One scene could not be drawn.", try: "Open that scene and change its photo, or switch it to a text card, then build again." },
  render_failed: { what: "The video could not be drawn.", try: "Try again. If it fails again, change the scene named in the message." },
  duration_mismatch: { what: "Picture and sound lengths differ by more than 0.05 s.", try: "Try this instead: open the Timings panel and check the last chapter, then build again." },
  music_unreadable: { what: "The music track could not be read.", try: "Upload the track again as MP3 or WAV, or switch music off." },
  input_missing: { what: "A file this build needs was deleted by the 10-day cleanup.", try: "Upload the voiceover or photos again, then build again." },
  bad_input: { what: "The scene list could not be built.", try: "Open the Scenes tab, check the plan, then build again." },
};
for (const t of ["render.sample", "render.full", "render.join", "render.contact_sheet", "render.scene_stills", "render.remix", "audio.peaks"]) FAILURE_TEXT_BY_TYPE[t] = RENDER_TEXT;
FAILURE_TEXT_BY_TYPE["render.remix"] = {
  ...RENDER_TEXT,
  bad_input: { what: "The picture no longer matches the scene timings, so the sound could not be laid on it.", try: "Press Rebuild changes again — the changed scenes will be drawn again." },
};
const MUSIC_TEXT: Record<string, FailureText> = {
  music_unreadable: { what: "The music track could not be read.", try: "Export it again as MP3 or WAV and upload." },
  content_blocked: { what: "The music description hit a content rule.", try: "Describe the music differently (instruments, mood, speed)." },
  bad_key: { what: "ElevenLabs refused the key.", try: "Ask the owner to check the ElevenLabs key in Settings and press Test." },
  provider_quota: { what: "The ElevenLabs account has run out of credit.", try: "Upload a track you have the rights to, or top up the account and try again." },
  provider_5xx: { what: "ElevenLabs Music did not answer.", try: "Try again in a few minutes, or upload a track instead." },
  missing_key: { what: "The ElevenLabs key is not saved.", try: "Ask the owner to add the ElevenLabs key in Settings." },
  input_missing: { what: "The uploaded track was deleted by the 10-day cleanup.", try: "Upload it again." },
};
for (const t of ["music.generate", "music.ingest"]) FAILURE_TEXT_BY_TYPE[t] = MUSIC_TEXT;
// Phase 11 — AI pictures and clips (RunPod).
const AI_UNREACHABLE: FailureText = { what: "The picture service did not answer.", try: "Try this instead: use a real photo or a drawn scene here, or try again later." };
const AI_TEXT: Record<string, FailureText> = {
  provider_unreachable: AI_UNREACHABLE,
  provider_5xx: AI_UNREACHABLE,
  network: AI_UNREACHABLE,
  worker_timeout: AI_UNREACHABLE,
  provider_refused: { what: "The picture service refused this prompt.", try: "Try this instead: describe the scene more simply." },
  // RunPod took the request but it then failed or ran out of time: never sent again by itself (it may be paid).
  provider_failed: { what: "The picture service took the request but did not finish it.", try: "Try this instead: press Try again once, or use a real photo or a drawn scene here." },
  provider_timeout: { what: "The picture service took too long and the request was stopped.", try: "Try this instead: try again later, or use a shorter clip, a real photo or a drawn scene here." },
  product_named: { what: "Real products must be real photos, not AI.", try: "Switch this scene to a photo." },
  content_blocked: { what: "The prompt hit a content rule.", try: "Describe the scene differently." },
  cap_reached: { what: "This would go over your monthly limit, so it was stopped.", try: "The owner can raise the limit in Settings." },
  bad_key: { what: "RunPod refused the key.", try: "Ask the owner to check the RunPod key in Settings and press Test." },
  provider_quota: { what: "The RunPod account has run out of credit.", try: "Top up the RunPod account, or use a real photo or a drawn scene here." },
  missing_key: { what: "The RunPod key is not saved.", try: "Ask the owner to add the RunPod key in Settings." },
  bad_input: { what: "The picture service could not use this request.", try: "Check the endpoint names in Settings → Budget, then try again." },
};
for (const t of ["ai.picture", "ai.clip", "ai.key_test"]) FAILURE_TEXT_BY_TYPE[t] = AI_TEXT;
// Phase 14 — Shorts cutter.
const SHORT_FAILED: FailureText = { what: "This Short could not be made.", try: "Try this instead: move its start or end to a different pause and try again." };
const SHORTS_TEXT: Record<string, FailureText> = {
  render_failed: SHORT_FAILED,
  duration_mismatch: SHORT_FAILED,
  loudness_off: SHORT_FAILED,
  not_on_pause: { what: "A Short's start or end is not on a pause.", try: "Try this instead: press Adjust and move the edge — it stops only at pauses." },
  bad_input: { what: "A Short must be 15 to 60 seconds long.", try: "Try this instead: press Adjust and make it 15–60 seconds." },
  input_missing: { what: "This video was deleted by the 10-day cleanup.", try: "Rebuild it to cut Shorts." },
  no_speech: { what: "This video has no timed words to pick moments from.", try: "Try this instead: add your own moment with 'Add my own'." },
};
for (const t of ["shorts.find", "shorts.render", "shorts.zip"]) FAILURE_TEXT_BY_TYPE[t] = SHORTS_TEXT;
// Phase 15 — upload pack.
FAILURE_TEXT_BY_TYPE["thumb.check"] = {
  input_missing: { what: "This thumbnail was deleted by the 10-day cleanup.", try: "Upload it again." },
  image_unreadable: { what: "The thumbnail could not be read.", try: "Try this instead: save it again as a JPG or PNG (1280 × 720) and upload it again." },
};
FAILURE_TEXT_BY_TYPE["thumb.make"] = {
  bad_input: { what: "There were no words to put on the thumbnails.", try: "Try this instead: write the three titles first, or upload your own thumbnails." },
  upload_failed: { what: "The thumbnails could not be saved.", try: "Try again in a minute, or upload your own thumbnails." },
};
const BITS_FAILED: FailureText = { what: "Claude could not write the description pieces.", try: "Try this instead: type the hook, tags and pinned comment by hand." };
FAILURE_TEXT_BY_TYPE["llm.description_bits"] = { ...CLAUDE_TEXT, bad_answer: BITS_FAILED, worker_timeout: BITS_FAILED, bad_input: { what: "There is no script or title to write from.", try: "Try this instead: write a title first, or type the pieces by hand." } };
// Phase 16 — schedule and upload (texts from the plan's error table).
FAILURE_TEXT_BY_TYPE["upload.pack_zip"] = {
  input_missing: { what: "The video was deleted by the 10-day cleanup.", try: "Rebuild it (only takes a few minutes) and come back." },
};
FAILURE_TEXT_BY_TYPE["youtube.upload"] = {
  audit_off: { what: "Direct upload is switched off until the YouTube audit is approved.", try: "Use the hand-off pack and upload in YouTube Studio." },
  yt_quota: { what: "YouTube's daily limit is used up.", try: "Try after 1:30 PM IST, or use the hand-off pack." },
  yt_auth: { what: "YouTube sign-in has expired.", try: "Ask the owner to reconnect the channel in Channels." },
  not_connected: { what: "This channel is not connected to YouTube yet.", try: "Connect it in Channels, or use the hand-off pack." },
  yt_rejected: { what: "YouTube did not accept the upload.", try: "Try this instead: use the hand-off pack and upload in YouTube Studio." },
  provider_5xx: { what: "YouTube did not accept the upload.", try: "Try this instead: use the hand-off pack and upload in YouTube Studio." },
  input_missing: { what: "The video was deleted by the 10-day cleanup.", try: "Rebuild it (only takes a few minutes) and come back." },
  file_expired: { what: "The video was deleted by the 10-day cleanup.", try: "Rebuild it (only takes a few minutes) and come back." },
};
