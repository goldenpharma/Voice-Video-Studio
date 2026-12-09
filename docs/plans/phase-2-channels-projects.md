# Phase 2 — Channel profiles and the 13-step project pipeline

Status: Built with notes — 09/12/2026 (approved 09/12/2026)

## Simple explanation
**What it is:** A page for each of your five YouTube channels with its rules, and a "project" for every video that walks through your 13 producer steps.
**What you'll see:** Home shows your videos as cards with a coloured label like "Needs approval" or "Ready". Opening a video shows a task list with ticks, from Fact check to Wrap up, with three red STOP steps that only you can approve.
**Who uses it:** Editors start and prepare videos. You approve at the three stops.
**Why it helps:** The steps you type into Claude chat today become a fixed checklist, so nothing is skipped and everyone knows what is pending.
**Needs from you:** Check the seeded rules for each channel (especially The Vanishing Road, Golden Pharma and Computer World, which are guesses).

## Goal
A member can create a video project for a channel from a pasted script, an uploaded voiceover or Research, and see its 13 steps with ticks and stop points. The owner can edit each channel's profile.

## Who uses it
- Owner (desktop; phone to check status and approve).
- Editor (desktop): creates and works on projects; views channel profiles but cannot edit them.

## Business rules involved
- Rule 10: "YouTube upload defaults per channel (from the owner's upload skill)" — the table of Handset Graveyard / The Vanishing Road / Prompt To Frame (English (United States), not for kids, altered content Yes) and Golden Pharma / Computer World (Tamil, not for kids, "Yes if narration is AI"). Seeded exactly.
- Rule 11: "Default schedule time 12:00 AM IST." (stored per channel).
- Build decisions: "A task list with ticks is shown for every project. Plans shown for approval are at most 10 short, simple lines. No raw code or tool talk in the UI. If a step fails twice, say what failed and what to try instead — never loop."
- Build decisions: "Start a video from: pasted script, OR an uploaded finished voiceover (like Viducer), OR the in-app Research section."
- Build decisions: "Team: owner + editors. Editors prepare everything; ONLY the owner can approve the scene plan, the 2-minute sample and scheduling."
- Build decisions: "Script rules per channel are stored as editable 'channel profiles' (title pattern, length, chapter rules, voice, look, upload defaults)." and "Always English (United States), never United Kingdom."

## Screens

### 1. Home — `/` (replaces the Phase 1 placeholder)
- **Layout (desktop):** banner card "Make a video" (one line: "Paste a script, upload a voiceover, or research a topic."). Row "Start creating" with three large cards: **Paste a script**, **Upload a voiceover**, **Research a topic**. Then "Needs you" strip (owner only): projects waiting at a STOP, each with a red pill and an **Open** button. Then "Your projects": filter chips (All + one per channel) and a grid of cards (4 across). Each card: thumbnail (latest frame, or a channel-coloured placeholder with the channel initials), title, channel name, status pill, "2h ago", step text "Step 4 of 13 — Scene plan".
- **Status pills:** Draft (grey), Working (indigo, a job is running), Needs approval (red), Needs attention (amber, a step failed twice), Ready (green, full video built), Scheduled (blue), Live (green outline), Done (grey outline).
- **Phone:** start cards stack; project grid is one column; "Needs you" first.
- **Buttons:** start cards open New video with that start mode chosen. Card tap opens the project. Card menu: Rename, Archive (asks to confirm; archived projects are hidden, shown with a "Show archived" switch).
- **States:** empty → "No videos yet. Start with one of the cards above."; loading → 8 grey card skeletons; error → "Could not load your videos. Check your internet and try again." + Try again.
- **Who:** all members.

