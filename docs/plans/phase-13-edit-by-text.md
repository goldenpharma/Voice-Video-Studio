# Phase 13 — Edit by text

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** Edit a video by editing its words, like Descript. Delete a sentence from the text and it is cut from the video.
**What you'll see:** Your video on one side and everything spoken in it as text on the other. Select words and press Delete to cut them. Buttons remove all the "um"s and the long pauses in one go. You can also re-voice one sentence.
**Who uses it:** Editors and you — mainly for screen recordings (Computer World, Golden Pharma, Prompt To Frame test runs) and for small fixes to built videos.
**Why it helps:** Cleaning a 20-minute recording takes minutes, without learning a video editor.
**Needs from you:** Nothing new.

## Goal
A member can upload any recording (or open a built video), get a word-timed transcript, cut by deleting words, remove fillers and long pauses, re-voice one sentence, and export a mastered MP4.

## Who uses it
Owner and editors, desktop. Phone: read the transcript and play; cutting needs a wider screen.

## Business rules involved
- Rule 6: "Finished videos and intermediate media are deleted automatically 24 hours after they are made."
- Rule 9 (cloned voice only with permission — re-voice uses existing voices only).
- Rule 4 and cost rules (re-voicing with a paid voice shows its cost and goes through the budget check).
- Rule 16: "Loudness: master every finished video to about −14 LUFS integrated, true peak −1.5 dB. Video and audio duration must match within 50 ms."
- Rule 14 (SRT and burned captions remain available as downloads).
- Approved plan phase 5: "Edit by text: any video, including screen recordings, gets a transcript. Delete words to cut the video, remove ums and long pauses, and re-voice one sentence."
- Build decisions: "Scrub frames for private data."

## Screens

### 1. Edit by text — `/edit-by-text` (sidebar)
- **Layout:** heading + line "Upload a recording, then edit it like a document."; **Upload a recording** (MP4/MOV/WebM/MKV or audio-only MP3/WAV/M4A, up to 2 GB; language picker English (United States) / Tamil); list of recent edits as cards (name, length, "saved 3 min", delete countdown, state: Reading / Ready to edit / Exporting / Exported).
- **Empty:** "No recordings yet. Upload a screen recording or a video to start."

### 2. Editor — `/edit-by-text/[id]` (also reached from a project's Build tab → **Edit this video by text**)
- **Desktop layout:** left 55%: transcript as flowing text in paragraphs (new paragraph at pauses over 1.2 s), each word clickable; cut words shown struck-through in grey (still visible, so they can be restored); filler words tinted amber; long pauses shown as a small chip "· 2.4 s ·". Right 45%: video player on top that plays the *edited* version (skips cuts live in the browser), below it a summary: "Original 21:40 → Now 18:05 · 143 cuts".
- **Top toolbar:** Undo, Redo, **Remove filler words** (dialog: tick list of fillers found with counts — um, uh, er, ah, hmm, "you know", "I mean", "like" (off by default), "sort of" (off by default) → **Remove 63**), **Shorten pauses** (dialog: "Shorten pauses longer than [0.8] s to [0.4] s" → shows how many and the time saved), **Find** (search words), **Captions** (style picker; burn-in On/Off), **Export video** (primary).
- **Actions on a selection:** **Cut** (Delete/Backspace key), **Restore** (on struck-through text), **Play from here**, **Fix word** (corrects the transcript/caption text only), **Re-voice this sentence** (only when one whole sentence is selected).
- **Re-voice dialog:** shows the sentence in an editable box; voice picker (defaults: for a built project, the project's voice; for an upload, the owner's cloned voice if one exists, else the first free voice); cost tag (Free or ₹); **Make new audio** → plays the new line; **Use it**. The picture for that sentence is kept and stretched or squeezed to fit the new length if the change is within 0.8×–1.25×; beyond that the last frame is held (longer) or the picture is trimmed (shorter). For built projects it instead says: "This sentence belongs to a built video. Re-voicing it will re-time scenes 14–16 and rebuild them." and, on confirm, replaces the audio in the project voiceover (Phase 5 splice), re-runs timings and marks those scenes changed for rebuild.
- **Export:** dialog with the summary, options "Even out the loudness" (always on, shown ticked and greyed), "Burn captions" (off by default), "Also give me the SRT" (on); **Export**. Progress "Cutting and joining — 40%". Result: player, **Download MP4**, **Download SRT**, delete countdown, and **Send to Shorts** (Phase 14).
- **Private-data tick** before the first export of an uploaded recording: "I checked this recording for private details (emails, phone numbers, prices, keys)."
- **Phone:** player first, transcript under it (read and play only); a line "Cutting works on a wider screen."
- **States:** reading the recording → progress "Listening — 12 of 21 minutes"; no speech found → "No speech found. Is this the right file?"; file expired → "This recording was deleted after 24 hours. Upload it again — your cuts are saved and will be re-applied if the file is the same."; export failed twice → "The video could not be exported." / "Try this instead: restore the last few cuts and export again, or upload the recording as MP4."; worker missing → NotConnected.
- **Who:** all members.

