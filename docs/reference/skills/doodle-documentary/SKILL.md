---
name: "doodle-documentary"
description: "Build a faceless narrated documentary with code-drawn doodle animation and real photos, cut to an AI voiceover. Use for Handset Graveyard and any similar whiteboard-explainer channel."
---

# Doodle documentary build

End-to-end build for a faceless YouTube documentary in the whiteboard-explainer
look: white background, hand-drawn stick figures and diagrams animated in code,
real photographs for physical objects, one AI narration voice.

Use this instead of the generic video-making skill when the video is for a
doodle/explainer channel. Do not use it for dark cinematic history channels —
that look is the opposite of this one.

## Before anything

Read the channel's memory file first. Sidfiy changes the rules between
episodes, sometimes twice in a day, and the file is the current truth:
`/areas/handset-graveyard.md`, `/areas/the-vanishing-road.md`. Whatever this
skill says, a newer line in that file wins.

Fixed constraints that have held across every episode:

- **No faces, no realistic living things.** Stick figures only for people; a
  silhouette or a figure with no visible face is fine. This is a religious
  constraint, not a style preference — never work around it.
- **Real photos for objects.** Phones, screens, cell towers, hardware: a real
  photograph of any device from the right era, never an AI-generated fake one.
- **No "AI illustration" labels** baked into images. The video is declared as
  AI-generated on upload; the frames stay clean.
- Script arrives as **one copy-paste block** for the voice tool.

## 1 · Script

- 8–12 minutes. Over 8:00 is fine; under is not.
- **No separate intro.** Chapters, each opening with a one-line paradox.
- Voiceover text only — no stage directions, no headings inside spoken blocks.
- Deliver in **two parts, stop after Part 1** and wait.
- End with a list of every fact that needs checking before recording.
- Title pattern: `Every [DEAD / FAILED / WORST] [group] Explained in 8 Minutes`,
  negative word in caps.
- Never propose a topic a competitor has already covered. Check first.

## 2 · Voiceover

Made in Decibel, voice **Caspian**, identical settings on every block of every
episode. Holding the settings constant keeps loudness within ~1 dB across
blocks, which makes mastering trivial later. Ask for one MP3 per chapter.

## 3 · Map the audio before drawing anything

Every cut lands on a pause in the voice. Get the map first:

```bash
ffprobe -v error -show_entries format=duration -of csv=p=0 block.mp3
ffmpeg -i block.mp3 -af silencedetect=noise=-38dB:d=0.45 -f null - 2>&1 \
  | grep -o 'silence_start: [0-9.]*' | sed 's/silence_start: //' | tr '\n' ' '
```

If the map comes back sparse, drop `d` to 0.32. Then:

1. Split the narration into paragraphs and count words.
2. Spread the block's duration across them by word count.
3. Snap each boundary to the nearest real pause within ~0.7 s.

That gives a scene list whose total equals the audio length. Check the sum
before building — fixing timing after rendering wastes the whole pass.

## 4 · Visual plan

One visual per beat, 4–12 s each. Choose by what the line is doing:

| The narration is… | Use |
|---|---|
| naming a number, comparing, listing | code-drawn doodle |
| describing a physical device | real photo, slow push-in |
| telling a human story beat | stick figures |
| a date or sequence | drawn timeline |
| a turn in the story | text card |

Never leave one still on screen longer than ~12 s.

## 5 · Draw the doodles in code

1920×1080, 30 fps, white-background palette:

```python
from PIL import Image, ImageDraw, ImageFont
import math, os, subprocess

W, H, FPS = 1920, 1080, 30
BG   = (250, 249, 246)   # paper
INK  = (24, 24, 28)      # pen
RED  = (208, 63, 45)     # the one loud accent
BLUE = (40, 92, 160)
GREY = (150, 150, 152)
FB = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
F  = lambda p, s: ImageFont.truetype(p, s)

def clamp(t):      return max(0.0, min(1.0, t))
def ease_out(t):   return 1 - pow(1 - t, 3)
def back_out(t, s=1.70158):      # the pop, with overshoot
    t -= 1
    return 1 + (s + 1) * t**3 + s * t**2
```

**Draw-on** — the signature move. Render a path progressively so the line
draws itself as the narrator speaks:

```python
def draw_on(d, pts, prog, col=INK, width=7):
    """pts: list of (x, y). prog 0..1 is how much of the path is drawn."""
    if prog <= 0 or len(pts) < 2:
        return
    segs = [math.dist(pts[i], pts[i+1]) for i in range(len(pts)-1)]
    target = sum(segs) * clamp(prog)
    out, run = [pts[0]], 0.0
    for i, L in enumerate(segs):
        if run + L <= target:
            out.append(pts[i+1]); run += L
        else:
            f = (target - run) / L if L else 0
            x0, y0 = pts[i]; x1, y1 = pts[i+1]
            out.append((x0 + (x1-x0)*f, y0 + (y1-y0)*f))
            break
    if len(out) > 1:
        d.line(out, fill=col, width=width, joint="curve")

def circle_pts(cx, cy, r, n=72, start=-math.pi/2):
    return [(cx + r*math.cos(start + 2*math.pi*i/n),
             cy + r*math.sin(start + 2*math.pi*i/n)) for i in range(n+1)]
```

**Pop in** — for punchy beats. Scale through an overshoot:

```python
def pop(img, layer, cx, cy, prog):
    """layer: an RGBA Image. Scales it about (cx, cy) with a bounce."""
    if prog <= 0: return
    s = back_out(clamp(prog))
    w, h = max(1, int(layer.width*s)), max(1, int(layer.height*s))
    img.alpha_composite(layer.resize((w, h), Image.LANCZOS),
                        (int(cx - w/2), int(cy - h/2)))
```

