---
name: "mobile-failure-video-maker"
description: "Build and upload a faceless phone-failure documentary (Handset Graveyard style): align the voiceover, declare scenes in code, render doodles plus real photos, then schedule it in YouTube Studio."
---

# Mobile Failure Video Maker

The working pipeline for a Handset Graveyard episode: 8–12 minutes, white
background, hand-drawn sprites animated in code, real photographs for objects,
one AI narration voice, uploaded and scheduled in YouTube Studio.

Use this over the generic `doodle-documentary` skill when the episode is being
built end to end in one session. That skill renders each scene to its own MP4;
this one declares every scene as data and renders the whole film in a single
pass, which is what actually shipped.

## Before anything

Read `/areas/handset-graveyard.md`. Sidfiy changes the rules between episodes,
sometimes twice in a day — a newer line there beats anything here.

Constraints that have never moved:

- **No faces on drawn people.** Stick figures and round-head characters only.
  Real photos of real people are allowed *only when Sidfiy attaches them*; never
  source them yourself.
- **Real photos for objects** — phones, screens, towers, logos, stores. Any
  device from the right era is fine. Never an AI-generated fake phone.
- **No "AI illustration" labels** in frames. The upload declares AI narration.
- Script goes to him as **one copy-paste block** for the voice tool.
- Never suggest a topic a competitor already covered. Search YouTube first — he
  has rejected suggestions for exactly this.

## Approval gates

Three stops, nothing else:

1. **Scene plan** — ≤10 short lines, plain language.
2. **2-minute sample** — build only the first ~125 s at full final quality,
   send it, wait. Never start the full render before he says yes.
3. **Schedule** — fill in everything in Studio, then stop at the Schedule
   button.

Between gates, keep going without asking.

## 1 · Script

Chapters, each opening with a one-line paradox. No separate intro. Voiceover
text only. Deliver in two parts with a stop after Part 1. End with every fact
that needs checking before recording — then actually check them with web
search and report what changed, naming the exact lines so he can re-record just
those.

Caspian in Decibel runs about **179 words per minute**. 1,674 words ≈ 9:21.
Title pattern: `Every [DEAD / FAILED / WORST] [group] Explained in N Minutes`.

## 2 · Time the voiceover by forced alignment

Don't guess scene boundaries from word counts. Recognise the audio, then match
the recognised words back to the script. This gives a start time for every
sentence, which is what the scene list is built on.

```bash
ffmpeg -y -i vo.mp3 -ac 1 -ar 16000 vo16.wav
ffmpeg -i vo16.wav -af silencedetect=noise=-38dB:d=0.4 -f null - 2>&1 \
  | grep -oE 'silence_(start|end): [0-9.]+' > sil.txt
pip install --break-system-packages pocketsphinx num2words
```

Normalise script text the way a recogniser hears it — spell out numbers, split
initialisms:

```python
def norm(s):
    s = s.replace("AT&T","A T and T").replace("T-Mobile","T Mobile").replace("U.S.","U S")
    s = re.sub(r"\b(\d{4})s\b", lambda m: num2words(int(m.group(1)),to='year')+"s", s)
    def n(m):
        t = m.group(0).replace(",","")
        v = float(t) if "." in t else int(t)
        return num2words(v, to='year') if isinstance(v,int) and 1900<=v<=2030 else num2words(v)
    s = re.sub(r"\d[\d,]*(?:\.\d+)?", n, s).replace("-"," ")
    return [t.lower().strip("'") for t in re.findall(r"[A-Za-z']+", s) if t.strip("'")]
```

Recognise chunk by chunk between the detected pauses (whole-file decoding is
slow and drifts). Add brand words the dictionary lacks:

```python
from pocketsphinx import Decoder
EXTRA = {"amp'd":"AE M P T", "gsm":"JH IY EH S EH M", "voicestream":"V OY S S T R IY M"}
d = Decoder(samprate=16000, loglevel="FATAL")
for w, ph in EXTRA.items(): d.add_word(w, ph, False)
for a, b in chunks:                      # pad each chunk ±0.15 s
    d.start_utt(); d.process_raw(raw[int(a*16000)*2:int(b*16000)*2], full_utt=True); d.end_utt()
    for s in d.seg():                    # s.start_frame/100 = seconds
        ...
```

Then align with `difflib.SequenceMatcher(None, script_tokens, heard_tokens,
autojunk=False)` and linearly interpolate across the gaps. **Expect 50–70%
word match — that is fine.** The matched anchors pin the timeline; interpolation
fills between them. Print any unmatched run of 6+ words with what was heard
instead: that is how you catch a line he changed while recording.

Output one JSON record per sentence: `{t, text}`. Every `scene()` start time
comes from this file.

