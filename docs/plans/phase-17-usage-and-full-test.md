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
- Task 5: `voice.key_test` (a few characters to check a pasted key) is left out of the paid guard — it is a key check the owner presses on purpose, not a production action.
- Task 4: every screen's limit messages now use one shared LimitLine / LimitBanners pair instead of each phase's own wording.
- Task 5: the "cost tag in its UI component" part of the guard review is a static check (each paid button's component imports the shared cost tag), not a rendered component test.
- Task 2: the hourly cleanup writes one audit row (`cleanup.run`) on every run, so System checks can tell when it last ran.
- Task 7: the two Self-test switches are stored as owner settings (`selftest_pretend`, `selftest_auto_approve`), both on by default.
- Task 7: pretend mode is a per-request scope on the server plus a `pretend` flag on each job for the worker. It is refused for any project that is not marked as a test (checked in the database), sends no keys and reserves no money; the worker's mock voices, AI, Claude and music switch on only inside that job.
- Task 7: a test video's STOP 3 uses its own owner-only approval: it writes a draft upload row with no channel slot claimed and makes the hand-off zip; the normal schedule approval, "mark as scheduled" and every YouTube upload road refuse test videos on the server and the worker.
- Task 7: test video titles start with "TEST — "; the canned scene plans cut on the mid-point of the pause before each paragraph; the mock voice uses a 0.6 s paragraph pause so every cut has a real pause to land on.
- Task 7: facts always come from the fixture (2 per script) through the real fact-check job; any extra fact items are marked right with the note "self-test". Manual quality ticks are auto-filled with the same note, as the plan says.
- Task 7: the maps script names Italy and Egypt in each chapter so the maps look's region scenes match spoken words (the spelling check flagged them otherwise).
- Task 7: test photos are builder-made abstract patterns (2600×1700, sharp), not downloaded public-domain photos, so the suite needs no network.
- Task 7: two new worker quality checks back rule 17 — "Picture size and frame rate" (1920×1080 at 30 fps, read with ffprobe) and "Look colours" (drawn scenes keep at least 20% of pixels on the look's background, and in the doodle look no more than 2% saturated pixels are off the red/blue accents). Photo, AI-picture, clip and recording scenes are exempt from the colour check.
- Task 7: System checks never press a paid key test on their own; they list the saved keys and point to Settings → Keys → Test. The budget check asks the real `reserve_spend` for ₹1 more than is left this month and expects "cap reached"; if it were let through, the row is released at once and the check fails.
- Task 8: `pnpm test:e2e` runs the four looks at the quick size (3 paragraphs per chapter, about 1 minute each) but at the full 1920×1080 / 30 fps instead of the plan's 960×540, so the rule 17 size check is really tested. Each film's loudness (−15 to −13 LUFS, peak ≤ −1.4 dBTP) and sync (≤ 50 ms) are measured again with ffmpeg, not only read from the worker's report.
- Task 8: the three safety scripts run inside `pnpm build` (schema and UI words before `next build`, the browser-file key scan after it) rather than as separate pre/post scripts, so Vercel runs them too. Each writes its result to `web/src/lib/selftest/build-checks.json` (not committed), which the Self-test page shows. The key scan also looks for the value of any server variable set while building, and for any Supabase service-role or `sb_secret_` key.
- Task 8: the UI-words check reads JSX text, user-facing attributes and the values of user-facing fields (error, message, line, reason, fix …); it found no problems in the existing app.
- Task 9: the sweep is a committed Playwright test (`tests/e2e/sweep.spec.ts`) over 32 screens (every page, every Settings tab, every project tab and the editor) at 380 px and 1280 px in dark and light, for owner and editor: a page heading, no sideways scroll, no developer words on screen, and on the phone every button, select and text box at least 44 px tall. It found three problems, all fixed: the "Only the owner can open this page" card and the editor's "nothing to edit yet" card had no page heading, and Photos & media printed "[object Object]" instead of "Deleted in 5 h 20 min" on every card (Phase 8 bug; now in words, amber under 3 hours, with a check in the library test).
- Task 9: links are not part of the automatic 44 px check (links inside sentences are allowed to be smaller); the standalone links on the new Phase 17 screens use min-h-11.
- No GitHub remote is used by builders, so the CI workflow was not run on GitHub; the same commands were run here by hand (A17.6).
- Final check, the whole suite three times in a row (after the sweep fix), all green every time: lint 0 problems; typecheck 0 errors; unit 109 files / 1,074 tests passed; build passed with its 3 safety checks; worker pytest 597 passed, 1 skipped (the real Kokoro voice test, which needs the Kokoro model that cannot be downloaded here — the mock test covers the job); Playwright owner 132 passed, 20 skipped (editor-only tests); Playwright editor 76 passed, 76 skipped (owner-only tests); `pnpm test:e2e` 4 of 4 test videos passed. The first attempt failed the new sweep on Photos & media (fixed above), so the three runs were started again from the beginning.
