# Phase 16 — Schedule and upload (STOP 3), after-live checks and wrap-up

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** The last steps: choose the publish date and time, approve, get the video onto YouTube, then check it after it goes live and write notes for the channel.
**What you'll see:** A date and time picker (12:00 AM IST by default) that warns if another video on the same channel is within 6 hours. A 10-line summary and a red **Schedule** button that only you can press. Until YouTube approves the app, you get a neat "hand-off pack" to upload through YouTube Studio; after approval the app uploads by itself.
**Who uses it:** Editors prepare; you press Schedule.
**Why it helps:** Nothing is scheduled by mistake, two videos never clash, and nothing is forgotten after the video goes live.
**Needs from you:** A Google Cloud sign-in setup for YouTube, your channels connected, and the YouTube API audit applied for (the app works in hand-off mode until it is approved).

## Goal
The owner can approve and schedule a finished video in Studio hand-off mode (default) or by direct API upload (after ticking "Audit approved"); the app tracks after-live checks and stores wrap-up notes per channel — ticking steps 11, 12 and 13.

## Who uses it
Owner (approves, connects channels; phone-friendly approval) and editors (prepare, do hand-off uploads if the owner asks, tick after-live checks).

## Business rules involved
- Rule 10: per-channel defaults — Handset Graveyard / The Vanishing Road / Prompt To Frame: English (United States), made for kids No, altered content Yes; Golden Pharma / Computer World: Tamil, No, "Yes if narration is AI".
- Rule 11: "Default schedule time 12:00 AM IST. Never schedule two videos on the same channel within 6 hours of each other — warn and suggest the next free slot."
- Rule 13: "Three titles + three thumbnails are kept for YouTube's A/B test (set in Studio — the API cannot set A/B tests)."
- Rule 14: "Subtitles on YouTube go through YouTube's Auto-sync (owner's rule), so the uploader does not push an SRT by default."
- Rule 15: "Until the YouTube API compliance audit is approved, uploads run in 'Studio hand-off' mode (upload pack + Claude/owner uploads via YouTube Studio). Direct API upload is switched on only when the owner ticks 'Audit approved' in Settings — videos uploaded by an unaudited API project are locked private with no appeal."
- Rule 6 (24-hour deletion — the pack must be used before the video is deleted) and rule 8 (keys and sign-in tokens server-side only).
- Users and roles: editors "Cannot see or change API keys, budget cap, members or channel connections".
- Build decisions step 11: "Upload and schedule — STOP 3 (settings summary in 10 lines; only the owner can press Schedule)"; step 12: "After it goes live: check A/B test is running, subtitles, chapters (checklist + reminder)"; step 13: "Wrap up: notes for the channel, next-topic idea only after searching YouTube".
- Build decisions: "A/B test only works once the video is public; Auto-sync needs 15–60 min after upload".
- Tech stack: "YouTube: Google OAuth per channel + YouTube Data API v3 (videos.insert with privacyStatus=private + publishAt, thumbnails.set) — only after audit; Studio hand-off mode before."

## Screens

### 1. Project → Upload tab → section "Schedule" (below the pack from Phase 15) — step 11, STOP 3
- **Mode banner:** "Mode: Studio hand-off (YouTube audit not approved yet)" in amber, or "Mode: Direct upload" in green. Editors see it read-only.
- **When:** date picker (DD/MM/YYYY) and time picker (12-hour, default 12:00 AM) with "IST" fixed; under it "That is 6:30 PM UTC the day before" in small text. **Clash check:** looks at this channel's other scheduled items (the app's own records, plus YouTube's list when the channel is connected). If any is within 6 hours before or after: red box "Another video on Handset Graveyard is set for 12/12/2026 at 12:00 AM IST ('Every FAILED Phone OS…'). Videos must be at least 6 hours apart. Next free slot: 12/12/2026 at 6:00 AM IST." with **Use next free slot**. The approve button is disabled while a clash exists. A time in the past, or less than 30 minutes ahead, is refused.
- **Settings summary (exactly 10 lines):**
  1. Channel: Handset Graveyard
  2. Title A: …
  3. Publish: 12/12/2026 at 12:00 AM IST
  4. Language: English (United States) · Not made for kids
  5. Altered or synthetic content: Yes
  6. Thumbnail A ready · B and C kept for the A/B test
  7. Chapters: 9, first at 0:00
  8. Tags: 10 · Comments on · Category: Science & Technology
  9. Subtitles: Auto-sync with the saved transcript (after upload)
  10. Video: 9:21 · 142 MB · deleted from the studio in 19 h
