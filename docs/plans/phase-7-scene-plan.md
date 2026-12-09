# Phase 7 — Scene plan with Claude and STOP 1

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** Claude reads the timed script and proposes what to show for every sentence, in the channel's look. You approve it before anything is built.
**What you'll see:** A summary of at most 10 short lines (how many scenes, what each chapter shows, how many real photos, how many AI clips, the sound and music plan), then a list of scenes you can edit. A red **Approve scene plan** button that only you can press.
**Who uses it:** Editors prepare and tidy the plan; you approve it (STOP 1).
**Why it helps:** You see the whole video on paper in two minutes, before any time or money is spent on building.
**Needs from you:** Your Claude API key (same as Phase 6).

## Goal
For a project with accepted timings, the app creates a full scene list (one scene per sentence or beat) as data, shows a ≤10-line summary, lets members edit scenes, and records the owner's approval — ticking step 4.

## Who uses it
Owner (approves; phone-friendly summary) and editors (desktop).

## Business rules involved
- Rule 1 (current text): "(Removed by the owner on 09/12/2026.) There is NO built-in 'no faces / no living things' rule. People, faces and animals are allowed in drawn, painted and AI-generated visuals. Do not add any prompt guard, negative prompt, blocker or warning for people/faces/animals. Stick figures remain one available doodle character style, not a requirement."
- Rule 2: "Real photos for physical objects (phones, screens, devices, towers, buildings) — never AI-generated fakes of real products."
- Rule 3: "No 'AI illustration' or similar labels burned into frames."
- Rule 5: "AI video clips are capped per video (default 1 per video, owner-adjustable) and per month by the budget."
- Rule 17: "No still image on screen longer than ~12 s. Every cut lands on a pause in the voice."
- Build decisions: "Scene plan: AI (Claude API) proposes every scene; the owner approves/edits." and "Scene plan — STOP 1 (max 10 short lines summary + scene list)".
- Build decisions (still in force): "no gambling, alcohol, dating, magic/fortune telling, idol stories, immodest images or riba products in generated content." and "Real photos of real people only if the owner uploads them himself; the app never sources them."
- Build decisions: "Only say what the source says; put the source on screen when narration cites one."
- Build decisions: "Sound: voice + simple sound effects (clicks, whooshes, ticks) + OPTIONAL background music … Music is off by default per project".

## Screens

