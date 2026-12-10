# Roadmap — Khasim's Dhamaka Studio

Status: Approved — 09/12/2026
Integration branch: build/dhamaka-studio

## Simple explanation
**What it is:** Your own private studio website that turns a script into a finished YouTube video — voice, pictures, captions, upload pack and schedule — for all five channels.
**What you'll see:** A dark home page (light switch available) with your videos as cards. Each video has a 13-step task list, the same steps you use in Claude chat today, with three red STOP points only you can approve: the scene plan, the 2-minute sample, and the schedule.
**Who uses it:** You (owner) and the editors you add. Editors prepare everything; you approve.
**Why it helps:** It replaces paid credits on Decible and Viducer with free voices and a rented computer, and keeps paid extras inside ₹1,000 a month for 20–30 videos.
**What it never does:** It never touches Golden Pharma data, never keeps videos longer than 24 hours, never spends past your limit, and never uploads to YouTube by itself until Google approves the audit.
**Needs from you:** A few free accounts and keys (listed at the bottom), a 30-second recording of your voice, and your 3 thumbnails per video.

## Phases
| # | Phase | Simple one-liner | Depends on | Status | Note |
|---|---|---|---|---|---|
| 1 | Foundation | Login, dark/light app shell, Settings for keys, budget and team, and the 24-hour file cleaner. | — | Built with notes | All 15 tasks built. Migration not applied (main session). Real sign-in untested until the migration + env values are in place; one item under Needs your decision. Plan: phase-1-foundation.md |
| 2 | Channels and projects | A rules page for each of the 5 channels, and every video as a project with the 13-step task list and 3 STOP points. | 1 | Built with notes | All 8 tasks built; migration 20261209000200 written, not applied (main session). Tested on in-memory stand-ins only; the resumable (>6 MB) voiceover upload needs one real try on the preview. Plan: phase-2-channels-projects.md |
| 3 | Worker and jobs | The rented computer on Modal that does the heavy work, with progress bars in plain words. | 1 | Built with notes | All 9 tasks built. Migration 20261209000300 written, not applied, and the worker is not deployed to Modal (main session; owner needs a Modal account). Web ↔ worker ping tested locally only. Plan: phase-3-worker.md |
| 4 | Voice Studio | Paste a script, pick a voice, get a checked voiceover; redo one paragraph; your own cloned voice. | 1, 2, 3 | Built with notes | All 12 tasks built. Migration 20261209000400 written, not applied; voice models and paid keys untested live (model downloads blocked here, so tests use a mock voice; worker not deployed). Plan: phase-4-voice-studio.md |
| 5 | Voiceover check and captions | Upload any voiceover; the app checks it, times every sentence, and makes the subtitle transcript, SRT and caption styles. | 2, 3, 4 | Built with notes | All 10 tasks built. Migration 20261209000500 written, not applied; worker not deployed, so the check and timing were tested with a mock transcriber and synthetic audio only. Plan: phase-5-voiceover-check-captions.md |
| 6 | Research and fact check | Search YouTube, pick competitors, get 3 titles and a script with Claude; check every fact with sources. | 2, 3, 5 | Built with notes | All 9 tasks built. Migration 20261209000600 written, not applied; worker not deployed and no Claude/Google keys yet, so Claude and YouTube were tested with recorded answers only. Plan: phase-6-research-fact-check.md |
| 7 | Scene plan (STOP 1) | Claude proposes what to show for every sentence; you approve a 10-line summary. | 5, 6 | Built with notes | All 10 tasks built (plus the two Phase 6 money fixes). Migration 20261209000700 written, not applied; worker not deployed and no Claude key yet, so planning was tested with canned Claude answers only. Plan: phase-7-scene-plan.md |
| 8 | Photos and media | Find free real photos, upload or paste links; blurry or small photos are refused; credits saved automatically. | 3, 7 | Built with notes | All 9 tasks built. Migration 20261209000800 written, not applied; worker not deployed, so photo search, checks and Find photos for all were tested with recorded answers and generated images only. Plan: phase-8-photos-media.md |
| 9 | Video builder: doodle | Builds the 2-minute sample (STOP 2) and the full whiteboard-doodle video with sound effects, optional music, even loudness and a quality check. | 5, 7, 8 | Built with notes | All 12 tasks built; loudness, peak and picture/sound lengths measured in tests on real local renders. Migration 20261209000900 written, not applied; worker not deployed and ElevenLabs Music tested with mocks only. Plan: phase-9-render-doodle.md |
| 10 | Cards and maps looks | Adds the comparison-cards look (your screen recordings side by side) and the dark maps look. | 9 | Built with notes | All 10 tasks built (plus four Phase 9 fixes); both looks render end to end in tests with loudness and sync measured. Migration 20261209001000 written, not applied; worker not deployed, so recordings and previews were tested locally only. Plan: phase-10-cards-maps-engines.md |
| 11 | AI pictures and clips | Paint a scene with AI in 11 house styles or make one short AI clip — cost shown first, stopped at your limit. | 7, 9 | Built with notes | All 9 tasks built (plus four Phase 10 fixes); a mock-made painted film renders and passes every check, money and clip limits tested at tiny caps. No RunPod key yet, so AI buttons say "Not connected yet"; migration 20261209001100 written, not applied; worker not deployed. Plan: phase-11-ai-painted-clips.md |
| 12 | Timeline editor | Watch the video with numbered scene pictures under it; click a scene to change it; undo/redo; add music and sound effects. | 9, 10, 11 | Built with notes | All 10 tasks built (plus three Phase 11 money fixes); edits, undo/redo after reload, pause-only cuts and Rebuild rules (sound remix, carried approval, new sample over 1 in 10) are tested. Migration 20261209001200 written, not applied; worker not deployed, so Rebuild says "Not connected yet". Plan: phase-12-timeline-editor.md |
| 13 | Edit by text | Delete words in the transcript to cut the video; remove "um"s and long pauses; re-voice one sentence. | 4, 5, 9 | Built with notes | All 11 tasks built (plus five Phase 12 fixes); cuts land in pauses, and loudness, peak and 50 ms sync are measured after text edits in tests; caption word fixes now reach burned captions. Migration 20261209001300 written, not applied; worker not deployed, so upload/export/re-voice say "Not connected yet". Plan: phase-13-edit-by-text.md |
| 14 | Shorts cutter | Finds the best 30–60 second moments and makes tall Shorts with big captions. | 5, 9, 13 | Built with notes | All 9 tasks built (plus five Phase 13 fixes); Shorts come out 1080×1920 with burned captions, cuts on pauses, and −14 LUFS / −1.5 dBTP / 50 ms sync measured in tests. Migration 20261209001400 written, not applied; worker not deployed and no Claude key yet, so Find, Make and Ask Claude say "Not connected yet". Plan: phase-14-shorts-cutter.md |
| 15 | Upload pack | 3 thumbnails (checked at 1280×720), 3 titles, description with real chapter times, tags, pinned comment, credits. | 5, 6, 8, 9 | Built with notes | All 8 tasks built: thumbnails refused unless exactly 1280×720 (browser, file header and worker check), title checks, description with real chapter times and credits, 8–12 tags, transcript in 3 parts, owner-only Tamil altered switch. Migration 20261209001500 written, not applied; worker not redeployed and no Claude key yet, so suggestions say "Not connected yet". Plan: phase-15-upload-pack.md |
| 16 | Schedule and upload (STOP 3) | Pick the time (12:00 AM IST, 6-hour gap rule), approve, hand-off pack or direct upload, after-live checks and channel notes. | 15 | Built with notes | All 11 tasks built: owner-only STOP 3 with the 6-hour rule claimed in the database, hand-off pack by default, direct upload only after "Audit approved" (refused on the server by every road), Google sign-in per channel, after-live checks, wrap-up with search-first, Schedule board. Migration 20261209001600 written, not applied; worker not redeployed; no Google sign-in client yet, so YouTube cards say "Not connected yet". Plan: phase-16-schedule-upload.md |
| 17 | Usage and full test | A page showing every rupee and credit used, and one test video in each of the four looks from script to upload pack. | 1–16 | Built with notes | All 10 tasks built: Usage page, Self-test (four TEST videos pass the real quality checks, script to hand-off pack, ₹0 spent), CI and 3 safety scripts, whole-app sweep (3 fixes), owner guide and README "Going live"; whole suite green 3 runs in a row. Migration 20261209001700 written, not applied; worker not redeployed and no real keys, so the real-mode Self-test waits for go-live. Plan: phase-17-usage-and-full-test.md |