- **Buttons:** owner: **Schedule** (red; in hand-off mode the label is **Approve for upload**) and **Ask for changes** (comment). Editors: greyed with "Waiting for the owner" and **Send to owner**. The server refuses any non-owner call.
- **After approval — hand-off mode:** a "Hand-off pack" card:
  - **Download video (MP4)**, **Download thumbnails (A, B, C)**, **Download everything (zip)** (video, 3 thumbnails, description.txt, tags.txt, titles.txt, transcript.txt, pinned-comment.txt, settings.txt, credits.txt).
  - A numbered checklist with a copy button beside each item, in YouTube Studio order: upload the video file → Title A → Description → Thumbnail A → Made for kids: No → Show advanced settings: altered content Yes, tags (copy; ends with a comma), video language (check it is English (United States), not United Kingdom) → Subtitles: Add → Auto-sync → paste transcript in 3 parts (may be greyed for 15–60 minutes — come back) → A/B test "Title and thumbnail" with all three (will say "Ineligible" until public — set again after it goes live) → Visibility: Schedule, date written the way Studio wants it ("Dec 12, 2026") and time 12:00 AM → stop and check the summary → Schedule.
  - **Copy brief for Claude**: one block of plain text with all of the above, for use with the owner's upload skill in Chrome.
  - Field "YouTube link after scheduling" + **Mark as scheduled in Studio** (owner or editor) → project status "Scheduled".
  - Countdown warning: "The video file is deleted in 19 h. Upload it to YouTube before then."
- **After approval — direct mode:** progress "Uploading to YouTube — 40%"; then "Scheduled on YouTube for 12/12/2026 at 12:00 AM IST" with the link, and a short "Still to do in YouTube Studio" list (Auto-sync subtitles; A/B test after it goes live) since the API cannot do these.
- **States:** pack incomplete → the section lists what is missing with links; video expired → "The video was deleted after 24 hours. Rebuild it (only takes a few minutes) and come back."; channel not connected in direct mode → "This channel is not connected to YouTube yet — connect it in Channels."; upload failed twice → "YouTube did not accept the upload." / "Try this instead: use the hand-off pack and upload in YouTube Studio."; YouTube quota used up → "YouTube's daily limit is used up. Try after 1:30 PM IST, or use the hand-off pack."
- **Phone:** summary and Schedule button fit one screen; checklist items full width with large copy buttons.

### 2. Project → Upload tab → "After it goes live" (step 12)
- Appears once the project is Scheduled. Before the publish time: "Goes live in 2 days 4 h." After it: Home shows a "Needs you" card "Check 'Dead Phone Carriers' — it went live 40 minutes ago".
- **Checklist (each with a tick, a note box and a help line):** "A/B test is running with all 3 titles and thumbnails (if it says Ineligible, set it again and press Save)"; "Auto-synced subtitles show with correct timings (English (United States) by you)"; "Chapters appear on the video"; "Video language is still English (United States)" (or Tamil).
- In direct mode with the channel connected, **Check on YouTube** fetches what the API can see (is it public; do chapters parse from the description; caption track present; language) and pre-fills ticks, marking A/B as "must be checked in Studio".
- **Report (5 lines)** auto-written from the ticks, with **Copy**. **Mark step 12 done** needs all ticks or a note per unticked item.

