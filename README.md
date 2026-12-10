# Khasim's Dhamaka Studio

Private voiceover + video studio (repo: voice-video-studio). See `CLAUDE.md` for the rules and `docs/plans/roadmap.md` for the phases.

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

Checks: `pnpm lint && pnpm typecheck && pnpm test` and `pnpm build`.
Worker: `cd worker && python3.11 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/python -m pytest`. With the worker's `.venv` in place, `pnpm test` also runs a ping end to end against `worker/local_server.py`.
Smoke tests: `pnpm build && pnpm e2e` (set `E2E_CHROME_PATH` to use an installed Chrome; set `E2E_EMAIL` / `E2E_PASSWORD` for a member login on a local Supabase stack to run the sign-in tests). `E2E_FAKE_SUPABASE=1 E2E_PORT=3101 pnpm e2e` runs the signed-in screens (shell, Settings, Home, channels, new video, project page, search) against a tiny in-memory stand-in for Supabase (`web/tests/e2e/fake-supabase.mjs`); `E2E_FAKE_SUPABASE=1 E2E_FAKE_ROLE=editor E2E_PORT=3101 pnpm e2e editor` runs the editor checks.

## What the main session must do

Builders never touch the live project. Before the Phase 1 preview can be used, the main session does these steps once:

1. **Apply the migration** `supabase/migrations/20261209000100_studio_foundation.sql` to Supabase project `hsywbiqbfunvojlclrfh` ("Golden Pharma's Project"). It only creates schema `studio`, its tables and functions, and inserts the private bucket `studio-media` into `storage.buckets`. It is safe to run twice.
   Then apply `supabase/migrations/20261209000200_studio_channels_projects.sql` (Phase 2): channels (five seeded profiles), projects, project steps, approvals and activity, all in schema `studio`. Also safe to run twice.
   Then apply `supabase/migrations/20261209000300_studio_jobs.sql` (Phase 3): the `studio.jobs` table and three Modal price rows. Also safe to run twice.
   Then apply `supabase/migrations/20261209000400_studio_voice.sql` (Phase 4): voices (18 seeded), favourites, pronunciations, voice takes and chunks, three voice price rows, and the channel default-voice link. Also safe to run twice.
   Then apply `supabase/migrations/20261209000500_studio_alignment.sql` (Phase 5): voiceovers, transcripts, sentence timings (alignments), chapters, the clean transcript (subtitle_texts) and the four caption styles, plus four caption columns on projects. Also safe to run twice. The Voice, Script and Build tabs need it before they open.
   Then apply `supabase/migrations/20261209000600_studio_research.sql` (Phase 6): research sessions and runs, competitor videos, fact items and the three titles per video, the owner's competitor rules on each channel (`channels.competitor_rules`), and the Claude model/price and YouTube quota settings. Also safe to run twice. Research and the Script tab's Fact check need it before they open.
   Then apply `supabase/migrations/20261209000700_studio_scenes.sql` (Phase 7): scene plans (one row per planning run), scenes (timing + kind + spec for every scene), content-check events (only the matched words are kept), and `projects.character_style`. Also safe to run twice. The Scenes tab needs it before it opens.
   Then apply `supabase/migrations/20261209000800_studio_assets.sql` (Phase 8): photos and media records (`studio.assets`, kept after the files go), which photo sits on which scene (`studio.scene_assets`) and the `studio.project_credits` view. Also safe to run twice. The Photos tab and Photos & media need it before they open.
   Then apply `supabase/migrations/20261209000900_studio_renders.sql` (Phase 9): renders (sample and full video, auto checks, contact sheets), the Check tab's manual ticks (`studio.qc_ticks`), music tracks, the project sound settings and the ElevenLabs Music price row. Also safe to run twice. The Build tab's video cards and the Check tab need it before they open.
   Then apply `supabase/migrations/20261209001000_studio_recordings.sql` (Phase 10): the sides of a comparison video (`studio.project_sides`, A/B/C with name, colour and recording), the sections marked on each recording (`studio.recording_sections`) and named close-ups (`studio.recording_crops`). Also safe to run twice. The Photos tab of a cards-look video needs it before it opens.
   Then apply `supabase/migrations/20261209001100_studio_ai_media.sql` (Phase 11): the 11 house styles for AI pictures (`studio.style_presets`), one row per AI picture or clip asked for (`studio.ai_generations`), `projects.uses_ai` and `projects.painted_style_slug`, the clip-attempt and RunPod model settings and the RunPod price rows. Also safe to run twice. The AI picture and clip panels and Settings → Styles need it before they open.
   Then apply `supabase/migrations/20261209001200_studio_editor.sql` (Phase 12): the editor's change history (`studio.scene_revisions`, last 200 per video), notes on scenes (`studio.scene_notes`), hand fixes to caption words (`studio.caption_overrides`), `renders.scene_hashes`, `voiceovers.peaks_path`, `music_tracks.peaks_path` and `scene_plans.approved_scenes`. Also safe to run twice. The timeline editor (`/projects/<id>/editor`) needs it before it opens. Then redeploy the worker (new jobs `audio.peaks` and `render.remix`).
   Then apply `supabase/migrations/20261209001300_studio_text_edit.sql` (Phase 13): Edit by text — recordings and built videos with their words (`studio.text_edits`), the undo history (`studio.text_edit_ops`), re-voiced lines (`studio.text_edit_revoices`) and exports (`studio.text_edit_exports`). Also safe to run twice. Edit by text needs it before it opens. Then redeploy the worker (new jobs `edit.ingest`, `edit.export`, `edit.revoice`).
   Then apply `supabase/migrations/20261209001400_studio_shorts.sql` (Phase 14): Shorts sources (`studio.short_sources`, a finished video with its timed sentences, pauses and caption words), the moments and made Shorts (`studio.shorts`, 15–60 s each), and `words` / `pauses` on `studio.text_edit_exports`. Also safe to run twice. Shorts (`/shorts`) needs it before it opens. Then redeploy the worker (new jobs `shorts.find`, `shorts.render`, `shorts.zip`, `llm.shorts_pick`, and the `shorts.still` variant of `render.scene_stills`).
   Then apply `supabase/migrations/20261209001500_studio_upload_pack.sql` (Phase 15): thumbnails A/B/C (`studio.thumbnails`, size, picture hash and 246-px preview; the files themselves are deleted after 24 hours) and the upload pack (`studio.upload_packs`: hook, call to action, sources, credits line, hashtags, tags, pinned comment, the assembled description, the altered-content answer and the manual ticks). Also safe to run twice. The Upload tab needs it before it opens. Then redeploy the worker (new jobs `thumb.check`, `llm.description_bits`, and the `for: "upload_pack"` mode of `llm.titles`).
   Then apply `supabase/migrations/20261209001600_studio_uploads.sql` (Phase 16): `studio.uploads` (one row per video: publish time, hand-off or direct mode, status, the 10-line summary, YouTube link), `studio.youtube_connections` (which YouTube channel each profile is signed in to — no tokens), `studio.after_live_checks`, `studio.channel_notes`, the `audit_approved_by` / `audit_approved_at` settings, a wider `secrets` name check for the sealed `yt_refresh_<channel>` sign-in tokens, and the function `studio.claim_publish_slot` that keeps two videos on one channel at least 6 hours apart even when two people approve at once. Safe to run twice. Then redeploy the worker (new jobs `upload.pack_zip` and `youtube.upload`).
