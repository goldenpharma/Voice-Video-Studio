# Phase 5 — Voiceover check, word timings and captions

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** The app listens to the voiceover (made here or uploaded from Decible or any tool), checks it, and works out the exact second every sentence is spoken.
**What you'll see:** A report card: length, any long silences, any distortion, and lines that differ from the script. Then a clean transcript you can copy for YouTube, a subtitle file to download, and caption styles to preview.
**Who uses it:** Editors and you.
**Why it helps:** These are your steps 2 and 3 done in a minute, and the timings make every picture change land exactly on a pause in the voice.
**Needs from you:** Nothing new (uses the worker from Phase 3).

## Goal
For any project voiceover, the app produces an intake report, word timings, a sentence-by-sentence timing map snapped to real pauses, the plain transcript for Auto-sync, an SRT file and burned-in caption styles — and ticks steps 2 and 3.

## Who uses it
Owner and editors, desktop; report readable on a phone.

## Business rules involved
- Rule 12: "YouTube description chapters: first chapter must be 0:00, at least three chapters, each ≥10 seconds, times taken from the real audio." (chapter times are produced here.)
- Rule 14: "Subtitles on YouTube go through YouTube's Auto-sync (owner's rule), so the uploader does not push an SRT by default. SRT and burned-in captions remain available as downloads / for Shorts."
- Rule 17: "Every cut lands on a pause in the voice."
- Build decisions step 2: "Voiceover intake (length, long silences, clipping, compare with script, must be above the channel's minimum length, e.g. 8:00)"; step 3: "Clean transcript for YouTube Auto-sync (plain text, no timings, US spelling, brand names spelled right)".
- Build decisions: "Time scenes by forced alignment of the real voiceover to the script (ASR words matched with difflib, interpolate gaps, 50–70% match is fine; print unmatched runs of 6+ words to catch changed lines). Use faster-whisper word timestamps instead of pocketsphinx. Snap every cut to a real pause (silencedetect)."
- Build decisions: "Always English (United States), never United Kingdom."

## Screens

### 1. Project → Voice tab (extended)
- **Top:** two choices as cards: **Make the voice here** (opens the Phase 4 studio inside the tab) and **Upload a finished voiceover** (drop zone: MP3/WAV/M4A; "From Decible or any tool"). If the project already has a voiceover: a player with waveform, name, length, delete countdown, **Replace** and **Check again**.
- **Voiceover check card (step 2):** runs automatically after upload or "Use this voiceover". Rows with green tick / amber / red cross:
  1. Length — "9:21. Minimum for Handset Graveyard is 8:00." (red and STOPS the pipeline if shorter: "This voiceover is 7:42. It must be above 8:00. Add lines or re-record.")
  2. Long silences — "None" or a list ("3.1 s of silence at 4:12") with play buttons.
  3. Clipping (distortion) — "None" or "Loud distortion at 2:05, 6:40" with play buttons.
  4. Matches the script — "97% of the script heard" plus a list "Lines that changed or are missing": for each, the script line, what was heard, the time, a play button, and two buttons **Update script to what was said** / **I will re-record this line**.
  5. Loudness — "−16.2 LUFS (will be evened out in the final video)" — information only.
- **Buttons:** **Accept voiceover** (ticks step 2; disabled while Length is red; amber items need a tick "I have listened to these"); **Replace voiceover**.
- **Re-record one line:** each sentence in the list has **Replace this line's audio** → upload a short clip or generate with a voice; the app splices it between the pauses around that sentence and re-runs the check.
- **No script case** (project started from a voiceover only): the heard text becomes the script, shown for correction; row 4 reads "Script made from the voiceover — please read it once and fix names."
- **Phone:** rows stack; play buttons are 44 px.
- **States:** checking → progress "Listening to the voiceover — 40%"; file expired → "This voiceover was deleted after 24 hours. Upload it again to continue."; failed twice → "Could not read this audio file." / "Try this instead: export it again as MP3 or WAV and upload."

