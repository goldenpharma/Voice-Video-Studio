# Phase 14 — Shorts cutter

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** A tool that finds the best 30–60 second moments in a finished video and turns each into a tall (9:16) Short with big captions.
**What you'll see:** A list of suggested moments, each with a start and end time, the opening line and a reason ("starts with a question, ends on a punchline"). Pick the ones you like, adjust the edges, choose a caption style, and press **Make Shorts**.
**Who uses it:** Editors and you.
**Why it helps:** Shorts bring viewers to the long video, and making them by hand is slow.
**Needs from you:** Nothing.

## Goal
From a built project video or an Edit-by-text export, a member can get suggested 30–60 s moments, reframe to 1080×1920, burn captions, and download finished Shorts.

## Who uses it
Owner and editors, desktop; picking moments also works on a phone.

## Business rules involved
- Rule 14: "SRT and burned-in captions remain available as downloads / for Shorts."
- Rule 16 (−14 LUFS, true peak −1.5 dB, 50 ms match) applies to each Short.
- Rule 6 (Shorts are finished videos: deleted after 24 hours).
- Rule 3 (no "AI illustration" labels).
- Rule 17: "Every cut lands on a pause in the voice." (Short start and end snap to pauses.)
- Approved plan phase 6: "Shorts cutter: picks the best 30–60 second moments, reframes to 9:16 and adds captions."
- Content rules still in force apply to any Claude-suggested title text.

## Screens

### 1. Shorts — `/shorts` (sidebar) and project → Build tab → **Cut Shorts**
- **Start (sidebar route):** choose a source: a project with a full video (cards with title, length, delete countdown) or an Edit-by-text export. Empty: "No finished videos right now. Build a video first — videos are kept for 24 hours."
- **Moments page — `/shorts/[sourceId]`:**
  - **Top:** source title and length; button **Find moments** (free, automatic) and **Ask Claude to pick** (optional, cost tag, Claude meter); "How many?" (default 5, max 10).
  - **Moments list (cards):** tick box; rank; time range ("3:12–3:54 · 42 s"); the first sentence in bold and the last sentence; reason line; a mini player that plays just that range; **Adjust** (two handles on a small waveform that snap to pauses; length shown live; must stay 15–60 s, amber outside 30–60 s); title box (pre-filled with the first sentence shortened to 60 characters; editable; content check).
  - **Add my own:** enter start and end times or drag on the full waveform.
  - **Right panel (desktop) / below (phone) — "Look":** Framing: **Fit** (whole 16:9 picture across the width in the upper-middle, background from the look: paper for doodle and cards, dark for maps, blurred copy for painted/recordings) or **Fill** (crop to full height; a focus slider left–centre–right per moment, with "Follow the action" auto option for built projects); Captions: style picker (default **Bold pop**), size L, position lower third; "Show the channel name at the top" switch (default on, small text); "Sound effects from the long video" kept as they are; music follows the source.
  - **Preview:** a 9:16 still for the selected moment updates as options change.
  - **Primary button:** **Make Shorts (3)**.
- **Results (same page, "Made" tab):** a grid of tall cards with a player, title, length, delete countdown, **Download MP4**, **Copy title**, **Make again**. Button **Download all** (one zip made by the worker).
- **States:** finding → "Looking for good moments…"; none found → "No clear 30–60 second moments. Add your own with 'Add my own'."; source expired → "This video was deleted after 24 hours. Rebuild it to cut Shorts."; a Short failing twice → "This Short could not be made." / "Try this instead: move its start or end to a different pause and try again."; worker missing → NotConnected.
- **Phone:** moments list one column; Look options in a bottom sheet; previews full width.
- **Who:** all members. Shorts are downloads only in this phase (scheduling Shorts on YouTube is out of scope).

