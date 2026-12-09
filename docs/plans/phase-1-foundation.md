# Phase 1 — Foundation: login, app shell, settings, storage and the 24-hour cleaner

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** The empty studio building — a private website called "Khasim's Dhamaka Studio" that only you and your team can enter.
**What you'll see:** A login page, then a dark home page with a menu on the left and a light/dark switch. A Settings page where you paste your keys (passwords for outside services), set the monthly limit of ₹1,000 and add team members.
**Who uses it:** You (owner) and the editors you add.
**Why it helps:** Everything later (voice, video, upload) needs a safe place to live, a spend limit, and a cleaner that deletes files after 24 hours.
**Needs from you:** Confirm the owner email (theofficialcomputerworld@gmail.com) and choose your password on first login.

## Goal
The owner can sign in, see the app shell in dark or light, add editors, save API keys safely, set the budget cap and ₹/$ rate; files put in storage are deleted automatically after 24 hours.

## Who uses it
- Owner — desktop (Windows, Chrome) mostly; phone for a quick look.
- Editor — desktop. Can sign in and see Home; cannot open Settings.

## Business rules involved
- Rule 4: "Monthly running budget cap: ₹1,000 (owner can change in settings). The app must stop any paid action (AI clips, paid voices, Sarvam) that would cross the cap, and warn at 80%."
- Rule 6: "Finished videos and intermediate media are deleted automatically 24 hours after they are made. Nothing is kept long-term except small records (scripts, settings, transcripts, upload history)."
- Rule 7: "The studio never reads or writes Golden Pharma business data. It lives only in its own `studio` schema and its own private storage bucket `studio-media` inside the existing Supabase project."
- Rule 8: "API keys (ElevenLabs, Google, Sarvam, RunPod, Modal secret) are entered by the owner in the app's Settings screen, stored server-side only, never shown back in full, never sent to the browser, never logged."
- Users and roles: "Login: only emails listed in `studio.members` can use the app."
- Language: "Dates DD/MM/YYYY, times 12-hour IST, money in ₹ with Indian digit grouping (₹1,25,000). Cost shown in ₹ (convert USD at a setting, default ₹95 per $)."
- Build decisions: "Look: dark AND light themes with a switch (dark default)." and "App name: 'Khasim's Dhamaka Studio' … Shown on the login page, sidebar and browser tab."

## Screens

### 1. Login — `/login`
- **Reach it:** opening the site when not signed in.
- **Layout (phone and desktop, one centred card max 400 px):** app wordmark and name; line "Private studio. Sign in with the email the owner added."; Email box; Password box; primary button **Sign in**; text link **Email me a sign-in link instead**; small theme switch in the corner.
- **Buttons:** Sign in → checks the email is an active member first, then signs in and opens Home. "Email me a sign-in link" → sends a link if the email is a member; shows "Check your inbox" either way (never reveals who is a member).
- **States:** wrong password → "Email or password is not right."; not a member → same message; too many tries → "Too many tries. Wait a minute and try again."; link option failing (mail limit) → "Could not send the link. Use your password, or ask the owner to reset it."
- **Who:** everyone.

### 2. First-time owner setup — `/setup`
- **Reach it:** link on the login page "First time here? Set up the owner login" — shown only while the seeded owner member has no linked login.
- **Layout:** card with Owner email (pre-filled, read-only), Setup code box (a one-time code the main session puts in the server settings), New password, Repeat password, button **Create owner login**.
- **Behaviour:** if that email already has a login in this Supabase project, the page does not touch it and says "This email already has a login. Sign in with that password." Otherwise it creates the login and signs in. After success the page is closed for good (returns "Already set up").
- **States:** wrong code → "Setup code is not right."; weak password (under 10 characters) → says so.