2. **Expose the schema**: in Supabase → Project Settings → Data API → Exposed schemas, add `studio` (keep the existing ones). Only the service role has grants on it; RLS is on with no policies.
3. **Raise the upload limit**: Storage → Settings → global file size limit to at least 2 GB (the `studio-media` bucket has no smaller limit of its own).
4. **Check Auth**: email + password sign-in enabled; "Allow new users to sign up" can stay as it is for the other app — the studio only lets in emails listed in `studio.members`. Add `<APP_BASE_URL>/auth/callback` to Auth → URL Configuration → Redirect URLs so the emailed sign-in link works.
5. **Create the Vercel project** in team "Golden Pharma's Team" from this repo with **Root Directory `web`**, framework Next.js, install command `pnpm install`. `web/vercel.json` adds the hourly cleanup cron (`/api/cron/purge`).
6. **Set server environment values** in Vercel (Production and Preview). Names are in `web/.env.example`:

   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | the project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the project anon/publishable key |
   | `SUPABASE_SERVICE_ROLE_KEY` | the service-role key — Vercel server only, never the worker |
   | `STUDIO_KEYS_ENCRYPTION_KEY` | 32 random bytes, base64 (`openssl rand -base64 32`). Keep a safe copy: if it is lost, saved keys must be entered again |
   | `SETUP_CODE` | a long random one-time code; give it to the owner for `/setup` |
   | `CRON_SECRET` | a long random secret (Vercel Cron sends it as a Bearer token) |
   | `APP_BASE_URL` | the deployed address, e.g. `https://dhamaka-studio.vercel.app` |
   | `WORKER_MODE` | `modal` (or `local` for development) |
   | `LOCAL_WORKER_URL` | only for `local` mode |

7. **Deploy the worker** (Phase 3, once the owner has a free Modal account): follow "Deploy to Modal" in `worker/README.md` — create the Modal secret `dhamaka-worker` (`WORKER_SHARED_SECRET`, `APP_BASE_URL`), run `modal deploy worker/modal_app.py`, then the owner pastes the worker address and the same secret in Settings → Keys → Worker and presses **Test**. The worker never gets the Supabase service-role key.
8. **Google sign-in for YouTube** (Phase 16, when the owner is ready): in Google Cloud, create an OAuth client of type "Web application" with the YouTube Data API v3 switched on and the authorised redirect URI `<APP_BASE_URL>/api/youtube/callback`. The owner pastes the client ID and secret in Settings → Keys → "Google sign-in (YouTube)", then presses **Connect YouTube** on each channel's page. Uploads stay in the YouTube Studio hand-off until the owner ticks "YouTube audit approved" in Settings → About (only after Google approves the audit).
9. **Hand over**: the owner opens `/login` → "First time here? Set up the owner login", types the setup code and chooses a password. If `theofficialcomputerworld@gmail.com` already has a login in this Supabase project, setup does not touch it and the owner signs in with that existing password. After setup, `SETUP_CODE` can be removed.
