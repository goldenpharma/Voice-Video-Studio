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

### Automatic deploys (no PowerShell needed)

`.github/workflows/deploy-worker.yml` deploys the worker by itself after CI passes on `main`, and can be run by hand
(GitHub → Actions → Deploy worker → Run workflow). One-time setup by the owner: make a Modal API token
(modal.com → Settings → API Tokens → New Token) and save its two parts in GitHub → repository Settings → Secrets and
variables → Actions as `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET`. Until then the workflow only prints a note.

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
into the `dhamaka-models` volume (`HF_HOME=/vol/models/huggingface`) on the first job, so the first voice job after a
deploy is slow.

### Testing the real models on the GPU (main session, after deploy)

The build machine could not download model weights, so Kokoro, Chatterbox and faster-whisper were tested only
with the mock. After `modal deploy`, check them once on the T4:

1. Settings → Keys → Worker → **Test** (should say "Worker is working"), then the graphics-card check.
2. Voice Studio → paste two short paragraphs → voice **Heart** (Kokoro) → **Generate voice**. Both paragraphs
   should turn **Good** and the full take should play. This downloads Kokoro and `distil-large-v3`.
3. Voices → **Create a Voice** → upload a clean 30-second recording of the owner, tick the permission box →
   **Create voice**. The preview should sound like the owner (this downloads Chatterbox).
4. Optional local GPU run: `pip install -r requirements-cpu.txt && pip install -r requirements-gpu.txt` (two steps, in this order, as the Modal image does), then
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


## Research and fact check (Phase 6)

`studio_worker/llm/` holds the Claude wrapper (official `anthropic` SDK), the JSON schemas, the prompts and the
content-rule matcher; `studio_worker/jobs/llm.py` and `jobs/research.py` the jobs. All run on the CPU pool. The
model name and prices come from the job (Settings → Budget), the key is sealed per job like the voice keys, and
every job reports `usage` (tokens, web searches, dollars) so the app settles the Claude meter with the real cost.

| Job | What it does |
|---|---|
| `llm.angles` | Up to 5 angles, each with why it is not already covered and the nearest existing videos (refuses without YouTube results). |
| `llm.titles` | Titles A, B and C under the channel's limit, in its title pattern, with "why I prefer A". |
| `llm.script_part` | Part 1 or Part 2 of the script in the channel's rules, ending with the facts to check. |
| `llm.rewrite_line` | Rewrites one line that is too close to a competitor or breaks the content rules. |
| `llm.fact_list` | Lists the facts in a script that need checking. |
| `llm.fact_check` | Checks facts with Claude's web search, 4 per call, up to 3 searches each ("Checking fact 4 of 12"). |
| `llm.key_test` | Settings → Claude → Test (5 tokens). |
| `research.transcripts` | Fetches public caption tracks with `youtube-transcript-api`; a video it cannot fetch comes back as "paste needed". |
| `research.similarity` | Free: flags script lines 72% alike a competitor's sentence or sharing a run of 6 words. |

Prompts are written in `studio_worker/llm/prompts/*.md` and copied into `prompts_data.py` (Modal ships `.py`
files only): after editing a prompt run `python -m studio_worker.llm.build_prompts`; a test fails if the copy is
out of date. The content-rule terms live in `shared/content-rules.json` with a `.py` copy checked the same way.

`LLM_MOCK=1` swaps Claude for canned answers and the transcript fetcher for a fixed text, so tests make no real
calls (tests also replay recorded API answers from `tests/fixtures/llm/`). YouTube may block caption fetching
from cloud addresses; the Research page then shows the paste box.

## Scene plan (Phase 7)

`studio_worker/jobs/scenes.py` plans the scenes with the same Claude wrapper and money path (CPU pool, `claude` meter).

| Job | What it does |
|---|---|
| `llm.scene_plan` | One Claude call per chapter, in order ("Planning scenes — chapter 3 of 9"). Starts are snapped to sentence starts and pause cut points; a still longer than 12 s is split at the pause nearest its middle; sound effects on at most one scene in three; an answer that does not fit the schema gets one repair call, then becomes a plain text scene marked "Needs attention". `mode: chapter` plans one chapter again. |
| `llm.scene_redo` | Plans one scene again, with an optional hint from the team. |