## How it works
- **Finding moments (job `shorts.find`, cpu, free):** uses the sentence timings and pauses (project alignment, or Edit-by-text words). Candidate windows start at a chapter start or at a sentence that follows a pause ≥ 0.5 s, and end at a sentence end followed by a pause ≥ 0.4 s, with length 30–60 s. Score (0–100) = hook (first sentence is a question, contains a number, or contains a contrast word such as "but", "yet", "until", "except": +25 each up to 40) + self-contained (does not start with a pronoun/connector like "It", "They", "This", "So", "And": +20) + ending strength (last sentence ≤ 14 words or ends a chapter: +15) + pace (words per second near the video average: +10) + visual variety for built projects (≥ 6 scenes in the window: +15). Overlapping windows: keep the higher score. Returns the top N with the reason built from the parts that scored.
- **Ask Claude (job `llm.shorts_pick`, optional):** sends the timed sentence list and candidate windows; Claude returns ranked picks with a one-line reason and a title under 60 characters; cost shown first; `claude` meter; content check on titles.
- **Rendering (job `shorts.render`, cpu, one job for all picked moments, each moment a sub-step in progress "Making Short 2 of 3"):**
  - Output 1080×1920, 30 fps, H.264 crf 20, AAC 192 kbps, max 60 s.
  - **Fit:** source 16:9 scaled to 1080×608, placed with its top at y=420; background by look (paper 250,249,246 / cards 246,245,241 / dark 14,16,22 / blurred-and-darkened source for others); channel name at y=250; captions centred around y=1,300.
  - **Fill:** crop a 608×1080 window (from 1920×1080) scaled ×1.777 to 1080×1920, x-position from the focus slider; "Follow the action" (built projects only) picks the x-centre per scene from the bounding box of that scene's items (from the scene spec), eased between scenes.
  - Captions burned with the Phase 5 drawing (word timings shifted to the Short's start; caption overrides respected).
  - Audio cut at the pauses with 30 ms fades in/out; one `loudnorm` pass per Short (−14 LUFS, −1.5 dB TP); video/audio within 50 ms.
  - First frame is never blank: if the Short starts on a scene's first frame, start 0.2 s into that scene's animation by pre-rolling the picture only.
- Finished Shorts are `final` files (24 hours). `shorts.zip` (cpu) makes the "Download all" zip.

## Data
Migration: `supabase/migrations/20261209001400_studio_shorts.sql` (not applied by builders).
- `studio.short_sources`: `id`, `project_id uuid null`, `render_id uuid null`, `text_edit_export_id uuid null`, `title text`, `created_by`, `created_at`.
- `studio.shorts`: `id`, `source_id`, `rank int`, `t0 numeric`, `t1 numeric`, `score int`, `reason text`, `picked_by text check in ('auto','claude','manual')`, `title text`, `framing text check in ('fit','fill')`, `focus numeric default 0.5`, `follow_action boolean default false`, `caption_style_id uuid`, `show_channel_name boolean default true`, `selected boolean default false`, `status text check in ('suggested','making','ready','failed')`, `video_path text null`, `duration_seconds numeric`, `lufs numeric`, `job_id uuid null`, `created_at`.

## Tasks (build order)
1. Migration.
2. Worker: `shorts.find` scorer with unit tests on a fixture alignment (expected top picks; all edges on pauses; no overlaps; lengths 30–60 s).
3. Worker: `shorts.render` Fit and Fill, captions, audio fades, mastering, 50 ms check; `shorts.zip`. — Check: output is exactly 1080×1920, ≤ 60 s, LUFS in range; snapshot stills for each background type.
4. Worker: "Follow the action" focus from scene specs; `llm.shorts_pick` with mock.
5. Web: source picker and moments page (list, mini players using the source video with range limits, Adjust handles snapping to pauses, Add my own).
6. Web: Look panel with live 9:16 still preview (job `render.scene_stills` variant `shorts.still`).
7. Web: Make Shorts flow, Made tab, downloads, Download all.
8. Entry points: project Build tab **Cut Shorts**, Edit-by-text **Send to Shorts**.
9. Playwright smoke at 380 px and 1280 px.

## Acceptance checklist
- From a finished video I press "Find moments" and get about 5 suggestions of 30–60 seconds with a reason each.
- I can play each one, and move its start and end — they only stop at pauses.
- I can choose "Fit" or "Fill" and see a tall preview.
- The Shorts come out tall (9:16) with big captions in time with the words.
- Each Short's sound is as loud as the long video.
- I can download each Short, or all in one go, and I'm told when they will be deleted.

## Out of scope
- Uploading or scheduling Shorts on YouTube (download only; the upload skill route stays manual for Shorts).
- Re-drawing scenes in a true vertical layout; face tracking; auto-emoji or sticker effects.
- Shorts longer than 60 seconds.
- Thumbnails for Shorts.

## Assumptions
- A14.1 (Assumed) Moments are picked by a free scoring rule first; asking Claude is optional and charged to the Claude meter.
- A14.2 (Assumed) Default number of suggestions is 5 (maximum 10); allowed length 15–60 s with 30–60 s as the target.
- A14.3 (Assumed) Reframing is "Fit" (whole picture on a tall background) or "Fill" (cropped), not a redrawn vertical layout; Fit is the default for doodle, cards and maps looks.
- A14.4 (Assumed) Default Shorts caption style is "Bold pop", large, in the lower third, with the channel name shown at the top.
- A14.5 (Assumed) Shorts are downloads only; they are not uploaded or scheduled by the app.

## Decided during build
- Cut points: a Short starts 0.25 s before the voice comes back inside a pause (or at the pause's start) and ends 0.3 s after the voice stops (or at the pause's end); the video's very start and end also count. Worker and web share `shared/shorts-vectors.json`.
- Extra columns beyond the plan's list: `short_sources` keeps the video path, length, look, channel name, burned-captions flag, timed sentences, pauses, caption words, scene times/specs, the Look options and the find/pick/zip job ids and zip path; `shorts` keeps first/last line, caption options, true peak, auto checks and `updated_at`. `text_edit_exports` gets `words` and `pauses` on the export's own clock (the export job now returns them).
- Sentences of a built video are stored as their spoken spans (first word to last word), not the edit's back-to-back sentence times, so the scorer can see the pauses between them.
- Each Short is mastered with the Phase 9 two-pass master and must measure −13 to −15 LUFS with a true peak ≤ −1.4 dB (the Phase 9 tolerance); picture and sound within 50 ms.
- A Short that fails is tried once more inside the same job; after two failures it shows the red "could not be made" card while the others still finish.
- Fill uses a scale-to-cover crop of any source size; Fit centres the picture on the 608 px band at y=420. "Follow the action" uses the scene spec's own x / highlight hints, else the centre of what is drawn on the scene's middle frame, eased over 0.6 s.
- The Look panel's still is framed from the finished video (job `render.scene_stills`, variant `shorts.still`), drawn a second after the last change; it uses the first ticked moment (or one picked from a list).
- Captions are drawn as for a 1080-wide frame and centred at y=1,300 (lower third); position is fixed, size S/M/L (default L). On Fill the channel name is white with an outline.
- Default framing: Fit for doodle, cards and maps; Fill for painted videos and recordings (A14.3).
- Adjust shows a strip of the voice's pauses with two snapping sliders and "one pause earlier / later" buttons instead of an audio waveform (no waveform data for exports); "Add my own" takes typed times (no drag on a full waveform).
- "Find moments" (and Claude's pick) replaces unticked suggestions; ticked, hand-added and made moments stay, and new ones that overlap them are skipped.
- Moving the edges of a made Short sets it back to a suggestion (its old file still deletes itself after 24 hours). Titles up to 100 characters (YouTube's limit), pre-filled at 60; Claude titles that break the content rules are replaced by the first line.
- A source video that already has burned-in captions shows an amber note (the Shorts add their own big captions).
- "Download all" offers the zip only while it holds exactly the Shorts made now; otherwise it makes a new one.
- Phase 13 review fixes done in this phase (commit "Phase 13 fix: …"): re-voice of a built video only for one whole, unchanged voiceover sentence; phone taps play without seeking on scroll and words are 44 px targets; cuts stay inside short pauses (exact audio cuts, picture frames rounded cumulatively, tested with a 20 ms gap); the export and Shorts loudness check use the Phase 9 peak tolerance (≤ −1.4 dB measured).
