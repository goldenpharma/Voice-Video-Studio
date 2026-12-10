# Phase 3 — The worker (rented computer) and the job system

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** A rented computer on Modal (a pay-by-the-second cloud service) that does the heavy work — making voice, drawing frames, building videos — so the website stays light and cheap.
**What you'll see:** In Settings, a "Worker" card with a **Test** button that says "Worker is working". Everywhere else, a progress bar with plain words like "Making voice — paragraph 3 of 12". A small "Jobs" list shows what is running.
**Who uses it:** Nobody directly — every later tool uses it behind the scenes. You only connect it once.
**Why it helps:** Heavy work on the website's own host would eat your Vercel credit; the worker fits inside Modal's free monthly credit.
**Needs from you:** A free Modal account, and the worker address and secret pasted into Settings.

## Goal
The app can send a job to the worker, see its progress, receive its files, and show a clear message when it fails — all without the worker ever holding the database master key.

## Who uses it
- Owner: connects and tests the worker in Settings; sees the Jobs list.
- Editor: sees progress bars and the Jobs list (their own and others' jobs).

## Business rules involved
- Rule 8: "API keys (ElevenLabs, Google, Sarvam, RunPod, Modal secret) are entered by the owner in the app's Settings screen, stored server-side only, never shown back in full, never sent to the browser, never logged."
- Tech stack: "The Supabase service-role key lives ONLY in Vercel server env. The GPU worker never gets it." and "Web app → worker: HTTPS call to a Modal web endpoint with a shared HMAC secret. Worker → app: callback to `/api/worker/*` routes (HMAC-signed) to report progress, and uploads results with short-lived signed upload URLs the app hands out."
- Tech stack: "keep serverless work light: no rendering, no model calls on Vercel".
- Rule 6 (24-hour deletion) — applies to the worker's own scratch disk too.
- Build decisions: "If a step fails twice, say what failed and what to try instead — never loop."

## Screens

### 1. Settings → Keys → Worker card (owner)
- Fields: Worker address (https link), Shared secret. Buttons: **Save**, **Test**.
- **Test** sends a tiny `system.ping` job. Results: green "Worker is working (answered in 2.1 s)"; amber "Worker is waking up… this can take a minute the first time"; red with reason: "Address not reachable", "Secret does not match", "Worker answered but could not call the app back — check the app address on the worker".
- Not set → grey "Not connected yet — add your key in Settings" and every job button in the app is replaced by that card.

### 2. Jobs — `/jobs` (link in sidebar bottom: a small activity icon with a count of running jobs)
- **Layout:** list of cards, newest first: plain title ("Making voice for 'Dead Phone Carriers'"), who started it, started time, progress bar + sentence, state pill (Waiting / Working / Done / Failed / Stopped). Filter chips: Running, Failed, All (last 7 days).
- **Buttons:** **Stop** on a running job (asks to confirm); **Open video** link; on failed: the two-line failure card and **Try again**.
- **Phone:** same cards, full width.
- **States:** empty → "Nothing is running."; error → retry card.

### 3. Shared progress component (used by all later phases)
- A card with title, progress bar (0–100%), the sentence, elapsed time, and a small **Stop** link. When done it swaps to the result. When the worker has not answered for 90 seconds: amber "Still working… no news for a while." After 10 minutes with no news the job is marked failed ("The worker went quiet.").

## Protocol (exact, for both sides)
- **Secrets:** one shared secret `S` (random 64 hex chars). Derived keys by HKDF-SHA256: `K_sign = HKDF(S, info="dhamaka-sign")`, `K_seal = HKDF(S, info="dhamaka-seal")`. On Modal, `S` lives in a Modal Secret named `dhamaka-worker` as `WORKER_SHARED_SECRET`, with `APP_BASE_URL`. In the app it is in `studio.secrets` (`worker_shared_secret`, `worker_url`).
- **Signing (both directions):** headers `X-Studio-Timestamp` (unix seconds) and `X-Studio-Signature` = hex HMAC-SHA256(`K_sign`, `timestamp + "." + raw body`). Receiver rejects if the time differs by more than 300 s or the signature is wrong (constant-time compare). Callbacks also carry `job_id` and a growing `seq` number; an older `seq` is ignored.
- **App → worker:** `POST {worker_url}/jobs` body `{job_id, type, compute:"cpu"|"gpu", input, sealed_keys, callback_base}`. `sealed_keys` = AES-256-GCM(`K_seal`) of a small JSON with only the keys that job type needs. Worker answers `202 {accepted:true}` at once and runs the job in the background (Modal `spawn`). `POST {worker_url}/jobs/{job_id}/cancel` stops it. `GET {worker_url}/health` (unsigned) returns `{ok:true, version}`.
- **Worker → app:**
  - `POST /api/worker/progress` `{job_id, seq, percent, message}` (at most once every 2 s).
  - `POST /api/worker/upload-url` `{job_id, kind, ext, content_type, bytes}` → `{upload_url, path}` (signed, valid 2 hours; the app checks the job is running and the kind is allowed for that job type).
  - `POST /api/worker/download-url` `{job_id, path}` → `{url}` (only paths under that job's project/tool folder).
  - `POST /api/worker/complete` `{job_id, seq, status:"done"|"failed", result, files:[{path, kind, bytes, content_type}], usage:{compute_seconds, compute, provider_units...}, error_code, error_detail}`. The app registers the files (retention class by kind), settles money, runs the job type's "on complete" handler, and updates steps.
- **Inputs:** the app puts signed download URLs (valid 2 hours) for needed files inside `input`.
- **Never logged:** bodies of `/jobs` requests, `sealed_keys`, any key. Worker logs show job id, type, timings only.
- **Retry:** the app retries a failed job once automatically if `error_code` is in the retryable list (`worker_timeout`, `network`, `provider_5xx`). After the second failure: step marked failed with the "what failed / try instead" text for that job type (conventions C7).
- **Error text table (this phase):** `worker_unreachable` → "The worker did not answer." / "Try again in a minute. If it keeps failing, open Settings and press Test on the Worker card."; `worker_timeout` → "The job took too long and was stopped." / "Try a shorter piece, or try again."; `bad_signature` → "The worker and the app do not share the same secret." / "Ask the owner to paste the worker secret again in Settings."

## Worker layout (Modal)
- Modal app name `dhamaka-worker`. One web endpoint (FastAPI via `modal.asgi_app`) in `worker/modal_app.py`.
- Two function pools: `run_cpu` (8 CPU cores, 16 GB memory, 30-minute timeout) and `run_gpu` (one T4 GPU, 30-minute timeout, used only by voice and transcription jobs). Both scale to zero when idle (idle window 2 minutes) (Assumed A3.1).
- Two images: CPU image (ffmpeg, fonts, Pillow, OpenCV, numpy) and GPU image (adds torch, faster-whisper, kokoro, chatterbox). Model files are stored in a Modal Volume `dhamaka-models` so they download once.
- Scratch/cache Volume `dhamaka-cache`; a scheduled function `purge_cache` runs hourly and deletes anything older than 24 hours.
- `worker/local_server.py` serves the same endpoints with `uvicorn` and runs jobs in a thread, for builders and tests (`WORKER_MODE=local`).
- Job registry: `studio_worker/jobs/__init__.py` maps `type` → handler `(ctx, input) -> result`. `ctx` offers `progress(percent, message)`, `upload(local_path, kind)`, `download(url_or_path)`, `key(name)`, `cancelled()`.
- Jobs in this phase: `system.ping` (cpu; calls progress twice, uploads a 1 KB text file, completes) and `system.gpu_check` (gpu; reports the GPU name).

## Data
Migration: `supabase/migrations/20261209000300_studio_jobs.sql` (not applied by builders).
- `studio.jobs`: `id`, `project_id uuid null`, `type text`, `title text` (plain words for the UI), `compute text check in ('cpu','gpu')`, `status text check in ('queued','running','done','failed','cancelled')`, `percent int default 0`, `message text`, `input jsonb` (no keys, no signed URLs stored — those are added at send time), `result jsonb`, `error_code text`, `error_what text`, `error_try text`, `attempt int default 1`, `last_seq int default 0`, `compute_seconds numeric`, `step_no int null`, `ledger_id uuid null`, `created_by`, `created_at`, `started_at`, `last_heard_at`, `finished_at`.
- `studio.price_table` seed: `modal.cpu_core_second` ($0.0000131), `modal.t4_second` ($0.000164), `modal.memory_gb_second` ($0.00000222), meter `modal` (Assumed A3.2). On completion a `modal` ledger row is written from `compute_seconds`.

Web routes: `POST /api/jobs` (member; creates + sends), `GET /api/jobs/[id]`, `POST /api/jobs/[id]/cancel`, `POST /api/worker/progress|upload-url|download-url|complete` (HMAC only, no login), server helper `startJob({type, projectId, stepNo, title, input, keys, compute, spend})`.

## Tasks (build order)
1. Migration. — Check: local run twice.
2. Web: signing/sealing helpers with test vectors shared with Python (`shared/protocol-vectors.json`). — Check: Vitest and pytest both pass the same vectors.
3. Web: `startJob`, job routes, the four worker callback routes with signature, time-window, seq and path checks. — Check: tests for wrong signature, old timestamp, replayed seq, upload request for a finished job, download request outside the job's folder (all refused).
4. Worker: `studio_worker/common` (ctx, protocol client, unseal, logging filter that drops anything looking like a key), job registry, `system.ping`, `system.gpu_check`.
5. Worker: `local_server.py`; end-to-end test: web (local) ↔ local worker ping passes and a file lands in local storage with a `media_files` row.
6. Worker: `modal_app.py` with images, volumes, pools, `purge_cache`, deploy notes in `worker/README.md` (`modal deploy worker/modal_app.py`; create secret `dhamaka-worker`). The builder does not need a Modal account: this file is checked by import and by a dry-run flag.
7. UI: Worker card + Test, shared progress component, Jobs page, running-jobs badge, quiet-worker handling (a check inside `GET /api/jobs/[id]` marks jobs silent for 10 minutes as failed — no extra scheduled job).
8. Retry-once logic and failure card text table.
9. Not-connected state: every job button renders the NotConnected card when worker settings are missing.

## Acceptance checklist
- In Settings I paste the worker address and secret, press Test, and see "Worker is working".
- With a wrong secret, Test tells me the secret does not match.
- The Jobs page shows the test job with a progress bar and then "Done".
- If the worker is not connected, tools show "Not connected yet — add your key in Settings" instead of an error.
- A job that fails twice shows what failed and what to try, and does not keep retrying.
- I can stop a running job.

## Out of scope
- Any real voice, transcription or render job (Phases 4 onward).
- Live push updates (polling every 4 seconds is used).
- Running more than one Modal environment (one live worker only).

## Assumptions
- A3.1 (Assumed) Worker sizes: 8-core CPU pool and one T4 GPU pool, both sleeping when idle; first job after sleep may take up to a minute to start.
- A3.2 (Assumed) Modal prices used for the information-only Modal meter (per-second CPU, memory and T4 rates as of late 2026); the owner can correct them in Usage (Phase 17).
- A3.3 (Assumed) API keys are sent to the worker sealed inside each job request rather than stored on Modal, so Settings stays the only place keys are entered.
- A3.4 (Assumed) Progress is shown by polling every 4 seconds, not live push, to avoid opening the database to the browser.
- A3.5 (Assumed) The main session (not the builder) deploys the worker to the owner's Modal account once the owner has made the account.

## Decided during build
- Task 1: no Docker or Supabase CLI here, so the migration is tested on the in-memory Postgres (PGlite) after the Phase 1 and 2 migrations: runs twice, three Modal price rows, RLS on, only schema `studio` named. Extra guards: job type must look like `area.name`, `attempt` is 1 or 2, and a job keeps its row (project link cleared) if its video is deleted.
- Task 2: the shared secret is used as pasted (trimmed, UTF-8) as the HKDF input, with no salt. Sealed keys are base64(iv ‖ ciphertext ‖ tag) and use the job id as associated data, so keys sealed for one job cannot be opened for another. `shared/protocol-vectors.json` is read straight by both test suites (made-up test secret only).
- Task 3: a job's folder is its project folder, else `tools/<area>/` (`tools/system/` for Phase 3 jobs). The worker can only get a download link for a file in that folder that still has an undeleted, unexpired `media_files` row. Progress or upload-link calls for a finished or stopped job answer 409, and the worker treats that as "stop". A replayed or late completion is answered "ignored" and changes nothing. A completion that lists a file outside the job's folder, or a kind the job type does not allow, fails the job ("The worker sent back files the app could not accept.").
- Task 3: the job row keeps `_files` (storage paths), `_keys` (key names, never values) and `_spend` (the reserved ₹ amount) inside `input` so a retry can rebuild the request; the worker never receives these underscore fields. Signed links and key values are added only at send time.
- Task 3: `POST /api/jobs` only starts job types marked as browser-startable (Phase 3: the two system jobs) and never takes amounts or keys from the browser. Added `GET /api/jobs` (list + running count for the Jobs page and badge) and `POST /api/jobs/[id]/retry` (the "Try again" button).
- Task 3: a send that times out is treated as "The worker did not answer." and is not retried automatically (a late start is stopped by the 409 rule). Paid jobs settle at the worker's reported `cost_inr` when given, else at the reserved amount; a final failure or Stop releases the reservation.
- Task 3: the Modal meter row is written through `reserveSpend`/`settleSpend` on the `modal` meter: CPU pool = seconds × (8 cores + 16 GB); GPU pool = seconds × T4 rate only.
- Task 4: callbacks go to the worker's own `APP_BASE_URL` when set (Modal secret), else to the signed `callback_base` (local work). Progress is sent at most every 2 seconds (in-between updates are skipped). A crash is reported with the error type only, never its message. A job still running at 29 minutes reports "The job took too long and was stopped." before Modal's 30-minute limit. The log filter hides key-like text inside lines (bearer tokens, `sk-…`, `token=` in links, long hex/base64, `sealed_keys`) and drops tracebacks to the error type.
- Task 5: the end-to-end ping runs inside the web unit tests (`web/tests/worker-local-e2e.test.ts`): it starts `worker/local_server.py` and serves the app's real callback handlers from a small Node server that also stands in for Storage. It covers ping → 1 KB file + `media_files` row, a wrong secret, and Stop. It is skipped if `worker/.venv` is not set up.
- Task 6: `modal_app.py` was checked by importing it (Modal client installed, no account) and by `--dry-run`. Stop on Modal uses a Modal Dict `dhamaka-jobs` (job → call). The GPU image sets `WORKER_REQUIRE_GPU=1`, so a GPU job with no GPU fails with "The worker could not find its graphics card." Cache purge deletes files older than 24 hours and empty folders older than 24 hours.
- Task 7: polling uses a small built-in hook (react-query is not installed; no new package added). Test polls every 2 seconds. When `/health` takes over 8 seconds the card says the worker is waking up and tries again by itself (up to 6 times, 10 seconds apart). If a sent test job gets no progress for 90 seconds, the card says the worker could not call the app back, and the test job is stopped. The Test button is greyed out until both the address and secret are saved.
- Task 7: a job silent for 10 minutes fails with "The worker went quiet." / "Try again. If it happens again, open Settings and press Test on the Worker card." It is not retried automatically, and the worker is asked to stop it. The Jobs page opens on "All (last 7 days)"; its primary button is Refresh. The running-jobs badge sits in the sidebar's bottom row next to the theme switch and refreshes every 15 seconds.
- Task 8: the job system owns the one automatic retry. On a retryable failure the step uses its own first-failure rule (shows Working). A failure that cannot be retried, or a second failure, puts the step straight to Failed with the job's "what failed / try this instead" text. "Try again" by hand starts a fresh job (attempt 1) and puts the step back to Working.
- Task 9: no screen has a job button yet (tools arrive in Phase 4 onward). `JobButton` is the gate they must use. A unit test fails if a screen posts to `/api/jobs` without it. The Jobs page also shows the Not connected card while the worker is not set up.
- Blocked (outside the code): the worker is not deployed to Modal (no account). Settings → Worker shows "Not connected yet" until the owner saves the address and secret. Deploy steps are in `worker/README.md` and the root README.
- Checks: Phase 3 Playwright specs pass at 380 px and 1280 px. One or two Phase 2 smoke tests fail now and then (they wait 5 seconds for the page address to change after a form submit). They fail the same way on the Phase 2 commit, so they were left alone (Phase 2 files).