Shared decisions used by every phase (folders, libraries, database access, file rules, money rules, look and feel, content rules, how builders check work) are in docs/plans/conventions.md.

Status values: Planned → Building → Built / Built with notes / Needs help / Needs your decision / Skipped (blocked by phase X)

## All assumptions (for one-time review)
Every (Assumed) item from all phase plans, collected here. Total: 136.

**The five most worth a look before approving**
- A0.4 — Working files (voiceovers, photos, thumbnails) follow the 24-hour rule by default, which means a video left waiting for your approval overnight may need its voiceover uploaded again. You can lengthen this yourself in Settings (24 hours / 3 days / 7 days). Finished videos always stay 24 hours only.
- A6.2 — The rules for picking competitor videos are a guess; your own written rules should replace them.
- A2.1 / A2.2 — The starting rules for The Vanishing Road, Golden Pharma and Computer World are guesses.
- A9.3 — AI-made music uses ElevenLabs Music and counts against the ₹1,000.
- A17.3 — The final test makes one test video per look (four), not one per channel (five), and stops at the hand-off pack.

**From CLAUDE.md**
- AC.1 The studio lives inside the existing Supabase project "Golden Pharma's Project" (chosen because it has no stored files yet).
- AC.2 Design colours: indigo buttons, red #D03F2D accent, green for success, amber for warnings.