### 2. Project → Script tab → "Timings" panel
- A table: sentence number, start time, sentence text, a small bar showing its pause before it; chapter rows in bold (chapters are detected from heading lines in the script — a line starting with `#` or `Chapter` — or added by clicking **Make this a chapter start** on a sentence; chapter title editable).
- Chapter check line: "9 chapters. First is 0:00. Shortest is 0:41." Red if fewer than 3, first not 0:00, or any under 10 s, with a **Fix** hint ("Merge 'Alltel' with the next chapter").
- **Nudge:** each sentence start can be moved to the previous/next pause with arrows (kept as an override).
- Match line: "Matched 68% of words — good enough to time every sentence." Under 40% → amber "Low match. Check that this is the right script."

### 3. Project → Script tab → "Transcript for subtitles" panel (step 3)
- The clean transcript as one running block, read-only with **Edit**; issues list above it: UK spellings found and fixed ("colour → color"), brand spellings enforced ("Ampd → Amp'd"), numbers kept as in the script.
- Buttons: **Copy all**, **Copy in 3 parts** (three buttons, for pasting into YouTube in chunks), **Download .txt**, **Mark step 3 done** (auto-ticked when there are no issues left).

### 4. Captions — project **Build** tab → "Captions" card, and standalone `/captions` is NOT built (captions for stand-alone files come with Edit by text, Phase 13)
- **Layout:** style picker (4 cards with a looping preview on a sample frame): **Clean bar** (white text on a soft dark bar, bottom), **Bold pop** (2–4 words at a time, current word in red #D03F2D), **Big outline** (large white text, black outline, centre-low), **Typewriter** (line types on). Options: position (bottom / middle / top), size (S/M/L), max words per caption (2–8), "Burn captions into the long video" switch (default OFF for long videos; Shorts turn it on in Phase 14).
- Buttons: **Download SRT**, **Download plain text**, **Preview 10 seconds** (renders a 10-second clip with the voice over a plain background).
- **States:** no timings yet → "Check the voiceover first."

## How it works (worker)
- Job `voice.intake` (gpu): convert to 48 kHz WAV (kept) and 16 kHz mono; measure duration, integrated loudness and true peak (`ebur128`), clipping (runs of 3+ samples at full scale; flag if more than 5 runs in any second), silences (`silencedetect=noise=-38dB:d=0.4`; if fewer than one pause per 12 s on average, re-run with `d=0.32`); long silence = 2.0 s or more inside the audio, or more than 1.0 s at the start; transcribe with faster-whisper word timestamps (model by language, VAD on).
- Job `align.run` (cpu): normalise script and heard words the same way (lower-case, numbers spoken out with `num2words` including years, `&` → "and", split initialisms like "AT&T" → "a t and t", per-channel brand map); `difflib.SequenceMatcher(autojunk=False)`; keep matching blocks of 2+ words as anchors; interpolate times for unmatched words; report every unmatched run of 6+ script words with what was heard; sentence start = time of its first word, snapped to the end of the nearest pause that ends within −1.5 s…+0.6 s, cut placed 0.12 s before speech resumes; manual overrides win. Output per sentence `{i, para, chapter_no, text, t0, t1, matched}` plus the pause list.
- Clean transcript: script paragraphs joined by single spaces; UK→US word list (about 300 pairs in `shared/uk-us.json`); brand terms forced; double spaces and stray symbols removed.
- SRT: cues from word timings, at most 76 characters per cue and 46 per line, split at a word index (never reorder), cue ends at the next cue start or +0.3 s into a pause.
- Caption styles are data (`config` JSON: font, size, colours, box, words per cue, highlight) drawn by a shared `render/captions.py` used later by all engines. Job `captions.preview` (cpu).
- Error text: `audio_unreadable`, `too_short` ("…must be above the channel minimum"), `no_speech` ("No speech found in this file." / "Check you uploaded the voiceover and not the music or a silent file.").

## Data
Migration: `supabase/migrations/20261209000500_studio_alignment.sql` (not applied by builders).
- `studio.voiceovers`: `id`, `project_id`, `source text check in ('upload','take')`, `take_id uuid null`, `original_path`, `wav_path`, `duration_seconds numeric`, `lufs numeric`, `true_peak_db numeric`, `clip_points jsonb`, `long_silences jsonb`, `pauses jsonb` (list of [start,end]), `intake_status text check in ('checking','pass','warn','fail')`, `intake_report jsonb`, `accepted_by uuid null`, `accepted_at`, `is_current boolean`, `created_by`, `created_at`.
- `studio.transcripts`: `id`, `voiceover_id`, `language`, `model`, `words jsonb` (list of {w, s, e, p}), `text text`, `created_at`.
- `studio.alignments`: `id`, `project_id`, `voiceover_id`, `script_version int`, `sentences jsonb`, `match_percent numeric`, `unmatched_runs jsonb`, `overrides jsonb default '{}'`, `created_at`; newest row per project is current.
- `studio.chapters`: `id`, `project_id`, `no int`, `title text`, `sentence_index int`, `t0 numeric`, unique (`project_id`,`no`).
- `studio.subtitle_texts`: `project_id primary key`, `clean_text text`, `issues jsonb`, `edited_by`, `updated_at`.
- `studio.caption_styles`: `id`, `slug unique`, `name`, `config jsonb`, `builtin boolean`; seeds: the four styles. `studio.projects` gets `caption_style_id uuid null`, `burn_captions boolean default false`.

## Tasks (build order)
1. Migration + seeds.
2. Worker: text normaliser with tests taken from the skill examples (AT&T, T-Mobile, U.S., "2008", "$29.7B", "1990s").
3. Worker: `voice.intake` measures + transcription. — Check: fixtures: clean file passes; file with a 3-second gap, a clipped file and a too-short file are each flagged with the right numbers.
4. Worker: `align.run` + pause snapping + chapters. — Check: fixture where one sentence was changed in the audio → reported as an unmatched run; every cut lies inside a pause; sum of sentence lengths equals audio length within 0.05 s.
5. Worker: clean transcript, SRT writer (line and cue limits tested), caption drawing + `captions.preview`.
6. Web: Voice tab upload path, check card, accept rules, single-line replace (job `voice.splice`, cpu: cut at surrounding pauses, 20 ms crossfades, then intake again).
7. Web: Timings panel with chapters, nudges, chapter rule check (rule 12).
8. Web: Transcript panel with copy-in-parts; step 3 tick.
9. Web: Captions card, SRT download, preview.
10. Step wiring: accepting the voiceover → step 2 done with summary "Voiceover is 9:21, no problems"; changing the script or replacing audio re-opens steps 2–3 and marks later built items "out of date".

## Acceptance checklist
- I upload a Decible MP3 and within a couple of minutes see its length, silences, distortion and changed lines.
- A voiceover shorter than the channel minimum stops the project and tells me why.
- For a changed line I can hear it and choose "update script" or "re-record".
- I see a start time for every sentence and can make chapter starts; the app warns if a chapter is under 10 seconds or the first is not 0:00.
- I can copy the clean transcript in 3 parts for YouTube Auto-sync; UK spellings are fixed.
- I can download an SRT and preview four caption styles.

## Out of scope
- Using the timings to build scenes (Phase 7) or render (Phase 9).
- Pushing subtitles to YouTube (never by default — rule 14).
- Translation of captions.
- Speaker separation.

## Assumptions
- A5.1 (Assumed) A "long silence" is 2.0 seconds or more inside the voiceover (1.0 second at the very start).
- A5.2 (Assumed) Clipping is flagged when more than 5 runs of full-scale samples occur within one second.
- A5.3 (Assumed) When a project starts from a voiceover with no script, the heard text becomes the script for the owner to correct.
- A5.4 (Assumed) Chapters come from heading lines in the script or are set by hand on a sentence; the app does not invent chapters.
- A5.5 (Assumed) Four caption styles (Clean bar, Bold pop, Big outline, Typewriter); burned-in captions are off by default on long videos.
- A5.6 (Assumed) The match figure is information only; under 40% shows a warning but does not block.
- A5.7 (Assumed) A re-recorded line is spliced in at the pauses around that sentence with short crossfades.

## Decided during build
- Extra columns beyond the plan's data list: `voiceovers.name`, `peaks` (400-point waveform), `job_id`, one current voiceover per video (unique partial index); `alignments.pauses`, `duration_seconds`, `srt`; `chapters.source` (heading/manual); `projects.caption_options` (position, size, max words) and `projects.voiceover_changed_at` (later phases compare built items against it to show "out of date").
- The new project columns are read on their own query, not added to the shared project column list, so the rest of the app keeps working if the page is opened before migration 20261209000500 is applied.
- A too-short voiceover is a red Length row that fails step 2 ("must be above 8:00"), not a failed job; it cannot be accepted.
- `voice.intake` starts `align.run` by itself when it finishes, so one upload gives the full check card.
- Row 4 ("Matches the script") shows the share of the script heard (words outside changed runs); the Timings panel shows the word-match figure. Under 40% only warns (A5.6).
- A changed line is reported when 6 or more script words in a row were not heard.
- Script heading lines (`#…`, `Chapter …`) are chapter titles, not spoken lines; "Chapter 3:" is taken off the title.
- Nudges are worked out in the web app from the stored pauses and saved as overrides on the timing map. They carry over to a new timing run only when the voiceover and script version are unchanged. Chapters set by hand carry over by matching the sentence text.
- Nudges move sentence starts only; the SRT and caption words keep the measured word times.
- "Update script to what was said" changes the script and re-times the sentences but does not re-open step 2; editing the script by hand does (steps 1–3 open, the acceptance is cleared, the timings run again).
- Step 3 ticks itself only when the voiceover is accepted and no "check" items are left; "Mark step 3 done" works any time (for a web address that really is spoken).
- The transcript issues are re-checked in the web app after an edit (same web-address / placeholder rules as the worker).
- "Copy in 3 parts" splits at sentence ends into three parts of about the same length; short texts give fewer parts.
- "Replace this line's audio": upload a recording, or make the line with a free voice (the take's voice, else the channel default, else Kokoro Heart). Only for English videos and only free voices, so no ₹ cost; paid voices stay in Voice Studio where the cost is shown first.
- The four caption-style cards loop a sample line in the browser (no job, no cost; static when the device asks for less motion). The real look is drawn by the worker for the 10-second preview, which is free (CPU time inside the Modal credit) and shows a "Free" tag.
- "Max words per caption" applies to burned-in captions and the preview; the SRT follows subtitle rules (2 lines of up to 46 characters). Bold pop always shows 2–4 words.
- The Captions card sits on the Build tab, above the "Building the video arrives in Phase 9" card; the Build tab no longer shows only the "later phase" card.
- The UK→US spelling list (362 pairs) is kept in `shared/uk-us.json` and mirrored into a .py file because Modal ships only Python files; a test checks the two match. `fonts-inter` was added to the Modal image.
- Test audio is made at test time (`worker/tests/audio_fixtures.py`) instead of committing audio files.
- Tasks 7 and 8 were committed together because they share the same server file.

### Blocked / switched off (outside the code)
- Migration `20261209000500_studio_alignment.sql` is written, not applied (main session).
- The worker is not deployed, so the voiceover check, timing, splice and caption preview were tested with the mock transcriber and synthetic audio only; faster-whisper was not run on a real voiceover here. Until the worker is connected the Voice tab and Captions card show "Not connected yet — add your key in Settings".
- Playwright: all 8 new Phase 5 checks pass (380 px and 1280 px). Under full-suite load one or two older timing-sensitive checks (home archive, jobs page, shell) failed once each and passed when run again.