### 2. New video — `/projects/new`
- **Layout:** three steps on one page. (1) Channel: five channel cards (name, look, language, minimum length). (2) How to start: three radio cards — Paste a script (big text box appears, with word count and "about 9:21 at 179 words a minute"), Upload a voiceover (file drop zone: MP3, WAV or M4A up to 500 MB; optional script box), Research a topic (note: "Opens Research for this channel" — active from Phase 6; before that it shows "Coming in a later phase"). (3) Details: working title (required), look (pre-set from the channel, changeable: Whiteboard doodle / Comparison cards / Dark maps / AI-painted), planned publish date and time (optional; time defaults to 12:00 AM IST), "Facts I already fixed" note (optional).
- **Button:** **Create video** → makes the project with its 13 steps and opens it. The uploaded voiceover is stored now; its checks run in Phase 5.
- **States:** missing title/channel → inline message; script under the channel's minimum words → amber note "This script is about 6:10. This channel needs at least 8:00." (does not block); upload fails → "Upload stopped. Check your internet and try again." with Resume.
- **Phone:** single column; the Create button sticks to the bottom.

### 3. Project — `/projects/[id]`
- **Top bar:** back arrow, title (click to rename), channel chip, status pill, planned publish time, menu (Archive, Duplicate as new).
- **Tabs (desktop row; phone scrollable chips):** Overview · Script · Voice · Scenes · Photos · Build · Check · Upload. Tabs whose phase is not built yet show the coming-later card.
- **Overview tab (built here):** left column "Task list" — 13 rows in order, each with a tick circle, the step name, a one-line result when done ("Voiceover is 9:21, no problems"), and a state pill (To do / Working / Waiting for owner / Done / Failed / Skipped). Steps 4, 5 and 11 carry a red "STOP" tag. The current step row is expanded with its main button (e.g. "Open Script", which jumps to the right tab). Right column: "What's next" card with one sentence and one button; "Files" card listing stored files with their delete countdown; "Activity" list (who did what, when).
- **Step names (fixed):** 1 Fact check · 2 Voiceover check · 3 Transcript for subtitles · 4 Scene plan (STOP 1) · 5 2-minute sample (STOP 2) · 6 Full video · 7 Quality check · 8 Thumbnails · 9 Titles · 10 Description · 11 Upload and schedule (STOP 3) · 12 After it goes live · 13 Wrap up.
- **Step buttons in this phase:** each non-stop step has **Mark done** and **Skip** (skip asks for a one-line reason) so the list is usable before later phases automate it; later phases tick steps themselves. STOP steps show **Approve** and **Ask for changes** (with a comment box) to the owner only; editors see "Waiting for the owner". Approving step 5 is impossible before step 4 is approved; step 6 cannot start before step 5 is approved; step 11 needs steps 7–10 done.
- **Failed step card:** "What failed: …", "Try this instead: …", **Try again** (see conventions C7).
- **Script tab (built here, simple):** the script in a large text box with paragraph numbers, word count, estimated length, **Save**. Saving a changed script after a voiceover exists shows "The voiceover no longer matches these lines" and re-opens steps 1–3. Later phases add fact check and alignment panels here.
- **Phone:** task list first, then What's next, Files, Activity.
- **States:** project not found → "That video is not here."; archived → banner "Archived" + Restore.
- **Who:** all members; approvals owner only.

