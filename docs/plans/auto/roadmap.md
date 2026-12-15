# Roadmap — Auto video ("one prompt in, finished video out")

Status: Approved by the owner in chat, 15/12/2026 ("Plan all phases below, then build every phase straight through. I approve this plan.")
Branch per phase: `claude/project-thread-shvjwu` (restarted from main after each merge). One PR per phase; merge + deploy when CI is green (owner's standing instruction for this work). A live database change is applied only after the owner's yes on a card.

## Simple explanation
**What it is:** A new "Make video from prompt" button. You type one idea ("Every failed LG phone explained"), pick the channel, and the studio does the 13 steps by itself: script, voice, scene plan, photos, 2-minute sample, full video, titles, thumbnails and description.
**What you'll see:** A run page with a progress bar per stage in plain words. You can close the tab; the work carries on on the server and picks up where it was.
**When it stops:** Only when something fails three times (first try + 2 retries), when the video would cost more than ₹500, or at the very end with "Ready to schedule — spent ₹X". It never schedules or publishes; that still needs your yes.
**How you're told:** A bell in the app with the message, a red card on the run page, and (optional) a message to a webhook link you paste in Settings (Telegram / Discord / Slack style).

## Owner rules for this work (15/12/2026)
- G1. Spend cap ₹500 per video (paid + Claude meters together, for that project). Any paid action that would cross it is refused before it runs. Owner can change the number in Settings.
- G2. Never schedule or publish without the owner's yes. The run ends at "Ready to schedule". STOP 3 stays owner-only.
- G3. The 10-day keep rules (PR 14, PR 15) stay exactly as they are.
- G4. Retry each stage twice (3 tries in all), then mark the run failed and notify the owner. Never loop.
- G5. STOP 1 (scene plan) and STOP 2 (2-minute sample) are passed by automatic checkers in an auto run. The approval is recorded as "Passed the automatic check" with the owner who started the run. Manual projects keep the old STOP points.
- G6. Only the owner can start an auto run (it passes owner gates on their behalf). Editors can watch it.
- G7. Rule 13 changed by the owner on 15/12/2026: the app now makes the 3 A/B thumbnails itself in an auto run (real photos from the video + big text, drawn by our own code — free, and never an AI fake of a real product, rule 2). Uploading your own thumbnails still works and replaces them.

## Phases
| # | Phase | Simple one-liner | Status |
|---|---|---|---|
| A1 | Job engine | "Make video from prompt" page, a saved server-side run with stages, retries ×2, notify on failure, ₹500 per-video cap, cron that keeps runs moving. | Built with notes |
| A2 | Script and voice | Claude writes the script from the prompt; the free voice is made, attached to the project and checked (length, silences, clipping, script match). Bad paragraphs re-made automatically. | Built with notes |
| A3 | Scene plan | Claude plans scenes; an automatic validator replaces STOP 1; one re-plan with the problems as a hint; pause only on failure. | Built with notes |
| A4 | Photos | Find + licence-check photos for every scene; Gemini 403 fixed (clear reason, own Gemini key, carry on without Gemini); unfilled scenes switched to drawn scenes; pause only on failure. | Planned |
| A5 | Build | 2-minute sample → automatic checks (replace STOP 2) → full video → automatic quality check; one rebuild on failure. | Planned |
| A6 | Package | 3 titles, 3 thumbnails, description, tags, chapters; then "Ready to schedule — spent ₹X" message. | Planned |

---

## Phase A1 — Job engine
**Database (migration `20261215000400_studio_auto_runs.sql`, re-runnable):**
- `studio.auto_runs`: id, project_id (fk projects), prompt text, options jsonb (channel_id, target_minutes, voice_id, look, music_on), status (`running|paused|failed|ready|cancelled`), stage text, stage_attempt int, stage_job_id uuid null, stage_started_at, stage_detail jsonb, cap_inr numeric default 500, fail_what, fail_try, lease_until timestamptz (one driver at a time), created_by (members.id), created_at, updated_at, finished_at.
- `studio.auto_run_events`: id, run_id, at, stage, kind (`start|done|retry|fail|pause|resume|note`), message (plain words).
- `studio.notifications`: id, member_id null (null = owner(s)), project_id null, run_id null, kind (`run_failed|run_ready|run_paused|cap`), title, body, read_at, created_at.
- Settings: `per_video_cap_inr` default 500, `notify_webhook_url` (owner-only secret-like setting, never shown in full).
- `reserve_spend` RPC: when `project_id` is given, also refuse (`video_cap_reached`) if that project's reserved+final paid+claude spend + this amount > per-video cap (run's cap_inr when a run is active, else setting). Keep the old monthly checks.
- RLS on, no policies; grants to service_role only (conventions C3).