### 3. App shell (every signed-in page)
- **Desktop:** slim left sidebar (240 px, can fold to 64 px icons). Top to bottom: wordmark "Khasim's Dhamaka Studio"; **Home**; **New video** (indigo button); **Search** (opens a box that finds projects by title); group label "Create": Voice Studio, Voices, Research, Photos & media, Edit by text, Shorts; group label "Manage": Channels, Usage, Settings (owner only). Bottom: budget meter bar ("₹0 of ₹1,000 this month"), a smaller Claude credit bar, light/dark switch, the signed-in name with a Sign out menu. Menu items for tools not built yet open a page that says "Coming in a later phase" (removed as phases land).
- **Main area:** top bar with page title and breadcrumb; content below.
- **Phone (380 px):** sidebar hidden; top bar has a menu button (opens the sidebar as a drawer), the page title, and the budget amount as a small pill. Content is one column.
- **States:** budget bar turns amber at 80% and red at 100% with the words "Paid actions stopped".

### 4. Home — `/`
- **Layout:** heading "Home"; a plain banner card "Make a video" with one line of help; row "Start creating" with three large cards (Paste a script / Upload a voiceover / Research a topic) — in this phase each opens "Coming in Phase 2"; section "Your projects" with the empty state "No videos yet. Start with one of the cards above."
- **Phone:** the three cards stack; one column.
- **Who:** owner and editor.

### 5. Settings — `/settings` (owner only), tabs: Keys · Budget · Team · Files · About
- **Keys tab:** one card per service: Worker (Modal) address + shared secret; ElevenLabs key; Google Cloud key; Google sign-in client ID + secret (for YouTube, used in Phase 16); Sarvam key; RunPod key; Claude API key. Each card shows status pill "Connected" (green) or "Not connected yet" (grey), the last 4 characters only ("••••••••4f2a"), date saved (DD/MM/YYYY), buttons **Replace** and **Remove**. Replace opens a box to paste the key and **Save**. A **Test** button appears on each card from the phase that adds that service (Phase 3 for Worker; later phases for others).
- **Budget tab:** Monthly cap for paid services (₹, default 1,000); warning level (% default 80); ₹ per $ (default 95); Claude credit limit ($, default 100); AI clips per video (default 1). **Save** button. Under it this month's totals for each meter (₹0 for now).
- **Team tab:** list of members as cards (name, email, role pill, Active/Removed). Button **Add member** → dialog: Name, Email, Role (Editor by default; Owner allowed), Temporary password (only asked if that email has no login yet). Each card: **Change role**, **Remove** (asks "Remove Faizan from the studio? They will not be able to sign in."). The last owner cannot be removed or made an editor.
- **Files tab:** explains the 24-hour rule in two lines; setting "Keep working files for" (24 hours / 3 days / 7 days, default 24 hours) with the note "Finished videos are always deleted after 24 hours."; numbers: files stored now, space used, next cleanup time; button **Run cleanup now**.
- **About tab:** app name, version, link text "Approved plan" (plain summary), audit switch placeholder "YouTube audit approved: No" (made active in Phase 16).
- **Phone:** tabs become a scrollable chip row; cards stack.
- **States:** saving → button shows spinner; save failed → red line under the field with reason; key box never pre-fills.
- **Who:** owner only. Editor sees "Only the owner can open this page."

### 6. Coming-later page and error pages
- A shared page "This tool arrives in a later phase" for menu items not yet built; a friendly 404 ("That page is not here. Go Home."); a general error card with **Try again**.

