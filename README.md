# Khasim's Dhamaka Studio

Private voiceover + video studio (repo: voice-video-studio). See `CLAUDE.md` for the rules and `docs/plans/roadmap.md` for the phases.

```
web/                   Next.js app (Vercel root directory = web)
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
Smoke tests: `pnpm build && pnpm e2e` (set `E2E_CHROME_PATH` to use an installed Chrome; set `E2E_EMAIL` / `E2E_PASSWORD` for a member login on a local Supabase stack to run the sign-in tests). `E2E_FAKE_SUPABASE=1 E2E_PORT=3101 pnpm e2e` runs the signed-in screens (shell, Settings, Home, channels, new video, project page, search) against a tiny in-memory stand-in for Supabase (`web/tests/e2e/fake-supabase.mjs`); `E2E_FAKE_SUPABASE=1 E2E_FAKE_ROLE=editor E2E_PORT=3101 pnpm e2e editor` runs the editor checks.

## What the main session must do

Builders never touch the live project. Before the Phase 1 preview can be used, the main session does these steps once:

1. **Apply the migration** `supabase/migrations/20261209000100_studio_foundation.sql` to Supabase project `hsywbiqbfunvojlclrfh` ("Golden Pharma's Project"). It only creates schema `studio`, its tables and functions, and inserts the private bucket `studio-media` into `storage.buckets`. It is safe to run twice.
   Then apply `supabase/migrations/20261209000200_studio_channels_projects.sql` (Phase 2): channels (five seeded profiles), projects, project steps, approvals and activity, all in schema `studio`. Also safe to run twice.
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

7. **Hand over**: the owner opens `/login` → "First time here? Set up the owner login", types the setup code and chooses a password. If `theofficialcomputerworld@gmail.com` already has a login in this Supabase project, setup does not touch it and the owner signs in with that existing password. After setup, `SETUP_CODE` can be removed.