**Server (`web/src/lib/auto/`):**
- `stages-core.ts` (pure): ordered stage list `script → voice → voice_check → scenes → scene_check → photos → sample → sample_check → full → full_check → package → ready`; each stage = `{ start(ctx), poll(ctx) → 'waiting'|'done'|{fail}, label, tryInstead }`. A1 ships the engine with stage stubs that later phases fill (A1's stubs return `fail: "Not built yet"` so nothing silently passes).
- `engine.ts`: `startRun(owner, input)` creates the project (channel, title from prompt) + run; `advanceRun(runId)` is idempotent: takes the lease (`update … where lease_until < now()`), reads the stage's job, starts/polls/advances, retries up to 2 times (stage_attempt 1..3), after the 3rd failure sets status `failed`, writes fail_what/fail_try, notifies. `pauseRun`, `resumeRun` (re-tries the failed stage from attempt 1), `cancelRun`.
- Hooks: after every job reaches done/failed (the generic complete/fail path in jobs.ts / worker complete route), if the job's project has a running auto run → `advanceRun` (wrapped in try/catch; never breaks the job callback; tolerate the table not existing yet).
- Cron `/api/cron/auto` every 2 minutes (vercel.json): advances every `running` run whose lease is free (catches lost callbacks and silent jobs). Light: DB reads + at most one job start per run.
- Notify: insert `notifications` row + POST to `notify_webhook_url` if set (JSON `{text}`), 5 s timeout, errors ignored.

**UI:**
- Sidebar "New video from prompt" (owner only; editors see "Waiting for the owner"). Form: prompt, channel, target length (default from channel profile), voice (channel default, free Kokoro by default), look (channel default). Shows "Most this can cost: ₹500 cap · free voice ₹0 · Claude about ₹X".
- Run page `/auto/[runId]`: stage list with ticks, current stage progress sentence + bar (polls 4 s while visible), events log, red failure card (what failed / try this instead / Try again), Pause / Resume / Stop, spend so far vs cap, link to the project.
- Bell in the header with unread notifications; Home shows active runs.
- Works at 380 px.

**Tests:** engine state machine with fake stages (advance, retry ×2 then fail, notify once, lease prevents double start, resume, cancel); reserve_spend per-video cap (pure budget core); notification webhook never throws; Playwright smoke for the two pages at 380/1280.

**Status: Built with notes (15/12/2026).** Migration written, not applied (needs the owner's yes). Every stage is a stub that fails with "This stage is not built yet", so a run started now stops at "Writing the script" after 3 tries and the owner gets one message — A2–A6 fill the stages in `web/src/lib/auto/stages/index.ts`.

**Decided during build (A1):**
- The alert link is stored as a locked secret (`notify_webhook_url` in `studio.secrets`, Settings → Keys → "Alerts link"), not a plain setting, so it is never shown back in full and never reaches the browser. The secrets name check was widened in the A1 migration. Only https links are accepted.
- The per-video cap is on the Settings → Budget tab ("Spend limit per video"). It applies to every video, not only auto runs (a video without a run uses the setting; a video with a run uses the run's saved `cap_inr`, copied from the setting when the run started — the latest run of that video, whatever its status). Only the paid and Claude meters count; the information-only worker meter never does.
- `reserve_spend` refuses with `video_cap_reached spent=<₹> cap=<₹>`; the app shows "This video would go over its ₹500 limit (spent ₹X). Raise the limit in Settings or stop here." wherever a cap refusal is shown (job start, the job's own retry, Voice Studio, voice library, edit by text). The monthly check runs first and is unchanged.
- Pause leaves the stage's job running; Resume keeps that job and checks it again (no duplicate work). "Try again" after a failure restarts the stage from try 1 with a fresh job. Stop also stops the stage's job.
- A stage that waits longer than its time limit (default 3 hours; a stage can set its own) counts as a failed try and its job is stopped, so a lost job cannot hold a run forever.
- Each failed try keeps the reason in `stage_detail.last_failure`; the next try gets it as `ctx.lastFailure` (the "hint" later stages use).
- Retries inside one advance happen at once (a stage that fails at start uses its 3 tries in one go). Jobs already get their own single automatic retry for network errors; the run's 3 tries sit on top of that.
- The project made for a run uses start mode "script" with an empty script (A2 writes it). Title = the idea's first line, cut at about 90 characters.
- Target length default = the middle of the channel's target range, in whole minutes. Voice default = the channel's default voice when usable, else the first free Kokoro voice in the channel's language.
- Pause / Resume / Stop / Try again are owner-only, like Start (G6). Editors can open the run list and run pages and see "Waiting for the owner" / "Only the owner can pause or stop this run."
- Sidebar: "New video from prompt" sits under the New video button for everyone (editors get the owner-only card). The run list is at /auto; Home shows working / paused / stopped runs and, for the owner, a "New video from prompt" card.
- The bell lives in the top bar on every screen size; it checks for new messages every 30 s while the tab is visible.
- The job-ended hook runs in the two generic places: the worker's "done" callback (after the type's own handler) and `handleFailure` when a job fails for good (after the failed handler). Cancelled jobs do not call it; the 2-minute cron picks those up.
- Playwright smoke test added (`web/tests/e2e/auto.spec.ts`, fake Supabase, 380 px and 1280 px).

## Phase A2 — Script and voice
- Stage `script`: start a Claude job that writes the full script from prompt + channel profile (rules, length at ~179 wpm for target minutes, chapters as headings, US English, content rules). Reuse `llm.script_part` / research script writer (prompt-only brief, no competitor step) or add `llm.auto_script` on the worker with a mock mode. Save as the project script (`onProjectScriptSaved`). Run the content check; a blocked script counts as a failure (retry with the reason as a hint).
- Fact check: run the existing fact list + fact check jobs if they can apply the suggested fix; otherwise mark step 1 skipped with reason "Auto run". (Builder decides from the code; note it.)
- Stage `voice`: generate the voiceover with the chosen voice (default free Kokoro) via the existing voice-generate path (no paste into Voice Studio), then attach the finished take as the project's voiceover (same path as Voice Studio "Use in project"), which starts intake + align.
- Stage `voice_check`: read the intake/align result: length ≥ channel minimum and within ±25% of target, no long silences, no clipping, script match ≥ the existing pass level. Failing paragraphs are re-made with `voice.redo_chunk` (counts as a retry); then accept the voiceover (`acceptVoiceover` path, "listened" recorded as automatic). Steps 2 and 3 marked done.
- Paid voices only if the owner chose one; each goes through reserveSpend (per-video cap).
- Tests: script stage with mocked Claude; voice_check pass/fail rules; redo picks only failing paragraphs; content-check failure retries with hint.

**Status: Built with notes (15/12/2026).** No database change. The worker has a new job (`llm.auto_script`), so the Modal worker must be redeployed before a live run can write its script. A run now goes script → voice → voice check by itself and stops at "Planning the scenes" (not built yet, A3).

**Decided during build (A2):**
- The script is written by a new worker job `llm.auto_script` (one Claude call for the whole script), not by `llm.script_part`: that job needs a research session and a YouTube search (its search-first rule) and writes in two parts. It has a mock mode, its Claude cost is reserved first (Claude meter, so the ₹500 per-video cap applies), and the New video from prompt form now shows "Script by Claude — About ₹X from your Claude credit" before Start.
- Script rules checked before saving: at least 3 "# " chapter headings (rule 12 needs 3 chapters), spoken words between 75% and 135% of the target (channel words a minute × target minutes; Claude is asked for ±15%), and the content check (`guardContent`, the same check every saved text goes through). A refused script is a failed try; the reason is sent to Claude as the hint on the next try ("The script was 900 words; it needs about 1,611", "refused by the content check … Leave that out").
- The script is saved through `saveProjectScript` (new `web/src/lib/script-save.ts`), now also used by Project → Script → Save, so a pasted and an automatic script take exactly the same path.
- Fact check: not run in an automatic video. The existing fact check cannot finish without a person: an "unclear" fact, or a "wrong" fact, needs "Apply to script", "Keeping as is" with a reason, or "Mark as right" with a note before step 1 can be ticked, and it adds up to 3 web searches per fact on the Claude meter. So the facts Claude listed are saved (unchecked) for the owner, and step 1 is skipped with the reason "Automatic video: fact check not run".
- The voice uses the run's voice; when none was picked, the channel's default voice if it is free, else the first free Kokoro voice in the channel's language (never a paid voice by default). A paid voice the owner picked runs with its cost confirmed (he saw it on the form) and its money reserved first, as in Voice Studio.
- What the voice says is the script without its headings (same heading rule as the aligner), one chunk per paragraph, so a timing problem can be traced back to the paragraph to make again.
- The finished take is attached even when a paragraph is marked "Check this" (Voice Studio's "Use this voiceover" needs every paragraph Good or accepted by a person; in an automatic run the voice check stage plays that part and remakes those paragraphs). Paragraphs that could not be made at all are made again on the voice stage's next try instead of the whole voice.
- Voice check pass rules: length above the channel minimum (when it has one) and within ±25% of the target; no long silences; no clipping; every paragraph passed Voice Studio's speech check (70% of the words, its existing pass level); the voice matched the script (no changed or missing lines of 6+ words, overall match at least the existing low-match level of 40%). A silence, distortion, changed line or failed paragraph names its paragraph from the sentence timings, and the next try remakes only those paragraphs (`voice.redo_chunk`, one after another), attaches the joined take again and checks it again. Length or "no match at all" problems fail with a plain reason; the next try measures the voice again.
- The engine (A1) got one small addition: a stage can report new work while it waits (the next paragraph to remake), which saves its notes and job id.
- A pass is accepted through `acceptVoiceover` with a new `automatic` option: the step 2 summary reads "Voice is 9:12 (target 9:00), no long silences, no distortion, 97% of the script heard. Passed the automatic check", the voiceover card shows "Accepted — passed the automatic check", and it is recorded for the owner who started the run. Step 3 is then ticked ("Clean transcript ready … Passed the automatic check"; items the transcript check flagged are left for the owner to look at, not hidden).
- Retention rules are untouched (G3): the take and voiceover files follow the same keep rules as a Voice Studio take.
- Worker tests were run with `num2words` installed without its `docopt` extra (that wheel does not build here); the full worker suite passed (673). The Playwright smoke test and the four-look flow test were not run here (they need a running app / local worker).

## Phase A3 — Scene plan
- Stage `scenes`: `startScenePlan` with the channel's look/character style.
- Stage `scene_check` (validator replaces STOP 1 in auto runs): every sentence covered in order, no gaps/overlaps, scene lengths in the look's range, no still image > 12 s, cuts on pauses, content check clean, real-product scenes use photo slots (rule 2), no blocking `planIssues`, chapters present. Pass → record approval "Passed the automatic check" (step 4 done, approvals row). Fail → one re-plan with the problems as a hint, then fail per G4.
- Tests: validator on good and bad plans (each rule), approval row written, manual projects still need the owner.

**Status: Built with notes (15/12/2026).** No database change, no worker change (the hint travels in the planner's existing "Notes from the team" field). A run now goes script → voice → voice check → scenes → scene check by itself and stops at "Finding photos" (not built yet, A4).

**Decided during build (A3):**
- Stage `scenes` plans the whole video through the Scenes tab's own `startScenePlan` (Claude money reserved first, so the ₹500 per-video cap applies) with the run's look (the channel's look unless the owner picked another on the form), the video's saved character style (stick figures unless someone picked another — channels have no character style of their own) and music off (the run's `music_on`, off by default). The planning job's result is saved by its usual callback; the stage also saves it if that callback was lost (`applyScenePlanJob`, which does nothing the second time).
- `startScenePlan` got a `hint` option: the problems to fix are added to the notes Claude sees ("Notes from the team"), but never saved as the plan's notes. A `scenes` retry passes the last failure as the hint ("The last try to plan the scenes did not work: …").
- The check is a pure validator (`web/src/lib/auto/scene-check-core.ts`): every sentence in a scene, in order (a sentence cut at a pause inside it may run across two scenes); the scenes cover the voice with no gaps or overlaps; scene lengths in the look's range from the look files (`sceneSeconds`: doodle 1.5–6 s, others 3–12 s, 0.05 s slack); no still over 12 s; every cut on a pause (the existing ±0.05 s tolerance); content check clear; no other red Phase 7 check (`validatePlan`: kinds filled in right, AI clips within the cap); at least 3 chapters (rule 12), each with scenes. Amber items (spelling) never block, as on the Scenes tab.
- Scene length: "too long" only counts when a pause inside the scene could cut it into two parts that both fit the range — a long sentence with no pause cannot be cut, and the planner cannot fix it either. Moving scenes (clips, recordings) have no upper limit (the 12-second rule is for stills, as in Phase 7).
- Rule 2: wider than the Phase 7 check (which reads only the AI prompt): an AI picture or AI clip that names a real product anywhere — prompt, words on screen or description — fails with "use a real photo scene instead". The product list is the existing one (device list + channel brand spellings + names in the script). Drawn and photo scenes may name products.
- Problems are plain words with scene numbers and start times ("Scene 4 (0:10) does not start on a pause in the voice"), most important first, at most 5 lines (the rest counted on the last line). They are the try's failure on the run page and are kept on the run, so the next try's hint has the full list.
- Retries: the engine retries a stage in place, so `scene_check` plans again by itself: try 1 checks the plan the `scenes` stage made; tries 2 and 3 each ask Claude for a new plan with the problems as the hint, then check it (no engine change). So a plan that keeps failing is re-planned at most twice (owner rule G4: 3 tries) before the run stops and the owner is told once. Each re-plan costs one planning job on the Claude meter, inside the per-video cap.
- Pass → `approveScenePlan` with a new `automatic` option, the same path and the same owner-only rule (the run acts for the owner who started it, G6): the STOP 1 approvals row is written for that owner with the comment "<summary>. Passed the automatic check", the plan is approved, step 4 is done with the summary "Passed the automatic check (automatic video started by Sidfiy)" plus the usual 10 summary lines. Manual videos are unchanged: the owner presses Approve, "Approved by …", no automatic note; editors are still refused.
- No check of any kind for people, faces or animals (rule 1 removed by the owner).

## Phase A4 — Photos
- Gemini 403 fix: worker reads Google's error reason (`API_KEY_SERVICE_BLOCKED`, `API_KEY_HTTP_REFERRER_BLOCKED`, `API_KEY_IP_ADDRESS_BLOCKED`, `SERVICE_DISABLED`, `PERMISSION_DENIED`) and says the exact fix in plain words ("Your Google key is limited to certain APIs. In Google Cloud → Credentials → this key → API restrictions, tick Generative Language API, or add a separate Gemini key in Settings"). New optional secret `gemini_api_key` (Settings → Keys, owner only, test button) used before `google_api_key`. When Gemini cannot run, "Find photos for all" carries on with the free checks (size, sharpness, licence) and marks picks "please check" instead of picking nothing.
- Stage `photos`: `startAutoPick`; licence must be in the allowed list (public domain, CC0, CC BY, CC BY-SA) with a credit line saved; quality gate (rule 18). Retry for still-empty slots with shorter search words. After that, scenes still without a photo are switched to a drawn scene (photo card → doodle/title card) automatically and noted on the run; pause (fail) only if more than 10% of photo slots are still empty or a real-product scene would lose its real photo… in which case use a smaller photo card first.
- Tests: 403 reasons → messages; gemini key precedence; fallback picking without Gemini; switch-to-drawn; licence filter.

## Phase A5 — Build
- Stage `sample`: `startSample`. Stage `sample_check` (replaces STOP 2 in auto runs): render finished, loudness −15…−13 LUFS, peak ≤ −1.4 dB, picture/sound within 50 ms, no "Photo missing" placeholders, no still > 12 s → record approval "Passed the automatic check"; else one rebuild, then fail.
- Stage `full`: `startFull`. Stage `full_check`: the same automatic checks plus length ≥ channel minimum, chapter headings present; pass → step 7 done (automatic ticks recorded), else one rebuild then fail.
- Keep rules: nothing changes in retention (G3).
- Tests: sample/full check rules with recorded render results; approval rows; rebuild once.

## Phase A6 — Package
- Titles: existing "Suggest 3 with Claude" job → save A/B/C (< 90 chars, preferred + why).
- Description: existing description bits job + real chapter times (first 0:00, ≥3, each ≥10 s), credits, 8–12 tags, pinned comment.
- Thumbnails: new worker job `thumb.make` draws 3 different 1280×720 thumbnails with Pillow from the video's best real photos + 2–4 big words (text from Claude with the titles) in the channel look; then the existing `thumb.check` validates them. Saved as made_with `other` ("Made by the studio"). Owner uploads still replace them.
- Stage `ready`: project status Ready, run status `ready`, notification + webhook: "Ready to schedule: <title>. Spent ₹X of ₹500 (voice ₹a, Claude ₹b, photos ₹c). Open the Upload tab to schedule — nothing is scheduled until you say yes."
- Tests: thumb.make produces 3 distinct 1280×720 images (worker pytest); pack completeness check; ready message wording and spend breakdown; nothing scheduled.

## Needs from the owner
- A yes on a card before each phase's database change is applied to the live database.
- For live use: Claude key (already in Settings), Google key with Generative Language API allowed or a separate Gemini key, Modal worker redeployed (automatic after CI on main when the Modal tokens are in GitHub secrets).