The scene data format lives in `shared/scene-schema/*.json` and `shared/sfx.json`; their Python copies in
`studio_worker/scenes/schema_data.py` are made with `python -m studio_worker.scenes.build_data` (a test fails if
they are out of date). `studio_worker/scenes/validate.py` mirrors the app's plan checks (timing, pauses, 12 s,
AI clip cap, content rules, real products) and `scenes/content.py` the content check v2. There is no check of any
kind for people, faces or animals (the owner removed that rule). Prompts: `llm/prompts/scene_plan*.md` and
`scene_redo.md`. `LLM_MOCK=1` answers with a canned plan for each look.

## Photos and media (Phase 8)

`studio_worker/jobs/assets.py` runs on the CPU pool and costs nothing beyond Modal credit. Real photos only
(rule 2): nothing here makes an AI picture.

| Job | What it does |
|---|---|
| `asset.ingest` | Downloads a photo from a free photo site or a pasted link (60 MB cap, one quiet retry, private addresses refused) or takes an upload; strips metadata; measures width and sharpness (the owner's skill recipe: grey, 900 px wide, 3×3 Laplacian, variance) and gates it: sharpness < 90 → `reject`, width < 2,400 → `small_only`, else `pass`, always with the numbers. Stores a clean original and a 440-px preview. Recordings: probe, strip, poster frame and 15 fps proxy frames. |
| `asset.treat` | Photo card (PNG), cut-out (PNG, tolerance 2–60), crop, or the portrait-pan windows. |
| `asset.auto_pick` | "Find photos for all": for each empty photo slot, searches Wikimedia Commons then Openverse (no key needed) and keeps the first result that passes licence, width ≥ 2,400 px and sharpness ≥ 90, checking up to 5 ("Finding photos — scene 3 of 12"). |

`studio_worker/assets/search.py` mirrors `web/src/lib/photo-search-core.ts`; both are tested against the recorded
answers in `shared/photo-search/`. Recording proxy frames go to `WORKER_PROXY_DIR` (default: a `proxies` folder next
to the job scratch folders).

## Doodle render, sound and quality check (Phase 9)

- Jobs (all CPU): `render.sample`, `render.full` (optionally one `part` of two halves), `render.join`,
  `render.contact_sheet`, `music.generate`, `music.ingest`.
- Scenes are drawn in parallel processes (`WORKER_RENDER_PROCS`, default min(8, cores)) and cached by content in
  `WORKER_RENDER_CACHE` (on Modal `/vol/cache/render-scenes`, purged after 24 hours with the rest of `/vol/cache`).
  Changing one scene re-draws only that scene.
- Fonts (Permanent Marker, Patrick Hand) and the 8 sound effects live in `worker/assets/` and are shipped to
  `/worker-assets` (`WORKER_ASSETS_DIR`). Inter and DejaVu Mono come from the image's apt fonts.
- Sound: voice + effects (−24/−20/−16 dB) + optional music (ducked under the voice), two-pass loudnorm to −14 LUFS,
  then a 4× oversampled limiter keeps the true peak under −1.5 dBTP. Picture and sound are measured after muxing.
- Music: `MUSIC_MOCK=1` makes a synthetic tune (no key). Real tracks use the owner's ElevenLabs key
  (`elevenlabs_api_key`) and are paid — the app reserves the ₹ cost first.
- Tests make real small renders with the local ffmpeg: `pytest tests/test_render_*.py tests/test_music_jobs.py`.

## Cards and maps looks (Phase 10)

- Engine interface: `studio_worker/render/engines/__init__.py` (`make(project)`, `prepare(project) -> ctx`,
  `frame(scene, local_t, progress, ctx)`, `stills(...)`). Looks: `doodle.py`, `cards.py` (comparison cards, drawn at
  15 fps and written at 30, the hook at 30), `maps.py` (dark maps). `recording` scenes work in any look (`shared.py`).
- Screen recordings: each side's recording is extracted once at 15 fps, 1280 px wide, into `/vol/cache/footage/<asset id>`
  (purged after 24 hours with the rest of `/cache`); a scene loops only inside its marked section.
- Map data: `assets/maps/` (Natural Earth, public domain), made by `scripts/prep_maps.py`; Barlow Condensed (OFL) is
  in `assets/fonts/`. No online map tiles.
- New job: `render.scene_stills` (CPU) — three stills of one scene for "Preview this scene", any look.
- Extra quality checks (`render/qc_looks.py`): cards — footage stays in its section, hook captions match the spoken
  words; maps — every quote card has a source, map labels fit on screen.
- Tests: `pytest tests/test_render_engines.py tests/test_render_cards*.py tests/test_render_maps.py
  tests/test_render_looks_*.py` (real small renders; snapshots in `tests/snapshots/`, refresh with `UPDATE_SNAPSHOTS=1`).


## AI pictures and clips (Phase 11)

- Adapter interface: `studio_worker/ai/base.py` (`generate_image`, `generate_video`, usage with the reported cost).
  `runpod` (public endpoints: `POST /v2/<endpoint>/run`, then `GET /status/<id>`; key in the `Authorization` header)
  and `mock`. `AI_MOCK=1` (or provider `mock`) makes a gradient picture / colour-bars clip with no key and no cost.
  Tests use recorded RunPod answers only (`tests/fixtures/ai/`); no paid call is ever made by a test.
- Jobs: `ai.picture` (one picture or a "Paint all missing" batch; a refused prompt is skipped, the batch stops when the
  service stops answering and reports only what it made), `ai.clip` (polls up to 10 minutes; re-encoded to
  1920×1080, 30 fps, no sound), `ai.key_test` (free health check). The content check and the rule-2 product check run
  again before anything is sent. Nothing is added or checked about people, faces or animals.
- Drawing (`render/engines/shared.py`): an AI picture covers 1920×1080 with its move (push-in, pull-out, pan left,
  pan right, still with sway); in the doodle look it sits in a photo card unless the scene says full screen. An AI
  clip plays once, then holds its last frame with a 3% push-in. The AI-painted look is `render/engines/painted.py`.
- Tests: `pytest tests/test_ai_adapters.py tests/test_ai_jobs.py` (a mock-made painted film renders and passes QC).

## Timeline editor (Phase 12)

- `audio.peaks` (cpu, free): the waveform file the editor draws (JSON, 20 points a second) for a voiceover or music
  track; `voice.intake` now writes the voice peaks too, so the browser never downloads the WAV just to draw it.
- Render jobs also return `scene_hashes` (the app's per-scene `edit_hash` echoed back) and one small late frame per
  scene (`scene_thumb`, 320×180 JPEG).
- `render.remix` (cpu): when only the sound changed (music, sound effects, levels), the earlier video's picture is
  copied as-is (`-c:v copy`) and only the sound is mixed and mastered again (−14 LUFS, −1.5 dBTP); it refuses if the
  timing changed.
- Tests: `pytest tests/test_audio_peaks.py tests/test_render_jobs.py`.

## Edit by text (Phase 13)

- `edit.ingest` (cpu): reads an uploaded recording, writes the words with timings (faster-whisper, filler words kept),
  pauses, waveform, a small preview copy and a poster frame, plus a fingerprint so cut lists can be re-attached if the
  same file is uploaded again. `keep_words` skips listening (built videos already have their words; re-attached files
  keep their old words).
- `edit.export` (cpu): applies the keep-ranges. Every cut edge is moved to the quietest 5 ms inside the pause, joins
  get a 10 ms crossfade, the picture is cut on the same frame grid, re-voiced lines are put in (picture stretched
  0.8×–1.25×, else held or trimmed), optional burned captions, then mastered to −14 LUFS / −1.5 dBTP. It fails if the
  picture and sound differ by more than 50 ms.
- `edit.revoice` (gpu): makes one sentence again in a chosen voice, matched to the level around it, re-checked by
  listening (one redo), and returns its word timings and cost.
- Render jobs now burn captions with the Phase 12 caption word fixes when "Burn captions" is on.
- Tests: `pytest tests/test_edit_ingest.py tests/test_edit_export.py tests/test_edit_revoice.py`.
- `edit.export` also returns the words and pauses on the exported film's own clock (Shorts cut exports on them).

## Shorts (Phase 14)

- `shorts.find` (cpu, free): scores 30–60 s windows from the timed sentences and pauses (hook, stands on its own,
  ending, pace, scene changes for built videos) and returns the top N without overlaps. A Short starts 0.25 s before
  the voice comes back in a pause and ends 0.3 s after it stops (`shared/shorts-vectors.json` keeps the web's snapping
  the same).
- `llm.shorts_pick` (cpu, Claude meter): Claude ranks the scorer's windows with a reason and a title under 60
  characters; only listed windows come back; titles are run through the content rules.
- `shorts.render` (cpu): every picked moment as a 1080×1920, 30 fps Short — Fit (picture across the width on paper,
  cards paper, dark or a blurred copy) or Fill (cropped, focus slider or "Follow the action" from the scene specs),
  big burned captions in the lower third, the channel name on top, sound cut inside the pauses with 30 ms fades,
  mastered to −14 LUFS / −1.5 dBTP (checked: −13 to −15 LUFS, peak ≤ −1.4 dB measured) and picture = sound within
  50 ms. One job for all ("Making Short 2 of 3"); each Short gets a second try, then is reported failed alone.
- `shorts.zip` (cpu): "Download all" as one zip (stored, not compressed).
- `render.scene_stills` with `variant: "shorts.still"`: one 9:16 still of a moment for the Look panel.
- Tests: `pytest tests/test_shorts_find.py tests/test_shorts_render.py tests/test_shorts_pick_focus.py`.

## Upload pack (Phase 15)

- `thumb.check` (cpu, free): reads an uploaded thumbnail's real width, height, bytes and format, makes a 64-bit
  perceptual hash (DCT of a 32×32 grey copy) so near-identical A/B thumbnails can be flagged, and uploads a 246-px
  JPEG preview (YouTube's browse size). It never makes or changes a thumbnail (rule 13).
- `llm.description_bits` (cpu, Claude meter): the hook (two lines, ≤200 characters), 8–12 tags (under 500 characters
  in all, no commas or #) and a pinned-comment question in one JSON answer; US spelling for English channels.
- `llm.titles` with `for: "upload_pack"`: three titles for the A/B test from the script and Research's competitor
  titles, with the video's must-include words (no web search first).
- Tests: `pytest tests/test_upload_jobs.py tests/test_llm_jobs.py`.

## Schedule and upload (Phase 16)

- `upload.pack_zip` (cpu, free): "Download everything (zip)" for the YouTube Studio hand-off — the video, thumbnails
  A/B/C and description, tags, titles, transcript, pinned comment, settings and credits as text files (stored, not
  compressed). No subtitle file: Studio's Auto-sync is used (rule 14).
- `youtube.upload` (cpu): only sent by the app when the owner has ticked "YouTube audit approved" (rule 15). The app
  makes a fresh access token from the channel's sealed sign-in and sends it sealed with the job. Resumable
  `videos.insert` (`part=snippet,status`) in 8 MB pieces, one retry after a 5xx (asking YouTube how much it has first),
  `privacyStatus=private` with `publishAt`, `selfDeclaredMadeForKids`, `containsSyntheticMedia`, default language
  `en-US` or `ta`; then `thumbnails.set` with thumbnail A. No captions and no A/B test (the API cannot set those).
  `YOUTUBE_MOCK=1` answers from a stand-in YouTube (no network).
- Tests (recorded YouTube answers, no real calls): `pytest tests/test_youtube_jobs.py`.

## Library versions

Every library is fixed to one exact version in `requirements-cpu.txt`, `requirements-gpu.txt` and
`requirements-dev.txt`, so a deploy that changes no code installs the same libraries as the last one. Those three
files are made by a script; do not edit them by hand. The loose lists people edit are the `.in` files beside them.

To move to newer versions: `scripts/pin-requirements.sh`, then run the tests and one real voice job and one real
render before deploying. The first pinned lists were made as of 11/12/2026, the last time the lists changed before
pinning, to match what the live worker was built with as closely as can be known.