**Stick figure**, faceless by design — head is an open circle, nothing in it:

```python
def stick(d, x, y, scale=1.0, prog=1.0, col=INK, arms=(-0.8, 0.8),
          legs=(-0.5, 0.5)):
    """(x, y) = centre of head. prog draws the figure on in order."""
    r   = 42*scale
    neck= (x, y + r)
    hip = (x, y + r + 150*scale)
    w   = max(4, int(7*scale))
    parts = [
        circle_pts(x, y, r),
        [neck, hip],
        [(x + arms[0]*110*scale, y + r + 95*scale), (x, y + r + 40*scale),
         (x + arms[1]*110*scale, y + r + 95*scale)],
        [(x + legs[0]*95*scale, hip[1] + 130*scale), hip,
         (x + legs[1]*95*scale, hip[1] + 130*scale)],
    ]
    span = 1.0 / len(parts)
    for i, pts in enumerate(parts):
        draw_on(d, pts, clamp((prog - i*span) / span), col, w)
```

Render frame by frame, then encode:

```python
def encode(name, secs, draw_fn, root, fi=6, fo=8):
    n = int(round(secs * FPS))
    out = f"{root}/_{name}"; os.makedirs(out, exist_ok=True)
    for i in range(n):
        img = Image.new("RGB", (W, H), BG)
        draw_fn(ImageDraw.Draw(img), i, n)
        if i < fi:
            img = Image.blend(Image.new("RGB", (W, H), BG), img, i/fi)
        if i > n - fo - 1:
            img = Image.blend(img, Image.new("RGB", (W, H), BG),
                              clamp((i - (n-fo-1))/fo))
        img.save(f"{out}/f{i:05d}.jpg", quality=95)
    subprocess.run(["ffmpeg","-y","-loglevel","error","-framerate",str(FPS),
                    "-i",f"{out}/f%05d.jpg","-c:v","libx264","-pix_fmt",
                    "yuv420p","-crf","17",f"{root}/{name}.mp4"], check=True)
    subprocess.run(["rm","-rf",out])
```

Timing inside a scene: let a doodle finish drawing by roughly 60–70% of the
scene, so it sits complete for a beat before the cut.

## 6 · Real photos

**Check every photo before using it.** Two failures recur and both are fatal
after rendering:

```python
from PIL import Image, ImageFilter, ImageStat
im = Image.open(p); w, h = im.size
g = im.convert("L").resize((900, int(900*h/w)), Image.LANCZOS)
sharp = ImageStat.Stat(g.filter(ImageFilter.Kernel(
    (3,3), [0,1,0,1,-4,1,0,1,0], scale=1))).stddev[0] ** 2
```

- **Width under ~2400 px** can't fill 1920×1080 with a push-in. Screenshots
  and copy-paste halve resolution; a square or portrait export loses more.
  Ask for the original file from the gallery, sent as a *file*, not a photo.
- **Sharpness below ~90** is unusable — a push-in magnifies softness. Above
  200 is good. Say the number when rejecting a shot; it ends the argument.
- **Portrait sources**: pan a 16:9 window vertically down the frame instead of
  cropping and upscaling. The move comes free from the format.
- Trim any watermark margin before the crop.

## 7 · Verify before assembling

Non-negotiable, learned the hard way. Build a contact sheet of one late frame
from every graphic and look at it:

```python
# grab frame N from each clip, tile them, save, then Read the image
```

What this catches, every time: **labels colliding**, text overflowing its box,
elements reading in the wrong order (a number above the words that qualify it),
and content stacked in the top half with dead space below. Measure text width
with `textbbox` and size boxes to fit rather than guessing.

## 8 · Assemble and master

```bash
# one scene per line, in order
ffmpeg -y -f concat -safe 0 -i scenes.txt -c copy video.mp4
# concat the chapter MP3s the same way, then one mux for the whole film
ffmpeg -y -i video.mp4 -i audio.mp3 \
  -filter:a "loudnorm=I=-14:TP=-1.5:LRA=11" \
  -c:v copy -c:a aac -b:a 192k -movflags +faststart -shortest final.mp4
```

One loudness pass over the finished film, not per chapter. Target lands near
−15 LUFS, inside YouTube's range so nothing gets turned down on upload.

Video and audio duration must match within ~50 ms. If they don't, a scene
length is wrong — fix the list, don't stretch anything.

## 9 · Upload pack

- **Three titles and three thumbnails** for A/B. Score titles with
  `vidiq_score_title`; anything under ~95 is not the one.
- Thumbnails 1280×720, but **judge them tiled at 360×202** — browse size. Any
  thumbnail needing more than about six words fails there.
- **Hand-time the SRT.** YouTube's auto-captions mangle exactly the proper
  nouns the story turns on. Chunk at ≤76 characters, wrap at ≤46 per line, and
  never let the wrapper reorder words — split at one index, don't refill.
- Chapters from the block boundaries.
- Tick the **altered/synthetic content** box on upload.

## Red lines

- **Never let the narration contradict the footage.** If a recorded line says
  one thing and the pictures say another, stop and flag it — don't paper over
  it with neutral shots. Re-recording twenty seconds is cheaper than publishing
  a contradiction.
- **Scrub the frames for private data.** Purchase prices, trade margins, phone
  numbers, email addresses, street addresses, software licence keys and
  customer names all turn up in real workplace photos and all read fine when a
  viewer pauses. Check every frame that shows a screen or a document.
- **Say only what the source says.** Put the source on screen when the
  narration cites one. Never imply a living company did something the record
  doesn't show.