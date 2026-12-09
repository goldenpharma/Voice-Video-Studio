---
name: ai-comparison-video-maker
description: Claude AI Comparison Video Maker. Use to plan, script, voice, build and check a faceless "same prompt, A vs B" Claude comparison video (app vs Code, model vs model, plan vs plan) for YouTube.
---

# Claude AI Comparison Video Maker

End-to-end build for a faceless YouTube video that runs **one real test** in two
(or three) Claude setups and shows the results side by side. Built from the first
video, "Claude Code vs Claude App: Which Makes Better Animations?" (Dec 2026).
The competitor format it answers is mr miro (@miromotions), for example "Claude Free
vs 20$ vs 200$: Same Prompt, Same VIRAL Cartoon?".

Everything below is a lesson paid for once. Follow it in order.

## 0 · Rules that never bend

Read `/topics/youtube-content-rules.md` in memory first; a newer line there wins.

- **No living things as the subject.** No people, faces, animals or creatures, in
  the test prompt, the footage, the hook, the thumbnail or any AI-made scene.
  Machines, maps, objects, structures and systems are fine. Check every scene from
  outside tools too (Animatica put a cartoon boy with a face in the first video).
- **Nothing against Islamic rules**: no gambling, alcohol, music-based content,
  dating, magic or fortune telling, idol stories, immodest images, riba products.
  Sound effects (a clock's tick) are fine; background music is not.
- **Faceless, US audience, 8–30 minutes.**
- **Never sign in, subscribe, like, comment, upload or publish for the user.**
- **Learn the competitor's structure, never his sentences.** The first script
  copied 8 of mr miro's lines almost word for word ("So here's the thing nobody
  tells you", "So, side by side. If I'm honest… they're close", "these numbers
  are mine, not yours", "Which … would you pick? Tell me in the comments"). Before
  recording, put his transcript next to the script and rewrite any line that
  matches his phrasing.

## 1 · Run the real test (the video is only as good as this)

- One prompt, word for word, in each setup, a minute apart, **zero help**: no
  feedback, no fixes, no "make it better".
- Same plan, same model, same effort, unless the model/plan *is* the variable.
- Prompt subject: a machine that is easy to get wrong (gears, escapement, engine).
  Include "No people, no animals" in the prompt itself.
- Write down, for each run: start and finish clock time, number of test pictures
  or check rounds, its own words when it found and fixed problems, its final
  message, and its self-grade out of 10 ("Grade your own video out of 10 and say
  why in 3 short lines").
- **Save the output files immediately.** The Claude app chat preview has no
  download button the browser tools can reach, and a finished Claude Code session
  needs "Start session" (uses the user's limits) before its files can be
  downloaded. Ask the user to download both videos and upload them; say which
  file is which in the request, because file names can be misleading.
- Usage per run cannot be split when both run at once on one account. Say so on
  screen rather than invent a number.

## 2 · Script (two parts, at least 2,200 words)

Deliver as copy-paste blocks: Part 1, then Part 2. Numbers spelled out for the
voice ("Opus five point five", "seventy-eight percent").

Structure (the format, not the wording):
1. **Hook, about 25 s**: same prompt / same model / same account → the two
   setups → the twist (one fast, one slow) → same score → "worth the wait?".
2. **Rules**: plan, model, effort, the exact prompt read out, "zero help".
3. **What each tool is**, one plain sentence each.
4. **Why this subject is a trap** (why it's hard to get right).
5. **Run A, step by step**, in its own words, then the finished output, then
   its self-grade (good / weak / missing).
6. **Bridge**: "if A can do all this, what's left for B?"
7. **Run B, step by step**, the same way.
8. **Side by side**, then the honest verdict and what the extra time bought.
9. **Limits**: my results, not yours; what changes the outcome.
10. **The surprise** (for example, both chose to draw with code), then "which one
    should you use", the prompt in the pinned comment, and a comment question.

Only say what the session showed. Quote Claude only from its real messages.

## 3 · Voiceover in Decibel

- Text to Speech takes **at most 2,000 characters per generation**. Split the
  script at paragraph breaks into blocks of 1,400–1,700 characters. Script to
  Voice (one file for the whole script) is locked on the user's plan. Don't
  upgrade; it's his decision.
- Same voice and settings on every block (first video: **Aarini**, Decibel
  Multilingual V1, speed 1.00).
- Generate one block at a time and wait for History to grow by one.
- **Download carefully.** Clicking a History download icon while the player is
  holding another clip downloaded the wrong clip (part 3 twice, part 1 never).
  After downloading, verify every file:
  - `md5sum` all files: duplicates mean a wrong download.
  - `python3 scripts/asr.py partN.mp3 0 9`: the first words must match the block.
- Files land in the user's Downloads folder; ask for access to that one folder,
  then stage them.

## 4 · Join to an earlier part, if there is one

When a first part already exists (for example an Animatica video made from the
first ~2 minutes of audio):
- Transcribe its last 30 s and find where its audio **actually** ends. It is
  often mid-word. Never assume it ends where the script chunk ended.
- Cut the first part in a silence just after its last full sentence
  (`silencedetect`), and cut the new audio at the silence just before the
  matching next sentence. Check both cut points with `asr.py`.
- Send a 2-minute join clip around the seam and wait for the user's OK before
  building everything.

## 5 · Map every paragraph to its exact second

```bash
pip install --break-system-packages pocketsphinx    # offline, model is bundled
python3 scripts/asr.py voiceover_rest.m4a 0 9999 > asr_full.txt   # ~3 min per 10 min of audio
python3 scripts/align.py                             # -> bounds.json, durs.json
```
Then print, for every cut, the transcript words 1.6 s before and 1.8 s after. Each
cut must sit in a pause, just before the paragraph's first word. The transcript
mishears words, so a cut that looks one word late is usually still inside the
pause: check the silence list before moving it. Put real fixes in `OVERRIDES` in
align.py. (A fuzzy first-word search was tried and made things worse; don't.)

**Round frame counts on the timeline, not per scene.** Rounding each scene
separately drifted 0.2 s by mid-video, enough to put a cut on a word. Use
`round(end*FPS) - round(start*FPS)` (already in build_scenes.py). Target: drift
under 0.03 s and video = audio length within 0.05 s.

## 6 · Visuals: show the real thing

Doodles that only *illustrate* the narration were called "boring", and they
contradicted it ("here's what it made" over a generic drawing). The style that
works, and the one mr miro uses:

| The voice is… | Show (scene kind in build_scenes.py) |
|---|---|
| describing what a run's video does | `clip`: the real video in a framed card, CLAUDE APP / CLAUDE CODE chip, same section the voice names |
| a detail (pallets, anchor, footnote) | `clip` with `crop=` close-up, or `notes=` arrow labels on the footage |
| comparing the two | `split`: both real videos side by side, badges (7/10, time), `hi=` to highlight the winner |
| what Claude did or said | `chat`: rebuilt chat window with the real prompt and Claude's real messages, tool steps, file card, timer widgets |
| its self-checks | `list` with `quote=` (its own words) and ✓/✗ items |
| numbers | `timers`, `bars`, `meter`, `counter`, `score` (good / weak / missing) |
| a turn in the story | `title` (one per chapter, max ~3 s) |
| the prompt for the pinned comment | `prompt` (types itself out) |

- White paper background, black type; blue for app, orange for Code; red for the one loud accent.
- Extract source frames once: `ffmpeg -i app.mp4 -vf fps=15 fr/app/%04d.jpg`.
- Loop windows must stay inside one section of the source (a loop that ran past
  21.5 s showed step 4 when the voice was on step 3). Check crops on a grid
  overlay of a real frame before using them.
- Label anything that is not literally what the voice claims ("Frames shown are
  from its finished video").
- Render at 15 fps and up-convert to 30 fps; 8 processes render 9.5 minutes in about 5 minutes.
- Contact sheet of one late frame per scene, then read it, before assembling.

## 7 · The hook (first ~25 s)

`scripts/hook.py`: both real videos **full-screen side by side** (crop each to a
956-px-wide strip of its most dynamic section), big outlined captions synced to
the words, the setup labels popping in when named, then time badges (< 10 min /
15+ min), then both self-grades (7/10), then "worth the wait?". Transcribe the
first 30 s first and put each pop on the word's timestamp. Fade the bottom edge
so the source videos' own captions don't show half-cut.

## 8 · Assemble and check

`bash scripts/assemble.sh hook.mp4 part_first.mp4 video_rest.mp4 voiceover_rest.m4a <hook_end> <first_end> out.mp4`
does one loudness pass (−14 LUFS) over the whole film.

Before sending:
- Video and audio length within 0.05 s.
- Transcribe around every seam (hook → part 1 → part 2): no repeated or missing words.
- A scene-by-scene report: start time, what's on screen, words spoken at that second.
- Frames at the seams and the last frame.
- A scan for people or faces in any footage from outside tools.
- Say plainly what was checked by transcript or frames and that nobody listened
  through. Ask the user to play it once.

## 9 · Upload pack (the user uploads; never do it for him)

- Title pattern: "Claude Code vs Claude App: Which Makes Better Animations?" (setup vs setup, plain question).
- Thumbnail made in ChatGPT: no faces, no Claude logo look-alikes.
- Pinned comment: the exact test prompt, word for word.
- Tick the altered or synthetic content box. Schedule, don't publish instantly.
- Channel name ideas avoid "Claude" (Anthropic's brand); first pick was Prompt To Frame (@prompttoframe).

## Scripts

- `scripts/asr.py`: offline word timings (pocketsphinx).
- `scripts/align.py`: script paragraphs to exact cut times, snapped to pauses.
- `scripts/build_scenes.py`: the scene kinds and the full scene plan `P` from the
  first video. Copy it, keep the kinds, and rewrite `P` (paragraph number to scenes) for the new script.
- `scripts/hook.py`: the side-by-side opening.
- `scripts/assemble.sh`: joins hook, first part and rebuilt part, then masters the sound.
