# Build conventions — Khasim's Dhamaka Studio (applies to every phase)

Status: Draft

This file is not a phase. It holds the decisions that every phase plan relies on, so they are written once. Where a phase plan says "see conventions", it means this file. CLAUDE.md and docs/reference/build-decisions.md still win over anything here.

Assumption IDs (A0.x) in this file are listed in the roadmap with all the others.

## C1. Repo layout
```
web/                      Next.js app (Vercel project root directory = web)
  src/app/                routes (App Router)
  src/components/         shared UI (ui/ for primitives, feature folders beside them)
  src/lib/                server + shared helpers (db, auth, budget, format, content-rules, worker, storage)
  src/lib/shared/         JSON files also read by the worker (content-rule terms, scene schema, sfx names)
  tests/                  Vitest unit tests; e2e/ Playwright tests
  .env.example
worker/                   Python worker
  studio_worker/          all job code (pure Python, no Modal imports)
    jobs/                 one module per job type
    voice/ align/ render/ assets/ llm/ youtube/ common/
  modal_app.py            thin Modal wrapper (image, functions, web endpoint)
  local_server.py         same HTTP protocol on localhost for builders (no Modal account needed)
  tests/                  pytest
  requirements-cpu.txt, requirements-gpu.txt
shared/                   files copied into both sides at build time (source of truth for web/src/lib/shared)
supabase/migrations/      SQL files only; builders never apply them to the live project
docs/plans/               roadmap + phase plans
```

## C2. Versions and libraries (Assumed A0.1)
- Web: Node 22, pnpm, Next.js 15 (App Router, TypeScript strict), React 19, Tailwind CSS 3.4 with `darkMode: 'class'`, `next-themes`, `lucide-react`, `zod`, `@supabase/supabase-js` + `@supabase/ssr`, `@tanstack/react-query` (job polling), `zustand` (editor state, undo/redo), `wavesurfer.js` (waveforms), `tus-js-client` (large uploads). Zips are made on the worker, not in the browser.
- Tests: Vitest + Testing Library for units, Playwright for smoke tests at 380 px and 1280 px wide.
- Worker: Python 3.11, `fastapi`, `httpx`, `numpy`, `Pillow`, `opencv-python-headless`, `faster-whisper`, `num2words`, `kokoro`, `chatterbox-tts`, `anthropic`, system `ffmpeg` 6+. Outside services are called with plain `httpx` REST calls.
- No other UI kit. Small primitives (Button, Card, Pill, Dialog, Tabs, Slider, Toast, ProgressBar, EmptyState, ErrorState, CostTag, NotConnected) are written once in `web/src/components/ui/` in Phase 1 and reused everywhere.

## C3. Database access
- Everything lives in Postgres schema `studio`. No statement in any migration or query may name another schema, except: `auth.users` (read only, to link a member to a login), `storage.buckets` (one insert for `studio-media`), and `extensions`/`pg_catalog` built-ins.
- Row Level Security is switched ON for every `studio` table with NO policies. The browser never queries tables. All reads and writes go through server code (server components, server actions, route handlers) using a service-role client created with `db: { schema: 'studio' }`. Every server function first calls `requireMember()` or `requireOwner()`.
- The main session must add `studio` to the project's exposed API schemas when it applies the Phase 1 migration (Assumed A0.2). The migration grants `usage` on the schema and all privileges on its tables and sequences to `service_role` only.
- All primary keys are `uuid default gen_random_uuid()` unless stated. All tables have `created_at timestamptz not null default now()`. Timestamps are stored in UTC and shown in IST.
- Migration files are named `supabase/migrations/2026120900NN00_<name>.sql` where NN is the two-digit phase number. Builders write them and test them only on a local Supabase stack (`supabase start`) or, if Docker is not available, by reading them carefully and noting that in "Decided during build". **Builders never apply a migration to the live project** (CLAUDE.md safety rules). Each migration can be run twice without error (`if not exists`, `on conflict do nothing`).