**Conventions (all phases)**
- A0.1 Tool versions and libraries: Next.js 15, React 19, Tailwind 3.4, Python 3.11 and the small library list in conventions.
- A0.2 The main session adds the `studio` area to the Supabase project's exposed API list; only the server's master key can read it.
- A0.3 Login is email + password, with an optional emailed sign-in link.
- A0.4 Working files keep 24 hours by default; owner can set 3 or 7 days; finished videos always 24 hours.
- A0.5 The 30-second voice sample and 8-second voice previews are kept (not deleted at 24 hours).
- A0.6 The main session raises the Supabase upload size limit to at least 2 GB.
- A0.7 A confirm box appears for any paid action of ₹50 or more.
- A0.8 Headings use the Barlow Condensed font; text uses Inter.

**Phase 1 — Foundation**
- A1.1 Owner email is theofficialcomputerworld@gmail.com.
- A1.2 No Google sign-in button on the login page.
- A1.3 First owner login is made on a one-time setup page protected by a setup code.
- A1.4 Keys are stored encrypted inside the studio's own tables.
- A1.5 The hourly cleanup runs as a Vercel scheduled job.
- A1.6 A second owner may be added; the last owner can never be removed.
- A1.7 Claude credit limit default is $100.

**Phase 2 — Channels and projects**
- A2.1 The Vanishing Road: minimum 8:00, target 8–15 minutes, Education category, no fixed title pattern.
- A2.2 Golden Pharma and Computer World: comparison-cards look, minimum 1:00, Tamil voice from Sarvam.
- A2.3 Prompt To Frame handle @prompttoframes, minimum 8:00, at least 2,200 words.
- A2.4 Handset Graveyard and Prompt To Frame default to "voice usually uploaded" (Caspian / Aarini from Decible).
- A2.5 Normal steps can be marked done or skipped by hand with a reason; STOP steps cannot.
- A2.6 Projects are archived, never permanently deleted.
- A2.7 Every member sees all projects.
- A2.8 Voiceover uploads: MP3, WAV, M4A up to 500 MB.
- A2.9 Channels are fixed at the five seeded ones.

