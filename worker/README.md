# Dhamaka Studio worker

The rented computer that does the heavy work (voice, transcripts, frames, videos). The website sends it
jobs; it reports progress back and uploads results with short-lived signed links. It never holds the
Supabase service-role key.

```
studio_worker/          all job code (pure Python, no Modal imports)
  common/               protocol (signing + sealing), app client, job context, runner, log filter, cache purge
  jobs/                 one module per job type; jobs/__init__.py is the registry
  server.py             the HTTP endpoints (/health, /jobs, /jobs/{id}/cancel)
modal_app.py            thin Modal wrapper (images, volumes, CPU and GPU pools, hourly purge, web endpoint)
local_server.py         the same endpoints on this computer, jobs in threads (no Modal account needed)
tests/                  pytest
```

## Local work

```bash
cd worker
python3.11 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest            # worker tests
WORKER_SHARED_SECRET=<64 hex chars> APP_BASE_URL=http://localhost:3000 .venv/bin/python local_server.py
```

Then in `web/.env.local`: `WORKER_MODE=local`, `LOCAL_WORKER_URL=http://localhost:8787`,
`LOCAL_WORKER_SECRET=<the same secret>` (or paste the address and secret in Settings → Keys → Worker).
`web/tests/worker-local-e2e.test.ts` starts `local_server.py` itself and runs a ping end to end.

## Deploy to Modal (main session, once the owner has a free Modal account)

Builders do not deploy. The main session does this once (Assumed A3.5):

1. Make the shared secret: `openssl rand -hex 32` (64 hex characters). Keep it to paste into Settings.
2. Create the Modal secret (values never go in the repo):
   ```bash
   modal secret create dhamaka-worker WORKER_SHARED_SECRET=<the secret> APP_BASE_URL=https://<the app address>
   ```
3. Deploy: `modal deploy worker/modal_app.py`. Modal prints the web endpoint address of the `web` function
   (`https://<workspace>--dhamaka-worker-web.modal.run`).
4. In the app: Settings → Keys → Worker → paste the address and the secret → **Test**. It should say
   "Worker is working".

Check `modal_app.py` without an account: `python worker/modal_app.py --dry-run`.

What it creates on Modal: app `dhamaka-worker`; CPU pool `run_cpu` (8 cores, 16 GB, 30-minute limit) and GPU
pool `run_gpu` (one T4, 30-minute limit), both sleeping after 2 minutes idle (Assumed A3.1); volumes
`dhamaka-models` (model files, downloaded once) and `dhamaka-cache` (scratch); dict `dhamaka-jobs` (running job →
Modal call, for Stop); scheduled `purge_cache` every hour deleting cache files older than 24 hours (rule 6).

## Protocol (see docs/plans/phase-3-worker.md)

- `K_sign` / `K_seal` = HKDF-SHA256 of the shared secret (as pasted, trimmed, UTF-8; no salt), info
  `dhamaka-sign` / `dhamaka-seal`, 32 bytes.
- Every request both ways carries `X-Studio-Timestamp` and `X-Studio-Signature` =
  hex HMAC-SHA256(`K_sign`, `timestamp + "." + body`); more than 300 s off is refused.
- Keys for a job travel sealed: base64(iv ‖ AES-256-GCM ciphertext ‖ tag) with `K_seal` and the job id as
  associated data. They are used in memory only, never logged or written to disk.
- `shared/protocol-vectors.json` holds test vectors both sides check.
- Callbacks go to the worker's own `APP_BASE_URL` + `/api/worker`; the request's signed `callback_base` is used
  only when `APP_BASE_URL` is not set (local work).

## Adding a job type (later phases)

1. Write `handler(ctx, input) -> dict` in `studio_worker/jobs/<area>.py`; use `ctx.progress`, `ctx.upload`,
   `ctx.download`, `ctx.key`, `ctx.cancelled`. Raise `JobError(code)` for known failures.
2. Add it to `REGISTRY` and `COMPUTE` in `studio_worker/jobs/__init__.py`.
3. Add the same type to `web/src/lib/job-types.ts` (compute, keys, upload kinds) and, if needed, its failure
   text to `web/src/lib/job-errors.ts` and an on-complete handler to `web/src/lib/job-handlers.ts`.

## Voices (Phase 4)

`studio_worker/voice/` holds one provider interface (`base.py`) with adapters for Kokoro, Chatterbox,
ElevenLabs, Google Chirp 3 HD and Sarvam, plus `mock` (beeps and a fixed transcript). `VOICE_MOCK=1` swaps every
provider and the speech check for the mock, so tests need no model, key or money. Jobs: `voice.generate`,
`voice.redo_chunk`, `voice.preview`, `voice.clone_check`, `voice.list_remote`, `voice.key_test`
(`studio_worker/jobs/voice.py`).

The speech check uses faster-whisper `distil-large-v3` (English) and `large-v3` (Tamil). Models download once
into the `dhamaka-models` volume (`HF_HOME=/models/huggingface`) on the first job, so the first voice job after a
deploy is slow.

### Testing the real models on the GPU (main session, after deploy)

The build machine could not download model weights, so Kokoro, Chatterbox and faster-whisper were tested only
with the mock. After `modal deploy`, check them once on the T4:

1. Settings → Keys → Worker → **Test** (should say "Worker is working"), then the graphics-card check.
2. Voice Studio → paste two short paragraphs → voice **Heart** (Kokoro) → **Generate voice**. Both paragraphs
   should turn **Good** and the full take should play. This downloads Kokoro and `distil-large-v3`.
3. Voices → **Create a Voice** → upload a clean 30-second recording of the owner, tick the permission box →
   **Create voice**. The preview should sound like the owner (this downloads Chatterbox).
4. Optional local GPU run: `pip install -r requirements-gpu.txt`, then
   `.venv/bin/python -m pytest tests/test_voice_jobs.py -k real_kokoro` runs Kokoro on the machine for real.

## Voiceover check, timings and captions (Phase 5)

`studio_worker/align/` holds the pieces; `studio_worker/jobs/align.py` the four jobs:

| Job | Runs on | What it does |
|---|---|---|
| `voice.intake` | GPU | Converts the upload to WAV (kept 24 h), measures loudness (ebur128), pauses and long silences (silencedetect −38 dB), clipping runs, a 400-point waveform, then transcribes word by word with faster-whisper. |
| `align.run` | CPU | Matches the heard words to the script (normalised numbers, money, initials, brands), snaps every cut into a pause, reads chapter headings (`#` or `Chapter` lines), reports changed lines, and makes the clean transcript (US spelling, brand spellings) and the SRT (2 lines × 46 characters). |
| `captions.preview` | CPU | Draws 10 seconds of captions in one of the four styles (`render/captions.py`, shared with later render engines) over the paper background with the voice. |
| `voice.splice` | CPU | Replaces one sentence's audio between its pauses with an uploaded line or a free-voice line, with 20 ms crossfades; the app then checks the new voiceover again. |

`VOICE_MOCK=1` also mocks the transcriber (words found from the audio's energy, text from a fixed list), so the
tests need no model. Test audio is synthesised at test time (`tests/audio_fixtures.py`). Caption drawing uses the
Inter font (`fonts-inter` in the Modal image) and falls back to DejaVu.

After deploy, check once on the GPU: upload a real 1–2 minute voiceover on a video's Voice tab; the check card
should show its length, silences and any changed lines within a couple of minutes (this downloads
`distil-large-v3` if Phase 4 has not already).