### 3. Project → Upload tab → "Wrap up" (step 13)
- Form: Topic (pre-filled), Final title (which of A/B/C won, or typed), Publish time (pre-filled), "What worked", "What broke", "Next topic idea" with a **Search YouTube first** button beside it — the idea cannot be saved until a YouTube search for it has been run in this form (results shown in a compact list with competitor tags; reuses Phase 6 search). Optional **Suggest next topic with Claude** (cost tag; only enabled after a search).
- **Save notes** adds an entry to the channel's notes and ticks step 13; project status becomes Done.

### 4. Channels → profile → "YouTube connection" (owner only)
- Card: "Not connected" + **Connect YouTube** (Google sign-in in a new window asking for upload and read access; the owner must pick the right brand account). After: channel name and ID shown; warning if the ID differs from the profile's saved ID ("You connected 'Computer World' but this profile is Handset Graveyard — connect the right account"); **Disconnect**. Needs the Google sign-in client ID and secret from Settings; otherwise "Not connected yet — add your key in Settings".
- "Notes" tab on the channel profile: list of wrap-up entries, newest first (date, title, what worked/broke, next idea).

### 5. Settings → About → "YouTube audit approved" (owner only)
- Switch with a confirm dialog: "Only switch this on after Google has approved the API audit. Before approval, videos uploaded by the app are locked private forever." Requires typing APPROVED. Shows who switched it and when. Also a line with a link text "How to apply for the audit" (plain steps).

### 6. Schedule board — `/schedule` (sidebar under Manage)
- A simple list per channel of upcoming and recent items: date, time IST, title, state (Waiting for owner / Approved — upload in Studio / Scheduled / Live / Done), with gaps under 6 hours highlighted red. Empty: "Nothing scheduled."

