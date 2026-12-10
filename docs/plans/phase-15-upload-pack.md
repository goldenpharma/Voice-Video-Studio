# Phase 15 — Upload pack: thumbnails, titles, description, tags and pinned comment

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** One page that gathers everything YouTube needs for a video: 3 thumbnails, 3 titles, the description with chapter times, tags, the pinned comment and the photo credits.
**What you'll see:** Three slots (A, B, C) where you drop the thumbnails you made in ChatGPT or Gemini — the app checks they are 1280×720 and shows them small, the way they look while browsing YouTube. Three title boxes with a character counter. A description already filled with real chapter times from the voice.
**Who uses it:** Editors prepare it; you check it.
**Why it helps:** Steps 8, 9 and 10 of your workflow in one place, with the YouTube rules checked for you (first chapter 0:00, each chapter at least 10 seconds).
**Needs from you:** The 3 thumbnails for each video.

## Goal
For a project with a finished video, members can complete and validate the full upload pack; steps 8, 9 and 10 are ticked when their checks pass.

## Who uses it
Owner and editors, desktop; the pack is readable and copyable on a phone.

## Business rules involved
- Rule 12: "YouTube description chapters: first chapter must be 0:00, at least three chapters, each ≥10 seconds, times taken from the real audio."
- Rule 13: "Thumbnails are made by the owner in ChatGPT/Gemini and uploaded into the app (up to 3, 1280×720). The app does not generate thumbnails. Three titles + three thumbnails are kept for YouTube's A/B test (set in Studio — the API cannot set A/B tests)."
- Rule 14: "Subtitles on YouTube go through YouTube's Auto-sync (owner's rule), so the uploader does not push an SRT by default."
- Rule 10 (per-channel language / made for kids / altered content) — shown read-only in the pack.
- Rule 3: "Videos are declared as AI-generated on upload instead (altered/synthetic content = Yes)."
- Build decisions step 8: "Thumbnails: 3 (A/B/C), made by owner in ChatGPT (Gemini fallback), uploaded into the app; app checks 1280×720 and shows them at ~246 px browse size"; step 9: "Titles: 3 (A/B/C), under 90 characters"; step 10: "Description: 2-line hook, chapters from real voice timings (first 0:00, each ≥10 s), credits/image sources, 8–12 tags, pinned comment".
- Build decisions: "YouTube Studio facts: tags comma-separated" and "Always English (United States), never United Kingdom."
- Upload skill: "Credit every sourced image in the description, with its licence." and "Variants must be genuinely different to teach anything."
- Cost rules: "Do not use vidIQ/Viducer credits from inside the app."

## Screens

### 1. Project → Upload tab → section "Upload pack" (sections stack top to bottom; a sticky side list on desktop shows each section with a tick or a red dot)

