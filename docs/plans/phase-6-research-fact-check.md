# Phase 6 — Research section and Fact check

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** Two helpers that use your Claude API credit: a Research page (find topics on YouTube, pick competitors, get 3 titles, write a script in the channel's rules) and a Fact check for every script.
**What you'll see:** Research is a page with steps and a **cost shown before every run** (for example "About ₹38 from your Claude credit"). Fact check is a list of facts with a tick, a cross or a question mark, what changed, and the exact line to re-record.
**Who uses it:** You and editors. Research is for the rare days you don't use Claude chat.
**Why it helps:** Wrong facts are caught before the video is built, and no topic is suggested without first searching YouTube.
**Needs from you:** Your Claude API key and a Google Cloud key with the YouTube Data API switched on, pasted in Settings.

## Goal
A member can research a topic for a channel and get a script into a project; every project gets a facts-to-check list, checked with web search, with script fixes and re-record lines — ticking step 1. Claude spending is tracked on its own meter.

## Who uses it
Owner and editors, desktop.

## Business rules involved
- Build decisions: "Research section inside the app (used rarely; Claude chat stays the normal route): YouTube research, competitor picking, title ideas, script writing with Claude in the channel's rules. Shows the cost before each run. Uses the owner's existing Claude API key (about $100 credit available) — tracked on its own meter, separate from the ₹1,000 cap for other paid services."
- Build decisions: "Never copy a competitor's sentences — structure only. Research screen shows a similarity warning when a script line closely matches a competitor transcript."
- Build decisions: "Never suggest a topic without searching YouTube first for existing coverage."
- Build decisions: "Always English (United States), never United Kingdom." and "Only say what the source says; put the source on screen when narration cites one."
- Build decisions (still in force): "no gambling, alcohol, dating, magic/fortune telling, idol stories, immodest images or riba products in generated content."
- Build decisions step 1: "Fact check (list of facts to check, what changed, exact lines to re-record)"; step 9: "Titles: 3 (A/B/C), under 90 characters".
- Rule 8 (keys server-side only). Design system: "Every paid action shows its ₹ cost before it runs."
- Cost rules: "Do not use vidIQ/Viducer credits from inside the app."

## Screens

### 1. Research — `/research` (sidebar) — also opened from New video → "Research a topic"
- **Top:** channel picker (five chips); Claude credit pill ("$3.20 of $100 used"); line "Each step shows its cost before it runs."
- **Stepper (left on desktop, chips on phone), each step is a card in the main area:**
  1. **Search YouTube** — box "What topic or idea?" + **Search**. Shows up to 25 results as rows: thumbnail, title, channel, views (Indian grouping, e.g. 12,40,000), date, length, and a tag "Already covered by a competitor" when the channel is in this profile's competitor list. Summary line: "7 videos already cover this closely." Free (uses YouTube's daily free quota; shows "YouTube searches left today: about 95").
  2. **Pick competitors** — from the results, tick up to 5 videos to learn structure from. Default ticks follow the picking rules below. **Get transcripts** fetches each transcript; if one cannot be fetched: "Could not fetch this transcript. Open the video, copy the transcript and paste it here." with a paste box.
  3. **Topic and angle** — **Suggest angles** (cost tag) gives up to 5 angles, each with "Why it is not already covered" and links to the nearest existing videos. This button is disabled until step 1 has been run for the current topic ("Search YouTube first").
  4. **Titles** — **Suggest 3 titles** (cost tag): A (main), B, C, each under the channel's limit (90), following the channel's title pattern and must-include words, with a one-line "why I prefer A". Editable; character counter per title.
  5. **Script** — choices: target length (minutes; shows words at the channel's reading speed), **Write Part 1** (cost tag) then, after you read it, **Write Part 2**. The script appears in a text box with chapter headings marked, word count and estimated length. Ends with a "Facts to check" list.
  6. **Similarity check** — runs free after the script is written or edited: rows "Your line" / "Competitor's line" / "% alike" for any close match; each row has **Rewrite this line** (cost tag) and **Ignore**. Line: "0 lines are too close" (green) or "3 lines are too close to a competitor" (amber).
  7. **Create video** — makes a project (or fills the open one) with the script, the 3 titles and the facts list. Disabled while the script is shorter than the channel minimum (shows the numbers).
- **Past runs:** a "History" drawer listing earlier research sessions for the channel (topic, date, cost) — reopen read-only or **Continue**.
- **States:** Claude key missing → every Claude button is replaced by "Not connected yet — add your key in Settings"; Google key missing → same on Search; Claude credit at 80% → amber line; at 100% → red "Claude credit limit reached. The owner can raise it in Settings." and buttons disabled; a run failing twice → "Claude did not answer." / "Try this instead: try again in a few minutes, or write this part in Claude chat and paste it."; content rule hit in a generated script → amber card listing the lines ("This line mentions gambling") with **Rewrite**.
- **Phone:** one step card at a time; step chips scroll sideways inside their own strip.
- **Who:** all members.

### 2. Project → Script tab → "Fact check" panel (step 1)
- **Top line:** "12 facts to check · 9 right · 2 wrong · 1 unclear".
- **Buttons:** **Find facts in this script** (cost tag; skipped if the list came from Research or is typed by hand — **Add a fact** adds a row manually; you can also paste a list, one per line) and **Check all facts** (cost tag, e.g. "About ₹45 from your Claude credit — 12 web searches").
- **Each fact row:** the claim; the script line it comes from; state pill (Not checked / Right / Wrong / Unclear); what the sources say in one or two lines; up to 3 source links; for Wrong: "Suggested line" with **Apply to script**; if a voiceover exists and already says the wrong thing: a red box "Re-record this exact line:" with the old line, the new line and **Copy line**; **Check again**; **Mark as right myself** (owner or editor, with a note).
- **"What changed" card:** short list of applied changes (old → new), copyable.
- **Finish:** **Mark fact check done** (ticks step 1; allowed only when no fact is "Not checked"; Wrong facts must be applied or marked "Keeping as is" with a reason).
- **States:** no facts → "No facts listed yet. Press 'Find facts in this script' or add them yourself."; checking → progress "Checking fact 4 of 12".
- **Phone:** rows as stacked cards.

### 3. Settings additions (owner)
- Keys: **Test** on the Claude card (a 5-token call; cost under ₹1 shown) and on the Google card (one YouTube `videos.list` call).
- Budget tab: "Claude model" text box (default below), prices per million tokens in/out and per 1,000 web searches.

## How it works
- **Picking rules for competitor videos (default ticks):** from the search results keep videos that are (a) from a channel in the profile's competitor list OR among the top 10 by views, (b) 8–30 minutes long, (c) published in the last 24 months, (d) English; order by views; tick the top 3. The member can change ticks. Titles/descriptions that hit the content rules (gambling, alcohol, dating, magic/fortune telling, idol stories, immodest, riba) are never ticked by default and carry an amber tag.
- **YouTube calls (on Vercel, light):** `search.list` (type video, `relevanceLanguage=en`, `regionCode=US`, 25 results) + `videos.list` (statistics, contentDetails). Quota counted in `studio.settings.youtube_quota_today` (search = 100 units, list = 1; daily 10,000).
- **Transcripts (worker job `research.transcripts`, cpu):** tries the public caption track with the `youtube-transcript-api` Python package; on failure returns "paste needed". Transcripts are stored as text (small record).
- **Claude jobs (worker, cpu, package `anthropic`):** `llm.angles`, `llm.titles`, `llm.script_part`, `llm.rewrite_line`, `llm.fact_list`, `llm.fact_check` (uses Claude's web search tool, up to 3 searches per fact, facts checked in batches of 4). Model from setting `claude_model`, default `claude-sonnet-4-5`. Prompts live in `worker/studio_worker/llm/prompts/*.md` and always include: the channel profile's script rules, title pattern, length and reading speed; "English (United States) spelling"; "Use the competitor transcripts for structure only; never reuse their sentences or phrasing"; "Only state what a source supports; list every fact that needs checking at the end"; the content rules list; "Do not suggest a topic unless the provided YouTube search results show it is not already covered — cite the nearest existing videos". Angles/titles/script jobs refuse to run (server check) unless a `search` run exists for the same topic text in the last 24 hours.
- **Structured answers:** every job asks for JSON matching a schema and validates it; one repair attempt, then failure.
- **Cost before run:** estimate = (prompt characters ÷ 4 × input price) + (max output tokens × output price) + (searches × search price), converted at the ₹/$ rate, shown as "About ₹N". `reserveSpend('claude', estimate)`; settled with real token counts from the API reply. Meter `claude` is checked against `claude_cap_usd`; it never touches the ₹1,000 cap.
- **Similarity (worker job `research.similarity`, cpu, free):** split script and transcripts into sentences; flag a pair when `difflib` ratio on normalised words ≥ 0.72 OR they share a run of 6+ identical words. Runs again whenever the script is saved in a project created from Research.
- **Content check on generated text:** the shared content-rule term list (`shared/content-rules.json`, created here, extended in Phase 7) is run over every generated script/title; hits are shown, not silently removed.
- **Re-record detection:** if the project has an accepted alignment, a Wrong fact whose script line is matched in the audio produces the red "Re-record this exact line" box (per producer workflow step 1).

## Data
Migration: `supabase/migrations/20261209000600_studio_research.sql` (not applied by builders).
- `studio.research_sessions`: `id`, `channel_id`, `project_id uuid null`, `topic text`, `state jsonb` (current step, picks, angle, titles, script parts), `total_cost_usd numeric default 0`, `created_by`, `created_at`, `updated_at`.
- `studio.research_runs`: `id`, `session_id uuid null`, `project_id uuid null`, `kind text check in ('search','transcripts','angles','titles','script_part','rewrite_line','similarity','fact_list','fact_check')`, `input jsonb`, `output jsonb`, `tokens_in int`, `tokens_out int`, `searches int`, `cost_usd numeric`, `job_id uuid null`, `status text`, `created_by`, `created_at`.
- `studio.competitor_videos`: `id`, `channel_id`, `session_id`, `youtube_video_id`, `title`, `channel_title`, `views bigint`, `published_at`, `duration_seconds int`, `picked boolean`, `transcript text null`, `transcript_source text check in ('auto','pasted')`, `created_at`; unique (`session_id`,`youtube_video_id`).
- `studio.fact_items`: `id`, `project_id`, `idx int`, `claim text`, `script_line text`, `sentence_index int null`, `status text check in ('unchecked','right','wrong','unclear')`, `finding text`, `source_urls text[]`, `suggested_line text`, `applied boolean default false`, `keep_reason text`, `rerecord_needed boolean default false`, `checked_by_human uuid null`, `checked_at`.
- `studio.project_titles`: `project_id`, `slot text check in ('A','B','C')`, `title text`, `preferred boolean`, `why text`, primary key (`project_id`,`slot`) (used again in Phase 15).
- `studio.settings` seeds: `claude_model`='claude-sonnet-4-5', `claude_price_in_usd_per_mtok`=3, `claude_price_out_usd_per_mtok`=15, `claude_search_usd_per_1000`=10, `youtube_quota_today`.

## Tasks (build order)
1. Migration + seeds; `shared/content-rules.json` with the term lists (gambling, alcohol, dating, magic/fortune telling, idol stories, immodest, riba) and a matcher with tests (whole-word, case-insensitive, with an allow-list for false hits such as "spirit level").
2. Web: YouTube search/list helper with quota counter and NotConnected state. — Check: recorded-response tests.
3. Worker: Claude client wrapper (model/prices from job input, JSON validation, usage reporting, mock mode) and the six `llm.*` jobs with prompt files. — Check: mock tests; prompt snapshot tests assert each required rule sentence is present.
4. Worker: `research.transcripts` and `research.similarity`. — Check: similarity test with a copied line and a 6-word shared run.
5. Web: Claude money path (estimate, cost tag, reserve/settle on the `claude` meter, 80%/100% states). — Check: unit tests with cap $0.10.
6. Web: Research page steps 1–7, history drawer, "search first" server rule. — Check: server refuses `llm.angles` without a recent search run.
7. Web: Fact check panel, apply-to-script (bumps `script_version`, re-opens steps 2–3 if a voiceover exists), re-record box, step 1 tick rules.
8. Settings: Claude/Google Test buttons, model and price fields.
9. New video → "Research a topic" now opens Research for the chosen channel.

## Acceptance checklist
- I type a topic and see what already exists on YouTube before anything is suggested.
- Every Claude button shows its cost in ₹ first, and my Claude credit bar moves after it runs.
- I get 3 titles under 90 characters in the channel's pattern.
- The script arrives in two parts and ends with a list of facts to check.
- If a script line is too close to a competitor's line, I see both lines side by side.
- In a project, Fact check shows each fact as right, wrong or unclear with sources.
- For a wrong fact already spoken in the voiceover, I see the exact line to re-record.
- Without a Claude key the page says "Not connected yet — add your key in Settings".

## Out of scope
- vidIQ scores or any vidIQ/Viducer credit use.
- Thumbnail ideas or generation (rule 13).
- Automatic posting of anything to YouTube.
- Keyword/SEO volume data.
- Next-topic suggestion at wrap-up (Phase 16 reuses these jobs).

## Assumptions
- A6.1 (Assumed) Default Claude model `claude-sonnet-4-5` at $3 / $15 per million tokens and $10 per 1,000 web searches; the owner can change model name and prices in Settings.
- A6.2 (Assumed) Competitor picking rules: competitor-list channels or top-10 by views, 8–30 minutes, last 24 months, English; top 3 ticked. The owner's own written picking rules, if any exist elsewhere, should replace these.
- A6.3 (Assumed) Competitor transcripts are fetched from public caption tracks with a paste box as fallback.
- A6.4 (Assumed) A line is "too close" at 72% word similarity or a shared run of 6 words.
- A6.5 (Assumed) Fact checking uses Claude's built-in web search, up to 3 searches per fact.
- A6.6 (Assumed) YouTube research uses the same Google Cloud key as Google voice, with the YouTube Data API enabled on it.
- A6.7 (Assumed) Scripts are written in two parts with a pause between, as in the owner's skills; the estimate uses 179 words a minute unless the channel says otherwise.
- A6.8 (Assumed) Members may mark a fact "right" by hand with a note.

## Decided during build
- Claude is called through the official `anthropic` Python SDK (pinned `>=2.19`); tests replay recorded API answers through the SDK's own mock transport, so no real call is made.
- Prompts are written as `worker/studio_worker/llm/prompts/*.md` and copied into `prompts_data.py` (Modal ships `.py` files only); the shared content-rule terms get a `.py` copy too. Tests fail if a copy differs.
- The owner's competitor rules replace A6.2. YouTube cannot tell whether a channel shows a face, so each channel profile has a "channels that show a person on camera" list (owner edits it on the channel page with the other rules) and those channels are dropped. Channel age comes from the channel's creation date. "English for a US audience" means the video's language is English (or, when unset, the title is in Latin letters) and the channel's country is the US or not set.
- "Covers this closely" = the video title holds at least 60% of the topic's key words.
- "Search first": a search counts for 24 hours for the same topic text (case, spacing and end punctuation ignored). The worker also refuses angles, titles and script parts sent without search results.
- The web-search tool version is chosen by model name (the newer one for 4.6 and later models). A fact-check batch whose answer cannot be read is marked Unclear ("Press Check again") instead of failing the whole run.
- Settling uses the dollar cost the worker reports from the real token and search counts. The YouTube quota counter is stored as {day, used} by Pacific date (YouTube's quota day).
- Research is one step card at a time on every screen (step list on the left on desktop, a sideways chip strip on a phone).
- A research session that made a video reopens read-only with "Open the video"; others show Continue. Create video always makes a new video (it is opened from New video → Research a topic), so "fill the open one" is not offered.
- A finished job's result is saved by the worker callback and again by the page when its progress card finishes; the second save does nothing. A job started again with Try again gets its own run row.
- Similarity runs again after each script part, each rewrite, Save script, and when a Research-made video's script is saved or a fact fix is applied.
- Fact jobs are not tied to step 1, so the step only ticks through "Mark fact check done". Re-record detection runs when the check result arrives (against the accepted voiceover's timings) and is stored, because applying the fix changes the script afterwards.
- Content-rule hits in titles and angles show as amber lines; script lines that hit them get Rewrite (same rewrite job, reason "content").
- Small extra: a fact row can be removed ("Remove").
- Settings → Claude → Test shows "Costs under ₹1" as fixed text (about ₹0.02 at the default prices). Saving Claude prices writes an audit row under the existing budget-change action.
- The shell's "coming later" Playwright check now opens `/media`, since Research is built.

## Blocked (outside the code)
- Migration `20261209000600_studio_research.sql` is written, not applied (main session applies it).
- The worker is not deployed; `anthropic` and `youtube-transcript-api` were added to `requirements-cpu.txt` for the next deploy.
- No Claude key and no Google key are saved, so Research and Fact check show "Not connected yet — add your key in Settings". Everything was tested against recorded answers only.
- YouTube may block caption fetching from cloud addresses; the paste box covers it.

## Owner rules that replace assumption A6.2 (added at approval, 09/12/2026)
Competitor picking in Research uses the owner's saved rules, not the planner's guess:
- A competitor channel must be faceless (no real person ever appears on camera).
- A competitor channel must be no older than 15 months (by channel creation date).
- English-language channels aimed at a US audience.
- Anything that breaks these rules is dropped however well it performs; show the reason it was dropped.
- Never suggest a topic without first searching YouTube for existing coverage; flag topics a competitor already covered.
These are stored per channel profile and editable by the owner.