## How it works
- **Clash check (`web/src/lib/schedule/slots.ts`):** inputs: channel's `uploads` rows with a publish time and state not cancelled, plus (if connected) the channel's videos with a future `publishAt` from the API (cached 10 minutes). Clash if |difference| < 6 h. Next free slot: step forward in 6-hour steps from the wanted time (12:00 AM, 6:00 AM, 12:00 PM, 6:00 PM IST…) until no clash. Checked again on the server at approval.
- **Approval:** writes `approvals` (stop 3) with the 10 summary lines; creates/updates the `uploads` row.
- **Hand-off zip:** worker job `upload.pack_zip` (cpu) → `final` file.
- **Google sign-in:** OAuth 2.0 web flow, routes `/api/youtube/connect` and `/api/youtube/callback`; scopes `youtube.upload` and `youtube.readonly`; refresh token stored sealed in `studio.secrets` as `yt_refresh_<channel_slug>`; state parameter signed; owner only.
- **Direct upload (only when `audit_approved` is true, checked on the server at send time):** the app refreshes an access token (light call on Vercel) and starts worker job `youtube.upload` (cpu) with the sealed access token and signed download URLs. The worker does a resumable `videos.insert` (`part=snippet,status`; `snippet.title` = title A, `description`, `tags`, `categoryId`, `defaultLanguage` and `defaultAudioLanguage` = `en-US` or `ta`; `status.privacyStatus=private`, `status.publishAt` = UTC time, `status.selfDeclaredMadeForKids=false`, `status.containsSyntheticMedia` = the pack's altered-content value), then `thumbnails.set` with thumbnail A. It does NOT upload captions (rule 14) and does not touch A/B tests (rule 13). Result: video ID and link. If `audit_approved` is false the job type is refused by the server — there is no way to trigger an API upload from the UI or the routes.
- **After-live reminder:** no email or push; Home "Needs you" card from 30 minutes after `publish_at` until step 12 is done. Status moves Scheduled → Live when the publish time passes.
- **Check on YouTube:** `videos.list` (status, snippet, contentDetails) and `captions.list` on Vercel with the channel token.
- **Error text table:** `yt_quota`, `yt_auth` ("YouTube sign-in has expired." / "Ask the owner to reconnect the channel in Channels."), `yt_rejected`, `file_expired`.

## Data
Migration: `supabase/migrations/20261209001600_studio_uploads.sql` (not applied by builders).
- `studio.youtube_connections`: `channel_id primary key`, `google_account_email text`, `youtube_channel_id text`, `youtube_channel_title text`, `connected_by uuid`, `connected_at`, `last_ok_at`.
- `studio.uploads`: `id`, `project_id unique`, `channel_id`, `mode text check in ('handoff','api')`, `publish_at timestamptz`, `status text check in ('draft','awaiting_owner','approved_handoff','uploading','scheduled','live','done','failed','cancelled')`, `summary_lines text[]`, `approved_by uuid null`, `approved_at`, `handoff_zip_path text null`, `youtube_video_id text null`, `youtube_url text null`, `marked_scheduled_by uuid null`, `job_id uuid null`, `created_at`, `updated_at`.
- `studio.after_live_checks`: `upload_id`, `key text check in ('ab_test','subtitles','chapters','language')`, `ok boolean`, `note text`, `auto boolean default false`, `checked_by uuid`, `checked_at`, primary key (`upload_id`,`key`).
- `studio.channel_notes`: `id`, `channel_id`, `project_id`, `topic`, `final_title`, `publish_at`, `worked text`, `broke text`, `next_topic text`, `next_topic_search_run_id uuid` (required when `next_topic` is filled), `created_by`, `created_at`.
- `studio.settings`: `audit_approved` now active, plus `audit_approved_by`, `audit_approved_at`.

## Tasks (build order)
1. Migration.
2. Slot logic with tests: clash inside 6 h; next free slot; IST↔UTC across midnight; past time refused.
3. Summary builder (exactly 10 lines) and STOP 3 approval (owner-only server check; re-checks pack validity, clash and file presence at the moment of approval).
4. Web: Schedule section, hand-off pack card, checklist with copy buttons, Studio date format, "Copy brief for Claude", mark-as-scheduled.
5. Worker: `upload.pack_zip`.
6. Web: Google sign-in connect/callback/disconnect, channel-ID mismatch warning, token sealing. — Check: recorded-response tests; refresh token never returned to the browser.
7. Settings audit switch with typed confirm and audit-log entry.
8. Worker: `youtube.upload` (resumable, chunked 8 MB, retry on 5xx once) + `thumbnails.set`, with recorded-response tests and a mock; server gate on `audit_approved`. — Check: test proves the job is refused when the switch is off, whoever calls it.
9. Web: After-live checklist, "Check on YouTube", 5-line report, Home reminder card, status Scheduled → Live.
10. Web: Wrap-up form with the search-first rule (server-enforced), channel Notes tab.
11. Web: Schedule board. Playwright smoke at 380 px and 1280 px.

## Acceptance checklist
- The time defaults to 12:00 AM IST and the date shows as DD/MM/YYYY.
- If I pick a time within 6 hours of another video on that channel, I'm warned and offered the next free slot.
- I see a 10-line summary before approving; only I can press the button.
- In hand-off mode I can download everything and copy each field in the order YouTube Studio asks for it.
- Direct upload cannot happen while "Audit approved" is off.
- After the publish time, Home reminds me to check the A/B test, subtitles and chapters.
- I cannot save a next-topic idea without searching YouTube for it first.
- Wrap-up notes appear on the channel's page.

## Out of scope
- Driving YouTube Studio in Chrome from inside the app (the owner or Claude chat does the hand-off upload).
- Setting A/B tests or Auto-sync by API (not possible).
- Uploading Shorts; publishing instantly ("Publish now"); playlists, end screens, cards.
- Email, WhatsApp or push reminders.
- Applying for the audit (the owner does this with Google).

## Assumptions
- A16.1 (Assumed) Next free slot steps in 6-hour blocks from the wanted time (12:00 AM, 6:00 AM, 12:00 PM, 6:00 PM IST).
- A16.2 (Assumed) A publish time must be at least 30 minutes in the future.
- A16.3 (Assumed) In hand-off mode the owner's button reads "Approve for upload", and anyone on the team can then mark it "scheduled in Studio" with the YouTube link.
- A16.4 (Assumed) Direct upload sends title A and thumbnail A only; B and C stay in the app for the Studio A/B test.
- A16.5 (Assumed) Reminders are shown only inside the app (Home "Needs you"), starting 30 minutes after the publish time.
- A16.6 (Assumed) Each channel is connected with its own Google sign-in by the owner; sign-in tokens are stored sealed like other keys.
- A16.7 (Assumed) Switching on "Audit approved" needs typing APPROVED and is recorded with name and time.
- A16.8 (Assumed) A new sidebar item "Schedule" lists upcoming videos per channel.
- A16.9 (Assumed) The altered-content answer is sent through YouTube's "contains synthetic media" field in direct mode.

## Decided during build
- The 6-hour rule is claimed in the database: `studio.claim_publish_slot` takes a per-channel advisory lock, checks the channel's other held slots (and the YouTube times the app passes in) and saves the uploads row in one step, so two approvals at once cannot both win. The screen's clash box is only a preview; the server checks again.
- Hand-off approval puts step 11 in "Working" ("Approved for … — upload it in YouTube Studio") and packs the zip; step 11 is done only when someone presses "Mark as scheduled in Studio" with the YouTube link (status Scheduled). The owner can take an unscheduled hand-off approval back to change the time.
- Editors can propose a time ("Send to owner" saves it as Waiting for owner); only the owner's approval holds a slot.
- Direct upload: the job is linked to step 11; a fresh access token is made at every send and sealed with the job (never stored). The "Audit approved" gate is in `startJob` and `sendJob` (so retries and re-sends are refused too), and the job cannot be started from the browser at all. The thumbnail sent is the preferred slot, treated as A.
- A refused thumbnail does not undo a direct upload: the result says "Set thumbnail A in YouTube Studio".
- After a failed direct upload the owner can try again (up to 2 failures) or switch that video to the hand-off pack.
- Sign-in tokens live in `studio.secrets` as `yt_refresh_<channel slug>` (the name check was widened); they are not listed on Settings → Keys. The callback puts only a short result code in the address bar; the channel page shows fixed words for it.
- The wrap-up search is saved as a Research search run on the project; a next-topic idea saves only with a search for that exact topic in the last 24 hours. "Suggest next topic with Claude" reuses the Research angles job (Claude meter, cost tag shown); picking an idea needs a new search before saving.
- The after-live reminder on Home shows to the whole team (anyone can do step 12); approvals in "Needs you" stay owner-only.
- Steps 11–13 on the Overview point to the Upload tab (the generic step buttons refuse approve/done there); step 13's tab is now Upload.
- A generic "job failed" hook was added for jobs (used by `thumb.check` and `youtube.upload`).
- The default suggested time uses the channel's saved schedule time (00:00 = 12:00 AM IST by default).
- Phase 15 review fixes were made first (commit "Phase 15 fix: …"): thumbnail size read on the server only, real byte size and the 2 MB limit, 44 px tag remove buttons, owner-only unticking of "AI voice", a failed check clears OK, hashtags refresh after save.
- Outside steps (not done by the builder): apply migration 20261209001600, redeploy the worker, create the Google OAuth client with redirect `<APP_BASE_URL>/api/youtube/callback`. Until then the YouTube card says "Not connected yet — add your key in Settings" and uploads use the hand-off pack.
- Test stand-in fix: the fake Supabase kept the first multipart part of an upload ("cacheControl"), not the file, so the Phase 15 fix (server-read thumbnail size only) showed "Size not read yet" in Playwright. The fake now keeps the file part; the app code is unchanged.
