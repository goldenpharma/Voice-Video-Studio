# Phase 17 — Usage page, spending guard review and the full end-to-end test

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** A page that shows where the money and free credits are going, and a final test that makes one small test video in each of the four looks from script to upload pack.
**What you'll see:** Bars for this month: paid services against ₹1,000, your Claude credit, Modal's free credit, YouTube's daily limit and Supabase storage/data use. A list of every paid action with its ₹ amount. A "Self-test" page with a **Run test** button per look and a green or red result for each step.
**Who uses it:** You see everything; editors see the bars but not the price settings.
**Why it helps:** You can trust that the studio stays inside ₹1,000 a month, and you know every part works before using it for a real video.
**Needs from you:** For the real (not mock) test: the worker connected, plus any keys you want tested.

## Goal
The owner can see and control all usage in one place, the budget guard is proven across every paid action, and four test videos (doodle, comparison cards, dark maps, AI-painted) run through all 13 steps up to the hand-off pack.

## Who uses it
Owner (desktop and phone for the bars). Editors: read-only Usage page without prices or the ledger export; no Self-test.

## Business rules involved
- Rule 4: "Monthly running budget cap: ₹1,000 (owner can change in settings). The app must stop any paid action (AI clips, paid voices, Sarvam) that would cross the cap, and warn at 80%."
- Rule 5: "AI video clips are capped per video (default 1 per video, owner-adjustable) and per month by the budget."
- Rule 6 (24-hour deletion) and rule 7 (only the `studio` schema and `studio-media` bucket) — both re-verified here.
- Rule 8 (keys never shown, sent to the browser, or logged) — re-verified here.
- Rule 15 (no API upload before the audit) — test videos are never uploaded.
- Rule 16, rule 17, rule 18, rule 12 — checked on each test video.
- Cost rules: "Paid only on explicit switch … each logged in `studio.cost_ledger` and checked against the monthly cap before running." and "No new Supabase project … No Cloudflare. No paid Vercel add-ons."
- Build decisions: Claude key "tracked on its own meter, separate from the ₹1,000 cap for other paid services."
- Approved plan facts: Supabase "egress quota 250 GB/month; spend cap ON (overages are restricted, not billed — keep egress well under)"; Vercel "keep the studio's Vercel usage minimal".
- Approved plan phase 8: "Budget guard + full test: a monthly spend meter with a ₹1,000 cap that stops AI clips before the cap. One test video per channel from script to scheduled upload."

## Screens

### 1. Usage — `/usage` (sidebar → Manage)
- **Month picker** (current IST month by default, e.g. "December 2026").
- **Five meter cards (desktop row; phone stacked):**
  1. **Paid services** — big number "₹312 of ₹1,000", bar (amber from 80%, red at 100% with "Paid actions stopped"), small split: AI clips ₹232 · AI pictures ₹48 · Sarvam ₹32 · Google voice ₹0 · ElevenLabs ₹0 · Music ₹0; line "At this pace: about ₹720 by month end".
  2. **Claude credit** — "$3.20 (₹304) of $100", bar with the same 80%/100% behaviour for Claude buttons only; split: research, fact check, scene plans, suggestions.
  3. **Modal free credit** — "$6.10 of $30 used (estimate)", split CPU / GPU minutes; note "Free credit — not counted in the ₹1,000 unless it runs out." If the estimate passes $30, the extra is added to Paid services and the card turns amber.
  4. **Google free voice characters** — "1,20,000 of 10,00,000 free characters used"; and **YouTube daily limit** — "about 1,700 of 10,000 units used today".
  5. **Supabase files** — "Stored now: 1.2 GB (deleted within 24 hours)" and "Data sent out this month: about 14 GB of 250 GB (estimate)"; amber at 50 GB, red at 150 GB with the tip "Download finished videos once, and avoid replaying full videos many times."
- **Activity list ("Every paid action")** — owner only: date (DD/MM/YYYY), time, who, what in plain words ("AI clip for 'Dead Phone Carriers', scene 47"), service, units ("5 s", "8,412 characters"), amount in ₹ (and $ in small text), status (Reserved / Final / Released). Filters: meter, service, project, person. **Download CSV**.
- **Per-video cost** — table of this month's projects with total paid ₹, Claude ₹, and Modal minutes; average per video at the bottom ("Average ₹34 per video").
- **Prices** (owner only, collapsible): the price table as editable rows (service, unit, $ or ₹ price, free units per month) with **Save** and "Last changed by … on …"; ₹ per $ shown with a link to Settings.
- **States:** no spending → "Nothing spent this month."; loading skeletons; error retry card.
- **Who:** meters visible to all; activity list, CSV and prices owner only.