**Phase 3 — Worker**
- A3.1 Worker sizes: 8-core CPU and one T4 GPU, both asleep when idle.
- A3.2 Modal prices used for the information-only Modal meter.
- A3.3 Keys are sent to the worker sealed inside each job, not stored on Modal.
- A3.4 Progress is polled every 4 seconds.
- A3.5 The main session deploys the worker to the owner's Modal account.

**Phase 4 — Voice Studio**
- A4.1 Eight Kokoro and eight Google Chirp 3 HD voices seeded.
- A4.2 ElevenLabs priced at ₹0 against the cap (existing plan); characters still counted.
- A4.3 Sarvam ₹15 per 10,000 characters; Google Chirp $30 per 10,00,000 after the free 10,00,000.
- A4.4 Google voice uses a simple API key.
- A4.5 A paragraph passes when 4 of its first 6 words and 70% of all words match.
- A4.6 Pause between paragraphs 0.35 s.
- A4.7 Only the owner creates or deletes a cloned voice.
- A4.8 Voice sample 20–60 seconds; sample and previews are kept.
- A4.9 Sarvam model bulbul:v2 (voices Anushka, Karun); ElevenLabs model eleven_multilingual_v2.
- A4.10 Speech-check models: faster-whisper distil-large-v3 (English), large-v3 (Tamil).

**Phase 5 — Voiceover check and captions**
- A5.1 Long silence = 2.0 s or more (1.0 s at the start).
- A5.2 Clipping flagged at more than 5 full-scale runs in one second.
- A5.3 With no script, the heard text becomes the script.
- A5.4 Chapters come from script headings or are set by hand.
- A5.5 Four caption styles; burned captions off by default on long videos.
- A5.6 Word-match figure is information only (warning under 40%).
- A5.7 A re-recorded line is spliced in at the surrounding pauses.

**Phase 6 — Research and fact check**
- A6.1 Claude model claude-sonnet-4-5 at $3 / $15 per million tokens, $10 per 1,000 searches; editable.
- A6.2 Competitor picking rules (competitor-list channels or top 10 by views, 8–30 minutes, last 24 months, English; top 3 ticked).
- A6.3 Competitor transcripts fetched from public captions, with a paste box as fallback.
- A6.4 "Too close" = 72% word similarity or a shared run of 6 words.
- A6.5 Fact checking uses Claude's web search, up to 3 searches per fact.
- A6.6 YouTube research uses the same Google Cloud key as Google voice.
- A6.7 Scripts are written in two parts; length estimated at 179 words a minute.
- A6.8 Members may mark a fact "right" by hand with a note.

**Phase 7 — Scene plan**
- A7.1 The ≤10-line summary is written by fixed code in a fixed order.
- A7.2 Scene lengths: 1.5–6 s doodle, 3–12 s other looks.
- A7.3 Three doodle character styles (stick figures default, round-head, none).
- A7.4 Edits changing the plan by more than 10% or changing the look need approval again.
- A7.5 Content rules (gambling, alcohol, dating, magic, idol stories, immodest images, riba) enforced by a word list plus instructions to Claude; cannot be overridden on screen.
- A7.6 "Real product" detection uses brand spellings, script product names and a bundled brand list.
- A7.7 Sound effects on at most one third of scenes.
- A7.8 The owner is told about pending approvals only inside the app.

**Phase 8 — Photos and media**
- A8.1 Openverse is the second free photo source.
- A8.2 Allowed licences: public domain, CC0, CC BY, CC BY-SA.
- A8.3 "Not sourcing named real people" = hiding Commons portrait/named-person files only.
- A8.4 Only the owner can tick "real, identifiable person" on an upload.
- A8.5 Photos under 1,200 px not offered; 1,200–2,399 px used smaller.
- A8.6 Sourced photos can be fetched again after deletion; credits kept forever.
- A8.7 Upload limits: images 50 MB, recordings 2 GB.
- A8.8 "Find photos for all" auto-picks the first passing result, marked "please check".

