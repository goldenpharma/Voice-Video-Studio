# Phase 10 — Two more looks: comparison cards and dark cinematic maps

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** Two more ways a video can look. "Comparison cards" for Prompt To Frame (your real screen recordings side by side, with scores, timers and chat windows). "Dark maps" for The Vanishing Road (dark maps with glowing routes, real photos and date cards).
**What you'll see:** In a Prompt To Frame project you upload the two screen recordings and name them (for example "Claude App" and "Claude Code"); scenes then show the real footage. In a Vanishing Road project scenes show maps and photos on a dark background.
**Who uses it:** Editors build; you approve the sample as before.
**Why it helps:** Each channel keeps its own style without a different tool for each.
**Needs from you:** For comparison videos, the screen recordings of each test run.

## Goal
Projects whose look is "Comparison cards" or "Dark maps" render sample and full videos through the same build, sound, music and check screens as Phase 9.

## Who uses it
Owner and editors, desktop.

## Business rules involved
- Rule 3: "No 'AI illustration' or similar labels burned into frames."
- Rule 16 (loudness and 50 ms match) and rule 17's "No still image on screen longer than ~12 s. Every cut lands on a pause in the voice."
- Rule 18 (photo gate for full-frame push-ins in the maps look).
- Build decisions: "Drawn looks at launch: whiteboard doodle (Handset Graveyard), clean comparison cards (Prompt To Frame — scene kinds clip/split/chat/list/timers/bars/meter/counter/score/title/prompt + side-by-side hook), dark cinematic maps (The Vanishing Road), AI-painted scenes."
- Build decisions: "Render 15 fps and up-convert to 30 for comparison style if needed; contact sheet (4×4 stills) before shipping; chapter label doubles as a timing check."
- Build decisions: "Only say what the source says; put the source on screen when narration cites one. Scrub frames for private data."
- Comparison skill lessons (reused): loop windows stay inside one section of the source; label anything that is not literally what the voice claims; captions in the hook pop on the word's timestamp.

## Screens

### 1. Project → Photos tab → "Recordings" section (cards look)
- **Layout:** two (or three) "Side" cards: Side A and Side B (optional Side C). Each: name box (e.g. "CLAUDE APP"), colour (blue for A, orange for B, green for C — changeable among the palette), **Upload recording** (MP4/MOV/WebM up to 2 GB), poster frame, length, delete countdown. Under each recording: **Sections** — a list the member marks on a scrubber: name + start + end (e.g. "Step 3 — gears", 0:14–0:21.5). Scenes can only loop inside one section.
- Tick required per recording: "I checked this recording for private details (emails, keys, addresses)".
- **Crop helper:** pick a frame, a grid overlay appears, drag a box to make a named close-up ("anchor close-up") for `clip` scenes.
- **States:** no recordings → "Upload the screen recording of each test run. Scenes that show footage need them."; recording expired → "Deleted after 24 hours — upload again."
- **Phone:** side cards stack; scrubber full width.