### 2. Limit messages across the app (review and unify)
- One shared banner component under the top bar: amber at 80% ("You have used 80% of this month's ₹1,000 for paid services.") and red at 100% ("This month's ₹1,000 limit is reached. Paid voices, AI pictures, AI clips and AI music are stopped. Free tools still work. The owner can raise the limit in Settings."). Same pair for the Claude credit, shown only on screens with Claude buttons. Dismissible per day; the red one is not dismissible.

### 3. Self-test — `/settings/self-test` (owner only)
- **Top:** two switches: "Use pretend services (free, no keys needed)" (default On) and "Approve the three stops automatically for test videos" (default On; applies only to projects marked as tests).
- **Four cards:** Whiteboard doodle (Handset Graveyard), Comparison cards (Prompt To Frame), Dark maps (The Vanishing Road), AI-painted (uses Handset Graveyard's profile). Each shows: the built-in test script name and length (about 2 min 30 s), estimated cost in real mode ("Free" or "About ₹6 paid + ₹12 Claude"), **Run test**, and a 13-row result list that fills in live with a tick, a cross or a dash (skipped) and one line each ("Voiceover 2:31, no problems", "61 scenes planned", "Sample built in 1 min 40 s", "Loudness −14.1 LUFS", "Chapters: 4, first 0:00"…). On a cross: what failed and what to try, and **Open test video**.
- **Bottom:** "System checks" list with **Run checks**: worker reachable; each connected key answers; storage bucket reachable; cleanup ran in the last 2 hours; no file older than its limit; no table outside the studio area is touched (static check result from the build); keys never appear in the page or network data (build check result); budget stop works (dry run at a pretend cap); audit switch off blocks direct upload.
- **States:** worker missing in real mode → NotConnected; a test already running → button shows "Running…".
- Test videos are labelled "TEST" on their cards, skip the channel minimum length, can never be uploaded by API, and their step 11 ends at "hand-off pack ready" (never marked scheduled). Steps 12–13 are shown as skipped.

## How it works
- **Meters:** all numbers come from `studio.cost_ledger` (paid, claude, modal) grouped by provider/action/project; Google free characters from ledger `units` for `google.chirp3`; YouTube units from the daily counter (Phase 6, reset at midnight Pacific time = 1:30 PM IST / 12:30 PM IST in summer); storage from `studio.media_files` (sum of bytes where not deleted); data-out estimate = sum over the month of bytes for every signed download URL issued (browser and worker) — logged in a new table by the Phase 1 file helper and the worker download-url route.
- **Modal overflow:** if the month's Modal estimate exceeds the free credit (`modal_free_credit_usd`, default 30), the overflow is written as a `paid` ledger row once a day by the hourly cleanup route (no new scheduled job) so the ₹1,000 cap covers it.
- **Month-end pace:** linear projection from the days elapsed.
- **Guard review (tests, not new UI):** a table-driven test lists every paid job type in the codebase (`voice.generate` with paid providers, `voice.redo_chunk`, `music.generate`, `ai.picture`, `ai.clip`, all `llm.*`, `edit.revoice` with paid voices, `llm.shorts_pick`) and asserts each one (a) cannot be started except through `startJob` with a `spend` block, (b) is refused at the cap, (c) settles or releases its reservation on done/failed/cancelled, (d) shows a cost tag in its UI component (component test). A lint rule (custom ESLint rule or a simple script in CI) fails the build if a worker job type marked `paid: true` is started without `spend`.
- **Stale reservations:** reservations older than 2 hours whose job is finished or silent are released by the cleanup route.
- **Self-test runner:** server action creates a project with `is_test = true` from fixtures in `web/src/lib/selftest/fixtures/` (four original short scripts written by the builder on neutral subjects — e.g. how a pendulum clock keeps time, the story of a discontinued pager network, an old trade route between two port cities, how a lighthouse lens works — each with 4 chapter headings; for the comparison look, two bundled 20-second abstract screen recordings made by the builder with ffmpeg test patterns and text). Flow: Kokoro voice (or mock) → intake → timings → transcript → fact list (2 facts; Claude or mock) → scene plan (Claude, or the canned plan fixture in pretend mode) → photos (auto-pick from Wikimedia in real mode; bundled public-domain test images in pretend mode) → STOP 1 (auto-approved as the owner if the switch is on) → sample → STOP 2 → full → quality check (automatic checks must be green; manual ticks auto-filled with the note "self-test") → three plain placeholder thumbnails (grey 1280×720 cards saying "TEST A/B/C", made once by the builder and bundled) → titles/description/tags from fixtures → STOP 3 → hand-off zip. Each step's result line is written to `selftest_runs`.
- **Automated suite for builders (no keys):** `pnpm test:e2e` runs the same four flows with `WORKER_MODE=local` and all providers in mock mode, at reduced size (960×540, first 30 s) to keep it quick; asserts every step reaches done, the final MP4 exists with video/audio within 50 ms and loudness in range, description passes rule 12, and the zip contains all files. A GitHub Actions workflow `.github/workflows/ci.yml` runs lint, typecheck, unit tests, worker pytest and this suite.
- **Safety scripts in CI:** `scripts/check-schema-scope.mjs` (fails if any migration or query string names a schema other than those allowed in conventions C3 or a bucket other than `studio-media`); `scripts/check-no-secrets-in-bundle.mjs` (builds the web app and searches the client bundle for secret env names and the service-role key pattern); `scripts/check-ui-words.mjs` (fails on banned UI words: job type names, "JSON", "null", "undefined", "stack trace" in user-facing strings).
- **Owner guide:** `docs/owner-guide.md` — two pages in plain English: connecting each service, making a video in 13 steps, what the limits mean, what to do when something fails.
- **Whole-app sweep:** every screen re-checked against docs/skill-refs/ui-checklist.md at 380 px and 1280 px in dark and light; results recorded in "Decided during build".

## Data
Migration: `supabase/migrations/20261209001700_studio_usage.sql` (not applied by builders).
- `studio.transfer_log`: `id`, `media_file_id uuid null`, `bytes bigint`, `who text check in ('browser','worker')`, `member_id uuid null`, `job_id uuid null`, `created_at` (rows older than 62 days are deleted by the cleanup route).
- `studio.selftest_runs`: `id`, `look text`, `mode text check in ('pretend','real')`, `project_id uuid`, `steps jsonb` (13 entries: state + line), `status text check in ('running','passed','failed')`, `cost_inr numeric`, `claude_cost_usd numeric`, `started_by`, `started_at`, `finished_at`.
- `studio.settings` seeds: `modal_free_credit_usd`=30, `egress_warn_gb`=50, `egress_stop_warn_gb`=150, `supabase_egress_quota_gb`=250.
- Index on `studio.cost_ledger (meter, created_at)` and `(project_id)`.

## Tasks (build order)
1. Migration; transfer logging added to the file helper and worker download route. — Check: unit test logs bytes once per URL issued.
2. Usage queries (meters, splits, per-video, pace) with tests on a seeded ledger; Modal overflow and stale-reservation release in the cleanup route.
3. Web: Usage page (meters, activity list, CSV, per-video, prices editor owner-only). — Check: editor cannot fetch the ledger or prices (server tests).
4. Shared limit banners; replace per-screen variants from earlier phases.
5. Guard review test table + CI rule for paid jobs. — Check: deliberately starting a paid job without `spend` fails the test.
6. Self-test fixtures (scripts, recordings, images, placeholder thumbnails, canned plans for four looks).
7. Self-test runner + page + system checks.
8. `pnpm test:e2e` four-look suite in mock/local mode; CI workflow; the three safety scripts.
9. Whole-app UI sweep at 380 px / 1280 px, dark / light; fix what fails.
10. `docs/owner-guide.md`; update README "What the main session must do" with the full go-live list (apply 17 migrations in order, expose schema, upload limit, env values, deploy worker, run Self-test in real mode).

## Acceptance checklist
- The Usage page shows this month's paid spending against ₹1,000 and my Claude credit separately.
- I can see every paid action with who did it and how much it cost, and download the list.
- At 80% I see an amber warning; at 100% paid buttons stop and free tools still work.
- I can change a price (for example Sarvam's rate) and it is used from then on.
- The page shows how much file data was sent out this month against 250 GB.
- On the Self-test page I run the doodle test in pretend mode and all rows turn green without spending anything.
- The four test videos (doodle, cards, maps, AI-painted) each end with a downloadable hand-off pack.
- Test videos are never uploaded to YouTube.

## Out of scope
- Reading real bills from Modal, RunPod, Supabase or Vercel (all usage figures other than the ledger are the app's own estimates).
- Email or WhatsApp spend alerts.
- Scheduling a test video on a real channel (the approved plan's "to scheduled upload" is tested up to the hand-off pack; a real scheduled upload is the owner's first live video).
- Performance tuning beyond what the tests need.

## Assumptions
- A17.1 (Assumed) Modal usage beyond the $30 free credit is counted against the ₹1,000 cap; inside the free credit it is shown for information only.
- A17.2 (Assumed) Supabase data-out is estimated from files the app hands out; warnings at 50 GB and 150 GB of the 250 GB monthly allowance.
- A17.3 (Assumed) The full test makes one test video per look (four), not one per channel (five) — Golden Pharma and Computer World share the comparison-cards look and are covered by a Tamil voice check in System checks when the Sarvam key exists.
- A17.4 (Assumed) Test videos are about 2 min 30 s on neutral subjects written by the builder, skip the channel minimum length, auto-approve the three stops when the owner allows it, and stop at the hand-off pack.
- A17.5 (Assumed) Editors can see the usage bars but not the activity list, prices or self-test.
- A17.6 (Assumed) A GitHub Actions workflow runs the checks on every push; if the repo is not on GitHub, the same commands are run by hand by the builder.

## Decided during build
