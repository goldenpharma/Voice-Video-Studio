# Sidfiy Studio

## What this app is
"Sidfiy Studio" (repo: voice-video-studio) is a private voiceover + video making studio for Sidfiy (Md Safiyullah) and his team, modelled on ElevenLabs (voices), Descript (edit by text) and Viducer (auto video builder).
It turns a script into a finished, captioned 1080p video for his faceless YouTube channels and schedules it on YouTube.
It replaces paid per-credit tools (Decibel, Viducer, vidIQ credits) with free open-source voices on a rented GPU, keeping running costs inside ₹1,000 a month for 20–30 videos.
Approved plan: docs/approved-plan.md (approved by the owner on 09/12/2026).

## Users and roles
| Role | Who | Device | Can see / do |
|---|---|---|---|
| owner | Sidfiy | Desktop (Windows, Chrome) mostly; phone to check status | Everything, including settings, API keys, budget cap, channels, members |
| editor | Team members the owner adds | Desktop | Create/edit projects, generate voice, build/edit videos, cut Shorts, queue uploads. Cannot see or change API keys, budget cap, members or channel connections |

Login: only emails listed in `studio.members` can use the app (Assumed: owner email theofficialcomputerworld@gmail.com seeded as owner).

## Business rules
These are never changed without the owner's say-so.
1. (Removed by the owner on 09/12/2026.) There is NO built-in "no faces / no living things" rule. People, faces and animals are allowed in drawn, painted and AI-generated visuals. Do not add any prompt guard, negative prompt, blocker or warning for people/faces/animals. Stick figures remain one available doodle character style, not a requirement.
2. Real photos for physical objects (phones, screens, devices, towers, buildings) — never AI-generated fakes of real products.
3. No "AI illustration" or similar labels burned into frames. Videos are declared as AI-generated on upload instead (altered/synthetic content = Yes).
4. Monthly running budget cap: ₹1,000 (owner can change in settings). The app must stop any paid action (AI clips, paid voices, Sarvam) that would cross the cap, and warn at 80%.
5. AI video clips are capped per video (default 1 per video, owner-adjustable) and per month by the budget.
6. Finished videos and intermediate media are deleted automatically 10 days after they are made (owner changed this from 24 hours on 15/12/2026). Two keep rules sit on top (owner, 15/12/2026): a project's voiceover is never deleted while the project has no finished full video, and a project's latest finished full video is never deleted until someone downloads it (`media_files.downloaded_at`). A third (owner, 15/12/2026): a Voice Studio take's full MP3/WAV is never deleted until someone presses Download MP3 or Download WAV. Nothing is kept long-term except small records (scripts, settings, transcripts, upload history). Exception (owner approved 15/12/2026): photos in "Saved images" (owner and editors can save, up to 500) keep their files until removed from Saved images.
7. The studio never reads or writes Golden Pharma business data. It lives only in its own `studio` schema and its own private storage bucket `studio-media` inside the existing Supabase project.
8. API keys (ElevenLabs, Google, Sarvam, RunPod, Modal secret) are entered by the owner in the app's Settings screen, stored server-side only, never shown back in full, never sent to the browser, never logged.
9. Voice cloning only of voices the owner has permission to use (his own voice). The clone screen requires ticking "This is my voice or I have written permission".
10. YouTube upload defaults per channel (from the owner's upload skill):
    | Channel | Video language | Made for kids | Altered content |
    |---|---|---|---|
    | Handset Graveyard | English (United States) | No | Yes |
    | The Vanishing Road | English (United States) | No | Yes |
    | Prompt To Frame | English (United States) | No | Yes |
    | Golden Pharma | Tamil | No | Yes if narration is AI |
    | Computer World | Tamil | No | Yes if narration is AI |
11. Default schedule time 12:00 AM IST. Never schedule two videos on the same channel within 6 hours of each other — warn and suggest the next free slot.
12. YouTube description chapters: first chapter must be 0:00, at least three chapters, each ≥10 seconds, times taken from the real audio.
13. (Changed by the owner 15/12/2026) In an automatic run the app draws 3 thumbnails from the video's real photos plus big text (free, never an AI image). The owner can still upload up to 3 thumbnails made in ChatGPT/Gemini, which replace them (1280×720). Three titles + three thumbnails are kept for YouTube's A/B test (set in Studio — the API cannot set A/B tests).
14. Subtitles on YouTube go through YouTube's Auto-sync (owner's rule), so the uploader does not push an SRT by default. SRT and burned-in captions remain available as downloads / for Shorts.
15. Until the YouTube API compliance audit is approved, uploads run in "Studio hand-off" mode (upload pack + Claude/owner uploads via YouTube Studio). Direct API upload is switched on only when the owner ticks "Audit approved" in Settings — videos uploaded by an unaudited API project are locked private with no appeal.
16. Loudness: master every finished video to about −14 LUFS integrated, true peak −1.5 dB. Video and audio duration must match within 50 ms.
17. Doodle style look: 1920×1080, 30 fps, paper background (250,249,246), ink (24,24,28), one red accent (208,63,45), blue (40,92,160), grey (150,150,152). No still image on screen longer than ~12 s. Every cut lands on a pause in the voice.
18. Photo quality gate: reject photos narrower than ~2,400 px for full-frame push-ins (or use them smaller) and photos with sharpness (Laplacian variance) below ~90; say the number when rejecting.