### 2. Scene edit panel additions (Scenes tab)
- **Cards look:** forms per kind instead of free text — `clip` (side, section, speed, close-up, up to 3 arrow notes with text, small title; tick "Frames shown are from its finished video" adds that small label), `split` (sections for A and B, highlight winner none/A/B, badge text per side, top line), `chat` (window style light/dark, the user's message, a list of messages each marked normal / tool step / highlight / image strip, widgets such as timer), `list` (title, items with ✓/✗, quote), `timers` (label, time, status per side), `bars` (rows of label + value + colour), `meter` (percent, label), `counter` (number, label), `score` (side, score like 7/10, rows good/weak/missing), `title` (big, sub; max 3 s — longer shows a warning), `prompt` (text that types itself), `hook` (sections A and B, caption words auto-filled from the first 30 s word timings and editable, badges with their pop times snapped to a word).
- **Maps look:** `map_region` (search-and-pick countries/regions from a list; label text; start view and end view chosen from presets: World, Europe, Middle East, Central Asia, South Asia, East Asia, Africa, Americas, or "fit to selection"), `map_route` (ordered list of places picked from a built-in list of about 7,000 cities, or typed latitude/longitude; route colour red; label per stop), `photo_full` (photo + move: push-in / pull-out / pan left / pan right), `photo_pair`, `date_card` (big year, small line), `quote_card` (quote text, source line required), `title_card`.
- Each form has a **Preview this scene** button that renders 3 stills (start, middle, end) in about 10 seconds.

### 3. Build and Check tabs
- Same as Phase 9. Extra automatic checks: cards look — "every footage scene stays inside its section", "hook captions match the spoken words"; maps look — "every quote card has a source", "map labels fit on screen".

## How it works (worker)
- **Engine interface (set in Phase 9, formalised here):** `engines/<look>.py` exposes `prepare(project) -> ctx` and `frame(scene, local_t, progress, ctx) -> RGB array`; the shared pipeline does timeline maths, segments, caching, audio, QC. `ai_picture`, `ai_clip` and `recording` kinds are handled by shared code so any look can use them.
- **Cards engine (`engines/cards.py`), ported from the owner's `build_scenes.py` and `hook.py`:** background (246,245,241), ink (22,22,26), grey (128,128,132), red (208,63,45), blue (40,92,180), green (40,140,80), orange (214,120,40); fonts Inter Bold/Regular and DejaVu Sans Mono; helpers `fitw`, `wrap`, `chip`, `card` (rounded footage card with soft shadow, optional dim and winner border), `caption`. Scene kinds as functions with the same field names as the owner's script; side names and colours come from the project instead of being fixed. Rendered at 15 fps internally and written as 30 fps (each frame doubled) (per the skill); hook rendered at 30 fps. Source footage frames extracted once per recording at 15 fps to the worker cache (`ffmpeg -vf fps=15,scale=1280:-2`), loop time = `t0 + ((t × speed) mod (t1 − t0))`, hard-limited to the section. Hook: each side cropped to a 956-px-wide strip from its chosen section, big outlined captions on word timestamps, labels then time badges then scores popping at their word times, bottom edge faded.
- **Maps engine (`engines/maps.py`):** dark palette — background (14,16,22), land (34,38,48), borders (70,76,90), highlight region (208,63,45) at 70% with soft glow, route line red with a moving bright head, labels off-white (235,232,225) in Barlow Condensed, small-caps place names; subtle film grain and vignette; slow camera move between start and end views (ease in-out), push-in 4% on photos; photos full-frame with dark gradient at the bottom for labels; date and quote cards in off-white on dark with a thin red rule; `source_line` shown bottom-left in small text. Map shapes from Natural Earth (public domain) 1:50m countries, 1:10m admin-1 for large countries and populated places, bundled in `worker/assets/maps/` as simplified GeoJSON; projection: equirectangular cropped to the view (Mercator for views narrower than 60° of longitude); drawn with Pillow at ×2. No online map tiles, no third-party map styles.
- **Stills preview job:** `render.scene_stills` (cpu) for any look.
- **Recording private-data tick** is required before a recording can be attached (server check).

## Data
Migration: `supabase/migrations/20261209001000_studio_recordings.sql` (not applied by builders).
- `studio.project_sides`: `id`, `project_id`, `slot text check in ('A','B','C')`, `name text`, `colour text`, `asset_id uuid null` (recording in `studio.assets`), unique (`project_id`,`slot`).
- `studio.recording_sections`: `id`, `side_id`, `name text`, `t0 numeric`, `t1 numeric`, `sort int`.
- `studio.recording_crops`: `id`, `side_id`, `name text`, `box jsonb` (x0,y0,x1,y1 in source pixels).
- No new columns on `studio.scenes` (uses `spec`).

## Tasks (build order)
1. Migration.
2. Worker: formal engine interface; move doodle onto it without changing output (snapshot test must still match).
3. Worker: cards engine helpers + kinds `title`, `list`, `timers`, `bars`, `meter`, `counter`, `score`, `prompt`. — Check: snapshot stills per kind; text never overflows (fit tests with long strings).
4. Worker: footage extraction, sections, `clip`, `split`, `chat`, `hook`. — Check: loop never leaves its section (property test); hook caption pops within one frame of the word time.
5. Worker: maps data prep script (download once at image build, simplify, store) and maps engine kinds. — Check: snapshot stills for a region scene, a route scene, a date card, a quote card with source; label-fit test.
6. Worker: `render.scene_stills`; extra QC checks for both looks.
7. Web: Recordings section (sides, upload, sections scrubber, crop helper, private-data tick).
8. Web: scene forms for both looks with "Preview this scene".
9. Planner: enable `cards` and `maps` prompts from Phase 7 against real schemas; fixture plans render end to end locally.
10. Playwright smoke; contact sheets of a 60-second fixture film for each look committed as snapshots.

## Acceptance checklist
- In a Prompt To Frame project I upload two recordings, name the sides and mark sections.
- A "split" scene shows both real recordings side by side with their names and scores.
- The opening hook shows both videos full-screen with big captions in time with the words.
- A chat scene shows the real prompt and replies I typed in.
- In a Vanishing Road project a map scene lights up the right country on a dark map and draws a route.
- A quote card cannot be saved without its source line.
- Both looks build a 2-minute sample and a full video and pass the same checks as the doodle look.

## Out of scope
- Joining to an earlier part made in another tool (the skill's "join" step) — the app always builds the whole film itself.
- Running the comparison test itself or recording the screen.
- Street-level maps, satellite imagery, terrain shading.
- AI-painted scenes and AI clips (Phase 11).

## Assumptions
- A10.1 (Assumed) Comparison videos have two sides by default and at most three.
- A10.2 (Assumed) The dark maps look uses free Natural Earth map shapes drawn by our own code (no online map service), with the colours listed above.
- A10.3 (Assumed) Places for routes come from a bundled list of about 7,000 cities, or typed coordinates.
- A10.4 (Assumed) The cards look is drawn at 15 frames a second and written out at 30, as in the owner's skill.
- A10.5 (Assumed) The cards look colours follow the owner's first comparison video (blue side A, orange side B, red accent).
- A10.6 (Assumed) Golden Pharma and Computer World videos use the cards look with photos/recordings until the owner asks for their own look.
- A10.7 (Assumed) Members mark recording sections by hand on a scrubber; the app does not detect sections itself.

## Decided during build
- Phase 9 fixes done first (coordinator request): download links save under the video's name (`createSignedUrl(path, 3600, { download })`), the full video's time left follows the live percent, placeholder stripes use only rule 17 colours, and the sample pill says "Needs your approval" to the owner.
- The doodle look moved onto the engine interface unchanged (snapshot of its stills made from the Phase 9 code still matches).
- Cards and maps scenes draw the chapter label small at the top left, like the doodle header, so the chapter check works the same way.
- Cards: footage loops are snapped to source frames whose own time is inside the section (not even the frame before its start can show). Clip arrow notes are placed automatically; an optional x/y (0–1) points the arrow at a spot. The field is called `arrows` (the common `notes` field stays the planner's notes).
- Cards: footage comes from the sides' recordings (Photos tab → Recordings), not from a recording attached per scene; `clip`, `split`, `score`, `hook` and `chat` no longer ask for a scene recording on the Photos tab. The `recording` kind still takes a per-scene recording in any look, or a side + section.
- The Phase 7 cards and maps schemas were replaced by ones that match the engines (sides and section names instead of `src`/times; `stops` and start/end views on maps; `pull_out` move); the schema fixtures, the worker copy and the canned plans were updated with them.
- Map shapes: Natural Earth 1:50m states/provinces (covers the large countries) instead of 1:10m admin-1, to keep the bundle small (countries 237, states 293, places 7,342). The data is committed in `worker/assets/maps/` (made once by `worker/scripts/prep_maps.py`) rather than downloaded at image build, so builds do not depend on a download. Place search also knows each city's other spellings plus a few common English ones (Samarkand → Samarqand).
- The web copies of the place and region lists live in `web/src/lib/shared/` and are loaded only when the region or route form opens (not under `public/`, which the sign-in middleware would guard).
- Maps: Barlow Condensed (OFL) is bundled; labels and the date/quote/title cards use it. Pillow's wide polygon outline was too slow, so borders are drawn as lines (about 0.2 s a frame).
- Maps: a photo too narrow for a full-frame push-in (rule 18, or narrower than the frame) is shown smaller in a thin frame, never blown up.
- QC: a `hook` scene counts as moving footage for the 12-second still rule. The hook-captions check needs the alignment's word timings, so the app sends the words up to the end of the last hook scene with every build of a cards video.
- "Preview this scene" previews the unsaved details in the panel (checked against the schema first) and is offered for every built look, not only cards and maps.
- A cards sample may build without recordings (a quiet panel shows instead); the full video is refused with the scene and side named, and the Build tab shows a "Recordings" line.
- The private-details tick is shown before the upload and checked again on the server when the recording is attached to a side; the asset records who ticked it and when.
- Close-ups are drawn on a paused frame of the recording (or its poster) with a 3×3 grid and snapped to 16:9 so a close-up fills a card.
- The contact-sheet snapshots are of 20-second fixture films (the render fixtures' voice and pause map), not 60 seconds, to keep the test run short; both films render end to end through `render.full` with sync, loudness and every check measured.
- The `painted` look is still refused by the worker and the app until Phase 11.

