# Phase 12 — Timeline editor

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** One screen to watch the built video and fix any scene, like the Viducer editor you know.
**What you'll see:** The video in the middle. Under it a strip of small numbered scene pictures, each showing its seconds, a row of caption words, and the wavy line of the voice. Click a scene to change its picture or text, or ask for it to be redone. Buttons for Undo, Redo, Captions, Add music, Add sound effects and Add media.
**Who uses it:** Editors and you.
**Why it helps:** Fixing one wrong scene takes a minute instead of rebuilding the whole plan.
**Needs from you:** Nothing.

## Goal
After a sample or full build, a member can review the film on a timeline, select any scene, change or regenerate its visual, adjust captions, sound effects and music, undo/redo changes, and rebuild only what changed.

## Who uses it
Owner and editors, desktop. On a phone the editor is view-and-comment only (watch, tap a scene, read its details, leave a note); editing needs a wider screen.

## Business rules involved
- Rule 17: "No still image on screen longer than ~12 s. Every cut lands on a pause in the voice."
- Rule 16 (loudness, 50 ms match) — every rebuild goes through the same mastering and checks.
- Rule 2, rule 3, rule 5 and the content rules — the same checks as the scene panel apply to every edit here.
- Rule 6 — rebuilt videos get a fresh 24-hour clock; old versions are deleted at once.
- Build decisions (interface reference): "Project editor: top bar with title + duration, Download and Chat buttons, close; one-line status … and a hint line ('Select a scene to ask for a change'); centred video preview; toolbar (undo/redo, play, time, Captions, Add music, Add sound effects, Add media, zoom); timeline with numbered scene thumbnails each showing its seconds, a row of caption word chips, and a voiceover waveform row." — layout learned, branding not copied.
- Build decisions: music "off by default per project"; "Auto-duck music under the voice (about −18 to −22 dB below narration), fade in/out; keep the licence/credit with the project."
- Build decisions: only the owner approves the scene plan and sample — large edits after approval re-open the stop (rule from Phase 7).

## Screens