**Phase 9 — Video builder**
- A9.1 Sample ends at the pause nearest 2:05.
- A9.2 Sound effects are generated by our own code.
- A9.3 AI music via ElevenLabs Music, instrumental, about $0.50 a minute, inside the ₹1,000 cap.
- A9.4 Music defaults: 20 dB under the voice, 2 s fade in, 3 s fade out, looped; one track per video.
- A9.5 Loudness passes at −15 to −13 LUFS, peak ≤ −1.4 dB.
- A9.6 Fonts: Permanent Marker, Patrick Hand, Inter, DejaVu Sans Mono.
- A9.7 H.264 quality 20, AAC 192 kbps; films over 20 minutes build in two halves.
- A9.8 Only the owner can override a red automatic check, with a reason.
- A9.9 The sample may show "Photo missing" placeholders; the full video may not.
- A9.10 Doodle sprite set starts with 20 sprites plus characters.

**Phase 10 — Cards and maps**
- A10.1 Comparison videos: two sides by default, three at most.
- A10.2 Dark maps drawn by our own code from free Natural Earth shapes.
- A10.3 Route places from a bundled list of about 7,000 cities or typed coordinates.
- A10.4 Cards look drawn at 15 frames a second, written at 30.
- A10.5 Cards colours follow the first comparison video (blue A, orange B, red accent).
- A10.6 Golden Pharma and Computer World use the cards look for now.
- A10.7 Recording sections are marked by hand.

**Phase 11 — AI pictures and clips**
- A11.1 The 11 house style names and wordings.
- A11.2 Picture model FLUX.1 schnell (~$0.005 each) and clip model Wan 2.2 720p (~$0.06 a second) on RunPod; editable.
- A11.3 Clips 4–8 s (default 5); at most 3 paid attempts per video.
- A11.4 Every AI clip asks for a confirm.
- A11.5 In the doodle look, AI pictures sit inside a photo-card frame by default.
- A11.6 Style sample tiles are name cards until real samples are generated.
- A11.7 "no text, no watermark, no logo" is added to every AI prompt; nothing about people or animals.

**Phase 12 — Timeline editor**
- A12.1 The reference "Chat" button becomes a per-scene "Notes" drawer.
- A12.2 Full editing needs a wide screen; phones are watch-and-comment.
- A12.3 Undo keeps 200 steps and survives reload; spent AI money is not returned.
- A12.4 Scenes can be split or merged, never deleted.
- A12.5 Changed scenes show as stills until rebuilt.
- A12.6 Caption word fixes do not change the script or voice.

**Phase 13 — Edit by text**
- A13.1 Default filler list (um, uh, er, ah, hmm, you know, I mean).
- A13.2 Pauses over 0.8 s shortened to 0.4 s by default.
- A13.3 Re-voiced sentence: picture stretched 0.8×–1.25×, else held or trimmed.
- A13.4 Re-voicing in a built project rebuilds the affected scenes.
- A13.5 Uploads up to 2 GB; export up to 1080p.
- A13.6 Cut lists are kept and re-applied if the same file is uploaded again.
- A13.7 Automatic filler removal is English-only at launch.

**Phase 14 — Shorts**
- A14.1 Moments picked by a free scoring rule; Claude optional.
- A14.2 Five suggestions by default (max 10); 15–60 s allowed, 30–60 s target.
- A14.3 Reframing is Fit or Fill, not a redrawn vertical layout.
- A14.4 Default captions "Bold pop", large, lower third, channel name on top.
- A14.5 Shorts are downloads only.

