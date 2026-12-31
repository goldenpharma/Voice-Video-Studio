# Sidfiy Studio

Voiceover + video studio for Sidfiy and his team (repo: voice-video-studio). See `CLAUDE.md` for the rules and `docs/plans/roadmap.md` for the phases.

```
web/                   Next.js app (Vercel root directory = web)
worker/                Python worker (Modal); see worker/README.md
shared/                files both sides read (protocol test vectors)
supabase/migrations/   SQL files — applied by the main session only
docs/plans/            roadmap, conventions and phase plans
```

## Local work

```bash
cd web
pnpm install
cp .env.example .env.local   # fill in values; never commit them
pnpm dev
```

Checks: `pnpm lint && pnpm typecheck && pnpm test` and `pnpm build` (the build first checks that only schema `studio` and bucket `studio-media` are used and that no internal words reach the screen, and ends by scanning the browser files for keys — `scripts/check-*.mjs`).
Four test videos (Phase 17): `pnpm test:e2e` makes one TEST video in each look (doodle, cards, maps, painted) from script to hand-off pack, against the local worker and an in-memory database, with mock voices and providers, and runs the real quality checks (needs the worker's `.venv` and `ffmpeg`; about 10 minutes). CI (`.github/workflows/ci.yml`) runs all of these on every push.
Worker: `cd worker && python3.11 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/python -m pytest`. With the worker's `.venv` in place, `pnpm test` also runs a ping end to end against `worker/local_server.py`.
Smoke tests: `pnpm build && pnpm e2e` (set `E2E_CHROME_PATH` to use an installed Chrome; set `E2E_EMAIL` / `E2E_PASSWORD` for a member login on a local Supabase stack to run the sign-in tests). `E2E_FAKE_SUPABASE=1 E2E_PORT=3101 pnpm e2e` runs the signed-in screens (shell, Settings, Home, channels, new video, project page, search) against a tiny in-memory stand-in for Supabase (`web/tests/e2e/fake-supabase.mjs`); `E2E_FAKE_SUPABASE=1 E2E_FAKE_ROLE=editor E2E_PORT=3101 pnpm e2e editor` runs the editor checks.

## Going live

A checklist for the main session (steps 1–8) and the owner (steps 9–11). Builders never touch the live project, deploy,
or call paid services. Every step is done once.

**1. Apply the 18 migrations, in this order**, to Supabase project `hsywbiqbfunvojlclrfh` ("Golden Pharma's Project").
Each one only touches schema `studio` (plus the single `studio-media` row in `storage.buckets` and a read link to
`auth.users`), and each is safe to run twice.

   | Phase | File | Adds |
   |---|---|---|
   | 1 | `supabase/migrations/20261209000100_studio_foundation.sql` | schema `studio`, members, settings, sealed keys, files, cost ledger, audit log, and the private bucket `studio-media` |
   | 2 | `supabase/migrations/20261209000200_studio_channels_projects.sql` | the five channel profiles, projects, the 13 steps, approvals and activity |
   | 3 | `supabase/migrations/20261209000300_studio_jobs.sql` | jobs and the Modal price rows |
   | 4 | `supabase/migrations/20261209000400_studio_voice.sql` | voices (18 seeded), favourites, pronunciations, takes and chunks, voice prices |
   | 5 | `supabase/migrations/20261209000500_studio_alignment.sql` | voiceovers, transcripts, sentence timings, chapters, clean transcript, caption styles |
   | 6 | `supabase/migrations/20261209000600_studio_research.sql` | research, competitor videos, fact items, titles, Claude model/price and YouTube quota settings |
   | 7 | `supabase/migrations/20261209000700_studio_scenes.sql` | scene plans, scenes, content-check events, character style |
   | 8 | `supabase/migrations/20261209000800_studio_assets.sql` | photos and media records, scene assets, the credits view |
   | 9 | `supabase/migrations/20261209000900_studio_renders.sql` | renders, quality-check ticks, music tracks, sound settings |
   | 10 | `supabase/migrations/20261209001000_studio_recordings.sql` | comparison sides, recording sections and close-ups |
   | 11 | `supabase/migrations/20261209001100_studio_ai_media.sql` | the 11 house styles, AI pictures and clips, RunPod prices |
   | 12 | `supabase/migrations/20261209001200_studio_editor.sql` | editor history, scene notes, caption fixes, peaks |
   | 13 | `supabase/migrations/20261209001300_studio_text_edit.sql` | Edit by text recordings, undo history, re-voiced lines, exports |
   | 14 | `supabase/migrations/20261209001400_studio_shorts.sql` | Shorts sources and Shorts |
   | 15 | `supabase/migrations/20261209001500_studio_upload_pack.sql` | thumbnails A/B/C and the upload pack |
   | 16 | `supabase/migrations/20261209001600_studio_uploads.sql` | uploads, YouTube connections (no tokens), after-live checks, channel notes, the audit switch, the 6-hour slot claim |
   | 17 | `supabase/migrations/20261209001700_studio_usage.sql` | the data-out log (`transfer_log`), self-test runs, usage settings and ledger indexes |
   | tidy-up | `supabase/migrations/20261209001800_studio_tidyup.sql` | one Modal-overflow charge per IST day (unique index) |

**2. Expose the schema.** Supabase → Project Settings → Data API → Exposed schemas: add `studio` (keep the existing
ones). Only the service role has grants on it; RLS is on with no policies.

**3. Raise the upload limit.** Supabase → Storage → Settings → global file size limit to at least 2 GB (the
`studio-media` bucket has no smaller limit of its own).

**4. Check Auth.** Email + password sign-in on. "Allow new users to sign up" can stay as it is for the other app — the
studio only lets in emails listed in `studio.members`. Add `<APP_BASE_URL>/auth/callback` to Auth → URL Configuration →
Redirect URLs so the emailed sign-in link works.

**5. Create the Vercel project** in team "Golden Pharma's Team" from this repo: Root Directory `web`, framework Next.js,
install command `pnpm install`. `web/vercel.json` adds the hourly cleanup (`/api/cron/purge`). No paid add-ons.

**6. Vercel environment variables** (Production and Preview; names only here — values never go in the repo; the list is
also in `web/.env.example`):

   | Name | What it is |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | the project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the project anon/publishable key |
   | `SUPABASE_SERVICE_ROLE_KEY` | the service-role key — Vercel server only, never the worker |
   | `STUDIO_KEYS_ENCRYPTION_KEY` | 32 random bytes, base64 (`openssl rand -base64 32`); keep a safe copy — if lost, saved keys must be entered again |
   | `SETUP_CODE` | a long random one-time code for the owner's first login (step 9) |
   | `CRON_SECRET` | a long random secret (Vercel Cron sends it as a Bearer token) |
   | `APP_BASE_URL` | the deployed address, e.g. `https://dhamaka-studio.vercel.app` |
   | `WORKER_MODE` | `modal` (`local` is for development only) |
   | `LOCAL_WORKER_URL`, `LOCAL_WORKER_SECRET` | development only — leave unset on Vercel |

**7. Deploy the Modal worker** (needs the owner's free Modal account). Follow "Deploy to Modal" in `worker/README.md`:
make the shared secret (`openssl rand -hex 32`), create the Modal secret `dhamaka-worker` (`WORKER_SHARED_SECRET`,
`APP_BASE_URL`), run `modal deploy worker/modal_app.py`, and note the web endpoint address it prints. The worker never
gets the Supabase service-role key. Redeploy it whenever `worker/` changes.

**8. Google OAuth client** (for YouTube; can wait until the owner is ready to upload). Google Cloud → APIs & Services:
switch on YouTube Data API v3, create an OAuth client of type "Web application" with the authorised redirect URI
`<APP_BASE_URL>/api/youtube/callback`, and give the client ID and secret to the owner for step 10. Uploads stay in the
YouTube Studio hand-off until the owner ticks "YouTube audit approved" in Settings → About — only after Google approves
the audit (rule 15).

**9. First owner setup code.** The owner opens `/login` → "First time here? Set up the owner login", types the
`SETUP_CODE` and chooses a password. If `theofficialcomputerworld@gmail.com` already has a login in this Supabase project,
setup does not touch it and the owner signs in with that existing password. After setup, remove `SETUP_CODE` from Vercel.

**10. Keys to add in Settings → Keys** (owner only; stored sealed on the server, never shown back in full, never sent to
the browser). Press **Test** on each:

   | Card | Fields | Needed for |
   |---|---|---|
   | Worker (Modal) | Worker address, Shared secret (from step 7) | all heavy work — voices, timings, video building |
   | Claude API | API key | research, scripts, fact check, scene plans (own credit meter) |
   | Google Cloud | API key | YouTube search and Chirp 3 HD voices (1M characters a month free) |
   | Google sign-in (YouTube) | Client ID, Client secret (from step 8) | Connect YouTube on each channel |
   | ElevenLabs | API key | paid voices and AI music (optional) |
   | Sarvam | API key | Tamil voices, paid per use (optional) |
   | RunPod | API key | AI pictures and clips, paid per use (optional) |

   Anything not added simply shows "Not connected yet — add your key in Settings". Check the budget cap (₹1,000) and
   the ₹-per-$ rate in Settings → Budget, and add team members in Settings → Team.

**11. Run the Self-test in real mode.** Settings → About → Self-test: turn off "Use pretend services", press **Run
checks** (all lines should be green), then **Run test** on the doodle card (free voices + about ₹12 of Claude) and, when
ready, the other three looks (the painted look is about ₹6 paid). Each makes a TEST video that is never scheduled or
uploaded and ends with a downloadable hand-off pack. `docs/owner-guide.md` explains the rest in plain words.

## Use the studio from Claude

The website is also a connector for Claude (a remote MCP server at `/api/mcp`). In Claude: Settings → Connectors → Add custom connector, paste the address shown in the studio under Settings → About, press Connect, sign in to the studio and press Allow. Each person connects with their own studio login and Claude acts as that member.

Claude can: show the overview (spending against each limit, worker state, running videos), list channels, voices, videos and voiceovers, make a voiceover (a paid voice shows its cost first), give links to finished voiceovers and videos, and, for the owner only, start, pause, resume or stop a video from one idea inside the per-video limit. Claude cannot schedule, upload or publish, approve the owner's STOP points, delete anything, or see or change keys, limits or team members.

Sign-in is OAuth 2.1 with PKCE and keeps nothing in the database: tokens are signed with a key derived from `STUDIO_KEYS_ENCRYPTION_KEY`, last one hour (30 days with refresh), and only Claude's own return addresses are accepted. Removing a member from the team disconnects their Claude at once; changing `STUDIO_KEYS_ENCRYPTION_KEY` disconnects everyone. Code: `web/src/lib/mcp/`. Tests: `pnpm vitest run tests/mcp-oauth.test.ts tests/mcp-protocol.test.ts`, and `E2E_FAKE_SUPABASE=1 E2E_PORT=3101 pnpm e2e connect-claude` for the whole flow in a browser.
