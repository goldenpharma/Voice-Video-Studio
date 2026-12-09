# Phase 4 — Voice Studio: script to voiceover

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** A screen where you paste a script and get a voiceover, like the Decible page you use today, but mostly free.
**What you'll see:** A big box to paste text, a **Generate** button with a character count, and a panel on the right to pick a voice and move sliders like Speed. A Voices page with cards you can preview, and a "Create a Voice" page to copy your own voice from a 30-second recording.
**Who uses it:** Editors and you.
**Why it helps:** Free voices for everyday work, paid voices only when you switch them on, and you can redo one paragraph instead of the whole script.
**Needs from you:** A clean 30-second recording of your own voice; keys for ElevenLabs, Google and Sarvam if you want those voices.

## Goal
A member can turn a script into a checked voiceover with stock voices (Kokoro), the owner's cloned voice (Chatterbox), ElevenLabs, Google Chirp 3 HD or Sarvam (Tamil), regenerate any single paragraph, and attach the result to a project.

## Who uses it
Owner and editors, desktop. Voice cloning (creating a clone) is owner only; editors can use an existing clone.

## Business rules involved
- Rule 4: "Monthly running budget cap: ₹1,000 … The app must stop any paid action (AI clips, paid voices, Sarvam) that would cross the cap, and warn at 80%."
- Rule 8 (keys server-side only, never shown, never logged).
- Rule 9: "Voice cloning only of voices the owner has permission to use (his own voice). The clone screen requires ticking 'This is my voice or I have written permission'."
- Cost rules: "Free first: Kokoro/Chatterbox voices on Modal … Paid only on explicit switch: ElevenLabs, Google Chirp (beyond free 1M chars), Sarvam, RunPod AI clips — each logged in `studio.cost_ledger` and checked against the monthly cap before running."
- Design system: "Every paid action shows its ₹ cost before it runs." and "Every long job shows a progress bar with plain-words status".
- Language: "Voiceovers: English (US) first; Tamil occasionally (via Sarvam)."
- Build decisions: "Decible limit lesson: block long scripts into paragraph-sized chunks per generation and verify each chunk by transcription (first words must match) and checksum (no duplicates)." and "Voice pacing reference: Caspian ≈179 words per minute."

## Screens