**Phase 15 — Upload pack**
- A15.1 Thumbnails exactly 1280×720, JPG/PNG, max 2 MB.
- A15.2 Step 8 can be ticked with thumbnail A only, with a warning.
- A15.3 Near-identical titles or thumbnails warn but do not block.
- A15.4 Description follows the upload-skill layout, up to 3 hashtags.
- A15.5 Tamil channels: altered content worked out from AI narration; owner can switch.
- A15.6 Claude suggestions for hook, tags, pinned comment are optional.
- A15.7 Comments On; category from the channel profile.

**Phase 16 — Schedule and upload**
- A16.1 Next free slot moves in 6-hour blocks.
- A16.2 Publish time at least 30 minutes ahead.
- A16.3 Hand-off button reads "Approve for upload"; any member can then mark "scheduled in Studio".
- A16.4 Direct upload sends title A and thumbnail A only.
- A16.5 Reminders only inside the app, from 30 minutes after publish time.
- A16.6 Each channel connected by the owner with its own Google sign-in.
- A16.7 "Audit approved" needs typing APPROVED and is recorded.
- A16.8 New sidebar item "Schedule".
- A16.9 Altered-content answer sent via YouTube's "contains synthetic media" field.

**Phase 17 — Usage and full test**
- A17.1 Modal use beyond the $30 free credit counts against the ₹1,000.
- A17.2 Supabase data-out is estimated; warnings at 50 GB and 150 GB of 250 GB.
- A17.3 One test video per look (four), not per channel (five).
- A17.4 Test videos are about 2 min 30 s, auto-approve stops when allowed, and stop at the hand-off pack.
- A17.5 Editors see usage bars but not the activity list, prices or self-test.
- A17.6 Checks run automatically on GitHub if the repo is there.

## Waiting for the user
Keys, data, or decisions needed. Updated during the build. Nothing here blocks building — each feature shows "Not connected yet — add your key in Settings" until its item arrives.

| # | What | Needed for | Phase |
|---|---|---|---|
| 1 | Confirm owner email (theofficialcomputerworld@gmail.com) and choose a password at first login | Signing in | 1 |
| 2 | Modal account (free Starter) — so the main session can deploy the worker; then worker address + secret go into Settings | All heavy work: voice, timings, video building | 3 |
| 3 | 30-second clean recording of your own voice, and the permission tick | Your cloned voice | 4 |
| 4 | ElevenLabs API key (existing account) | ElevenLabs voices; AI-made music | 4, 9 |
| 5 | Google Cloud project + API key with Text-to-Speech (Chirp 3 HD) and YouTube Data API v3 switched on | Google voices; YouTube research; clash check | 4, 6 |
| 6 | Sarvam account + API key | Tamil voice | 4 |
| 7 | Claude (Anthropic) API key | Research, fact check, scene plans, suggestions | 6, 7 |
| 8 | Your own rules for picking competitor videos, if you have them written down | Research defaults | 6 |
| 9 | Check the starting rules for The Vanishing Road, Golden Pharma and Computer World | Channel profiles | 2 |
| 10 | RunPod account + API key | AI pictures and AI clips | 11 |
| 11 | Screen recordings of each test run (per comparison video) | Prompt To Frame videos | 10 |
| 12 | A music track you have rights to (only if you want music) | Background music | 9 |
| 13 | 3 thumbnails per video from ChatGPT/Gemini | Upload pack | 15 |
| 14 | Google sign-in client (OAuth client ID + secret) in the same Google Cloud project, and each channel connected once | Direct upload; checking YouTube's schedule | 16 |
| 15 | YouTube API compliance audit — apply with Google; tick "Audit approved" only after approval | Direct upload (hand-off mode works meanwhile) | 16 |
| 16 | Decision: keep working files 24 hours (default) or 3 / 7 days | Videos that wait overnight for your approval | 1 |
| 17 | Main session tasks at go-live (not the owner): apply the 18 migration files (17 phases + tidy-up), expose the `studio` area, raise the upload limit, set server settings, deploy the worker, run Self-test | Going live | 1, 3, 17 |