## 3 · Scene architecture

Two files. `scenes.py` declares what appears when; `render.py` composites.
Sprites are built once as RGBA, cached as numpy, then blended per frame.

```python
SC = []
def scene(t, chapter, *items): SC.append(dict(t=t, ch=chapter, items=list(items)))

def I(img, cx, cy, delay=0.0, anim='pop', bob=0.0, turn=0, amp=28, back=None):
    return dict(img=img, cx=cx, cy=cy, delay=delay, anim=anim, bob=bob, turn=turn, amp=amp, back=back)

def P(path, cx, cy, w=520, h=560, delay=0.0, turn=5.0, amp=18, bob=6):   # cut-out object
    return I(cutout(path, w, h), cx, cy, delay, 'pop', bob, turn, amp)
def C(path, cx, cy, w=560, h=520, delay=0.0, rot=-3, turn=6.0, amp=10):  # photo in a card
    return I(photo(path, w, h, rot), cx, cy, delay, 'pop', 4, turn, amp)
def T(parts, cx, cy, size=90, delay=0.0, font='marker', anim='pop'):
    return I(text(parts, size, font), cx, cy, delay, anim)
def A(x1, y1, x2, y2, delay=0.0, col=INK, bend=40):
    im, L, T_ = arrow(x1, y1, x2, y2, col=col, bend=bend)
    return dict(img=im, cx=L+im.width/2, cy=T_+im.height/2, delay=delay, anim='fade', bob=0)

scene(50.0, 1,
      C(CRT, 620, 560, 640, 640, 0.0, rot=-2),
      T('worst possible moment', 1400, 380, 64, 0.3),
      T([('SYSTEM', RED)], 1400, 540, 110, 0.7, 'big'))
```

`delay` staggers items inside a scene — that stagger is most of the life in the
film. Aim one scene per sentence, 1.5–6 s each.

**Every helper and every constant must be defined above the first `scene()`
call.** The file executes top to bottom; a helper defined halfway down throws
`NameError` on the scenes above it. This costs a whole render if missed.

End the file with `PREVIEW_END` (the render length — set it to ~125 for the
sample, full duration afterwards) and `CH`, the chapter-label dict.

## 4 · Renderer

1920×1080, 30 fps, frames piped straight into ffmpeg with the voiceover muxed.

```python
def frame_at(t):
    i = max(k for k in range(len(SC)) if starts[k] <= t)
    sc = SC[i]; ts = t - sc['t']; dur = starts[i+1] - sc['t']
    f = BG.copy()
    for it in sc['items']:
        lt = ts - it['delay']
        if lt < 0: continue
        rgb, a = it['np']
        if it.get('turn'):                       # gentle 3-D sway
            th = it.get('amp',28) * math.sin(2*math.pi*lt/it['turn'])
            rgb, a = persp(rgb, a, th)
        p = min(1, lt/0.32)
        if it['anim'] == 'pop':  s = ease_pop(p); al = min(1, lt/0.12)
        else:                    s = 1;           al = min(1, lt/0.25)
        dy = it['bob'] * math.sin(2*math.pi*0.6*lt) if it['bob'] else 0
        ...                                      # resize by s, blend at al
    z = 1 + 0.03 * min(1, ts/max(dur,0.1))       # slow push-in per scene
    f = cv2.warpAffine(f, cv2.getRotationMatrix2D((W/2, H/2+40), 0, z), (W,H),
                       borderMode=cv2.BORDER_REPLICATE)
    blend(f, *HDR[sc['ch']], 70, 34)             # channel bug + chapter label
    return np.clip(f, 0, 255).astype(np.uint8)

def ease_pop(p):                                  # back-out overshoot
    if p >= 1: return 1.0
    c1 = 1.9; c3 = c1 + 1
    return 1 + c3*(p-1)**3 + c1*(p-1)**2
```

`persp` warps with `cv2.getPerspectiveTransform`, receding one edge by
`0.16*|sin θ|*h/2` and shading by `1 − 0.18*|sin θ|`. That tiny sway is what
keeps a still frame from looking dead.

Encode by writing raw RGB to ffmpeg's stdin:

```python
enc = subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24',
    '-s',f'{W}x{H}','-r',str(FPS),'-i','-', '-ss','0','-t',str(END),'-i',SRC,
    '-map','0:v','-map','1:a','-c:v','libx264','-preset','veryfast','-crf','20',
    '-pix_fmt','yuv420p','-af',f'afade=t=out:st={END-0.6}:d=0.6',
    '-c:a','aac','-b:a','160k','-movflags','+faststart','-shortest', OUT], stdin=subprocess.PIPE)
```

