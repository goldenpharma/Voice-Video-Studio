# Build decisions — owner's answers (09/12/2026, second question round)

These add to docs/approved-plan.md. Where they differ, this file wins. The planner must read this file, CLAUDE.md, docs/approved-plan.md, docs/reference/producer-workflow-video5.txt and docs/reference/skills/*.

## The app must work like the owner's producer workflow
docs/reference/producer-workflow-video5.txt is the 13-step workflow the owner uses today in Claude chat. The app is that workflow as screens, per video ("project"):
1. Fact check (list of facts to check, what changed, exact lines to re-record)
2. Voiceover intake (length, long silences, clipping, compare with script, must be above the channel's minimum length, e.g. 8:00)
3. Clean transcript for YouTube Auto-sync (plain text, no timings, US spelling, brand names spelled right)
4. Scene plan — STOP 1 (max 10 short lines summary + scene list)
5. 2-minute sample at full quality — STOP 2
6. Full build in the approved look
7. Quality check (contact sheet of frames, picture matches voice, spelling, chapter headings, loudness, length)
8. Thumbnails: 3 (A/B/C), made by owner in ChatGPT (Gemini fallback), uploaded into the app; app checks 1280×720 and shows them at ~246 px browse size
9. Titles: 3 (A/B/C), under 90 characters
10. Description: 2-line hook, chapters from real voice timings (first 0:00, each ≥10 s), credits/image sources, 8–12 tags, pinned comment
11. Upload and schedule — STOP 3 (settings summary in 10 lines; only the owner can press Schedule)
12. After it goes live: check A/B test is running, subtitles, chapters (checklist + reminder)
13. Wrap up: notes for the channel, next-topic idea only after searching YouTube

A task list with ticks is shown for every project. Plans shown for approval are at most 10 short, simple lines. No raw code or tool talk in the UI. If a step fails twice, say what failed and what to try instead — never loop.

## Answers
- Look: dark AND light themes with a switch (dark default).
- Start a video from: pasted script, OR an uploaded finished voiceover (like Viducer), OR the in-app Research section.
- Research section inside the app (used rarely; Claude chat stays the normal route): YouTube research, competitor picking, title ideas, script writing with Claude in the channel's rules. Shows the cost before each run. Uses the owner's existing Claude API key (about $100 credit available) — tracked on its own meter, separate from the ₹1,000 cap for other paid services.
- Scene plan: AI (Claude API) proposes every scene; the owner approves/edits.
- Stop points: approve scene plan; approve 2-minute sample; approve before scheduling.
- Photos: app searches free photo sites (Wikimedia Commons etc., licence + credit saved); owner uploads; owner pastes a link (app asks for credit line). Quality gate applies. Credits list kept as photos are collected.
- Drawn looks at launch: whiteboard doodle (Handset Graveyard), clean comparison cards (Prompt To Frame — scene kinds clip/split/chat/list/timers/bars/meter/counter/score/title/prompt + side-by-side hook), dark cinematic maps (The Vanishing Road), AI-painted scenes.
- AI-painted scene styles: our own versions of the looks Viducer offers (whiteboard doodle, rough doodle, napkin sketch, soft crayon, deadpan vector, cutaway, field guide, painted stage, cinematic illustration, epic comic, chunky cartoon) — own prompts and own names, any subject, including people, faces and animals (no-faces rule removed by the owner on 09/12/2026).
- Sound: voice + simple sound effects (clicks, whooshes, ticks) + OPTIONAL background music (owner removed the no-music rule on 09/12/2026). Music is off by default per project; sources: owner uploads a track he has rights to, or a royalty-free/AI-generated track via a provider adapter (paid ones go through the budget guard). Auto-duck music under the voice (about −18 to −22 dB below narration), fade in/out; keep the licence/credit with the project.
- Team: owner + editors. Editors prepare everything; ONLY the owner can approve the scene plan, the 2-minute sample and scheduling.
- App name: "Khasim's Dhamaka Studio" (confirmed by the owner 09/12/2026). Shown on the login page, sidebar and browser tab.

## Extra content rules from the owner's skills (apply everywhere)
- RULES REMOVED BY THE OWNER (09/12/2026): the "no faces / no living things" rule and the "no music" rule no longer apply anywhere in the app. Ignore any no-faces, stick-figures-only or no-music line in docs/reference/skills/* and docs/reference/producer-workflow-video5.txt. No prompt guards or warnings for people/faces/animals.
- Still in force (not removed): no gambling, alcohol, dating, magic/fortune telling, idol stories, immodest images or riba products in generated content.
- Never copy a competitor's sentences — structure only. Research screen shows a similarity warning when a script line closely matches a competitor transcript.
- Never suggest a topic without searching YouTube first for existing coverage.
- Always English (United States), never United Kingdom.
- Only say what the source says; put the source on screen when narration cites one. Scrub frames for private data.
- Real photos of real people only if the owner uploads them himself; the app never sources them.
- Script rules per channel are stored as editable "channel profiles" (title pattern, length, chapter rules, voice, look, upload defaults).
- Voice pacing reference: Caspian ≈179 words per minute.

## Technical lessons to reuse (from the skills)
- Time scenes by forced alignment of the real voiceover to the script (ASR words matched with difflib, interpolate gaps, 50–70% match is fine; print unmatched runs of 6+ words to catch changed lines). Use faster-whisper word timestamps instead of pocketsphinx. Snap every cut to a real pause (silencedetect).
- Round frame counts on the timeline, not per scene (drift < 0.03 s; video = audio within 0.05 s).
- Scenes are declared as data (time, chapter, items with delay/anim/bob/turn); one-pass renderer pipes raw frames into ffmpeg with the voiceover muxed. Sprites cached; ×2 supersampled wobbly-line hand-drawn look; auto-shrink text to fit shapes; gentle perspective sway and slow push-in; chapter label header.
- Render 15 fps and up-convert to 30 for comparison style if needed; contact sheet (4×4 stills) before shipping; chapter label doubles as a timing check.
- One loudness pass over the finished film (−14 LUFS).
- Photo() tilted white card with shadow; cutout() flood-fill background removal with feathered alpha.
- Decible limit lesson: block long scripts into paragraph-sized chunks per generation and verify each chunk by transcription (first words must match) and checksum (no duplicates).
- YouTube Studio facts: tags comma-separated; A/B test only works once the video is public; Auto-sync needs 15–60 min after upload; don't schedule two videos within a few hours.

## Interface reference (looked at in the owner's Chrome, 09/12/2026 — learn the layout, do not copy branding, logos, names or artwork)
Viducer (dark):
- Slim left sidebar: Home, New video, Search, then "Create" group of tools; credits meter and account at the bottom.
- Home: hero banner; "Start creating" row of 4 large mode cards; "Your projects" grid of thumbnail cards with a status pill (Needs approval / Ready) and "2h ago".
- Project editor: top bar with title + duration, Download and Chat buttons, close; one-line status ("Your video is ready to download") and a hint line ("Select a scene to ask for a change"); centred video preview; toolbar (undo/redo, play, time, Captions, Add music, Add sound effects, Add media, zoom); timeline with numbered scene thumbnails each showing its seconds, a row of caption word chips, and a voiceover waveform row.
- Near-black background, one bright accent colour for primary buttons, rounded cards, bold condensed headings.
Decible (light):
- Left sidebar: workspace switcher, Home, Text to Speech, Script to Voice, Voices, Create Voice; account + credits at bottom. Top bar with breadcrumb and credit pill.
- Text to Speech: large borderless text area ("Start typing here or paste any text..."), floating Generate button with character counter (0 / 2,000); right panel with tabs Settings / History (count); Settings = Voice picker card (name, style • accent), Model card, sliders Speed (Slower–Faster), Stability, Similarity, Style Exaggeration, toggles Speech Pronunciation and Speaker boost, "Reset to defaults".
- Voice Library: tabs Explore / Latest / Default Voices, search box, Filters, Language and Accent dropdowns, category chips (Commentary, Documentary, Storytelling, Short Videos, Crime & Suspense, Character, Meditation & ASMR, Announcer & Radio, Conversational), voice cards with coloured orb avatar, name, style, language flag, Preview button; "Create a Voice" button.
Our app: same clean structure — sidebar + big work area + right settings panel for voice; card grid home; timeline editor for video — in our own colours (CLAUDE.md design system), dark default with light switch.

## Notes
- The owner's Decible account currently shows about 409,000 credits, and his Viducer account 156 credits. He can keep using Decible for Caspian/Aarini voices; the app must accept uploaded voiceovers from any tool.

- Real photos of real, identifiable people: still only when the owner uploads them himself (copyright/likeness risk with press photos) — the photo search does not go looking for named real people.