### 4. Channels — `/channels` and `/channels/[slug]`
- **List:** five cards: channel name, handle, look, language, minimum length, default voice, "YouTube: Not connected" (connection comes in Phase 16).
- **Profile page sections (form, owner can edit; editors read-only with a line "Only the owner can change channel rules"):** Basics (name, handle, YouTube channel ID, language); Script rules (large text box), Title pattern, Title length limit (default 90), Words the title must include (optional), Chapter rules (text), Minimum and target length, Reading speed (words per minute, default 179); Brand spellings (list of words that must be spelled exactly, e.g. iDEN, Cingular, Amp'd); Voice (default voice — text for now, picker from Phase 4; "Usually uploaded from another tool" switch); Look (default look, caption style later); Upload defaults (language, made for kids = No, altered content = Yes / Yes if narration is AI, category, default schedule time, tags that always go in, description footer lines); Competitors (list of channel names/handles with a note); Notes (free text, filled by Wrap up in Phase 16).
- **Buttons:** **Save changes**; **Reset to starting rules** (asks to confirm).
- **States:** unsaved changes warning on leaving.

## Data
Migration: `supabase/migrations/20261209000200_studio_channels_projects.sql` (not applied by builders).
- `studio.channels`: `id`, `slug text unique`, `name`, `handle`, `youtube_channel_id text null`, `language text check (language in ('en-US','ta'))`, `made_for_kids boolean default false`, `altered_content text check (altered_content in ('yes','if_ai_narration'))`, `default_look text check (default_look in ('doodle','cards','maps','painted'))`, `script_rules text`, `title_pattern text`, `title_max_chars int default 90`, `title_must_include text[] default '{}'`, `chapter_rules text`, `min_length_seconds int`, `target_min_seconds int`, `target_max_seconds int`, `min_words int null`, `words_per_minute int default 179`, `brand_terms text[] default '{}'`, `default_voice_id uuid null`, `default_voice_note text`, `voice_usually_uploaded boolean`, `category_id int default 28`, `schedule_time_ist time default '00:00'`, `default_tags text[]`, `description_footer text`, `competitors jsonb default '[]'`, `notes text`, `seed jsonb` (copy of the starting values for Reset), `sort int`, `updated_at`, `updated_by`.
- Seed rows:
  - `handset-graveyard` — Handset Graveyard, @handsetgraveyard, ID UCSKdlkmKyOKEVj0amwNn83w, en-US, altered `yes`, look `doodle`, min 480 s, target 480–720 s, title pattern "Every [DEAD / FAILED / WORST] [group] Explained in N Minutes" (negative word in capitals), script rules: "Chapters, each opening with a one-line paradox. No separate intro. Voiceover text only — no stage directions or headings inside spoken blocks. Delivered in two parts. End with a list of every fact that needs checking.", voice note "Caspian (made in Decible, uploaded)", `voice_usually_uploaded` true, competitors [Sticky Tech], category 28 (Science & Technology).
  - `prompt-to-frame` — Prompt To Frame, @prompttoframes, en-US, `yes`, look `cards`, min 480 s, target 480–1,800 s, `min_words` 2200, title pattern "[Setup A] vs [Setup B]: [plain question]?", script rules: the 10-part structure from the comparison skill (hook about 25 s, rules, what each tool is, why the subject is a trap, run A, bridge, run B, side by side, limits, the surprise + pinned-comment prompt + comment question); "Only say what the session showed. Numbers spelled out for the voice.", voice note "Aarini (made in Decible, uploaded)", competitors [mr miro @miromotions], category 28.
  - `the-vanishing-road` — The Vanishing Road, @thevanishingroad, en-US, `yes`, look `maps`, min 480 s, target 480–900 s, title pattern empty, script rules "History and empires. Chapters with clear headings. Only say what the source says; name the source when citing.", category 27 (Education).
  - `golden-pharma` — Golden Pharma, `ta`, `if_ai_narration`, look `cards`, min 60 s, category 22; `computer-world` — Computer World, `ta`, `if_ai_narration`, look `cards`, min 60 s, category 27.
- `studio.projects`: `id`, `channel_id`, `title`, `start_mode text check in ('script','voiceover','research')`, `look text`, `script_text text`, `script_version int default 1`, `facts_already_fixed text`, `planned_publish_at timestamptz null`, `status text` (computed and stored: `draft`,`working`,`needs_approval`,`needs_attention`,`ready`,`scheduled`,`live`,`done`), `current_step int default 1`, `cover_path text null`, `is_test boolean default false`, `music_enabled boolean default false`, `archived_at timestamptz null`, `created_by`, `created_at`, `updated_at`.
- `studio.project_steps`: `project_id`, `step_no int check 1..13`, `state text check in ('todo','running','needs_owner','done','failed','skipped')`, `fail_count int default 0`, `summary text`, `fail_what text`, `fail_try text`, `skip_reason text`, `updated_at`, `updated_by`; primary key (`project_id`,`step_no`).
- `studio.approvals`: `id`, `project_id`, `stop_no int check in (1,2,3)`, `decision text check in ('approved','changes')`, `summary_lines text[]` (max 10), `comment text`, `decided_by uuid`, `decided_at`.
- `studio.project_activity`: `id`, `project_id`, `member_id`, `text` (plain sentence), `created_at`.
- Server helper `setStep(projectId, stepNo, state, summary)` is the only way steps change; it recomputes `projects.status` and `current_step` and writes an activity line.

## Tasks (build order)
1. Migration with seeds. — Check: local run; five channels present; rule-10 values match CLAUDE.md exactly (unit test compares against a fixture table).
2. Step engine (`setStep`, order rules, status calculation, fail counter with the two-failures rule). — Check: unit tests for every rule in "Step buttons" above and for each status pill.
3. Channels list and profile form with owner-only save and Reset. — Check: editor cannot save (server test); Playwright edit + reload.
4. New video page with direct-to-storage voiceover upload and word/length estimate. — Check: create in each start mode; upload resume works after a dropped connection (simulate).
5. Home grid, filters, "Needs you", archive. — Check: Playwright at 380 px and 1280 px.
6. Project page with tabs, Overview task list, Script tab, approvals. — Check: editor sees "Waiting for the owner"; server refuses an editor's approve call; approving out of order is refused with a plain message.
7. Search box in the sidebar (title contains, across non-archived projects).
8. Remove Phase 1 placeholders for Home cards.

## Acceptance checklist
- I see my five channels with the right language and "altered content" settings.
- I can change a channel's title pattern and minimum length; an editor cannot.
- I can start a video by pasting a script and it shows the estimated length.
- I can start a video by uploading an MP3.
- The video page shows 13 steps with ticks; steps 4, 5 and 11 are marked STOP.
- As owner I can approve a STOP; as editor the button is greyed with "Waiting for the owner".
- Home shows cards with labels like "Needs approval" and "2h ago".
- On my phone I can open a project and read the task list without sideways scrolling.

## Out of scope
- Any automatic work inside the steps (voice checks, scene plan, rendering, upload) — later phases.
- YouTube connection per channel (Phase 16).
- Adding a sixth channel from the UI (the owner asks for it; a later migration adds it).
- Deleting projects for good (archive only).

## Assumptions
- A2.1 (Assumed) The Vanishing Road: minimum 8:00, target 8–15 minutes, category Education, no fixed title pattern.
- A2.2 (Assumed) Golden Pharma and Computer World: default look "comparison cards", minimum length 1:00, Tamil voice from Sarvam, categories People & Blogs / Education.
- A2.3 (Assumed) Prompt To Frame handle is @prompttoframes and its minimum length is 8:00 (skill says 8–30 minutes, at least 2,200 words).
- A2.4 (Assumed) Handset Graveyard and Prompt To Frame default to "voice usually uploaded" because Caspian and Aarini come from Decible.
- A2.5 (Assumed) Steps can be marked done or skipped by hand (with a reason) by any member, except the three STOP steps.
- A2.6 (Assumed) Projects are archived, never permanently deleted, since they are small records.
- A2.7 (Assumed) The project list shows every member all projects (no private projects).
- A2.8 (Assumed) Voiceover uploads accept MP3, WAV and M4A up to 500 MB.
- A2.9 (Assumed) Channels are fixed at the five seeded ones; adding more is not on a screen.

## Decided during build
- Task 1: no Docker or Supabase CLI here, so the migration is tested on the in-memory Postgres (PGlite) after the Phase 1 migration: runs twice, five channels, RLS on all 12 tables, only schema `studio` named. A unit test reads the rule-10 table straight out of CLAUDE.md and compares it with a fixture and with the seeded rows.
- Task 1: the `seed` column is filled from each row itself (every field except id, slug, sort and timestamps), so "Reset to starting rules" also brings back name, handle and notes. Added a small SQL function `studio.create_project_steps(project)` that makes the 13 "To do" rows.
- Task 1: guesses beyond the plan: every channel's chapter rules say "First chapter at 0:00. At least three chapters, each at least 10 seconds." (rule 12); Handset Graveyard brand spellings iDEN, Cingular, Amp'd (from the producer workflow); Golden Pharma and Computer World target 1–10 minutes with default voice note "Tamil voice from Sarvam"; Prompt To Frame script rules written as a numbered 10-part list.
- Task 1: `created_by`, `updated_by`, `decided_by` and activity `member_id` hold the studio member id (not the login id).
- Task 2: order rules beyond the three in the plan: approving the scene plan needs steps 1–3 finished (done or skipped); steps 7–10 count as finished for step 11 when done or skipped; steps 12 and 13 need step 11 approved. Steps 1–3 and 7–10 can otherwise be ticked in any order.
- Task 2: a STOP moves to "Waiting for owner" on its own when the steps before it become finished (STOP 2 when STOP 1 is approved). "Ask for changes" puts it back to "To do" with the comment as its result line; anyone then presses "Send to the owner" to ask again (it is not re-sent automatically). The owner can also approve a ready STOP straight from "To do".
- Task 2: two-failures rule: the first failure becomes one automatic retry (step shows Working); the second leaves it Failed (project shows Needs attention) with "What failed" / "Try this instead". "Try again" sets it back to To do and starts the count again — never a third automatic try.
- Task 2: status: Done when all 13 are finished; then Needs attention > Needs approval > Working; Scheduled once STOP 3 is approved (also when no publish time is set), shown as Live once the publish time has passed (worked out when shown, no background job); Ready once Full video (step 6) is done; otherwise Draft.
- Task 3: list fields (title words, brand spellings, tags) are typed one per line; lengths are typed as minutes:seconds ("8:00"). Video language appears in Basics and in Upload defaults as the same field. The unsaved-changes warning covers reload/close and links inside the app. Channel saves are not written to the audit log (the channel row keeps who changed it and when).
- Task 4: the page lives at `/projects/new` (the old `/new` link redirects). The project id is picked before the upload so the voiceover lands in `projects/<id>/voiceover/`; the project is created only after the file is fully stored, and the server checks the file is really there. Voiceovers are "working" files (24 hours by default). The planned time starts at the channel's default schedule time (12:00 AM IST).
- Task 4: files over 6 MB go up with resumable uploads through Supabase's signed resumable address (`/storage/v1/upload/resumable/sign` with the signed-upload token); smaller files go in one piece. "Resume" carries on from the last 6 MB piece (unit-tested with a simulated dropped connection). The resumable path has not been tried against the real Supabase project yet — test a >6 MB MP3 on the preview.
- Task 4: "Research a topic" can already create a video (no script needed); the page says Research itself comes in a later phase.
- Task 5: the card picture is a channel-coloured placeholder with initials until render phases produce frames. "Needs you" sits first on phones and after "Start creating" on desktop. Restore is in the card menu when "Show archived" is on. Home shows up to 200 videos.
- Task 6: "paragraph numbers" is a "Show paragraph numbers" view beside the text box (a plain text box cannot number lines). Saving a changed script re-opens steps 1–3 only while a voiceover file still exists; a STOP 1 already waiting is left as it is. "Duplicate as new" copies channel, look, script and facts (not the voiceover or publish time); a copy of a voiceover-start video becomes a script-start video. Archived videos refuse step and script changes until restored. Coming-later tabs: Voice (Phase 4), Scenes (7), Photos (8), Build and Check (9), Upload (15). The Files card's Open button gives a 1-hour link.
- Task 7: search waits 250 ms after typing and shows up to 20 newest matches; % and _ are searched as plain characters.
- Task 8: the coming-later cards for New video and Channels are removed; a unit test guards it. The Phase 1 Home smoke test now checks the empty state on a channel filter, because other smoke tests add videos to the stand-in.
- Checks: the Playwright stand-in for Supabase (`web/tests/e2e/fake-supabase.mjs`) now keeps rows in memory and understands the small part of the database and storage API the studio uses, so Home, channels, New video (script and MP3 upload), the project page, approvals and search are smoke-tested at 380 px and 1280 px. Editor checks run separately with `E2E_FAKE_ROLE=editor`. Real Supabase is still untested until the migrations are applied.