Take a `sys.argv` list of timestamps that writes stills instead of encoding —
checking 14 frames takes 15 seconds and catches nearly everything.

**Run the full render in the foreground with a timeout of 900000 ms.** A 10-minute
film takes ~13 minutes. Backgrounded renders get killed partway and leave a
truncated MP4 that `ffprobe` reports as having no duration.

## 5 · Hand-drawn look

Supersample ×2, draw with jittered polylines, downsample. That wobble is the
whole style.

```python
S = 2
INK=(25,25,28); RED=(226,40,40); BLUE=(40,110,230); GREEN=(40,160,70)
ORANGE=(245,140,20); YELLOW=(255,214,60); GREY=(150,150,150)

def canvas(w,h): return Image.new('RGBA',(w*S,h*S),(0,0,0,0))
def done(im):    return im.resize((im.width//S, im.height//S), Image.LANCZOS)
def jit(p,a=2.5): return (p[0]+random.uniform(-a,a), p[1]+random.uniform(-a,a))

def wline(d, pts, w=7, col=INK, j=2.5, steps=6):
    """Wobbly line: subdivide, jitter each node, stroke with round joints."""
```

Build `wcircle`, `wrect`, `arc` on top of `wline`; build every sprite
(`calendar`, `gravestone`, `trophy`, `bars`, `moneybag`, `tag`, `sign`,
`bubble`, `xmark`, `check`, `tower`, `phone`) on top of those. Keep a
character set — a few round-head `toon` roles with name tags for real people,
and a `crowd` generator with coloured shirts and varied hair for background
people.

**Always auto-shrink text to fit its shape.** Amounts like `$29.7B` and names
like `VOICESTREAM` overflow gravestones and money bags at fixed sizes:

```python
def _fit(d, txt, fname, size, maxw):
    while size > 10 and d.textlength(txt, font=font(fname, size*S)) > maxw*S:
        size -= 2
    return font(fname, size*S)
```

Text containing `&` renders badly in the marker face — swap to the hand face
and bump the size ~15%.

## 6 · Getting real photos

**The sandbox proxy blocks Wikimedia.** `curl`, `requests` and `WebFetch` all
fail for image bytes. Pull them through the user's browser instead:

1. Search via the API in page context:
   `/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=...&prop=imageinfo&iiprop=size|extmetadata&iiextmetadatafilter=LicenseShortName&origin=*`
2. Shortlist by viewing many at once — build a plain flex grid of thumbnails in
   `document.body` and screenshot it. One call reviews 10 candidates.
3. Capture the chosen one full-bleed: blank the page, set
   `overflow:hidden; cursor:none`, absolutely position the image at viewport
   width, screenshot, shift it up by `height − innerHeight`, screenshot again.
4. Stitch the tiles in Python by pasting each crop at its offset.

Move the mouse to a far corner first (`hover` at `[1362, 300]`) — the cursor
lands in the screenshot otherwise. Record every file name and licence as you go;
the description needs them.

`photo()` frames a shot as a tilted white card with a soft shadow. `cutout()`
flood-fills the light background from the border, feathers the alpha and drops
a shadow, so a phone floats on the paper. Use `cutout` for objects on plain
backgrounds, `photo` for scenes.

For money, composite the amount over a real cash photo rather than drawing a
bag — stacks for deals done, burning notes for money lost.

## 7 · Check before shipping

Render 14–16 stills across the film, tile them 4×4, and **look at the sheet**.
What it catches every time: text overlapping a photo, a label pushed off the
edge of a shape, a sprite covering the arrow that points at it, and scenes where
an item's `delay` is longer than the scene so it never appears.

The chapter label in the header also acts as a check — if a still says
`07 AMP'D MOBILE` while the voice is on Sprint, a scene start time is wrong.

## 8 · Upload

Load the **Video Upload Skill** and follow it. That skill carries the whole
Studio flow, the per-channel defaults and the traps.

Two things it needs from this build:

- **Chapters** come from the aligned sentence times in step 2. First is `0:00`.
- **Three thumbnails**, made in ChatGPT (Gemini if it refuses or the image
  limit is used up): 16:9, white background, huge outlined text, no faces, no
  real logos. Judge them at ~246 px wide — that is browse size.

The transcript for Auto-sync is the script as one running block, paragraphs
joined by spaces, no timings.

## Red lines

- Never source photos of real people yourself, even from Wikimedia. Ask him to
  attach them, and say plainly that news and press photos risk a copyright
  claim.
- Never let the pictures contradict a recorded line. If the voiceover still says
  something the fact check changed, quote the exact line and let him re-record
  it — don't cover it with a neutral shot.
- Keep the credits list as you collect images, not at the end.