### 1. Voice Studio — `/voice` (sidebar) and the project's **Voice** tab (same component, tied to the project script)
- **Desktop layout:** left/main: large borderless text area ("Paste your script here…"). Below it a floating bar: character count ("8,412 characters · 14 paragraphs · about 9:20"), cost tag (Free, or "About ₹24"), primary **Generate voice**. Right panel (340 px) with tabs **Settings** / **History (n)**.
- **Settings tab, top to bottom:** Voice card (coloured orb, name, "style • accent", provider badge Free/Paid) → opens the voice picker dialog; Language (English (United States) / Tamil — Tamil shows only Sarvam voices); sliders shown only when the chosen provider supports them: Speed (Slower–Faster, 0.7–1.3, default 1.0), Stability, Similarity, Style exaggeration (0–100); switches: "Fix pronunciations" (uses the channel's brand spellings and a pronunciation list: written form → spoken form, editable in a small dialog), "Pause between paragraphs" (0.2–0.8 s, default 0.35 s); **Reset to defaults**.
- **After Generate:** the text area becomes a paragraph list. Each row: number, text, state pill (Waiting / Making / Checking / Good / Check this / Failed), a play button, length, and **Redo** (regenerates only that paragraph; paid voices show the cost for that paragraph). "Check this" rows show what was heard: "Expected to start with 'In two thousand four…' but heard 'In two thousand and four…'" with **Accept anyway** and **Redo**. Top: progress bar "Making voice — paragraph 3 of 14". When all are Good/accepted: a full-take player with waveform, **Download MP3**, **Download WAV**, and (in a project) **Use this voiceover** (sends it to the Voiceover check in Phase 5; before Phase 5 it just marks the take as chosen).
- **Edit after generating:** clicking a paragraph's text lets you change it; that row turns "Changed — Redo".
- **History tab:** past takes, newest first: first words, voice, date, length, delete countdown; click to reopen; **Delete**.
- **Phone:** text area first; Settings/History become a bottom sheet opened by a "Voice settings" button; Generate bar sticks to the bottom.
- **States:** empty → hint text + "Tip: one blank line between paragraphs"; over 60,000 characters → "This is very long. Split it into two takes."; worker not connected → NotConnected card; paid voice without key → "Not connected yet — add your key in Settings"; cap reached → red "This month's ₹1,000 limit is reached. Use a free voice or ask the owner to raise the limit."; at 80% → amber line above Generate; a paragraph failing twice → failure card ("The voice service did not answer." / "Try this instead: switch to a free voice for this paragraph, or try again later.").
- **Who:** all members.

### 2. Voices — `/voices`
- **Layout:** heading + **Create a Voice** button (owner). Tabs: **All** / **Free** / **Paid** / **My voices**. Search box, Language and Accent dropdowns, category chips (Commentary, Documentary, Storytelling, Short videos, Announcer, Conversational, Tamil). Grid of voice cards: coloured orb (colour from the voice name), name, "style • accent", language tag, Free/Paid badge, **Preview** (plays an 8-second sample; made once and kept), **Use** (opens Voice Studio with it), star to mark favourite (favourites sort first).
- **Paid provider not connected:** its voices are hidden and a grey card at the end says "ElevenLabs: Not connected yet — add your key in Settings". When connected, **Refresh list** (owner) pulls the account's voices.
- **Phone:** one-column cards; filters collapse into a "Filters" button.
- **States:** no match → "No voice matches. Clear the filters."

### 3. Create a Voice — `/voices/new` (owner only)
- **Layout:** steps on one page: (1) Name the voice. (2) Upload or record 30 seconds (drop zone for WAV/MP3/M4A, or **Record** using the browser microphone with a 30-second timer and a script to read on screen). (3) Tick box, required: "This is my voice or I have written permission". (4) **Create voice**.
- **Checks on the sample (worker):** length 20–60 s, not clipped, not too quiet, one speaker likely (simple energy check only). Failure messages say the measured value ("Your recording is 11 seconds. It needs at least 20.").
- **Result:** the clone appears in My voices with a preview made from a fixed test sentence. **Delete voice** removes the sample and the clone (confirm).
- **States:** tick box not ticked → button disabled with the note "Tick the box to continue".
- **Who:** owner. Editors see "Only the owner can create a voice."

## Providers (one interface, five adapters)
Interface (worker, `studio_worker/voice/base.py`): `list_voices()`, `synthesize(text, voice, settings) -> wav bytes + usage`, `capabilities` (sliders, max chars per call, languages), `price_key`.
| Adapter | Model / endpoint | Compute | Sliders | Max chars per call | Money |
|---|---|---|---|---|---|
| `kokoro` | Kokoro-82M, US English voices: af_heart, af_bella, af_nicole, af_sarah, am_michael, am_adam, am_fenrir, am_puck | gpu | Speed | 1,700 | Free |
| `chatterbox` | Chatterbox (Resemble AI) with the stored sample | gpu | Speed, Style exaggeration, Stability (maps to cfg weight) | 600 (split by sentence inside a paragraph) | Free |
| `elevenlabs` | `POST /v1/text-to-speech/{voice_id}`, model `eleven_multilingual_v2` | cpu | all four | 1,700 | `elevenlabs.tts` — default ₹0 per 1,000 characters (owner's existing plan); characters still counted |
| `google_chirp` | Cloud Text-to-Speech `text:synthesize`, voices `en-US-Chirp3-HD-*` (Charon, Kore, Puck, Fenrir, Aoede, Leda, Orus, Zephyr) | cpu | Speed | 1,700 | `google.chirp3` — free up to 10,00,000 characters a month, then $30 per 10,00,000 |
| `sarvam` | `POST https://api.sarvam.ai/text-to-speech`, model `bulbul:v2`, language `ta-IN` | cpu | Speed (pace) | 1,400 | `sarvam.tts` — ₹15 per 10,000 characters |
- Chunking: one chunk per paragraph; a paragraph longer than the adapter's limit is split at sentence ends. All chunks of a take use identical voice and settings.
- Verify each chunk on the worker: transcribe with faster-whisper; pass if at least 4 of the first 6 normalised words match the text start AND overall word match ≥ 70%; compute MD5 of the audio — two chunks with the same MD5 → both marked "Check this — same audio twice". One automatic redo on a failed check, then "Check this".
- Join: chunks resampled to 48 kHz mono, joined with the chosen pause, saved as WAV (for building) and MP3 192 kbps (for download). No loudness change here (mastering happens once on the finished film, rule 16).
- Jobs: `voice.generate` (gpu or cpu by provider; input: take id, chunk list), `voice.redo_chunk`, `voice.preview` (8-second sample), `voice.clone_check` (sample checks + preview), `voice.list_remote` (ElevenLabs voice list). Chunks are generated in order; progress message "Making voice — paragraph i of n".
- Money: before sending, `reserveSpend('paid', estimate)` where estimate = characters × price; Google subtracts remaining free characters this month (tracked from the ledger's `units`); settle with real characters. Free providers write only a Modal row.
- Key tests added in Settings: ElevenLabs (**Test** lists voices), Google (**Test** makes one word), Sarvam (**Test** makes one word, costs under ₹1 — shown).

## Data
Migration: `supabase/migrations/20261209000400_studio_voice.sql` (not applied by builders).
- `studio.voices`: `id`, `provider text check in ('kokoro','chatterbox','elevenlabs','google_chirp','sarvam')`, `provider_voice_id text`, `name`, `style text`, `accent text`, `language text`, `category text`, `is_paid boolean`, `is_clone boolean default false`, `sample_path text null`, `preview_path text null`, `consent_text text null`, `consent_by uuid null`, `consent_at timestamptz null`, `default_settings jsonb`, `enabled boolean default true`, `created_by`, `created_at`; unique (`provider`,`provider_voice_id`). Seeds: 8 Kokoro voices, 8 Chirp voices, 2 Sarvam Tamil voices (`anushka`, `karun`).
- `studio.voice_favourites`: `member_id`, `voice_id`, primary key both.
- `studio.pronunciations`: `id`, `channel_id uuid null` (null = all), `written text`, `spoken text`.
- `studio.voice_takes`: `id`, `project_id uuid null`, `voice_id`, `settings jsonb`, `language`, `script_text text`, `chars int`, `status text check in ('draft','making','review','ready','failed')`, `wav_path`, `mp3_path`, `duration_seconds numeric`, `chosen boolean default false`, `job_id`, `cost_inr numeric default 0`, `created_by`, `created_at`.
- `studio.voice_chunks`: `id`, `take_id`, `idx int`, `text`, `chars int`, `status text check in ('waiting','making','checking','good','check','failed','changed')`, `audio_path`, `duration_seconds`, `md5 text`, `heard_text text`, `match_percent numeric`, `accepted_by uuid null`, `attempt int default 0`, unique (`take_id`,`idx`).
- `studio.channels.default_voice_id` now points at `studio.voices` (picker replaces the text note).
- `studio.price_table` seeds: `elevenlabs.tts`, `google.chirp3` (free units 1000000), `sarvam.tts`.

## Tasks (build order)
1. Migration + seeds. — Check: local run.
2. Worker: provider interface, `mock` adapter (sine beeps + fixed transcript) and tests for chunking, sentence splitting, join timing.
3. Worker: Kokoro adapter + `voice.generate`/`voice.redo_chunk`/`voice.preview`. — Check: pytest makes a 2-paragraph take locally on CPU (slow is fine) or with the mock when the model cannot load.
4. Worker: verification (first-words + match % + MD5) using faster-whisper `distil-large-v3` for English, `large-v3` for Tamil. — Check: test with a swapped chunk is caught.
5. Worker: Chatterbox adapter + `voice.clone_check`. — Check: mock test; note in README how the main session tests on GPU.
6. Worker: ElevenLabs, Google Chirp, Sarvam adapters with recorded-response tests (no live calls) and `voice.list_remote`.
7. Web: money path for paid voices (estimate, cost tag, confirm at ₹50+, reserve/settle, cap and 80% messages). — Check: unit tests with the cap at ₹10.
8. Web: Voice Studio screen (standalone + project tab), paragraph list, redo, accept, history, downloads.
9. Web: Voices library with preview, filters, favourites, refresh list.
10. Web: Create a Voice (owner only; consent stored with name, time, exact sentence). — Check: server refuses without the tick and refuses editors.
11. Settings Test buttons for the three voice keys. Channel profile voice picker.
12. Playwright smoke at 380 px and 1280 px for the three screens.

## Acceptance checklist
- I paste a script, press Generate, and watch "paragraph 3 of 14" move.
- Every paragraph gets a "Good" tick, or tells me what it heard instead.
- I can redo paragraph 5 alone and the full voiceover updates.
- I can download the MP3.
- A paid voice shows its cost in ₹ before it runs; without its key it says "Not connected yet".
- When the month's limit is reached, paid voices stop and free ones still work.
- I can create my own voice only after ticking the permission box.
- The Voices page plays a preview for each voice.

## Out of scope
- Uploading a finished voiceover and checking it (Phase 5).
- Word timings, captions (Phase 5).
- Voice changing, dubbing, multi-speaker dialogue.
- ElevenLabs voice cloning (only Chatterbox cloning is built).
- Decible integration (the owner keeps using Decible by hand and uploads the result).

## Assumptions
- A4.1 (Assumed) Eight Kokoro US voices and eight Google Chirp 3 HD voices are seeded as listed; the owner can hide any.
- A4.2 (Assumed) ElevenLabs is priced at ₹0 against the cap because it runs on the owner's existing plan; characters are still counted and the owner can set a price.
- A4.3 (Assumed) Sarvam price ₹15 per 10,000 characters and Google Chirp $30 per 10,00,000 characters after the free 10,00,000; editable later in Usage.
- A4.4 (Assumed) Google voice uses a simple API key (not a service-account file).
- A4.5 (Assumed) A chunk passes when 4 of its first 6 words and 70% of all words match what was heard.
- A4.6 (Assumed) Default pause between paragraphs is 0.35 seconds.
- A4.7 (Assumed) Only the owner can create or delete a cloned voice; editors may use it.
- A4.8 (Assumed) Voice sample must be 20–60 seconds; the 8-second previews and the sample are kept (not deleted at 24 hours).
- A4.9 (Assumed) Sarvam model `bulbul:v2` with voices Anushka and Karun; ElevenLabs model `eleven_multilingual_v2`.
- A4.10 (Assumed) Speech-check models: faster-whisper `distil-large-v3` (English) and `large-v3` (Tamil).

## Decided during build

- Chunking runs in the app (so the paragraph rows exist before the job starts) and is mirrored in the worker; both are checked against shared test cases in `shared/voice-chunking-vectors.json`. Sentences do not split after "Mr.", "vs." and similar. "Paragraph i of n" counts chunks, so a very long paragraph that is split counts as two.
- Paid voices reserve the estimate × 1.2 (room for one automatic redo). The worker never sends more characters than that; if the automatic redo would go over, it is skipped and the paragraph shows "Check this" instead.
- The worker works out the real cost from the price sent with the job; the ledger now also stores characters (`units`), so Google's free 10,00,000 characters a month are counted from the ledger. Small edits to Phase 3 files made this possible: progress can carry one paragraph's state (`detail`), and settling money passes the characters.
- Extra columns: `voice_takes.peaks` (waveform drawn without a new library) and `voice_chunks.paragraph` / `check_note`.
- Recording check (`voice.clone_check`) finishes as "done" with a list of problems (each with the measured number) rather than as a failed job. The raw upload goes to `voices/<id>/upload.<ext>`; when it passes, the clean copy and preview are kept and the raw upload is deleted; when it fails, the voice is removed again.
- A clone is saved hidden until its check passes. If the check job itself fails, the screen removes it again.
- Settings → Test for voice keys runs as a new worker job `voice.key_test` (cpu). faster-whisper is added to the cpu worker image so paid voices are checked on the cpu pool.
- Chatterbox speed is applied after generation (ffmpeg atempo).
- The pronunciation list starts empty; the channel's brand spellings are offered as suggestions in the dialog.
- A failed or stopped job marks its unfinished paragraphs Failed the next time the take is opened.
- Standalone takes are seen by whoever made them and the owner; takes inside a video are seen by all members.
- Play/download links are made only when Play or Download is pressed.
- "Edit script" after generating rebuilds the text from the paragraphs.
- Voices: paid services without a key show one grey card each; ElevenLabs voices no longer on the account are hidden (not deleted) after Refresh list. Recording in the browser saves WebM/Ogg, which the worker reads.
- Channel profile: the voice picker sets `default_voice_id`; the old text note stays as an optional "Voice note". The server checks the voice exists and speaks the channel's language.
- Two older Playwright checks were updated for this phase (/voice is no longer "coming later"; Settings has more Test buttons).

### Blocked (switched off until set up)
- Voice model weights (Kokoro, Chatterbox, faster-whisper) cannot be downloaded in the build sandbox, so worker tests use the mock voice (`VOICE_MOCK=1`). worker/README.md says how to test the real models on the GPU.
- The worker is not deployed to Modal, so Generate/Preview/Create show "Not connected yet — add your key in Settings".
- ElevenLabs, Google and Sarvam keys are not saved: their voices are hidden and show "Not connected yet". Adapters are tested against recorded responses only.
- Migration 20261209000400 is written but not applied (main session).