### 1. Project → Scenes tab
- **Before a plan exists:** card "Plan the scenes" with: Look (from the project; changeable until approval), Doodle character style (only for the doodle look: Stick figures / Round-head characters / No characters; default Stick figures), "AI clips allowed in this video: 1" (from Settings; read-only for editors), Background music: Off / On (default Off), notes box "Anything special?" (e.g. "Use real photos for every phone"), cost tag, and **Plan scenes with Claude**. Disabled with a reason if the voiceover is not accepted ("Check the voiceover first").
- **Planning:** progress "Planning scenes — chapter 3 of 9".
- **After planning — top "Plan summary" card (STOP 1):** at most 10 short lines, always in this order, leaving out lines that do not apply:
  1. "142 scenes for 9:21 — about one every 4 seconds."
  2. "Look: Whiteboard doodle with stick figures."
  3–6. What the chapters show (chapters grouped so this never exceeds 4 lines).
  7. "38 scenes use real photos (31 still to find)."
  8. "1 AI clip (about ₹29) · 0 AI pictures."
  9. "Sound: clicks and whooshes on 40 scenes. Music: off."
  10. "Longest scene 7.2 s. Every change lands on a pause."
  Buttons (owner): **Approve scene plan** (red) and **Ask for changes** (comment box; sends it back to "Changes asked" and shows the comment to editors). Editors see both greyed with "Waiting for the owner" and a button **Send to owner for approval** (sets the step to "Waiting for owner"; the project appears in the owner's "Needs you" strip).
- **Scene list (below):** grouped by chapter (collapsible, chapter title and start time). Each scene row: number, time range and seconds ("0:50–0:54 · 4.1 s"), the sentence(s) spoken, a kind chip (Doodle / Photo card / Cut-out photo / Text card / Timeline / Chart / Clip / Split / Chat / List / Map / AI picture / AI clip…), a one-line plain description ("Old CRT monitor photo on the left, 'worst possible moment' text, big red SYSTEM"), a "needs" pill when something is missing ("Needs photo", "Needs recording"), sound-effect chip if any.
- **Row actions:** **Edit** (side panel: kind dropdown limited to the project's look plus shared kinds; description; on-screen text fields with a live spell check against the script and brand spellings; photo search words; AI prompt for AI kinds; sound effect choice; source line "Shown source: …" when the narration cites one), **Split** (at a pause inside it), **Merge with next**, **Ask Claude to redo this scene** (cost tag; optional hint box).
- **Filters:** All / Needs something / Photos / AI / Longer than 10 s.
- **Checks strip:** "0 scenes longer than 12 s", "0 cuts off a pause", "AI clips 1 of 1 allowed", "Content check: clear". Red items block sending for approval and name the scenes.
- **After approval:** list is locked for look and kinds count summary but single scenes stay editable; a change that alters the summary numbers by more than 10% or changes the look shows "This changes the approved plan — needs the owner's OK again" and re-opens STOP 1.
- **Phone:** summary card first with the approve buttons; scene rows become cards; edit panel opens full-screen.
- **States:** Claude key missing → NotConnected; plan failed twice → "Claude could not finish the plan." / "Try this instead: plan one chapter at a time with 'Plan this chapter', or add scenes by hand."; **Add scene by hand** and **Plan this chapter** are always available so the step can be completed without Claude.
- **Who:** all members; approval owner only.

### 2. Content check messages (shared component, used wherever a prompt or on-screen text is typed)
- When text hits a content rule: red line under the box "This mentions alcohol. The studio does not make content about: gambling, alcohol, dating, magic or fortune telling, idol stories, immodest images, interest-based (riba) products." and Save/Generate is disabled until changed. There is no check and no warning for people, faces or animals.
- When an AI picture/clip prompt names a real product or brand from the script's brand list or a known device list: amber "Real products must be real photos, not AI. Switch this scene to a photo?" with **Switch to photo** (rule 2); AI generation for that scene stays blocked while the product name is in the prompt.

## Scene data format (shared by planner and all engines)
JSON Schemas in `shared/scene-schema/` (one file per look + `common.json`). A scene row = timing + `kind` + `spec`.
- **Common fields in `spec`:** `layout` (named preset), `text` items, `sfx: [{name, at}]` (names from `shared/sfx.json`: click, pop, whoosh, tick, ding, thud, swipe, type), `source_line` (optional on-screen source), `notes`.
- **Doodle look kinds:** `doodle` (layout `single` | `left_right` | `two_up` | `three_row` | `big_number` with `items`: each `{type: sprite|text|photo_card|cutout|arrow|character|crowd|timeline|bars, name, slot, delay, anim: pop|fade|draw, bob, turn, emphasis: ink|red|blue}`; sprite names: calendar, gravestone, trophy, bars, moneybag, tag, sign, bubble, xmark, check, tower, phone, store, globe, clock, document, gear, lightbulb, battery, signal), `photo_full` (real photo, slow push-in or pan), `text_card`, `timeline`, `money_photo` (amount over a real cash photo).
- **Cards look kinds:** `clip`, `split`, `chat`, `list`, `timers`, `bars`, `meter`, `counter`, `score`, `title`, `prompt`, `hook` (fields follow the owner's comparison script: e.g. `clip {src, t0, t1, speed, crop, label, notes[], title}`, `split {a:{src,t0,t1,crop}, b:{…}, hi, badges[], top}`, `chat {mode, user, msgs[], widgets[], head}`, `list {title, items[], marks[], quote}`, `timers {left[], right[]}`, `bars {rows[]}`, `meter {pct, label}`, `counter {n, label}`, `score {src, score, rows[]}`, `title {big, sub, chip}`, `prompt {text}`, `hook {a, b, captions[], badges[]}`).
- **Maps look kinds:** `map_region` (countries/regions to light up, labels, slow move from/to), `map_route` (ordered places, drawn line), `photo_full`, `photo_pair`, `date_card`, `quote_card` (with source), `title_card`.
- **Shared kinds (any look):** `ai_picture` (`style` preset slug, `prompt`), `ai_clip` (`prompt`, 4–8 s), `recording` (uploaded screen recording segment).
- The planner fills `layout` and slots, never pixel positions; engines place things (auto-shrink text to fit).

## How it works
- Job `llm.scene_plan` (worker, cpu; Claude; one call per chapter, run in order so the progress line is real). Input: channel look, character style, sentences with times and pauses for the chapter, chapter title, allowed kinds with their schemas, sprite list, limits, music on/off, member notes. Rules in the prompt (`llm/prompts/scene_plan_<look>.md`): one scene per sentence or beat, 1.5–6 s for doodle and 3–12 s for other looks; never one still longer than 12 s (split with a second item or push-in change); scene starts only at given sentence/pause times; choose by what the line is doing (number/compare/list → drawn chart or doodle; a physical device or place → real photo; a human story beat → characters in the chosen style, or a photo/AI picture; a date or sequence → timeline; a turn → text card); real products are always `photo_full`/`photo_card`/`cutout`, never AI; photo search words must describe objects and places and must not be a named real person; at most N `ai_clip` scenes (N from Settings); no "AI illustration" text; add `source_line` when the sentence cites a source; on-screen text must use words from the script with brand spellings; sound effects on at most a third of scenes; content rules list. Output validated against the JSON Schema; invalid scenes get one repair call, then become a plain `text_card` marked "Needs attention".
- Server-side validators after planning and on every edit (`web/src/lib/scenes/validate.ts`, mirrored in the worker): times cover the whole voiceover with no gaps/overlaps; each start is a pause from the alignment (±0.05 s); no still > 12 s; AI clip count ≤ cap; content check on all text and prompts; rule 2 product check; spelling of on-screen text.
- Summary lines are built by code from the scene list (not by Claude) so they are always true and ≤10 lines.
- Approval writes `studio.approvals` (stop 1) with the summary lines and ticks step 4. "Ask for changes" sets the step back to to-do with the comment.
- Cost: estimate shown before planning (typically ₹15–40 for a 9-minute script); `claude` meter.

## Data
Migration: `supabase/migrations/20261209000700_studio_scenes.sql` (not applied by builders).
- `studio.scene_plans`: `id`, `project_id`, `version int`, `look text`, `character_style text check in ('stick','round_head','none')`, `status text check in ('planning','draft','awaiting_owner','approved','changes_asked')`, `summary_lines text[]`, `counts jsonb`, `notes text`, `approved_counts jsonb null`, `job_id`, `created_by`, `created_at`.
- `studio.scenes`: `id`, `project_id`, `plan_id`, `idx int`, `chapter_no int`, `t0 numeric`, `t1 numeric`, `sentence_from int`, `sentence_to int`, `kind text`, `description text`, `spec jsonb`, `needs text[] default '{}'` (`photo`,`recording`,`ai`,`attention`), `asset_ids uuid[] default '{}'`, `prompt text null`, `style_slug text null`, `spec_hash text`, `thumb_path text null`, `updated_by`, `updated_at`; unique (`plan_id`,`idx`).
- `studio.content_check_events`: `id`, `project_id uuid null`, `where_text text` (e.g. "scene 14 prompt"), `matched text[]`, `created_by`, `created_at` (for the owner's review; no free text of prompts stored beyond the matched terms).
- `studio.projects` adds `character_style text default 'stick'`.

## Tasks (build order)
1. Migration.
2. `shared/scene-schema/*.json`, `shared/sfx.json`, schema validation helpers on both sides with fixtures (valid and invalid scene per kind).
3. Content check v2: shared component + server function used by every prompt/text field; product/brand check for AI kinds (rule 2). — Check: tests prove a prompt with "a man and his dog" passes untouched (no people/animal blocking), "casino roulette" is blocked, "iPhone 4" in an AI prompt triggers the photo switch.
4. Validators (timing, pause, 12-second, clip cap, spelling). — Check: unit tests for each failure.
5. Worker: `llm.scene_plan` per chapter with prompts for four looks, repair pass, mock mode with a canned plan fixture for each look.
6. Summary builder (≤10 lines, order fixed). — Check: tests with 3, 9 and 20 chapters never exceed 10 lines.
7. Web: Scenes tab — plan card, progress, summary card, list, filters, checks strip.
8. Web: scene edit panel, split/merge at pauses, redo one scene (`llm.scene_redo`), add by hand, plan one chapter.
9. Approval flow (owner-only server check, re-approval rule when numbers change by more than 10% or the look changes). — Check: editor approve call refused; re-approval triggers tested.
10. Step 4 wiring and "Needs you" entry.

## Acceptance checklist
- After the voiceover is accepted I press "Plan scenes with Claude" and see its cost first.
- I get a summary of 10 lines or fewer that I can read on my phone.
- Every scene shows its time, the words spoken and what will be on screen.
- I can change a scene, split it or ask Claude to redo just that one.
- Only I can press "Approve scene plan"; editors see "Waiting for the owner".
- A prompt with people or animals is accepted with no warning; a prompt about gambling or alcohol is blocked.
- An AI picture of a real phone model is refused and offered as a real photo instead.
- The app refuses a plan with more AI clips than my limit.

## Out of scope
- Finding photos (Phase 8), rendering (Phases 9–11), the timeline view of scenes (Phase 12).
- Free pixel-level layout editing.
- Any check or warning for people, faces or animals (removed by the owner).

## Assumptions
- A7.1 (Assumed) The ≤10-line summary is written by fixed code from the scene list, in the fixed order shown.
- A7.2 (Assumed) Scene lengths: 1.5–6 s for the doodle look, 3–12 s for the others.
- A7.3 (Assumed) Three doodle character styles are offered (stick figures, round-head characters, none); stick figures are the default for Handset Graveyard.
- A7.4 (Assumed) After approval, edits that change the summary numbers by more than 10% or change the look need the owner's approval again.
- A7.5 (Assumed) Content rules are enforced by a word-list check plus instructions to Claude; hits block saving/generating and cannot be overridden on the screen.
- A7.6 (Assumed) "Real product" detection for rule 2 uses the channel's brand spellings, product names found in the script, and a bundled list of common device brands.
- A7.7 (Assumed) Sound effects are suggested on at most one third of scenes.
- A7.8 (Assumed) Editors use "Send to owner for approval"; the owner is told only inside the app (Home "Needs you"), not by email or WhatsApp.

## Decided during build
- Phase 6 money fixes done first, as asked (two commits "Phase 6 fix: …"): each fact-check batch is capped at 3,000 output tokens, and the Claude estimate now counts about 3,000 input tokens per web search (web and worker agree); a failed job now settles what it already spent instead of releasing it, and before an automatic retry it settles and reserves again (refused with the normal limit message if that would cross the cap).
- The 12-second rule applies to stills only; moving kinds (clip, split, recording, AI clip) are not split.
- "On a pause" means the start is inside a pause from the alignment, give or take 0.05 s; the first scene (0:00) is exempt.
- Spelling of on-screen text is amber (a warning), not red: it never blocks sending or approving.
- An AI prompt naming a real product can be saved (so the team can fix it), but it is a red check that blocks sending and approving until the scene is switched to a photo; content-rule words block saving outright.
- Content check v2 is used on all Phase 7 fields (notes, hints, scene texts, prompts); Phase 6 screens keep their own amber content lines unchanged.
- The device brand list leaves out common words that are also brands (Beats, Canon, Sprint, Moto); Apple, Galaxy, Pixel, Surface and Palm count only in product forms (e.g. "Galaxy S3").
- Prompts are one shared `scene_plan.md` plus one rules file per look, instead of four full copies.
- The worker itself splits too-long stills, snaps starts to cut points (±0.25 s) and limits sound effects to one scene in three, so Claude's small timing slips never reach the plan.
- Output limit per chapter is about 160 tokens a sentence (1,500–6,000); the cost estimate charges that for every chapter (a 9-minute script comes to roughly ₹30–40).
- "AI clip (about ₹X)" in the summary uses $0.30 per clip until Phase 11 sets the real RunPod prices.
- Re-approval (A7.4): any change in a number that was below 10 counts (e.g. AI clips 0 → 1); the watched numbers are scenes, photos, AI clips, AI pictures, sound effects and recordings. Planning the whole video again after approval re-opens step 4 at once.
- "Add scene by hand" with no plan yet starts a plain plan (one text scene per sentence, the look's text kind); with a plan it adds a text scene at the pause nearest the typed time. "Start by hand" sits next to "Plan scenes with Claude" so the step can be finished with no Claude key.
- "Switch to photo" keeps the AI prompt as the photo search words. The cards look has no photo kind, so there it asks the team to pick another kind.
- The edit panel has simple fields (kind, description, on-screen text, photo words, AI prompt, sound effect, shown source) plus "More details" with the raw scene details for kinds whose fields are richer (chat, split, map…). The server checks every save against the JSON Schema.
- Task-list approve on step 4 with no scene plan keeps the Phase 2 behaviour (owner only); once a plan exists, approve / ask for changes / send from the task list go through the scene-plan checks.
- Scene lists are rewritten as a whole on each structural edit (delete + insert, scene ids kept so photos stay attached); if the insert fails the old list is put back.
- A redo answer is saved only if the scene was not changed meanwhile (checked by its spec hash).
- Tasks 7–10 were built together in one commit because they share one server module (`web/src/lib/scenes.ts`).