## Approval notes (09/12/2026)
- Owner replied "approved". Working-file retention: owner gave no choice, so the default stays 24 hours with the owner-only 24 h / 3 days / 7 days setting.
- A6.2 replaced by the owner's saved competitor rules (see phase 6).
- A9.3 (AI music via ElevenLabs, inside the ₹1,000 cap) and A17.3 (four test videos, stop at hand-off pack) accepted as planned.

## Tidy-up pass (after Phase 5)
Not a roadmap phase; no phase rows changed. Fixed on 09/12/2026:
- **Playwright made reliable (no skips, no extra retries, no loosened checks).** Root causes: (1) the route-wide `(app)/loading.tsx` Suspense boundary sometimes left a page change stuck for good under load (Create video spinner never ended; channel filter link did not move) and, on first load, briefly left a hidden second copy of the page (duplicate "Waiting for the owner", "Broken job", Script box) — the boundary was removed (pages now load whole; nothing else changed); (2) tests acted before the page was hydrated — new `open()`/`reload()` helpers wait until the page is revealed and hydrated; (3) the phone and desktop runs shared the stand-in's running jobs — the two jobs tests now take turns with a lock in the stand-in; (4) jobs/shell specs ran owner checks in the editor run — now owner-only like the other owner specs. Result: owner + editor suites passed 3 full runs in a row (62 + 16 passed each time, 0 failed).
- **Rule 17 (cuts on pauses):** the Timings card now says "N cuts are not on a pause yet" and marks each such sentence "(no pause here — use the arrows)", using the worker's `in_pause`.
- **Sign-in:** strangers and members with a wrong password (and the sign-in link form) get the same answer after a similar wait (at least 1.2 s plus a little random time).
- **Review polish:** dialog focus starts on the first field (and stays put while typing); confirm before making yourself an editor; temporary password hidden with a show/hide eye; Claude credit meter in dollars; "NN% used" beside meters at the warning level; Altered content row on Channels; 44 px channel toggles and paragraph edit buttons; STOP steps that are not ready have Approve greyed out with "Not ready yet"; owner's "Not connected" cards link Settings to the right key card; "Open Jobs" link when a job cannot be found; Redo shows the limit message when the cap is reached; changed-line buttons stack full width on phones; "Preview uses your current choice." under the captions preview.
- Decided: removing `loading.tsx` drops the grey skeleton between screens (CLAUDE.md design system / conventions C9 asks for loading skeletons). Pages are server-rendered whole and quick, and the skeleton was what made navigation hang (Next.js 15.5 with its bundled React 19.2 canary; 15.5.29 is the newest 15.x). Revisit with a later Next.js version.

