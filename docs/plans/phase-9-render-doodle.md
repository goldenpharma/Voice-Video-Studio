# Phase 9 — Video builder core: doodle engine, 2-minute sample (STOP 2), full video, sound, music and quality check

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** The machine that turns the approved scene plan into a real 1080p video, starting with the whiteboard doodle look used on Handset Graveyard.
**What you'll see:** A **Build 2-minute sample** button. You watch the sample and press **Approve sample** (only you can). Then the full video builds with a progress bar. A Check page shows a sheet of small pictures from across the video and a list of checks like "Length 9:21 — OK" and "Loudness — OK". You can switch on soft background music if you want it.
**Who uses it:** Editors start builds; you approve the sample (STOP 2).
**Why it helps:** This is the step Viducer charges credits for. Here it runs on the worker inside the free credit.
**Needs from you:** Nothing new. If you want music, a track you have the rights to (or an ElevenLabs key to make one).

## Goal
A project with an approved plan and collected photos renders a 2-minute sample, gets owner approval, renders the full film with sound effects, optional ducked music and one loudness pass, and passes a quality check — ticking steps 5, 6 and 7.

## Who uses it
Owner (approves sample; checks on phone) and editors (desktop).

## Business rules involved
- Rule 3: "No 'AI illustration' or similar labels burned into frames."
- Rule 4 (budget cap — applies to AI-made music).
- Rule 6: "Finished videos and intermediate media are deleted automatically 24 hours after they are made."
- Rule 16: "Loudness: master every finished video to about −14 LUFS integrated, true peak −1.5 dB. Video and audio duration must match within 50 ms."
- Rule 17: "Doodle style look: 1920×1080, 30 fps, paper background (250,249,246), ink (24,24,28), one red accent (208,63,45), blue (40,92,160), grey (150,150,152). No still image on screen longer than ~12 s. Every cut lands on a pause in the voice."
- Rule 18 (photo quality gate — enforced again at render time).
- Build decisions: "2-minute sample at full quality — STOP 2", "Full build in the approved look", "Quality check (contact sheet of frames, picture matches voice, spelling, chapter headings, loudness, length)".
- Build decisions: "Sound: voice + simple sound effects (clicks, whooshes, ticks) + OPTIONAL background music … off by default per project; sources: owner uploads a track he has rights to, or a royalty-free/AI-generated track via a provider adapter (paid ones go through the budget guard). Auto-duck music under the voice (about −18 to −22 dB below narration), fade in/out; keep the licence/credit with the project."
- Build decisions: "Round frame counts on the timeline, not per scene (drift < 0.03 s; video = audio within 0.05 s)." and "Scenes are declared as data … one-pass renderer pipes raw frames into ffmpeg with the voiceover muxed. Sprites cached; ×2 supersampled wobbly-line hand-drawn look; auto-shrink text to fit shapes; gentle perspective sway and slow push-in; chapter label header." and "One loudness pass over the finished film (−14 LUFS)."

## Screens

