---
name: "video-upload-skill"
description: "Upload, schedule and fix YouTube videos in Studio for any of Sidfiy's channels: details, chapters, thumbnails, A/B tests, auto-sync subtitles and per-channel defaults."
---

# Video Upload Skill

Driving YouTube Studio for Sidfiy — getting a finished video scheduled, and
fixing videos that are already live. Covers every channel.

## Per-channel defaults

Apply these without asking. Only the schedule time and the titles change per
video.

| Channel | Video language | Made for kids | Altered content |
|---|---|---|---|
| Handset Graveyard | English (United States) | No | Yes, AI was used |
| The Vanishing Road | English (United States) | No | Yes, AI was used |
| Prompt To Frame | English (United States) | No | Yes, AI was used |
| Golden Pharma | **Tamil** | No | Yes, if the narration is AI |
| Computer World | **Tamil** | No | Yes, if the narration is AI |

Always on: **three titles and three thumbnails** for an A/B test, and
**subtitles through Auto-sync**, never an SRT file. Comments on.

Read the channel's memory file first — `/areas/handset-graveyard.md`,
`/areas/the-vanishing-road.md`, `/areas/prompt-to-frame.md`,
`/areas/golden-pharma-youtube.md`. A newer line there beats this table.

## Before you start

Ask him to open YouTube Studio on the right channel and tell you. Then
`tabs_context_mcp` to get the tab id — do not open your own tab. A fresh tab
often lands on a different Google account and shows *"you don't have permission
to view this page"*, and his in-progress dialog is in a tab you cannot see.

**You cannot upload files you generated.** From the Chrome side panel,
`file_upload` only accepts files he attached in *this* chat. So for the video
and the thumbnails, either:

- he picks them himself in the file dialog (fastest), or
- he re-attaches them to the chat first, then you upload them.

Say which you need and why, rather than trying and failing.

## New upload

Create → Upload videos → he picks the file. Then take over. Studio saves
continuously as *"Saved as private"*, so nothing is lost if the connection
drops mid-way.

### Details tab

The title box arrives pre-filled from the filename. Click it, `ctrl+a`,
`Delete`, then type — typing without clearing appends.

Description layout that works:

```
<two-line hook>

0:00 <chapter 1>
1:14 <chapter 2>
...

<call to action>
<subscribe line>

<sources line>
<image credits line>

#tag #tag #tag
```

Chapter rules YouTube enforces: **first must be `0:00`**, at least three of
them, each at least 10 seconds long. Take the times from the real audio, not
estimates.

Tags go in as one comma-separated string, **ending with a comma** so the last
one commits.

Scroll to "Is this video made for kids?" → **No**. Then **Show advanced
settings** for altered content, tags and video language.

**Check the language every time.** A ticked *"Make this the default for my
channel"* once set an episode — and the whole channel — to English (United
Kingdom) silently. Fix both if you find it.

### Video elements tab — subtitles

Subtitles → Add → **Auto-sync**.

**Auto-sync stays greyed out until YouTube's speech recognition finishes.** That
runs separately from video processing and takes **15–60 minutes** after upload,
so it is usually not available right after a fresh upload. Don't fight it —
say so, finish the rest, and come back.

When it opens, paste the transcript as **one running block**, paragraphs joined
by spaces, no timings. Type it in **2–4 chunks**; a single 9,000-character
`type` call is unreliable. Click **Done** (by ref — the header Done button, not
a coordinate). The toast *"Changes saved, processing may take a few hours"* is
success, and the Subtitles row then reads **English (United States) by you**.

### Visibility tab — schedule

The date picker is a button, not a text box at first. Click it by ref, then
triple-click the date field inside the calendar popup and type the new date in
its own format (`Dec 5, 2026`), then Return.

The time zone defaults to his local (GMT+05:30) — leave it. He schedules at
**12:00 AM IST** unless he says otherwise.

**Don't schedule two videos within a few hours of each other** — it splits the
views. Check the Content list for anything already scheduled nearby and flag it.

Then stop. Show a short summary and wait for his yes before clicking
**Schedule**. Confirmation looks like a *"Video scheduled"* dialog with the
date and the `youtu.be` link.

## Fixing videos that are already live

Open Studio → Content, click the video, and use the same tabs. Common jobs:

**Set or re-set an A/B test** — on the video's page, Test & compare (or the
A/B Testing button beside the thumbnail). Choose *Title only*, *Thumbnail
only*, or *Title and thumbnail*. Up to **3 variants**. **Click Save after
setting the test** — "Set test" alone does not commit it.

**Change a schedule** — Visibility tab, same date picker. A video that is
already public cannot go back to scheduled without making it private, which
kills any running A/B test. Say that before doing it.

**Fix language across the channel** — per video under Details → Show advanced
settings → Video language. For the channel default: Settings → Upload defaults
→ Advanced settings.

**Audit subtitles** — Subtitles page per video. A timed manual track is what you
want; auto-generated only is a gap worth flagging.

## A/B testing — what to expect

- **A scheduled video reports "Ineligible: Your video is not public."** Tests
  only start once it goes live. After a scheduled video publishes, check the
  test is actually running and set it again if it is not.
- YouTube picks the winner itself, by watch time. The test runs up to **two
  weeks**. A tie keeps version A.
- Variants must be genuinely different to teach anything. Three rewordings of
  the same idea waste the test.
- Thumbnails are 1280×720, but judge them **tiled at ~246 px wide** — that is
  browse size. More than about six words fails there.

## Studio traps

- **Click by element ref, not by coordinate.** The dialog shifts as it
  auto-saves, and coordinate clicks land on the step tabs or start the video
  player instead. Use `find` to get the ref, then click that.
- **The step tabs sit near the top.** A coordinate meant for a field in the
  upper part of the dialog frequently hits Details/Visibility and jumps you out
  of the step you were in.
- **Re-`find` after every tab switch.** Refs go stale; a ref from the Details
  tab will not work once you are on Visibility.
- The browser connection can reset between turns. Settings survive as a draft —
  re-open the video from Content rather than starting over.
- If `find` returns the Schedule button twice (`ref_429` and a generic), use
  the `button` one.

## Red lines

- Never click the final **Schedule** or **Publish** without his yes in this
  chat.
- Never put a photo of a real person into a video or thumbnail yourself. If he
  supplies one, use it — and tell him plainly that news and press photos risk a
  copyright claim.
- Credit every sourced image in the description, with its licence.