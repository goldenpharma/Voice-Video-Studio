# Khasim's Dhamaka Studio — owner guide

Two pages, plain words. For the one-time set-up the main session does (database, Vercel, worker), see "Going live" in
`README.md`.

## 1. Connecting each service

Everything is added in **Settings → Keys** (only you see this page). A key is locked away on the server as soon as you
save it: the app shows only its last 4 characters and never sends it to the browser. Press **Test** after saving.
Anything you have not added yet shows "Not connected yet — add your key in Settings"; the rest of the app still works.

| Service | What you paste | What it switches on | Cost |
|---|---|---|---|
| Worker (Modal) | Worker address and shared secret (the main session gives you both) | Voices, timings, building videos, Shorts | Free inside Modal's $30 monthly credit |
| Claude API | API key | Research, scripts, fact check, scene plans, title ideas | Its own meter (your Claude credit), not the ₹1,000 cap |
| Google Cloud | API key | YouTube search in Research; Chirp 3 HD voices | Free up to 1M voice characters a month |
| Google sign-in (YouTube) | Client ID and secret | **Connect YouTube** on each channel's page | Free |
| ElevenLabs | API key | Paid voices and AI music | Paid — counts against the cap |
| Sarvam | API key | Tamil voices | Paid — counts against the cap |
| RunPod | API key | AI pictures and short AI clips | Paid — counts against the cap |

Your own cloned voice: **Voices → Create a Voice**, upload 30 seconds of clean speech and tick "This is my voice or I have
written permission".

## 2. Making a video in 13 steps

Start with **New video**, pick the channel and paste the script (or start from Research). The project page shows the 13
steps; each has a button that opens the right tab. Only you can pass the three STOPs — editors see "Waiting for the
owner".

1. **Fact check** — Claude lists the facts with sources; mark each right or fix it.
2. **Voiceover check** — make the voice in the app or upload your own; the app checks it against the script.
3. **Transcript for subtitles** — the clean transcript, timings and chapters are made from the real audio.
4. **Scene plan — STOP 1** — Claude proposes what to show for every sentence. Read the 10-line summary and approve.
5. **2-minute sample — STOP 2** — watch the sample and approve (or change scenes and build it again).
6. **Full video** — the whole film is built at 1920×1080, mastered to about −14 LUFS.
7. **Quality check** — the automatic checks (sound level, picture and sound in step, stills, size, colours, labels)
   must be green; then tick the hand checks.
8. **Thumbnails** — upload the three you made in ChatGPT/Gemini (exactly 1280×720).
9. **Titles** — three titles for YouTube's A/B test.
10. **Description** — chapters from the real audio (first one 0:00), tags, pinned comment, credits.
11. **Upload and schedule — STOP 3** — pick the time (12:00 AM IST by default; never two videos on one channel within 6
    hours) and approve. Until you tick "YouTube audit approved", you get a hand-off pack to upload in YouTube Studio.
12. **After it goes live** — the after-live checks.
13. **Wrap up** — notes for the channel.

Finished videos and working files are deleted 24 hours after they are made, so download what you need. Scripts,
transcripts, settings and upload history are kept.

## 3. What the limits mean

- **₹1,000 a month** (Settings → Budget) covers every paid action: paid voices, Sarvam, AI pictures and clips, and any
  Modal use beyond the free credit. Every paid button shows its ₹ cost before it runs.
- **At 80%** an amber line appears at the top of the app. **At 100%** paid buttons stop; free voices, building and
  editing keep working. Raise the cap in Settings → Budget if you want to go on.
- **AI clips** are limited per video (1 by default, Settings → Budget) as well as by money.
- The **Usage** page shows every rupee and credit by meter and month, who spent it and on which video; download the list
  as a CSV. Dollar prices are shown in ₹ at your rate (₹95 per $ unless you change it).
- **Claude** has its own meter and its own monthly limit (Settings → Budget, $100 unless you change it), shown
  separately from the ₹1,000.
- **Files sent out** are counted against Supabase's 250 GB a month, with warnings at 50 GB and 150 GB.

## 4. When something fails

- Every failed step says **what went wrong and what to try** in one line, with a button to the right tab. Most fixes are
  "Try again" after the suggested change.
- "Not connected yet — add your key in Settings": add or re-test that key.
- "The worker did not answer": it may be asleep; wait a minute and try again. If it keeps failing, ask the main session
  to redeploy the worker.
- "Monthly limit reached": raise the cap in Settings → Budget, or wait for the new month.
- A photo is refused with a number (width or sharpness): pick a larger or sharper photo, or use it smaller.
- A video was deleted after 24 hours: build it again from the Build tab — the plan and settings are kept.
- **Settings → About → Self-test** checks the whole studio: **Run checks** tests the worker, storage, cleanup, budget
  stop and audit switch; **Run test** makes a TEST video in each look from script to hand-off pack. Test videos are
  never scheduled or uploaded. With "Use pretend services" on it costs nothing.