## Tidy-up pass (final)
Not a roadmap phase; no phase rows changed. Done on 10/12/2026 (polish list items 1–16, Phase 17 review fixes and two CI failures):
- **Rule 11 (MUST FIX, item 11):** switching a failed direct upload to the hand-off pack, or trying the direct upload again, now checks the time again (`timeProblem`) and claims the slot again through `claim_publish_slot`. A passed time or a clash (another video took the slot meanwhile) sends it back to the owner ("Waiting for owner", step 11 needs the owner) to pick a new time. Decided: the re-claim keeps the real failure count (the database function resets it), so "failed twice → use the hand-off pack" still holds.
- **Rule 4 (review MUST FIX):** the hourly cleanup no longer hands money back for a job that may have spent it: a finished job's old reservation is kept as spent at the reserved amount (with a note); a running job silent for 2 hours is timed out first (the normal failure path settles what it spent or gives the rest back); and a late real-usage report now also settles a reservation that was already given back. Decided: the old budget test line "a released row cannot be settled" was replaced by the new rule (a released row takes a late real cost once; a final row still cannot be settled again).
- **Review nice-to-haves:** one Modal-overflow charge per IST day (new migration `20261209001800_studio_tidyup.sql`, unique index, not applied — for the main session); photo previews log their data-out in one insert per page; the Modal meter names the real monthly limit from Settings; data-out uses decimal GB like Supabase's bill.
- **Items 12–16:** Disconnect YouTube asks first; only the owner can re-time a failed (owner-approved) upload; a direct upload stops with plain words if thumbnail A was deleted by the 24-hour cleanup; the YouTube sign-in state is single use (nonce cookie set at Connect, checked and cleared at the callback); the worker refuses `youtube.upload` unless the signed request says `audit_approved: true` (added by the app only after its own check; any stored value is dropped).
- **Item 7:** verified — full renders already burn the Phase 12 caption word fixes (Phase 13 task 4). Gap found and fixed: a text-edit export of a built video did not get them; it does now (an edit's own word fix still wins; stale fixes are ignored). Decided: a "start new caption here" mark is not carried into text-edit exports (their captions are re-timed to the cut timeline).
- **Item 6 (root cause, no retry):** reproduced 3 failures in 60 runs of the Home phone tests under load. The link click was never lost: the server render of the next page took longer than the 5-second assertion timeout while several browsers ran at once. Clicks that navigate now wait with the navigation timeout and then for the page to be ready (`afterNavigation` helper, used in Home, Jobs, Project and Schedule specs), and Home reads channels and projects once per load instead of twice. 80 of 80 passed afterwards under heavier load.
- **Item 1 (partly done):** grey skeletons are back without a route-wide `loading.tsx`: per-section `<Suspense fallback={<SectionSkeleton/>}>` on Jobs and Schedule (read-only lists); Home already had them. Decided: no Suspense on the project page tabs or Photos & media. Their panels run an action then `router.refresh()`, and with a Suspense boundary the refreshed data sometimes did not show (the Recordings "Add side C" and Check-tab ticks stayed stale: 2 in 90 repeats under load with the boundary, 0 in 100 without). Correct data beats a skeleton; revisit with a later Next.js version.
- **Items 2–5, 8–10:** red scene checks write their scene numbers out and tapping one jumps to (and outlines) the scene; tapping a "Needs …" label opens that scene's edit panel; the toast says why an approved scene plan went back to the owner; "Used in … scene N" links are 44 px tall; the Shorts length pill says "Over 60 s" / "Under 15 s"; the Shorts preview is full width on phones; toasts sit above the sticky "Make Shorts" bar on phones.
- **CI:** `worker/requirements-dev.txt` lacked `opencv-python-headless` (every worker test module and the local worker failed on `import cv2`). Added; CI installs the worker image's apt packages (ffmpeg and fonts). The three local-worker test harnesses share one start helper that fails as soon as the worker exits and prints its output. Checked with a fresh venv built only from `requirements-dev.txt`: worker pytest 597 passed, the four test videos passed.
- **CI — maps test video too slow on the 2-core runner:** the maps look cost about twice the others per frame. Causes and fixes in `engines/maps.py`, each checked to give the same picture (within 1 level): the map is no longer redrawn when the camera has stopped (last 15% of every map scene, and a route whose start and end views match); the region highlight and the route glow are worked out only in the part of the frame they cover instead of blurring the whole frame; a photo is scaled once per scene, not every frame; grain tiles are made full size once per process. Biggest single cost was the film grain: a new noise pattern on every frame made every frame unlike the last (about 26 Mbit/s for 1080p), so encoding, the quality check and the contact sheet all crawled. Decided: the grain changes every 4th frame ("on fours", still moving, still subtle) — about 40% smaller files and quicker checks for real videos too (engine version maps-3). Render processes now follow the CPUs the worker may use (a 2-CPU container on a big host no longer starts one process per host core). Result on 2 CPUs: per-frame map drawing 127–152 ms → 52–64 ms; maps self-test 6 min 0 s → about 5 min (painted takes 3 min). Decided: still about 1.6× the others, so the maps self-test gets 15 minutes instead of 10, with the reason in the test; no quality check was loosened.
- **Seen, not changed:** the full render redraws every scene the 2-minute sample already drew, because "photo missing placeholders allowed" is part of each scene's cache key. Reusing them would roughly halve every full render, but needs care so a placeholder never reaches a full video — left for a separate task.