**A. Thumbnails (step 8)**
- Three slots side by side labelled **A (main)**, **B (test)**, **C (test)**. Each: drop zone "Drop the thumbnail made in ChatGPT or Gemini" (JPG/PNG, max 2 MB — YouTube's limit); after upload a large preview, size line ("1280 × 720 — correct" green, or "1024 × 576 — must be exactly 1280 × 720" red with **Replace**), file size line (over 2 MB → "Too big for YouTube (2.4 MB). Save it as JPG and upload again."), "Made with" dropdown (ChatGPT / Gemini / Other), **Remove**.
- **Browse-size row:** the three thumbnails side by side at 246 px wide on both a dark and a light strip, with the matching title under each in YouTube-like text, so they can be judged at real size. A text field per thumbnail "Words on this thumbnail" with a counter; more than 6 words → amber "More than about six words is hard to read at this size."
- **Difference check:** if two thumbnails are nearly the same picture (perceptual hash distance under 10) → amber "A and B look almost the same. A/B tests need clearly different pictures."
- Manual ticks: "I checked the spelling on each thumbnail", "Each is readable at small size".
- Step 8 ticks when A is present and correct (B and C recommended; missing ones show amber "Add B and C for the A/B test") and both manual ticks are on.
- The app never makes thumbnails — there is no generate button.

**B. Titles (step 9)**
- Three boxes A/B/C with live counters ("67 / 90"), red over the channel's limit; chips showing the channel's title pattern and required words; warnings: missing required word ("Title must include 'Carrier'" — per-project "must include" box above), UK spelling, two titles more than 80% alike ("B is almost the same as A").
- "Preferred" radio + one-line "Why" box.
- **Suggest 3 with Claude** (cost tag; uses the Phase 6 title job with the script and competitor titles; fills empty boxes only unless "replace all" is ticked). Titles from Research are pre-filled.
- Step 9 ticks when all three are valid and one is preferred.

**C. Description (step 10)**
- **Hook:** two-line box (max 2 lines, 200 characters); **Suggest with Claude** (cost tag).
- **Chapters:** table from Phase 5 chapters: time ("0:00", "1:14"…) and title (editable, max 60 characters). Times are read-only (from the real audio) with a **Re-read from timings** button. Rule check line: "9 chapters · first is 0:00 · shortest 0:41 — OK" or red with what to fix (fewer than 3, first not 0:00, any under 10 s). If the video was changed by Edit by text, times come from the edited timeline.
- **Call to action** and **Subscribe line** (pre-filled from the channel profile's footer; editable).
- **Sources line** (from fact-check source links the member ticks to include) and **Image credits line** (auto from the Credits list: title — author, licence; music credit added when music is on). Red if any used asset has no credit.
- **Hashtags** (up to 3, from the channel profile).
- **Preview box:** the assembled description exactly in the upload-skill layout (hook, blank line, chapters, blank line, call to action, subscribe line, blank line, sources line, image credits line, blank line, hashtags) with a character counter (max 5,000) and **Copy description**.

**D. Tags**
- Chip input, 8–12 tags required (counter, red outside the range); total under 500 characters; channel default tags pre-added; **Suggest with Claude** (cost tag). **Copy tags** copies one comma-separated string ending with a comma (so the last one commits in YouTube Studio).

**E. Pinned comment**
- Text box; for Prompt To Frame it is pre-filled with the exact test prompt from the project's `prompt` scene, word for word; otherwise a short question for viewers (**Suggest with Claude**, cost tag). **Copy**.

**F. Subtitles transcript**
- Read-only view of the Phase 5 clean transcript with **Copy in 3 parts** and the note "Paste this in YouTube Studio → Subtitles → Add → Auto-sync. Auto-sync opens 15–60 minutes after upload." No SRT upload option here (rule 14); a small link "Download SRT anyway" stays.

**G. YouTube settings (read-only summary from the channel profile + project)**
- Video language (English (United States) / Tamil), Made for kids: No, Altered or synthetic content: Yes / (for Golden Pharma and Computer World) "Yes — narration is AI" or "No — narration is a real recording" decided from the project's voice source with a manual switch for the owner, Comments: On, Category.

- **Bottom bar:** "Pack: 5 of 7 sections complete" + **Continue to scheduling** (enabled when steps 7–10 are done; scheduling itself is Phase 16).
- **Phone:** sections as an accordion; thumbnails stack; copy buttons are full width.
- **States:** no finished video yet → the pack can still be filled, with a grey note "The video is not built yet"; chapters missing → "Mark chapter starts in Script → Timings first."; thumbnail file expired → "This thumbnail was deleted after 24 hours. Upload it again."; Claude missing → suggestion buttons show NotConnected, everything else works by hand; content rule hit in title/description/tags → red line naming the word.
- **Who:** all members edit; the altered-content switch for Tamil channels is owner only.

## How it works
- Thumbnail checks run in the browser before upload (size and dimensions via an image element) and again on the server after upload via a tiny worker job `thumb.check` (cpu: real dimensions, bytes, format, perceptual hash, 246-px preview).
- Description assembly is pure code (`web/src/lib/upload/description.ts`) with tests against the upload-skill layout; chapter lines use `m:ss` (or `h:mm:ss` over an hour).
- Chapter validation shared with Phase 5 (`validateChapters`).
- Claude suggestions reuse `llm.titles` and add `llm.description_bits` (hook, tags, pinned comment in one call, JSON output, US spelling, no clickbait that breaks the video's promise, content rules) — `claude` meter, cost shown first.
- Altered content: `yes` for channels marked `yes`; for `if_ai_narration` channels it is Yes when the current voiceover came from an AI voice (any take, or an upload the member marked "AI voice") or when `uses_ai` is true.

## Data
Migration: `supabase/migrations/20261209001500_studio_upload_pack.sql` (not applied by builders).
- `studio.thumbnails`: `id`, `project_id`, `slot text check in ('A','B','C')`, `path text`, `preview_path text`, `width int`, `height int`, `bytes int`, `format text`, `phash text`, `words_on_image text`, `made_with text`, `ok boolean`, `problem text null`, `created_by`, `created_at`; unique (`project_id`,`slot`).
- `studio.upload_packs`: `project_id primary key`, `title_must_include text[]`, `hook text`, `cta text`, `subscribe_line text`, `source_urls text[]`, `credits_line text`, `hashtags text[]`, `tags text[]`, `pinned_comment text`, `description_final text`, `altered_content boolean`, `altered_reason text`, `narration_is_ai boolean`, `spelling_ticked_by uuid null`, `readable_ticked_by uuid null`, `sections_done jsonb`, `updated_by`, `updated_at`.
- `studio.project_titles` (from Phase 6) reused. `studio.chapters` reused (title edits saved there).

## Tasks (build order)
1. Migration.
2. Description builder + chapter validator + tag string builder with tests (layout, 0:00 rule, 10-second rule, at least 3, trailing comma, 500-character tag limit, 5,000-character description limit).
3. Title validator (length, must-include, UK spelling, similarity) with tests.
4. Worker: `thumb.check`; `llm.description_bits` with mock.
5. Web: Thumbnails section (slots, checks, browse-size row on dark and light, difference warning, ticks).
6. Web: Titles, Description (with live preview), Tags, Pinned comment, Subtitles transcript, YouTube settings sections; copy buttons.
7. Step 8/9/10 tick rules and the side list; "Continue to scheduling" gate.
8. Playwright smoke at 380 px and 1280 px.

## Acceptance checklist
- I drop three thumbnails; a wrong-sized one is refused with its real size shown.
- I see all three at small browse size next to their titles.
- Titles over 90 characters or missing the must-have word are flagged.
- The description is filled in with chapter times taken from the voice; the first is 0:00.
- The app warns if any chapter is shorter than 10 seconds.
- Image credits appear in the description by themselves.
- I need 8–12 tags, and "Copy tags" gives me one line with commas.
- I can copy the subtitle transcript in 3 parts.
- There is no button to generate a thumbnail.

## Out of scope
- Making thumbnails (rule 13).
- Uploading, scheduling, the STOP 3 approval, after-live checks and wrap-up (Phase 16).
- vidIQ title scores.
- End screens, cards, playlists.

## Assumptions
- A15.1 (Assumed) Thumbnails must be exactly 1280×720, JPG or PNG, at most 2 MB.
- A15.2 (Assumed) Step 8 can be ticked with only thumbnail A, with a warning to add B and C.
- A15.3 (Assumed) Two titles more than 80% alike, or two thumbnails that are near-identical pictures, raise a warning but do not block.
- A15.4 (Assumed) The description follows the layout in the owner's upload skill, with up to 3 hashtags.
- A15.5 (Assumed) For Golden Pharma and Computer World, "altered content" is worked out from whether the narration is an AI voice, and only the owner can switch it by hand.
- A15.6 (Assumed) Claude suggestions for hook, tags and pinned comment are optional extras on the Claude meter; everything can be typed by hand.
- A15.7 (Assumed) Comments are On and category comes from the channel profile for every upload.

## Decided during build
- Chapter rules: Phase 5's `chapterCheck` was split so a shared `validateChapters(spans)` (in `timings-core.ts`) is used by both Script → Timings and the pack; messages unchanged.
- "Suggest 3 with Claude" reuses `llm.titles` with `for: "upload_pack"`: no web search first (the topic is fixed by then), it reads the clean transcript (or script), the competitor titles from the video's linked Research sessions and the must-include words. Research's own title runs are unchanged.
- Hashtags start from the channel's first default tags (channels have no hashtag column); call to action and subscribe line come from the channel's description footer (first line / the rest).
- Thumbnail size is checked three times: in the browser (image element), on the server by reading the stored file's header with a small ranged fetch (no image work on Vercel), and by the worker's `thumb.check`, whose numbers win. Without the worker, the server's numbers are used and the picture comparison waits.
- Extra columns beyond the plan: `thumbnails.job_id`, `checked_at`, `updated_at`; `upload_packs.suggest_job_id`, `titles_job_id`, `created_at` (to follow the Claude and check jobs).
- Step 10 ticks when description, tags and pinned comment all pass (workflow step 10). The pack only puts a step it ticked itself (summary starting "Upload pack:") back to To do, and only while step 11 is still To do; steps finished by hand are never un-ticked.
- Tag limit: under 500 characters counted the way YouTube does (commas between, plus 2 quote marks for a tag with a space). Claude's tags are added to the ones there and capped at 12.
- The description refuses `<` and `>` (YouTube rejects them).
- Tamil channels: altered content is Yes when the voiceover is a Voice Studio take, an upload the team marked "AI voice", or Phase 11's `uses_ai` is on; otherwise No. The owner's Automatic / Yes / No switch overrides it.
- Edit by text: chapter times come from the newest ready Edit-by-text export of the built video when it is newer than the last full build; titles stay editable.
- "Continue to scheduling" links to Overview → step 11 until Phase 16 builds scheduling.
- The Playwright storage stand-in now keeps uploaded bytes and serves them on signed links, so the smoke test checks the real file size on the server.
- Blocked (outside the code): the migration is not applied and the worker is not redeployed (main session); with no Claude key the suggestion buttons show "Not connected yet — add your key in Settings" and everything else works by hand.