### 1. Project → Build tab
- **Readiness card (top):** ticks for "Scene plan approved", "Voiceover accepted", "Photos: 38 of 38 ready" (red with a link to the Photos tab if any scene still needs media; scenes with missing media can be built as a grey "Photo missing" placeholder only in the sample, never in the full video).
- **Sound card:** Sound effects On/Off (default On) and level (Quiet / Normal / Loud = −24 / −20 / −16 dB under the voice). **Background music** switch (default Off). When On: track row (name, length, credit, play) with **Upload a track** (MP3/WAV/M4A; required tick "I have the rights to use this track"; fields Title, Artist, Licence/where it is from, Credit line) or **Make a track** (ElevenLabs Music; prompt box with content check; length 30–120 s; cost tag; needs the ElevenLabs key — otherwise "Not connected yet — add your key in Settings"); music level slider "under the voice": −18 to −22 dB (default −20); fade in (default 2 s) and fade out (default 3 s); "Loop if the track is shorter" (default On). Captions card from Phase 5 sits beside it.
- **Step 5 card "2-minute sample (STOP 2)":** line "Builds the first 2 minutes in full final quality." Button **Build 2-minute sample**. While building: progress "Drawing scenes — 34 of 61" then "Joining and evening out the sound". When done: video player, **Download sample**, self-check list (auto): picture/voice in sync within 0.05 s; no spelling problems in on-screen text; audio clean (no clipping), loudness −14 LUFS; plus the mini contact sheet (8 frames). Owner buttons: **Approve sample** (red) and **Ask for changes** (comment box). Editors: greyed "Waiting for the owner" + **Send to owner**. If changes are asked: editors fix scenes and press **Build sample again**.
- **Step 6 card "Full video":** locked with "Approve the 2-minute sample first" until STOP 2 is approved. Then **Build full video**. Progress as above with scene counts and an estimate ("about 9 minutes left"). When done: player, **Download video (MP4)**, length, size, delete countdown ("Deleted in 23 h 50 min — download it or schedule it before then"), **Build again** (only changed scenes are redrawn).
- **States:** worker not connected → NotConnected; a render failing twice → "The video could not be built at scene 47 ('Nextel store photo')." / "Try this instead: open scene 47 and change its photo, or switch it to a text card, then build again."; expired inputs → names what to re-upload.
- **Phone:** cards stack; player full width; approve buttons under the player.
- **Who:** all members; approval owner only.