## Data
Migration: `supabase/migrations/20261209000100_studio_foundation.sql` (builders do NOT apply it to the live project).
- Schema `studio`; grants to `service_role` only; RLS on, no policies (see conventions C3).
- Bucket: insert `studio-media` (private) into `storage.buckets` if missing. No storage policies.
- `studio.members`: `id`, `email text unique` (stored lower-case), `display_name text`, `role text check (role in ('owner','editor'))`, `user_id uuid null` (the Supabase login id, filled at first sign-in), `active boolean default true`, `created_by uuid null`, `created_at`. Seed: `theofficialcomputerworld@gmail.com`, 'Sidfiy', 'owner'.
- `studio.settings`: `key text primary key`, `value jsonb`, `updated_at`, `updated_by uuid`. Seed keys: `budget_cap_inr`=1000, `budget_warn_percent`=80, `usd_inr_rate`=95, `claude_cap_usd`=100, `ai_clips_per_video`=1, `working_files_keep_hours`=24, `audit_approved`=false, `confirm_cost_over_inr`=50.
- `studio.secrets`: `name text primary key` (`worker_url`, `worker_shared_secret`, `elevenlabs_api_key`, `google_api_key`, `google_oauth_client_id`, `google_oauth_client_secret`, `sarvam_api_key`, `runpod_api_key`, `anthropic_api_key`), `ciphertext bytea`, `iv bytea`, `auth_tag bytea`, `last4 text`, `updated_at`, `updated_by uuid`. Encrypted with AES-256-GCM using env `STUDIO_KEYS_ENCRYPTION_KEY`.
- `studio.cost_ledger`: `id`, `meter text check (meter in ('paid','claude','modal'))`, `provider text`, `action text`, `project_id uuid null`, `job_id uuid null`, `units numeric`, `unit_label text`, `amount_usd numeric null`, `amount_inr numeric not null`, `usd_inr_rate numeric`, `status text check (status in ('reserved','final','released'))`, `note text`, `created_by uuid`, `created_at`, `settled_at timestamptz null`.
- `studio.price_table`: `key text primary key` (e.g. `sarvam.tts`), `label text`, `unit_label text`, `price_usd numeric null`, `price_inr numeric null`, `free_units_per_month numeric default 0`, `meter text`, `updated_at`. Rows are seeded by the phases that add each service.
- `studio.media_files`: `id`, `project_id uuid null`, `kind text`, `path text unique`, `bytes bigint`, `content_type text`, `retention text check (retention in ('final','working','keep'))`, `expires_at timestamptz null`, `deleted_at timestamptz null`, `downloads int default 0`, `created_by uuid`, `created_at`.
- `studio.audit_log`: `id`, `member_id uuid`, `action text`, `detail jsonb` (never contains key values), `created_at`.
- SQL function `studio.month_spend(p_meter text) returns numeric` (sum of `reserved` + `final` rows in the current IST month) and `studio.reserve_spend(p_meter, p_provider, p_action, p_amount_inr, p_amount_usd, p_project, p_user) returns uuid` which locks, checks the cap and inserts a `reserved` row or raises `cap_reached`.

Environment names in `web/.env.example`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `STUDIO_KEYS_ENCRYPTION_KEY`, `SETUP_CODE`, `CRON_SECRET`, `APP_BASE_URL`, `WORKER_MODE` (`modal` or `local`), `LOCAL_WORKER_URL`.