### 1. Editor — `/projects/[id]/editor` (button **Open editor** on the Build tab and on each project card menu)
- **Top bar:** back to project; title; total length ("9:21"); status line in plain words ("Your video is ready to download" / "3 scenes changed — rebuild to see them" / "Building — scene 12 of 61"); buttons **Rebuild changes** (primary when there are changes), **Download** (current video), **Notes** (opens a side drawer of comments per scene — replaces a chat button), close (X).
- **Hint line:** "Select a scene to change it."
- **Centre:** video player (the latest sample or full render) with large play button; if scenes changed since the render, changed scenes show a striped "Changed — not rebuilt yet" overlay with a still preview of the new version.
- **Toolbar (under the player):** Undo, Redo, Play/Pause, time "1:14 / 9:21", **Captions** (opens the caption style popover from Phase 5 + per-word fixes), **Add music** (opens the music popover — same controls as the Build tab's Sound card: Off/On, upload with rights tick and credit, make a track with cost tag, level −18 to −22 dB under the voice, fades, loop), **Add sound effects** (pick an effect and drop it on the selected scene at the playhead; list of effects on the scene with remove), **Add media** (opens the Photos panel for the selected scene: search / upload / paste link / AI picture), zoom slider (fit ↔ 1 s = 120 px).
- **Timeline (scrolls sideways inside its own box), three rows:**
  1. Scene strip: numbered thumbnails (one late frame per scene), width proportional to length, each with its seconds ("4.1s") and a small icon for its kind; chapter markers as labelled flags; a red dot on scenes with a problem (needs media, longer than 12 s, content/spelling flag).
  2. Caption words: chips for each word at its time; click a chip to fix its spelling (changes captions/SRT only, not the voice) ; right-click/long-press → "Start new caption here".
  3. Voice waveform with pause bands shaded; if music is on, a thin second line for the music with its fades drawn.
  A playhead line crosses all rows; clicking anywhere seeks.
- **Right panel (360 px) when a scene is selected:** scene number, time, spoken words; the Phase 7 edit form for its kind (and Phase 10/11 forms); **Change visual** quick choices (Photo / Drawn / Text card / AI picture / AI clip) ; **Ask Claude to redo this scene** (hint box, cost tag); **Preview this scene** (3 stills); **Split at playhead** (only enabled when the playhead is in a pause; otherwise it says "Move to a pause to split") ; **Merge with next**; drag the scene's right edge in the strip to move the cut — it snaps to pauses only; **Reset this scene** (back to the approved plan version).
- **Rebuild:** **Rebuild changes** redraws only changed scenes, re-joins, re-masters, re-runs automatic checks; progress in the status line; when done the player reloads. A rebuild of the sample after approval, or of the full film, follows the Phase 7/9 rule: small edits do not need new approval; changes over 10% of scenes or a look change re-open the owner's stop.
- **Undo/redo:** every edit (scene fields, split/merge/cut move, caption word fix, sfx add/remove, music settings) is one step; Ctrl+Z / Ctrl+Shift+Z; history kept for the project (last 200 steps) and survives reload. Paid generations are not un-spent by undo (the picture stays in the scene's past results).
- **Notes drawer:** per-scene comments with name and time; "Resolve"; unresolved count shown on the project card. Used by the owner to ask for changes at STOP 2 ("scene 14: wrong phone").
- **Phone (380 px):** player on top; scene strip (swipe sideways); tapping a scene opens a bottom sheet with its details, stills and a note box; toolbar shows only Play, time and Notes; a line says "Editing works on a wider screen."
- **States:** no render yet → the editor opens on stills only: "No video yet. This shows the plan as pictures. Build the 2-minute sample to watch it."; render expired → "The video was deleted after 24 hours. Rebuild to watch again." with **Rebuild**; loading → skeleton strip; save error → toast "Could not save that change. Check your internet." and the change is rolled back; rebuild failed twice → the Phase 9 failure card naming the scene.
- **Who:** all members can edit; approvals stay on the Build tab (owner only).

## How it works
- **State:** `zustand` store with a command stack; each command has `do`/`undo` patches against scenes, caption overrides, sfx lists and project sound settings; every command is saved through one server action `applyEdit(projectId, patch)` that validates with the Phase 7 validators (pause snapping, 12-second rule, clip cap, content check, rule-2 product check) and appends to `scene_revisions`. Undo applies the inverse patch through the same action.
- **Thumbnails:** produced during renders (one late frame per scene, 320×180 JPEG, about 15 KB) and by `render.scene_stills` for changed scenes; stored as `working` files; `scenes.thumb_path`.
- **Waveform:** peaks file (JSON, 20 points per second) made by `voice.intake` in Phase 5 (added here as a small job `audio.peaks` for existing voiceovers and music); drawn with `wavesurfer.js` using precomputed peaks so the browser does not download the full WAV for drawing (keeps Supabase data transfer low). Playback uses the rendered MP4.
- **Changed detection:** a scene is "changed" when its `spec_hash` differs from the hash recorded in the latest render (`renders.scene_hashes`).
- **Rebuild job:** `render.full`/`render.sample` with the cache (Phase 9) — only changed scenes are drawn. If only audio settings changed (music/sfx), job `render.remix` (cpu) re-mixes and re-masters without drawing.
- **Caption word fixes:** stored as overrides keyed by word index; applied to SRT, burned captions and the clean transcript warning ("3 caption words were fixed by hand").
- **Keyboard:** Space play/pause; ←/→ previous/next scene; S split; Delete does nothing (scenes cannot be deleted, only merged — the voice must stay covered).

## Data
Migration: `supabase/migrations/20261209001200_studio_editor.sql` (not applied by builders).
- `studio.scene_revisions`: `id`, `project_id`, `seq bigint`, `patch jsonb`, `inverse jsonb`, `label text` (plain words, e.g. "Changed photo on scene 14"), `undone boolean default false`, `created_by`, `created_at`; unique (`project_id`,`seq`).
- `studio.scene_notes`: `id`, `project_id`, `scene_id`, `text`, `resolved boolean default false`, `created_by`, `created_at`, `resolved_by`, `resolved_at`.
- `studio.caption_overrides`: `project_id`, `word_index int`, `text text`, `new_cue boolean default false`, primary key (`project_id`,`word_index`).
- `studio.scene_sfx` is NOT a table — effects stay in `scenes.spec.sfx`.
- `studio.renders` adds `scene_hashes jsonb`; `studio.voiceovers` adds `peaks_path text`; `studio.music_tracks` adds `peaks_path text`.

## Tasks (build order)
1. Migration.
2. Worker: `audio.peaks`, `render.remix`; record `scene_hashes` and per-scene thumbnails in render jobs. — Check: remix leaves the video stream byte-identical and passes loudness.
3. Web: `applyEdit` server action with validators, revision log and inverse patches. — Check: unit tests: do → undo → redo returns identical scene data for each command type; a cut dragged off a pause is refused.
4. Web: editor shell (top bar, player, toolbar, three-row timeline with zoom and playhead, proportional widths). — Check: 600 scenes scroll smoothly (virtualised strip); timeline is the only horizontally scrolling box.
5. Web: scene selection panel reusing Phase 7/10/11 forms; change visual; split/merge/drag cut with pause snapping; reset scene.
6. Web: Captions popover + word fixes; Add sound effects; Add music popover (shares the Build tab component, including the rights tick, credit fields and cost tag); Add media.
7. Web: changed overlay, Rebuild changes, status line, approval re-open rule.
8. Web: undo/redo stack with keyboard shortcuts and persistence; notes drawer.
9. Web: phone view-only mode.
10. Playwright: open editor on the fixture project, change a text, undo, redo, rebuild (mock worker), at 1280 px; view-only check at 380 px.

## Acceptance checklist
- I open the editor and see the video, numbered scene pictures with their seconds, caption words and the voice wave.
- Clicking a scene shows what is spoken there and lets me change its picture or text.
- I can undo and redo several changes, even after reloading the page.
- I can only move a cut to a pause in the voice.
- "Add music" lets me switch music on, pick or upload a track with its credit, and set how quiet it is under the voice.
- "Rebuild changes" only redoes the scenes I changed and is much quicker than a full build.
- On my phone I can watch, tap a scene and leave a note.

## Out of scope
- Free-form multi-track editing, keyframes, transitions between scenes, colour grading.
- Changing the voice from the timeline (re-voicing a sentence is in Phase 13).
- Real-time preview of unrendered animation (stills only until rebuilt).
- Deleting scenes or leaving gaps in the picture.
- Full editing on a phone.

## Assumptions
- A12.1 (Assumed) The reference editor's "Chat" button becomes a "Notes" drawer for per-scene comments.
- A12.2 (Assumed) Full editing needs a wide screen; phones get watch-and-comment only.
- A12.3 (Assumed) Undo history keeps the last 200 steps per project and survives reload; money already spent on AI is not returned by undo.
- A12.4 (Assumed) Scenes can be split or merged but never deleted, so the picture always covers the voice.
- A12.5 (Assumed) Changed scenes show as stills until "Rebuild changes" is pressed (no live animated preview).
- A12.6 (Assumed) Fixing a caption word changes captions and the SRT only, not the script or voice.

## Decided during build
- Phase 11 fixes done first (coordinator request): a lost RunPod answer is never paid twice, spend is recorded per picture mid-batch, the clip/attempt cap is re-checked when a result is picked; "Paint all" shows the 80% / limit line and never paints a scene twice.
- Edits are saved as small patches (scenes set/drop, caption fixes, sound settings); the server works out the inverse from the state before, so undo/redo go through the same checks. Undo is refused when a later edit changed the same thing ("… was changed again later, so it cannot be undone any more.").
- History keeps the last 200 steps; a new edit drops the undone steps after it. The id of the second half of a split is made on the server.
- "Changed" uses two hashes: a picture hash per scene (look, character style, kind, spec without sound effects, times, photo slots) and one sound hash (`_sound`: settings, music track and every sound effect). The browser recomputes them after each edit, so the changed stripes show at once.
- Rebuild rules: sound only → `render.remix` on the same picture; a few scenes on an approved sample → redraw and the approval is carried over; more than 1 in 10 scenes on an approved sample or the full video → a new 2-minute sample for the owner (STOP 2 again); the full video needs the sample approved. The replaced video file is deleted at once (rule 6).
- Caption fixes are keyed by word number and store the original word; a fix whose word changed is ignored. The SRT is remade on the app side with the fixes; the Transcript panel says how many words were fixed by hand. Burned-in captions of long videos do not use the fixes yet (Phase 13/14 will read them).
- Waveform is drawn on a canvas from the peaks file (no wavesurfer.js — one dependency less, same "no WAV download" result). Scene pictures are signed one by one through `/api/projects/<id>/scene-thumb/<scene>` only when they scroll into view.
- "Add media" opens the Photos tab on the selected scene (search / upload / paste link) instead of a copy of it inside the editor; AI pictures and clips are made from Edit scene, where the ₹ cost is shown first.
- "Reset this scene" goes back to the scene as it was when the owner approved the plan (`scene_plans.approved_scenes`); scenes made later by a split cannot be reset.
- "Ask Claude to redo this scene" writes the scene directly (not an undo step), and its cost is not given back by undo.
- Tasks 5 and 6 were committed together (they share the panel and popover code); the notes components came with them.
- Full editing from 768 px wide; narrower screens are watch-and-comment only. A merge that would make a still longer than 12 s is refused (rule 17).
- Notes are saved with `resolved = false` written out; the project card shows "N open notes".
- Playwright: the worker is not connected in test runs, so "Rebuild changes" is checked up to the server's "Not connected yet" answer; the remix / redraw / re-approval paths are unit-tested with a mocked worker.