### 2. Project → Check tab (step 7)
- **Contact sheet:** a 4×4 grid of frames spread evenly across the film (button **More frames** makes one late frame per scene, paged 16 at a time). Each frame shows its time, the chapter label and the words being spoken at that moment under it. Click to enlarge; **Open scene** jumps to that scene's edit panel.
- **Automatic checks (tick / cross with numbers):** video and audio lengths match ("9:21.36 vs 9:21.38 — OK, within 0.05 s"); loudness ("−14.2 LUFS, peak −1.6 dB — OK"); length above channel minimum; no still longer than 12 s; every cut on a pause; no blank or single-colour scene; on-screen text spelling (words not in the script, brand list or dictionary are listed with their scene); chapter label matches the chapter being spoken at each sampled frame; an item whose delay is longer than its scene (would never appear); "AI illustration"-style label words absent.
- **Manual ticks (the producer's list):** Picture matches what the voice is saying · No wrong names or spelling on screen · Chapter headings appear on time · AI pictures/clips blend in and show no wrong logos · Audio is clean and even · I played the video once.
- **Buttons:** **Fix and build again** (returns to Build), **Mark quality check done** (needs all automatic checks green or each red one overridden with a reason by the owner, and all manual ticks). Ticks step 7.
- **Phone:** sheet is 2 across; checks stack.

## How it works (worker)
- **Package `studio_worker/render/`:** `timeline.py` (frame maths), `canvas.py` (×2 supersampled drawing, wobbly lines, text fit), `sprites/` (one function per sprite), `anim.py` (pop with overshoot, fade, draw-on, bob, perspective sway, push-in), `photo.py` (card, cut-out placement, push-in, portrait pan), `engines/doodle.py`, `captions.py` (Phase 5), `audio.py` (sfx, music, mastering), `encode.py`, `qc.py`.
- **Timeline maths:** scene `i` has frames `round(t1*30) − round(t0*30)`; the last scene ends at `round(audio_duration*30)`. Never round per scene.
- **Doodle engine:** 1920×1080, 30 fps; palette exactly as rule 17 (paper 250,249,246; ink 24,24,28; red 208,63,45; blue 40,92,160; grey 150,150,152); sprites drawn once per scene as RGBA at ×2 then downsampled (LANCZOS) and cached as numpy arrays; wobble from jittered polylines with a random seed fixed per scene id (same scene always looks the same); item `delay` staggers; `pop` 0.32 s with back-out overshoot; draw-on finishes by 60–70% of the scene; sway via perspective warp (edge recede 0.16·|sin θ|, shade 0.18·|sin θ|); push-in 3% per scene; header at top-left with channel name and chapter label ("07 AMP'D MOBILE"); text always auto-shrunk to fit its shape; text containing "&" uses the hand font ~15% larger. Layout presets place items in slots; characters drawn in the project's style (stick figure with open-circle head, round-head character with name tag, or none); crowds available.
- **Fonts bundled (open licences):** Permanent Marker (marker), Patrick Hand (hand), Inter (plain), DejaVu Sans Mono.
- **Rendering plan:** scenes grouped into segments at scene boundaries; segments rendered in parallel on the 8-core CPU pool, each piping raw RGB frames into ffmpeg (`libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -r 30`); each scene's frames are cached on the worker cache keyed by `spec_hash` + asset ids so "Build again" redraws only changed scenes; segments joined with stream copy; then ONE audio pass and mux.
- **Audio pass:** voice (48 kHz) + sound effects placed at scene time + `at` (synthesised effect files bundled in `worker/assets/sfx/`, made by a small numpy script in the repo so there are no licence questions: click, pop, whoosh, tick, ding, thud, swipe, type) + optional music (looped with 1 s crossfades if shorter, trimmed if longer, gain set so music integrated loudness sits the chosen dB under the voice's, extra sidechain ducking 4 dB while speech is present, fade in/out) → two-pass `loudnorm=I=-14:TP=-1.5:LRA=11` over the whole mix → AAC 192 kbps 48 kHz, `-movflags +faststart`. A 0.6 s audio fade-out at the very end.
- **Sample:** end time = the pause nearest to 125 s (between 110 and 135 s); same pipeline, same quality.
- **QC (`qc.py`):** ffprobe durations (fail if they differ by more than 0.05 s — the fix is in the scene list, never by stretching); measured LUFS and true peak (pass −15…−13 LUFS and peak ≤ −1.4 dB); stills-too-long from scene data; blank frame test (pixel standard deviation under 3 on the frame minus background); text spelling list; chapter-label check; contact sheet images (16 frames, each 480×270, plus per-scene late frames on request).
- **Jobs:** `render.sample`, `render.full` (cpu, 30-minute limit; films over 20 minutes are rendered as two jobs joined by `render.join`), `render.contact_sheet`, `music.generate` (cpu; ElevenLabs Music `POST /v1/music`, instrumental only, prompt passed through the content check; paid meter), `music.ingest` (probe + loudness of an uploaded track).
- **Music money:** `price_table` key `elevenlabs.music` default $0.50 per minute of music (Assumed); reserve before, settle after; blocked at the cap with the usual message; uploads are free.
- **Error text:** `asset_missing`, `render_scene_failed` (names the scene), `duration_mismatch` ("Picture and sound lengths differ by 0.2 s." / "Try this instead: open the Timings panel and check the last chapter, then build again."), `music_unreadable`.

## Data
Migration: `supabase/migrations/20261209000900_studio_renders.sql` (not applied by builders).
- `studio.renders`: `id`, `project_id`, `kind text check in ('sample','full')`, `look text`, `plan_id`, `status text check in ('building','ready','failed','approved','changes_asked','superseded')`, `t_end numeric`, `video_path`, `sheet_path`, `duration_video numeric`, `duration_audio numeric`, `lufs numeric`, `true_peak_db numeric`, `bytes bigint`, `auto_checks jsonb`, `job_id`, `approved_by uuid null`, `approved_at`, `change_comment text`, `created_by`, `created_at`.
- `studio.qc_ticks`: `render_id`, `key text`, `ticked_by uuid`, `ticked_at`, `override_reason text null`, primary key (`render_id`,`key`).
- `studio.music_tracks`: `id`, `project_id`, `asset_id` (row in `studio.assets`, kind `music`), `source text check in ('upload','ai')`, `provider text null`, `title`, `artist`, `licence_note text`, `credit_line text`, `rights_confirmed_by uuid null`, `rights_confirmed_at`, `prompt text null`, `duration_seconds numeric`, `lufs numeric`, `cost_inr numeric default 0`, `created_at`.
- `studio.projects` adds: `sfx_enabled boolean default true`, `sfx_level_db int default -20`, `music_track_id uuid null`, `music_under_voice_db int default -20 check between -22 and -18`, `music_fade_in numeric default 2`, `music_fade_out numeric default 3`, `music_loop boolean default true` (`music_enabled` exists from Phase 2).
- `studio.price_table` seed `elevenlabs.music`.

## Tasks (build order)
1. Migration.
2. Worker: `timeline.py` with tests (drift under 0.03 s over 300 scenes; total frames = round(duration×30)).
3. Worker: canvas, wobbly primitives, text fit, fonts; sprite set (20 sprites + stick, round-head, crowd, arrow, timeline, bars). — Check: snapshot contact sheet of all sprites committed under `worker/tests/snapshots/`; text-fit test with "$29.7B" and "VOICESTREAM".
4. Worker: animations and photo treatments in-scene; layout presets.
5. Worker: doodle engine frame function + stills mode (render given timestamps as images in seconds). — Check: 20-second fixture project renders; palette pixels match rule 17.
6. Worker: parallel segment render, cache by hash, join; `render.sample` / `render.full`. — Check: fixture film video/audio within 0.05 s; changing one scene re-renders only that scene (log count).
7. Worker: sfx synth script + mixer; music loop/duck/fade; mastering. — Check: measured −14 ±1 LUFS, peak ≤ −1.4 dB; with music on, music sits 18–22 dB under the voice (measured on stems).
8. Worker: `qc.py` + `render.contact_sheet`; `music.generate`, `music.ingest` with mock.
9. Web: Build tab (readiness, sound + music card with rights tick and credit fields, sample card, full card), approvals for STOP 2 (owner-only server check), step 5/6 wiring. Music credit joins the project credits list.
10. Web: Check tab with sheet, auto checks, manual ticks, overrides (owner), step 7.
11. Final video registered as retention `final` (24 hours, countdown shown); sample as `working`.
12. Playwright smoke; an end-to-end local test with the mock scene plan fixture.

## Acceptance checklist
- I press "Build 2-minute sample" and see progress in plain words.
- The sample plays in the browser in full 1080p and matches the voice.
- Only I can approve the sample; the full build stays locked until I do.
- The full video builds and I can download the MP4; it tells me when it will be deleted.
- The Check page shows 16 frames across the video with the words spoken at each.
- The checks show length, loudness and "picture and sound match" with real numbers.
- Music is off unless I switch it on; with it on, the music stays quietly under the voice and fades in and out.
- Uploading music asks me to confirm I have the rights and to give a credit.
- No frame carries an "AI illustration" label.

## Out of scope
- Comparison-cards and maps engines (Phase 10); AI pictures and clips (Phase 11) — scenes of those kinds render as a neutral placeholder card until their phase lands.
- Timeline editor (Phase 12).
- Music libraries with search; more than one music track per video; music beat-matching.
- 4K or vertical output (Shorts are Phase 14).

## Assumptions
- A9.1 (Assumed) The sample ends at the voice pause nearest to 2:05 (between 1:50 and 2:15).
- A9.2 (Assumed) Sound effects are simple sounds generated by our own code, bundled with the app.
- A9.3 (Assumed) AI-made music uses ElevenLabs Music (the owner already has an ElevenLabs account), instrumental only, at about $0.50 per minute, counted against the ₹1,000 cap.
- A9.4 (Assumed) Music defaults: 20 dB under the voice, 2 s fade in, 3 s fade out, looped if short; one track per video.
- A9.5 (Assumed) Loudness passes at −15 to −13 LUFS with true peak at or below −1.4 dB.
- A9.6 (Assumed) Fonts: Permanent Marker, Patrick Hand, Inter and DejaVu Sans Mono (all open licences).
- A9.7 (Assumed) Encoding: H.264 at quality level 20, AAC 192 kbps; films longer than 20 minutes build in two halves.
- A9.8 (Assumed) The owner can override a red automatic check with a written reason; editors cannot.
- A9.9 (Assumed) The sample may include "Photo missing" placeholders; the full video may not.
- A9.10 (Assumed) The doodle sprite set starts with 20 sprites plus characters; more can be added later.

## Decided during build
- Fonts: Permanent Marker (Apache 2.0) and Patrick Hand (OFL) are bundled in `worker/assets/fonts/` with their licences; Inter and DejaVu Sans Mono come from the worker image's apt fonts (`fonts-inter`, `fonts-dejavu-core`) instead of being bundled.
- `worker/assets/` (fonts, 8 sound effects) ships to Modal with `add_local_dir` → `/worker-assets` (`WORKER_ASSETS_DIR`); the scene cache is `/cache/render-scenes`, cleared by the existing hourly 24-hour purge of `/cache` (rule 6). A reused cache file is not touched, so it still goes 24 hours after it was first made.
- Sprite fills use only palette tints (light blue, light grey, light red made from the rule 17 colours) — no gold, skin or brown — so every pixel stays in the rule 17 family.
- Every non-photo scene fades in from the paper over 4 frames; photo scenes cut straight in.
- Screen recordings (and AI pictures / AI clips) render as a neutral placeholder card until Phases 10 and 11; they do not block the full video. Only a missing *photo* blocks it.
- A film of 2:15 or shorter is sampled whole; otherwise the sample ends at a scene start inside a pause nearest 2:05 (110–135 s), else a pause middle, else the nearest scene start.
- Mastering: two-pass loudnorm (−14 LUFS, −1.5 dBTP, LRA 11, linear). On a quiet voice with effects loudnorm left the true peak at −1.2 dB, so a measure → gain → 4× oversampled limiter loop (limit −2.0 dBTP) runs until the peak is ≤ −1.7 dB and loudness within 0.5 LU. Measured in tests on the final MP4 (after AAC), not assumed.
- Music level is set after ducking and fades, so the stem's integrated loudness really sits the chosen 18–22 dB under the voice (measured on stems in the tests).
- Extra `studio.renders` columns: `frames`, `more_frames`, `parts`, `sound`, `scenes_drawn`, `scenes_reused`, `failed_scene`, `updated_at`. Extra `studio.music_tracks` columns: `state`, `job_id`, `created_by`. Track files are `studio.assets` rows of kind `music` (licence, credit and path live there too).
- The app drops a failed job's worker detail, so the worker reports the scene it stopped at in a progress `detail` ({failed_scene}); the Build tab then says "The video could not be built at scene N ('…')".
- On-screen spelling is checked by the app when a render finishes (same list as the scene plan check: script words, brand spellings, common words) and added to the render's automatic checks as `spelling`.
- A new full video sends step 7 back to "To do" (its quality check starts again). Ticks and overrides belong to one render.
- Films over 20 minutes: two `render.full` part jobs (no step link), then `render.join` linked to step 6; step 6 is set Working by hand at the start.
- The look must be Doodle to build; Cards, Maps and Painted say "built in a later phase" (Phases 10–11).
- Worker tasks 6–8 were committed together and web tasks 9–11 together: their files depend on each other (the render job imports the sound pass and the checks; the Build tab, Check tab and retention share one server module).
- Music uploads: MP3/WAV/M4A up to 50 MB, kept as `working` files; Make a track is 30–120 s, priced from `price_table` `elevenlabs.music` (default $0.50/min), reserved on the paid meter before the job; the prompt goes through the content check in the app and again on the worker.
- The Check tab's ticks show at once and are saved in the background; a refused tick goes back.

### Blocked / not done live
- Migration `20261209000900_studio_renders.sql` written, not applied (main session applies it).
- Worker not deployed: renders were made with the real local ffmpeg 6.1.1 in tests (20-second fixture, and a 12-second sample + full video through the real local worker from the web code). ElevenLabs Music was tested with a mock transport and the mock tune only — no live call.