## C4. Login and roles
- Login is email + password through Supabase Auth, with "Email me a sign-in link" as a second option (Assumed A0.3). A person can only get in if their email is an active row in `studio.members`.
- The Supabase project is shared with another app, so the studio never changes the password or details of a login that already exists. If the email already has a login, the person simply uses that password.
- Two roles: `owner` and `editor`. Server helpers: `requireMember()`, `requireOwner()`. Three actions are owner-only everywhere, in the UI and on the server: approve the scene plan (STOP 1), approve the 2-minute sample (STOP 2), approve scheduling (STOP 3). Editors see these buttons greyed out with the line "Waiting for the owner".
- Settings, API keys, budget cap, members and channel connections are owner-only pages; an editor who opens the link sees "Only the owner can open this page".

## C5. Files and the 24-hour rule
- One private bucket: `studio-media`. Paths: `projects/<project_id>/<kind>/<uuid>.<ext>`, `tools/<tool>/<uuid>.<ext>`, `voices/<voice_id>/<file>`.
- Every stored file has a row in `studio.media_files` with an `expires_at`. An hourly cleanup deletes expired files and marks the row. Retention classes:
  - `final` (finished videos, Shorts, edited videos, upload zips): always 24 hours after they are made. Never extendable.
  - `working` (voiceovers, takes, photos, recordings, music tracks, scene thumbnails, contact sheets, thumbnails for YouTube): 24 hours by default; the owner can change "Keep working files for" in Settings to 24 hours / 3 days / 7 days (Assumed A0.4 — the default obeys rule 6 exactly; only the owner can lengthen it).
  - `keep` (the owner's 30-second voice sample and 8-second voice previews): not auto-deleted, because the feature cannot work without them (Assumed A0.5). The owner can delete them by hand.
- Every screen that shows a file shows "Deleted in 5 h 20 min" beside it, in amber under 3 hours. When a file is gone the screen says what to do ("This voiceover was deleted after 24 hours. Upload it again to continue.").
- Browser uploads go straight to Supabase Storage with a signed upload URL from the server (resumable `tus` upload for files over 6 MB). Nothing large passes through Vercel. Browser downloads and previews use signed URLs valid for 1 hour.
- The main session must raise the project's upload size limit to at least 2 GB when creating the bucket (Assumed A0.6).

## C6. Worker rule
- No rendering, transcription, image work, voice generation or AI model call runs on Vercel. Anything that can take more than ~5 seconds is a job on the worker (Phase 3). Calls to Claude, ElevenLabs, Google voice, Sarvam and RunPod are all made from the worker. Short metadata calls (Wikimedia search, YouTube Data API search/list, Google token refresh) may run on Vercel.
- The worker never holds the Supabase service-role key. It gets signed download URLs in the job input and asks the app for signed upload URLs.
- API keys travel to the worker only inside a job request, sealed (AES-256-GCM) with a key derived from the shared worker secret, are used in memory, and are never written to logs, results or disk.

## C7. Jobs and failure rule
- Each job type has a fixed name like `voice.generate` (list in each phase). Job state is in `studio.jobs`. The UI polls a job every 4 seconds while the tab is visible and shows a progress bar with a plain sentence ("Making voice — paragraph 3 of 12").
- "If a step fails twice, say what failed and what to try instead — never loop." A job is retried automatically at most once. After the second failure the step shows a red card: one line saying what failed in plain words, one line "Try this instead: …" (text comes from a table per job type, written in each phase), and a "Try again" button. No automatic third try.

## C8. Money
- All paid actions go through one server helper `reserveSpend()` before the job is sent, and `settleSpend()` when the job reports its real usage. Three meters: `paid` (ElevenLabs voice and music, Google Chirp over free tier, Sarvam, RunPod — the ₹1,000 cap), `claude` (the owner's Claude API credit, its own cap), `modal` (free-credit usage, information only).
- Every button that costs money shows a cost tag before it runs ("About ₹12"), and a confirm dialog if the cost is ₹50 or more (Assumed A0.7).
- Format helpers in `web/src/lib/format.ts`: `formatINR` (Indian grouping, ₹1,25,000; paise shown only under ₹100), `formatDate` (DD/MM/YYYY), `formatTime` (12-hour IST, "12:00 AM IST"), `formatDuration` ("9:21"), `formatAgo` ("2h ago"). All dates and times in the UI use Asia/Kolkata. The budget month is the IST calendar month.

## C9. Look and feel
- Dark theme is the default; a sun/moon switch in the sidebar changes to light; the choice is remembered per browser.
- Tokens (Tailwind): dark background `zinc-950`, cards `zinc-900`, borders `zinc-800`, text `zinc-100`/`zinc-400`; light background `zinc-50`, cards `white`, borders `zinc-200`, text `zinc-900`/`zinc-500`. Primary buttons `indigo-600` (hover `indigo-500`); accent red `#D03F2D` for the one loud thing on a screen (stop points; destructive actions use a red outline + confirm); success `green-600`; warning `amber-500`.
- Fonts: Inter for text; Barlow Condensed 700 for page headings and card titles (Assumed A0.8). Cards `rounded-xl`, 16 px padding. Lucide icons.
- App name "Khasim's Dhamaka Studio" appears on the login page, the sidebar and the browser tab. Own simple wordmark (text + a small red spark icon drawn as an SVG by the builder). Never copy Viducer or Decible names, logos, colours, artwork or wording.
- Desktop-first, but every screen must work at 380 px: sidebar becomes a slide-in drawer behind a menu button; side panels drop below the main area; tables become stacked cards; tap targets at least 44 px; no sideways scrolling (the timeline strip is the only thing allowed to scroll sideways, inside its own box).
- Every screen has: a one-line "what is this" under the heading, one primary button, an empty state that says what to do next, a loading skeleton, and an error card with a plain reason and a fix.
- UI text never shows code, file paths, job names, JSON or tool talk. Plans shown for approval are at most 10 short lines.
- A feature whose key/account is missing shows a grey card: "Not connected yet — add your key in Settings" (editors see "Not connected yet — ask the owner to add the key in Settings"). It never crashes.

## C10. Content rules (enforced in code; the content check is built in Phase 7)
- There is NO rule against people, faces or animals (CLAUDE.md rule 1 was removed by the owner on 09/12/2026). No prompt guard, negative prompt, blocker or warning for people, faces or animals anywhere. Stick figures are one optional doodle character style. Ignore any no-faces, stick-figures-only or no-music line in docs/reference/skills/* and the producer workflow file.
- Still in force for generated content (scripts, scene plans, AI image/clip/music prompts): no gambling, alcohol, dating, magic/fortune telling, idol stories, immodest images, riba (interest-based) products. The content check blocks these.
- Real photos of real, identifiable people only when the owner uploads them himself. The photo search never goes looking for named real people.
- Rule 2 stays: real photos for physical objects; AI pictures never fake a real product.
- Rule 3 stays: no "AI illustration" labels in frames.
- Background music is optional and OFF by default for every project (Phase 9). Sound effects are always available.
- English (United States) always for English text; never United Kingdom spelling.

## C11. How builders check their work
- Web: `pnpm lint && pnpm typecheck && pnpm test` must pass; Playwright smoke test for each new screen at 380 px and 1280 px (no horizontal scroll, primary button visible, empty state text present).
- Worker: `pytest` must pass using `local_server.py` and tiny fixture files in `worker/tests/fixtures/` (a 20-second spoken WAV made with Kokoro or, if the model cannot be downloaded, a synthetic file with a mocked transcriber).
- Every provider adapter has a `mock` mode used by tests so no real key or money is needed.
- Builders never print, log or commit keys. `.env.example` holds names only.