## Language
UI labels in English. Voiceovers: English (US) first; Tamil occasionally (via Sarvam).
Dates DD/MM/YYYY, times 12-hour IST, money in ₹ with Indian digit grouping (₹1,25,000). Cost shown in ₹ (convert USD at a setting, default ₹95 per $).

## Tech stack
- Web app: Next.js (App Router, TypeScript), Tailwind CSS, deployed on Vercel (team "Golden Pharma's Team", Pro plan — its included usage credit is nearly used each month, so keep serverless work light: no rendering, no model calls on Vercel).
- Database + auth + storage: existing Supabase project "Golden Pharma's Project" (ref hsywbiqbfunvojlclrfh, region ap-southeast-1, Pro org) (Assumed — chosen because it has no storage files yet). Everything in schema `studio`; private bucket `studio-media`. Supabase Auth for login, gated by `studio.members`.
- The Supabase service-role key lives ONLY in Vercel server env. The GPU worker never gets it.
- GPU/CPU worker: Python on Modal (free Starter plan, $30/month credit). Web app → worker: HTTPS call to a Modal web endpoint with a shared HMAC secret. Worker → app: callback to `/api/worker/*` routes (HMAC-signed) to report progress, and uploads results with short-lived signed upload URLs the app hands out.
- Voices: Kokoro (stock English voices, free), Chatterbox (own-voice clone, free), ElevenLabs API (owner already has an account), Google Cloud Chirp 3 HD (1M chars/month free), Sarvam Bulbul (Tamil, pay per use). One voice-provider interface with adapters.
- Word timings / transcripts: faster-whisper on the worker.
- Rendering: FFmpeg + Pillow (doodle engine from the owner's doodle-documentary skill), on the worker.
- AI video clips: RunPod serverless video models (e.g. Wan 2.2 / Seedance), budget-capped.
- Claude connector (added 31/12/2026): the website is also a remote MCP server at `/api/mcp`, added in Claude as a custom connector. Each member signs in with their own studio login (OAuth 2.1 + PKCE, code in `web/src/lib/mcp/`; no database table, tokens are signed with a key derived from `STUDIO_KEYS_ENCRYPTION_KEY`). Tools call the same library functions as the website's buttons, so caps, cost confirmation and owner-only rules hold. Never add tools that schedule, upload or publish, approve a STOP point, delete, or touch Settings, keys, budget limits or members without the owner's say-so.
- YouTube: Google OAuth per channel + YouTube Data API v3 (videos.insert with privacyStatus=private + publishAt, thumbnails.set) — only after audit; Studio hand-off mode before.

## Design system
Assumed (owner can change): clean light UI, Inter font, Tailwind defaults.
- Primary: indigo-600; accent red #D03F2D (matches doodle accent); success green-600; warning amber-500.
- Cards with rounded-xl, 16px padding, generous spacing. Lucide icons.
- Desktop-first editor layout that still works at ~380px (status checks on phone): tap targets ≥44px, no sideways scroll.
- Every long job shows a progress bar with plain-words status ("Making voice — paragraph 3 of 12").
- Every paid action shows its ₹ cost before it runs.

## Cost rules
- Free first: Kokoro/Chatterbox voices on Modal, faster-whisper, FFmpeg — no per-use fees.
- Paid only on explicit switch: ElevenLabs, Google Chirp (beyond free 1M chars), Sarvam, RunPod AI clips — each logged in `studio.cost_ledger` and checked against the monthly cap before running.
- No new Supabase project (would add $10/month). No Cloudflare. No paid Vercel add-ons.
- Do not use vidIQ/Viducer credits from inside the app.

## Safety rules for builders
- Never apply migrations to the live Supabase project yourself. Write migration files in `supabase/migrations/`; the main session reviews and applies them.
- Never touch any schema other than `studio`, and never touch other storage buckets.
- Never commit secrets. Use `.env.example` with placeholder names.
- Code that needs a key/account the owner hasn't set up yet must still be built, with the feature showing "Not connected yet — add your key in Settings" instead of failing.

## Workflow
This repo uses the app-build-team skill:
planner (Fable, or Opus if Fable is unavailable) writes docs/plans/roadmap.md + every phase plan → user approves ONCE → builder (Opus) builds all phases without stopping → ui-reviewer (Opus) checks each → one PR with a preview link → user tests → live.

Auto-merge: no
(no = wait for the user to say "merge all" before going live. yes = go live automatically when every phase is Built and checks pass.)

## Roadmap
See docs/plans/roadmap.md for phases and status.

## Must-read references (added 09/12/2026)
- docs/reference/build-decisions.md — the owner's second round of answers. Where it differs from this file or docs/approved-plan.md, it wins (dark + light themes with dark default; Research section using the owner's Claude API key on its own meter; only the owner approves scene plan / 2-minute sample / schedule; sound effects AND optional background music; no faces rule and no music rule REMOVED).
- docs/reference/producer-workflow-video5.txt — the 13-step workflow every project in the app follows.
- docs/reference/skills/ — the owner's working video skills and scripts; reuse their methods.