## How it works
- **Ingest job `edit.ingest` (gpu):** probe; extract audio 16 kHz; faster-whisper with word timestamps and VAD, fillers kept (prompted so "um/uh" are transcribed); silence map (`silencedetect -35dB d=0.3`); make a 720p proxy MP4 (H.264, keyframe every 0.5 s) for smooth skipping in the browser, a poster and audio peaks. Stores transcript words (small record, kept) and proxy (working file).
- **Edit model:** a list of keep-ranges over the source timeline derived from: cut word ranges (cut from the end of the previous kept word to the start of the next kept word, placed at the nearest low-energy point within ±80 ms), pause shortenings (remove the middle of the pause, keep the chosen length split evenly both sides), and re-voice replacements. The browser player plays the proxy and jumps over removed ranges.
- **Export job `edit.export` (cpu):** cut from the ORIGINAL file with frame-accurate re-encode (`trim`/`atrim` + `concat` filter graph built in chunks of 100 ranges), 10 ms audio crossfades at every join, video `libx264 -crf 20` at source resolution capped at 1920×1080 and source frame rate (capped at 60), optional burned captions (Phase 5 drawing), then one `loudnorm` pass to −14 LUFS / −1.5 dB TP, AAC 192 kbps; checks video = audio within 50 ms; writes SRT re-timed to the edited timeline. Output is a `final` file (24 hours).
- **Re-voice job `edit.revoice` (gpu/cpu by voice):** uses the Phase 4 provider interface for one sentence; verification as in Phase 4; loudness-matched to the surrounding 5 s of speech (±1 dB).
- **Fillers:** matched on normalised words/phrases from `shared/fillers.json` (English list above; Tamil list empty at launch).
- **Built videos:** opening a project's full render in this editor works the same for cuts; the export is a new final file tagged "edited" and the project's Check tab re-runs automatic checks on it; chapter times and SRT are re-timed. Cutting inside a built video never changes the project's scene plan.
- **Undo/redo:** same command-stack pattern as Phase 12, saved per edit session.

## Data
Migration: `supabase/migrations/20261209001300_studio_text_edit.sql` (not applied by builders).
- `studio.text_edits`: `id`, `project_id uuid null`, `source_kind text check in ('upload','render')`, `source_asset_id uuid null`, `source_render_id uuid null`, `name text`, `language text`, `duration_seconds numeric`, `status text check in ('reading','ready','exporting','exported','failed')`, `words jsonb` (list of {w,s,e,filler}), `pauses jsonb`, `proxy_path`, `peaks_path`, `source_fingerprint text` (size + duration + first-MB hash, to re-attach the same file after expiry), `private_checked_by uuid null`, `created_by`, `created_at`, `updated_at`.
- `studio.text_edit_ops`: `id`, `edit_id`, `seq bigint`, `op jsonb` (`cut`, `restore`, `shorten_pauses`, `remove_fillers`, `fix_word`, `revoice`), `inverse jsonb`, `undone boolean default false`, `created_by`, `created_at`.
- `studio.text_edit_revoices`: `id`, `edit_id`, `sentence_from int`, `sentence_to int`, `new_text text`, `voice_id`, `audio_path`, `duration_seconds numeric`, `cost_inr numeric`, `created_at`.
- `studio.text_edit_exports`: `id`, `edit_id`, `video_path`, `srt_path`, `duration_seconds`, `lufs`, `cuts int`, `job_id`, `created_at`.