## Tasks (build order)
1. Create `web/` Next.js app with TypeScript strict, Tailwind, ESLint, Vitest, Playwright; add `.env.example`. — Check: `pnpm lint && pnpm typecheck && pnpm test` pass; home page renders.
2. Write the migration file. — Check: runs twice without error on a local Supabase stack; no statement names a schema other than those allowed in conventions C3.
3. Supabase clients: browser client (auth only), server client (cookies), service client pinned to schema `studio`; middleware that refreshes the session and sends signed-out users to `/login`. — Check: unit test that the service client refuses a table name with a dot/schema prefix.
4. `requireMember()` / `requireOwner()` helpers; on first sign-in fill `members.user_id`; inactive or unknown emails are signed out at once. — Check: tests for owner, editor, removed member, unknown email.
5. UI primitives (conventions C2) and format helpers (C8) with tests (₹1,25,000; 09/12/2026; 12:00 AM IST; 9:21).
6. Theme: dark default, switch, remembered; no flash on load. — Check: Playwright toggles and reloads.
7. Login and Setup screens. — Check: Playwright sign-in with a local user; setup refuses a wrong code; setup never alters an existing login (unit test on the branch).
8. App shell (sidebar, drawer at 380 px, meters reading `month_spend`), Home with empty state, coming-later page, 404/error pages.
9. Key vault helper: `saveSecret`, `getSecret` (server only), `secretStatus` (returns connected + last4 + date only). — Check: test proves the plain key never appears in any response body or log line; `getSecret` cannot be imported into a client component (use `server-only`).
10. Settings tabs Keys, Budget, Team, Files, About with owner-only guard on page and on every action.
11. Budget helpers `reserveSpend`, `settleSpend`, `releaseSpend`, `budgetStatus` (ok / warn at 80% / stopped). — Check: tests: crossing the cap is refused; 80% returns warn; two reservations at the same time cannot both pass the cap.
12. File helpers: `createUploadUrl`, `createDownloadUrl` (counts a download), `registerFile` (sets `expires_at` by retention class).
13. Cleanup route `/api/cron/purge` (GET, needs `Authorization: Bearer CRON_SECRET`), scheduled hourly in `web/vercel.json`; deletes expired objects in batches of 100 and sets `deleted_at`; also removes storage objects in `studio-media` that have no row and are older than 25 hours. — Check: test with fake clock; never lists or touches another bucket.
14. Audit log writes for: key saved/removed, cap changed, member added/removed, cleanup run.
15. README section "What the main session must do" (apply migration, expose schema, raise upload limit, set env values, create Vercel project with root `web`).

## Acceptance checklist
- I can open the site, set my owner password once, and sign in.
- A stranger's email cannot get in, and gets no hint about who is a member.
- The app opens dark; the switch makes it light; it remembers my choice.
- On my phone the menu opens from a button and nothing scrolls sideways.
- I can paste a key in Settings; afterwards I only see its last 4 characters.
- I can change the monthly cap and the ₹ per $ rate and see them saved.
- I can add an editor; the editor can sign in but cannot open Settings.
- The Files tab tells me when the next cleanup is; "Run cleanup now" works.
- Money shows like ₹1,25,000 and dates like 09/12/2026.

## Out of scope
- Projects, channels, voice, video, upload (later phases).
- Testing each key against its service (added with each service).
- Email notifications of any kind.
- Password reset by email (the owner resets an editor by removing and re-adding, or sets a new temporary password from the Team tab).

## Assumptions
- A1.1 (Assumed) Owner email is theofficialcomputerworld@gmail.com (from CLAUDE.md).
- A1.2 (Assumed) Login is email + password with an optional emailed link; no Google sign-in button.
- A1.3 (Assumed) First owner login is created on a one-time setup page protected by a setup code that the main session places in the server settings.
- A1.4 (Assumed) Keys are stored encrypted inside the `studio` schema (not in Supabase Vault), with the unlock key only in the Vercel server settings.
- A1.5 (Assumed) The hourly cleanup runs as a Vercel scheduled job (cheap: one tiny call per hour).
- A1.6 (Assumed) The owner may add a second owner; the last owner can never be removed.
- A1.7 (Assumed) Claude credit limit default is $100, matching the credit the owner mentioned.
- Plus conventions assumptions A0.1–A0.8.