## Tasks (build order)
1. Migration; `shared/fillers.json`.
2. Worker: `edit.ingest` (transcript with fillers, pauses, proxy, peaks). — Check: fixture recording with planted "um"s and a 3-second pause is detected.
3. Keep-range calculator (shared logic in TypeScript and Python with the same test vectors in `shared/edit-vectors.json`). — Check: cuts, pause shortening and overlaps produce identical ranges on both sides.
4. Worker: `edit.export` with crossfades, mastering, SRT re-timing, 50 ms check. — Check: exported fixture length equals the sum of keep-ranges within one frame; LUFS in range; no click at joins (peak-difference test at join points).
5. Worker: `edit.revoice` + picture retime/hold logic.
6. Web: list page + upload + ingest progress.
7. Web: editor — transcript rendering (virtualised for 10,000+ words), selection, cut/restore, live skip playback on the proxy, summary line.
8. Web: Remove filler words and Shorten pauses dialogs; Find; Fix word; Captions.
9. Web: Re-voice dialog with money path; built-project path wired to Phase 5 splice and scene "changed" marks.
10. Web: Export dialog, private-data tick, results, re-attach after expiry by fingerprint.
11. Undo/redo; Playwright smoke; phone read-only view.

## Acceptance checklist
- I upload a screen recording and get its words as text.
- I select a sentence, press Delete, and the video skips it when I play.
- "Remove filler words" shows me how many it found before removing them.
- "Shorten pauses" tells me how much time it will save.
- I can re-voice one sentence and hear it before using it; a paid voice shows its cost.
- Export gives me an MP4 with even loudness and a subtitle file.
- I can restore something I cut, and undo and redo work.

## Out of scope
- Multi-track editing, adding B-roll or pictures over a recording, zooms, cursor effects.
- Speaker labels; translation; "overdub" of whole paragraphs (one sentence at a time only).
- Noise removal / studio-sound clean-up.
- Screen recording inside the app.

## Assumptions
- A13.1 (Assumed) Default filler list: um, uh, er, ah, hmm, "you know", "I mean"; "like" and "sort of" are offered but unticked.
- A13.2 (Assumed) Pause shortening defaults: pauses over 0.8 s become 0.4 s; both numbers adjustable.
- A13.3 (Assumed) When a re-voiced sentence is a different length, the picture is stretched or squeezed up to 0.8×–1.25×, otherwise held or trimmed.
- A13.4 (Assumed) Re-voicing inside a built project re-times and rebuilds the affected scenes rather than patching the finished file.
- A13.5 (Assumed) Uploads up to 2 GB; export keeps source resolution up to 1080p.
- A13.6 (Assumed) Cut lists are kept (small records) so they can be re-applied if the same file is uploaded again after the 24-hour deletion.
- A13.7 (Assumed) Tamil recordings can be cut by text, but automatic filler removal starts with English only.

## Decided during build
- Cut edges sit in the middle of a pause, then snap to the quietest 5 ms within ±80 ms; only silence-confirmed pauses count as pauses (rule 17).
- Joins use a 10 ms length-preserving crossfade so cuts never click and the sound stays exactly the planned length.
- Same-file re-attach uses a fingerprint (file size + hash of the first 1 MiB) and keeps the old words without listening again.
- Built project videos use the voiceover's own word timings (no second listen); their export runs its own loudness and sync checks and is not fed to the project's Check tab.
- Re-voicing a sentence of a built video goes through the Phase 4 splice and adds an activity note naming the scenes to re-time; scenes are rebuilt by the normal new-voiceover flow (A13.4).
- In the browser preview the picture holds still while a re-voiced line plays; the export does the real stretch/hold/trim.
- Burned captions are drawn as picture overlays, one per caption state; the Phase 12 caption word fixes now reach burned-in captions and SRT for full renders and text-edit exports. A sound-only remix keeps the old burned captions until the next rebuild.
- "Send to Shorts" is shown but switched off until Phase 14.
- Uploaded source recordings follow the normal working-file setting (deleted after 24 hours); only the cut list and words are kept.
- Export decodes the whole sound track in memory; fine for recordings up to about an hour, may need chunking for very long files.
- Undo/redo history is capped at 200 steps per recording; a new edit after undo drops the redo branch.
- Phase 12 review fixes made at the start of this phase: approvals compare against hashes since the owner's approval; a full build is refused when more than 1 in 10 scenes changed ("build a new 2-minute sample"); phone scene tiles are at least 44 px; Undo/Redo/Play buttons are at least 44 px; undo/redo run the same hard plan checks as edits.