## Decided during build
- Task 2: no Docker daemon or Supabase CLI in the build machine, so the migration is tested on an in-memory Postgres (PGlite) with stand-in Supabase roles and a stand-in `storage.buckets` table: it runs twice cleanly, seeds the owner and settings, leaves other buckets alone, and RLS is on for every table. A test also scans the file so only `studio`/`storage` schemas are named.
- Task 2: `reserve_spend` uses a per-meter transaction lock (`pg_advisory_xact_lock`) so two reservations cannot both pass the cap. The Claude meter's cap is `claude_cap_usd × usd_inr_rate` in ₹; the `modal` meter has no cap (information only). Added two small helper functions `studio.ist_month_start()` and `studio.meter_cap_inr()`.
- Task 3: when the Supabase settings are missing on the server, the site does not crash: signed-out pages redirect to `/login`, which says "Sign-in is not connected yet". Sign-out runs through a small `/auth/signout` route (server components cannot clear cookies), and the emailed link lands on `/auth/callback`.
- Task 4: if a different login tries to use an email that is already linked to a member, it is refused like an unknown email.
- Task 7: the emailed sign-in link never creates a new login (`shouldCreateUser: false`) — members get a login when the owner adds them. "Check your inbox" is shown for members and strangers alike; the "Could not send the link" line appears only when Supabase reports its mail limit.
- Task 7: setup creates the owner login with the admin API only if the email has no login; if it already exists, Supabase refuses and nothing is changed (the page says "This email already has a login"). The setup page is for the first-made active owner and closes once any owner has a linked login.
- Task 7: the Playwright sign-in test (and the "stranger gets the same message" test) need a local Supabase stack, which this build machine cannot run (no Docker daemon). They are written and skip unless `E2E_EMAIL` / `E2E_PASSWORD` are set; the setup branch logic (wrong code, existing login untouched) is covered by unit tests.
- Task 9: the last 4 characters are only stored and shown for values of 12 characters or more (a shorter value would give too much away); shorter ones show "Connected" with dots only. Each save uses a fresh random 12-byte IV.
- Task 10: Add member always asks for a temporary password (at least 10 characters), because the app cannot cheaply tell in advance whether an email already has a login in the shared Supabase project. It is used only when the email has no login; otherwise the existing login is left untouched and the owner is told they sign in with their own password. A removed member who is added again is switched back on.
- Task 10: "Change role" is one button that flips Owner ↔ Editor ("Make editor" / "Make owner"). Settings tabs are links (`/settings?tab=budget`) so each tab can be opened directly and only that tab's data is read.
- Task 11: the "two at the same time" test runs on the in-memory Postgres, which has one connection, so it proves only that the second of two simultaneous calls is refused; the real guarantee comes from the per-meter transaction lock in `reserve_spend` on the live database. Settling or releasing only works on a row still marked `reserved`, so a cost is never counted twice.
- Task 12: added a small SQL function `studio.count_download(id)` to the Phase 1 migration so download counts go up in one step. Download links are refused once a file has passed its delete time, even before the cleaner runs. Only paths under `projects/`, `tools/` or `voices/` can be signed or recorded.
- Task 13: if a delete batch fails, the cleaner stops for that hour (no retry loop) and tries again on the next hourly run; "Run cleanup now" then says "Some files could not be deleted. The hourly cleanup will try again." The cron route answers 503 "not configured" when `CRON_SECRET` is missing. Cleanup handles at most 50 batches (5,000 files) per run to stay inside one short Vercel call.
- Task 14: besides the five listed events, role changes and the "Keep working files for" change are also logged. The hourly cleaner writes an audit row only when it actually deleted something or failed, so the log is not filled with 720 empty rows a month; "Run cleanup now" is always logged. A failed audit write never undoes the owner's action.
- Checks: because a real local Supabase cannot run here, the signed-in screens (Home, drawer at 380 px, coming-later page, 404, all five Settings tabs) are smoke-tested in Playwright against a tiny stand-in for Supabase (`web/tests/e2e/fake-supabase.mjs`, run with `E2E_FAKE_SUPABASE=1`). Real sign-in still needs testing on the preview once the migration and env values are in place.

## Needs your decision
- The "Out of scope" line says the owner can "set a new temporary password from the Team tab". That would change the password of an existing login, but conventions C4 says the studio never changes the password or details of a login that already exists (the Supabase project is shared with another app). This button was NOT built. To reset an editor today: remove them and add them again — this only creates a login if the email has none, so an editor who forgot their password needs the password reset done in the Supabase dashboard. Decide whether the Team tab may reset passwords for logins that were created by the studio itself.
