import math, os, sys, json, subprocess, re
from multiprocessing import Pool
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, FPS = 1920, 1080, 15
BG = (246, 245, 241); INK = (22, 22, 26); GREY = (128, 128, 132); LG = (226, 224, 218)
RED = (208, 63, 45); BLUE = (40, 92, 180); GREEN = (40, 140, 80); ORANGE = (214, 120, 40)
APPC = BLUE; CODEC = ORANGE
FB = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FM = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"
_fc = {}
def F(s, b=True, mono=False):
    k = (int(s), b, mono)
    if k not in _fc: _fc[k] = ImageFont.truetype(FM if mono else (FB if b else FR), int(s))
    return _fc[k]
def cl(t): return max(0.0, min(1.0, t))
def eo(t): t = cl(t); return 1 - (1 - t) ** 3
def bo(t, s=1.70158): t = cl(t) - 1; return 1 + (s + 1) * t ** 3 + s * t ** 2
def seg(p, a, b): return cl((p - a) / (b - a))
def mix(c, f, base=BG): return tuple(int(base[i] + (c[i] - base[i]) * cl(f)) for i in range(3))

_frc = {}
def src_frame(name, t):
    n = 450; idx = int(t * FPS) % n + 1
    k = (name, idx)
    if k not in _frc:
        if len(_frc) > 60: _frc.clear()
        _frc[k] = Image.open(f"fr/{name}/{idx:04d}.jpg").convert("RGB")
    return _frc[k]

def fitw(d, s, size, maxw, bold=True, mono=False):
    while size > 18 and d.textlength(s, font=F(size, bold, mono)) > maxw: size -= 1
    return size

def wrap(d, s, size, maxw, bold=False, mono=False):
    out, line = [], ""
    for w in s.split():
        t = (line + " " + w).strip()
        if d.textlength(t, font=F(size, bold, mono)) <= maxw: line = t
        else: out.append(line); line = w
    if line: out.append(line)
    return out

def caption(d, s, p):
    if not s: return
    a = eo(seg(p, 0.02, 0.15))
    size = fitw(d, s, 50, 1760)
    d.text((960, 1000), s, font=F(size), fill=mix(INK, a), anchor="mm")

def chip(d, x, y, text, col, a=1.0, size=34):
    w = d.textlength(text, font=F(size)) + 44
    d.rounded_rectangle([x, y, x + w, y + size + 22], radius=(size + 22) // 2, fill=mix(col, a))
    d.text((x + w / 2, y + (size + 22) / 2), text, font=F(size), fill=mix((255, 255, 255), a, mix(col, a)), anchor="mm")
    return w

def card(img, d, box, name, t, a=1.0, crop=None, dim=0.0, border=None):
    x0, y0, x1, y1 = box
    if a <= 0: return
    sh = Image.new("L", (x1 - x0 + 60, y1 - y0 + 60), 0)
    ImageDraw.Draw(sh).rounded_rectangle([30, 36, x1 - x0 + 30, y1 - y0 + 30], radius=22, fill=int(70 * a))
    sh = sh.filter(ImageFilter.GaussianBlur(14))
    img.paste((0, 0, 0), (x0 - 30, y0 - 30), sh.point(lambda v: v // 2))
    fr = src_frame(name, t)
    if crop: fr = fr.crop(crop)
    fr = fr.resize((x1 - x0, y1 - y0), Image.BILINEAR)
    if dim > 0: fr = Image.blend(fr, Image.new("RGB", fr.size, BG), dim)
    m = Image.new("L", fr.size, 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, fr.size[0] - 1, fr.size[1] - 1], radius=20, fill=int(255 * a))
    img.paste(fr, (x0, y0), m)
    if border: d.rounded_rectangle([x0 - 6, y0 - 6, x1 + 6, y1 + 6], radius=24, outline=border, width=8)

# ---------- scene kinds: signature (d, img, p, t, **kw) ----------
def k_clip(d, img, p, t, src="app", t0=0.0, t1=30.0, speed=1.0, crop=None, label=None, notes=(), title=""):
    a = eo(seg(p, 0, 0.08)); span = t1 - t0
    st = t0 + ((t * speed) % span)
    top = 150 if title else 130
    box = (280, top, 1640, top + 765)
    card(img, d, box, src, st, a, crop)
    lab = label or ("CLAUDE APP" if src == "app" else "CLAUDE CODE")
    chip(d, 280, top - 72, lab, APPC if src == "app" else CODEC, a)
    if title: d.text((1640, top - 50), title, font=F(fitw(d, title, 40, 900)), fill=INK, anchor="rm")
    for i, (txt, xy, tgt) in enumerate(notes):
        b = eo(seg(p, 0.15 + i * 0.15, 0.3 + i * 0.15))
        if b <= 0: continue
        x, y = xy
        w = d.textlength(txt, font=F(32)) + 36
        d.rounded_rectangle([x, y, x + w, y + 58], radius=14, fill=mix((255, 255, 255), b), outline=mix(RED, b), width=4)
        d.text((x + w / 2, y + 29), txt, font=F(32), fill=mix(INK, b), anchor="mm")
        if tgt:
            sx = x + w / 2 if abs(tgt[0] - (x + w / 2)) < 300 else (x if tgt[0] < x else x + w)
            sy = y + 58 if tgt[1] > y + 58 else (y if tgt[1] < y else y + 29)
            d.line([(sx, sy), tgt], fill=mix(RED, b), width=5); d.ellipse([tgt[0] - 9, tgt[1] - 9, tgt[0] + 9, tgt[1] + 9], fill=mix(RED, b))

def k_split(d, img, p, t, ta=(0, 30), tc=(0, 30), hi=None, badges=None, crop_a=None, crop_c=None, top=""):
    a = eo(seg(p, 0, 0.08))
    boxes = [(70, 250, 930, 734), (990, 250, 1850, 734)]
    for k, (src, rng, col, lab, cr) in enumerate([("app", ta, APPC, "CLAUDE APP", crop_a), ("code", tc, CODEC, "CLAUDE CODE", crop_c)]):
        st = rng[0] + (t % (rng[1] - rng[0]))
        dim = 0.65 if (hi is not None and hi != k) else 0.0
        card(img, d, boxes[k], src, st, a, cr, dim, border=(col if hi == k else None))
        chip(d, boxes[k][0], 175, lab, col if dim == 0 else mix(col, 0.4), a)
        if badges:
            b = eo(seg(p, 0.2 + k * 0.1, 0.35 + k * 0.1))
            if b > 0:
                txt = badges[k]; size = 54
                d.text(((boxes[k][0] + boxes[k][2]) / 2, 810), txt, font=F(size), fill=mix(col, b), anchor="mm")
    if top: d.text((960, 100), top, font=F(fitw(d, top, 58, 1700)), fill=INK, anchor="mm")

def chat_window(d, box, head, user_msg, msgs, p, shown_from=0.08, step=None, mode="app", file_card=None):
    x0, y0, x1, y1 = box
    dark = mode == "code"
    pb = (30, 31, 36) if dark else (255, 255, 255); fg = (235, 235, 238) if dark else INK; sub = (150, 150, 158) if dark else GREY
    d.rounded_rectangle([x0, y0, x1, y1], radius=22, fill=pb, outline=LG if not dark else (60, 60, 66), width=3)
    d.rounded_rectangle([x0, y0, x1, y0 + 70], radius=22, fill=(240, 239, 235) if not dark else (44, 45, 52))
    d.rectangle([x0, y0 + 48, x1, y0 + 70], fill=(240, 239, 235) if not dark else (44, 45, 52))
    for i, c in enumerate([(236, 106, 94), (244, 190, 80), (98, 196, 98)]): d.ellipse([x0 + 26 + i * 34, y0 + 24, x0 + 48 + i * 34, y0 + 46], fill=c)
    d.text((x0 + 150, y0 + 35), head, font=F(28, False), fill=sub, anchor="lm")
    y = y0 + 100
    if user_msg:
        lines = wrap(d, user_msg, 27, x1 - x0 - 300)
        bh = len(lines) * 38 + 30; bx = x1 - 40 - max(d.textlength(l, font=F(27, False)) for l in lines) - 40
        d.rounded_rectangle([bx, y, x1 - 40, y + bh], radius=18, fill=(236, 234, 228) if not dark else (58, 59, 68))
        for i, l in enumerate(lines): d.text((bx + 20, y + 15 + i * 38), l, font=F(27, False), fill=fg)
        y += bh + 30
    n = len(msgs); step = step or (0.75 / max(1, n))
    for i, (kind, txt) in enumerate(msgs):
        b = eo(seg(p, shown_from + i * step, shown_from + i * step + step * 0.6))
        if b <= 0: break
        if kind == "tool":
            d.text((x0 + 50, y), "▸ " + txt, font=F(27, False, True), fill=mix(sub, b, pb)); y += 50
        elif kind == "img":
            th = 150
            for j, (src, tt) in enumerate(txt):
                fr = src_frame(src, tt).resize((267, th), Image.BILINEAR)
                d._image.paste(Image.blend(Image.new("RGB", fr.size, pb), fr, b), (x0 + 50 + j * 290, y))
            y += th + 24
        else:
            col = RED if kind == "hl" else fg
            for l in wrap(d, txt, 31, x1 - x0 - 100, bold=(kind == "hl")):
                d.text((x0 + 50, y), l, font=F(31, kind == "hl"), fill=mix(col, b, pb)); y += 44
            y += 18
    if file_card:
        b = eo(seg(p, file_card[1], file_card[1] + 0.1))
        if b > 0:
            d.rounded_rectangle([x0 + 50, y, x0 + 560, y + 96], radius=16, outline=mix(sub, b, pb), width=3)
            d.rounded_rectangle([x0 + 66, y + 16, x0 + 130, y + 80], radius=10, fill=mix(RED, b, pb))
            d.polygon([(x0 + 90, y + 32), (x0 + 90, y + 64), (x0 + 116, y + 48)], fill=pb)
            d.text((x0 + 150, y + 34), file_card[0], font=F(28), fill=mix(fg, b, pb), anchor="lm")
            d.text((x0 + 150, y + 68), "0:30 · MP4", font=F(24, False), fill=mix(sub, b, pb), anchor="lm")

def widget(d, x, y, label, big, small="", a=1.0, col=INK, w=420):
    if a <= 0: return
    d.rounded_rectangle([x, y, x + w, y + 190], radius=20, fill=mix((255, 255, 255), a), outline=mix(LG, a), width=3)
    d.text((x + 30, y + 40), label, font=F(28, False), fill=mix(GREY, a), anchor="lm")
    d.text((x + 30, y + 105), big, font=F(fitw(d, big, 70, w - 60, True, True), True, True), fill=mix(col, a), anchor="lm")
    if small: d.text((x + 30, y + 160), small, font=F(26), fill=mix(GREY, a), anchor="lm")

def k_chat(d, img, p, t, mode="app", user=None, msgs=(), widgets=(), file_card=None, head=None):
    hd = head or ("Claude app  ·  Opus 5.5  ·  High" if mode == "app" else "Claude Code (web)  ·  Opus 5.5  ·  High")
    chat_window(d, (110, 90, 1360, 940), hd, user, msgs, p, mode=mode, file_card=file_card)
    for i, (lab, big, small, at, col) in enumerate(widgets):
        widget(d, 1420, 140 + i * 230, lab, big, small, eo(seg(p, at, at + 0.1)), col)

def k_title(d, img, p, t, big="", sub="", col=INK, chipl=None):
    a = bo(seg(p, 0.0, 0.3))
    size = fitw(d, big, 120, 1700)
    d.text((960, 470), big, font=F(max(20, int(size * max(0.3, a)))), fill=col, anchor="mm")
    if chipl:
        w = d.textlength(chipl[0], font=F(36)) + 44; chip(d, 960 - w / 2, 300, chipl[0], chipl[1], eo(seg(p, 0, 0.2)), 36)
    if sub: d.text((960, 610), sub, font=F(fitw(d, sub, 52, 1600), False), fill=mix(GREY, eo(seg(p, 0.2, 0.45))), anchor="mm")

def k_terminal(d, img, p, t, lines=()):
    d.rounded_rectangle([260, 170, 1660, 800], radius=22, fill=(30, 31, 36))
    for i, c in enumerate([(236, 106, 94), (244, 190, 80), (98, 196, 98)]): d.ellipse([290 + i * 36, 196, 314 + i * 36, 220], fill=c)
    for i, ln in enumerate(lines):
        if p > 0.12 + i * 0.15:
            d.text((320, 300 + i * 100), ln, font=F(46, False, True), fill=(130, 230, 160) if i < len(lines) - 1 else (255, 150, 130), anchor="lm")

def k_grid(d, img, p, t, src="code", times=(), marks=None, title="", note=""):
    d.text((110, 120), title, font=F(56), fill=INK, anchor="lm")
    for i, tt in enumerate(times):
        a = eo(seg(p, 0.05 + i * 0.07, 0.15 + i * 0.07))
        if a <= 0: continue
        x = 110 + (i % 3) * 570; y = 200 + (i // 3) * 340
        card(img, d, (x, y, x + 520, y + 292), src, tt, a)
        if marks and p > 0.5 + i * 0.05:
            m = marks[i]; cx, cy = x + 470, y + 50
            d.ellipse([cx - 36, cy - 36, cx + 36, cy + 36], fill=GREEN if m == "ok" else RED)
            if m == "ok": d.line([(cx - 18, cy), (cx - 4, cy + 15), (cx + 20, cy - 16)], fill=(255, 255, 255), width=8)
            else: d.line([(cx - 15, cy - 15), (cx + 15, cy + 15)], fill=(255, 255, 255), width=8); d.line([(cx + 15, cy - 15), (cx - 15, cy + 15)], fill=(255, 255, 255), width=8)
    if note: d.text((110, 905), note, font=F(26, False), fill=GREY, anchor="lm")

def k_score(d, img, p, t, src="app", score="7/10", star=False, rows=()):
    card(img, d, (110, 200, 750, 560), src, 26.0, eo(seg(p, 0, 0.1)))
    chip(d, 110, 128, "CLAUDE APP" if src == "app" else "CLAUDE CODE", APPC if src == "app" else CODEC, eo(seg(p, 0, 0.1)))
    s = bo(seg(p, 0.05, 0.25))
    d.text((430, 720), score + ("*" if star else ""), font=F(max(30, int(170 * max(0.2, s)))), fill=RED, anchor="mm")
    if star: d.text((430, 830), "*partly a guess: only checked stills", font=F(26, False), fill=GREY, anchor="mm")
    k = 0
    for lab, txt, col in rows:
        a = eo(seg(p, 0.2 + k * 0.25, 0.32 + k * 0.25)); y = 150 + k * 260; k += 1
        if a <= 0: continue
        d.rounded_rectangle([830, y, 1810, y + 220], radius=20, fill=mix((255, 255, 255), a), outline=mix(col, a), width=4)
        d.text((870, y + 45), lab, font=F(36), fill=mix(col, a), anchor="lm")
        for j, ln in enumerate(wrap(d, txt, 36, 900)[:3]): d.text((870, y + 100 + j * 46), ln, font=F(36, False), fill=mix(INK, a), anchor="lm")

def k_list(d, img, p, t, title="", items=(), marks=None, quote=None):
    d.text((960, 150), title, font=F(fitw(d, title, 76, 1700)), fill=INK, anchor="mm")
    y0 = 300
    if quote:
        a = eo(seg(p, 0.05, 0.2))
        lines = wrap(d, "“" + quote + "”", 38, 1500, bold=False)
        d.rounded_rectangle([190, y0 - 20, 1730, y0 + len(lines) * 54 + 30], radius=20, fill=mix((255, 255, 255), a), outline=mix(LG, a), width=3)
        d.text((220, y0 - 50), "Claude, in its own words", font=F(26, False), fill=mix(GREY, a), anchor="lm")
        for i, l in enumerate(lines): d.text((230, y0 + 10 + i * 54), l, font=F(38, False), fill=mix(INK, a), anchor="lm")
        y0 += len(lines) * 54 + 120
    for i, it in enumerate(items):
        a = eo(seg(p, 0.25 + i * 0.15, 0.37 + i * 0.15)); y = y0 + i * 100
        if a <= 0: continue
        m = marks[i] if marks else "dot"; x = 300
        if m == "ok": d.line([(x, y), (x + 14, y + 16), (x + 40, y - 22)], fill=mix(GREEN, a), width=9)
        elif m == "x": d.line([(x, y - 18), (x + 34, y + 16)], fill=mix(RED, a), width=9); d.line([(x + 34, y - 18), (x, y + 16)], fill=mix(RED, a), width=9)
        else: d.ellipse([x + 4, y - 10, x + 26, y + 12], fill=mix(RED, a))
        d.text((x + 70, y), it, font=F(fitw(d, it, 50, 1300)), fill=mix(INK, a), anchor="lm")

def k_counter(d, img, p, t, n=808, label="", lines_scroll=True):
    v = int(n * eo(seg(p, 0.05, 0.6)))
    d.rounded_rectangle([110, 140, 900, 900], radius=22, fill=(30, 31, 36))
    off = t * 160
    code = ["def draw_gear(cx, cy, r, teeth, angle):", "    pts = []", "    for i in range(teeth):", "        a = angle + i * step", "        pts += tooth(cx, cy, r, a)",
            "def escapement(frame):", "    swing = sin(frame / beat)", "    anchor.rotate(swing)", "    if pallet_clear(swing):", "        wheel.advance(1)", "def label(text, x, y):", "    draw.text((x, y), text)",
            "def render(i):", "    img = new_frame()", "    draw_weight(img, i)", "    draw_train(img, i)", "    draw_dial(img, i)", "    return img"]
    for j in range(22):
        y = 180 + j * 34 - (off % 34); ln = code[(j + int(off // 34)) % len(code)]
        if 160 < y < 880: d.text((140, y), f"{(j + int(off // 34)) % 808 + 1:>3}  " + ln, font=F(22, False, True), fill=(130, 230, 160))
    d.text((1380, 430), str(v), font=F(240), fill=RED, anchor="mm")
    d.text((1380, 600), label, font=F(fitw(d, label, 56, 860)), fill=INK, anchor="mm")

def k_chunks(d, img, p, t):
    d.rounded_rectangle([110, 380, 470, 600], radius=20, outline=INK, width=6); d.text((290, 490), "900 frames", font=F(48), fill=INK, anchor="mm")
    for i in range(4):
        a = eo(seg(p, 0.15 + i * 0.1, 0.3 + i * 0.1)); y = 230 + i * 160
        if a <= 0: continue
        d.rounded_rectangle([700, y, 1060, y + 120], radius=18, fill=mix(CODEC, a)); d.text((880, y + 60), f"chunk {i + 1}", font=F(42), fill=(255, 255, 255), anchor="mm")
        fillw = 340 * cl((t * 0.35 - i * 0.05))
        d.line([(490, 490), (690, y + 60)], fill=mix(GREY, a), width=5); d.line([(1080, y + 60), (1260, 490)], fill=mix(GREY, a), width=5)
    a = eo(seg(p, 0.65, 0.85))
    if a > 0:
        d.rounded_rectangle([1270, 360, 1820, 620], radius=22, outline=mix(RED, a), width=7)
        d.text((1545, 450), "stitched", font=F(56), fill=mix(RED, a), anchor="mm"); d.text((1545, 530), "+ sound = MP4", font=F(40, False), fill=mix(INK, a), anchor="mm")

def k_timers(d, img, p, t, left=("CLAUDE APP", "9:41", "done"), right=("CLAUDE CODE", "15:00+", "still working")):
    for k, (lab, big, small) in enumerate([left, right]):
        x = 230 + k * 780; col = APPC if k == 0 else CODEC; a = eo(seg(p, 0.05 + k * 0.15, 0.2 + k * 0.15))
        if a <= 0: continue
        chip(d, x, 260, lab, col, a, 36)
        d.rounded_rectangle([x, 340, x + 680, 700], radius=24, fill=mix((255, 255, 255), a), outline=mix(LG, a), width=3)
        if k == 1:
            mm = 15 + int(seg(p, 0.2, 1.0) * 4); ss = int((t * 7) % 60); big = f"{mm}:{ss:02d}"
        d.text((x + 340, 500), big, font=F(140, True, True), fill=mix(col, a), anchor="mm")
        d.text((x + 340, 640), small, font=F(40), fill=mix(GREEN if k == 0 else GREY, a), anchor="mm")

def k_bars(d, img, p, t):
    rows = [("CLAUDE APP", 9.5, APPC, "under 10 min"), ("CLAUDE CODE", 17.5, CODEC, "15–20 min")]
    d.text((960, 170), "Time from Enter to finished MP4", font=F(60), fill=INK, anchor="mm")
    for i, (lab, v, col, txt) in enumerate(rows):
        y = 400 + i * 240; a = eo(seg(p, 0.1 + i * 0.25, 0.5 + i * 0.25))
        d.text((150, y), lab, font=F(48), fill=col, anchor="lm")
        d.rounded_rectangle([600, y - 60, 600 + max(10, 1150 * (v / 20) * a), y + 60], radius=16, fill=col)
        if a > 0.9: d.text((630, y), txt, font=F(50), fill=(255, 255, 255), anchor="lm")

def k_meter(d, img, p, t, pct=78):
    d.text((960, 200), "Weekly usage meter, right after the app finished", font=F(52), fill=INK, anchor="mm")
    d.rounded_rectangle([260, 360, 1660, 500], radius=30, outline=INK, width=6)
    w = 1388 * pct / 100 * eo(seg(p, 0.15, 0.55))
    if w > 40: d.rounded_rectangle([266, 366, 266 + w, 494], radius=26, fill=RED)
    d.text((960, 650), "%d%%" % int(pct * eo(seg(p, 0.15, 0.55))), font=F(170), fill=INK, anchor="mm")
    a = eo(seg(p, 0.55, 0.7))
    d.text((960, 830), "Both runs used one account at the same time, so the meter can't split them", font=F(fitw(d, "x" * 70, 38, 1700), False), fill=mix(GREY, a), anchor="mm")

def k_prompt(d, img, p, t):
    d.text((960, 120), "The exact prompt — in the pinned comment", font=F(56), fill=INK, anchor="mm")
    pr = ("Make a 30-second animated explainer video, 16:9, showing how a mechanical clock works. The weight drops, the gears turn, "
          "the escapement ticks, and the hands move. No people, no animals. Clean 3D-style look, simple text labels for each part. Render it as an MP4 file.")
    d.rounded_rectangle([210, 220, 1710, 820], radius=24, fill=(255, 255, 255), outline=LG, width=3)
    lines = wrap(d, pr, 40, 1380); n = int(len(pr) * eo(seg(p, 0.05, 0.6))); c = 0
    for i, l in enumerate(lines):
        vis = l[:max(0, n - c)]; c += len(l) + 1
        d.text((260, 290 + i * 62), vis, font=F(40, False), fill=INK)
    a = eo(seg(p, 0.65, 0.8)); w = d.textlength("Swap the clock for any machine", font=F(40)) + 44
    chip(d, 960 - w / 2, 880, "Swap the clock for any machine", RED, a, 40)

KINDS = {k[2:]: v for k, v in globals().items() if k.startswith("k_")}

# ---------- scene plan: paragraph -> [(weight, kind, caption, kw)] ----------
ESC_APP = (520, 140, 1420, 646); ESC_CODE = (600, 100, 1320, 505)
PROMPT = "Make a 30-second animated explainer video, 16:9, showing how a mechanical clock works. … No people, no animals. … Render it as an MP4 file."
P = {
 1: [(1, "clip", "Not a pretty-picture test: does it understand the machine?", dict(src="app", t0=16.5, t1=23, title="The escapement: one tooth per swing"))],
 2: [(1, "terminal", "Often the chat just hands you code… and the rendering is your job", dict(lines=["$ pip install ...", "$ python render.py", "$ ffmpeg -i frames/%04d.png ...", "...you run all of this?"]))],
 3: [(1, "title", "", dict(big="ROUND 1", sub="The normal Claude app", chipl=("CLAUDE APP", APPC)))],
 4: [(1, "chat", "", dict(mode="app", user=PROMPT, msgs=[("tool", "Checking which animation tools are available"), ("tool", "Listed artifact types"),
      ("hl", "No Motion type is available here, and you asked for an MP4, so I'll draw the animation in code and render it with ffmpeg."), ("txt", "First I'll check the tools in the workspace.")],
      widgets=[("my clock", "0:00", "pressed Enter", 0.05, INK), ("tools it found", "ffmpeg", "free, open-source", 0.55, APPC)]))],
 5: [(1, "chat", "", dict(mode="app", user=None, msgs=[("tool", "Created a file, read 2 files, ran 3 commands"), ("tool", "Read still_7.25.png"), ("tool", "Read still_19.25.png"),
      ("img", [("app", 7.25), ("app", 19.25)])], widgets=[("one file", "render.py", "draws every frame", 0.1, INK), ("test pictures", "2", "checked by itself", 0.5, APPC)]))],
 6: [(0.5, "list", "", dict(title="Self-check, round 1", quote="Two things to fix from these frames: the camera framing cuts off the plate and the pendulum, and I need a close look at whether the pallets actually drop between the escape-wheel teeth.")),
     (0.5, "clip", "Each pallet drops into a gap at the end of its swing", dict(src="app", t0=16.5, t1=23, crop=ESC_APP, title="Its close-up check of the escapement"))],
 7: [(1, "list", "", dict(title="Self-check, round 2", quote="The weight runs into the caption in sections 3 and 4, and the plate is clipped in section 1. I'll reframe each camera move, move the caption lower and check again.",
      items=["Reframed every camera move", "Moved the caption lower"], marks=["ok", "ok"]))],
 8: [(1, "list", "", dict(title="Self-check, round 3", quote="Two small fixes left: the section 3 heading sits on the plate and its caption runs over the weight. After that, sound and the full render.",
      items=["Two small fixes", "Sound", "Full render"], marks=["ok", "ok", "ok"]))],
 9: [(1, "title", "", dict(big="3 rounds of self-checks", sub="Nobody asked it to"))],
 10: [(1, "chat", "", dict(mode="app", msgs=[("txt", "I've made your 30-second clock explainer as an MP4. It's 1920×1080 (16:9) at 30 fps, and it has no people or animals.")],
      file_card=("Mechanical Clock Explainer.mp4", 0.3), widgets=[("my clock", "< 10 min", "Enter → MP4", 0.1, APPC), ("format", "1080p30", "30 seconds", 0.45, INK), ("you type", "nothing", "no zip, no commands", 0.7, GREEN)]))],
 11: [(1, "clip", "Title card: How a Mechanical Clock Works", dict(src="app", t0=0, t1=8))],
 12: [(1, "clip", "Part 1: the weight drops, the cord turns the drum", dict(src="app", t0=3, t1=10.5))],
 13: [(1, "clip", "Part 2: the gear train really does mesh", dict(src="app", t0=10.3, t1=16.4))],
 14: [(0.55, "clip", "Part 3: one tooth per swing, and it added a tick-tock", dict(src="app", t0=16.4, t1=23)),
      (0.45, "clip", "It decided the escapement should tick", dict(src="app", t0=16.4, t1=23, crop=ESC_APP, label="CLAUDE APP · close-up"))],
 15: [(1, "clip", "Part 4: the clock face fades in, then a summary", dict(src="app", t0=22.8, t1=30))],
 16: [(1, "clip", "Is it perfect? No.", dict(src="app", t0=23.5, t1=29.5, notes=[("Looks 3D, really flat + shading", (1060, 230), (1250, 420)), ("~40 minutes in 30 seconds", (300, 170), (940, 470))]))],
 17: [(1, "score", "", dict(src="app", rows=[("THE GOOD", "Gears mesh, escapement releases one tooth per swing, labels are clear", GREEN),
      ("THE WEAK", "Flat 2D with shading, no voice-over, pendulum too fast", RED), ("MISSING", "The small gears behind the dial that turn the hour hand", BLUE)]))],
 18: [(1, "title", "", dict(big="7 / 10", sub="Under 10 minutes. Zero help.", col=APPC, chipl=("CLAUDE APP", APPC)))],
 19: [(1, "title", "", dict(big="So what's left for Claude Code?", sub=""))],
 20: [(1, "timers", "Same prompt, one minute later, same model", dict())],
 21: [(1, "title", "", dict(big="ROUND 2", sub="Claude Code", chipl=("CLAUDE CODE", CODEC)))],
 22: [(1, "chat", "", dict(mode="code", user=PROMPT, msgs=[("txt", "Plan: draw the video with code, so the mechanism and the labels come out accurate."),
      ("hl", "AI video models tend to garble gear meshing and text.")], widgets=[("remember", "this line", "it comes back", 0.6, RED)]))],
 23: [(1, "chat", "", dict(mode="code", msgs=[("tool", "checking rendering tools"), ("tool", "checking video encoders"), ("tool", "checking installed fonts"),
      ("txt", "Kit: Python to draw, ffmpeg to encode, and my own tick and tock sounds.")], widgets=[("draw", "Python", "", 0.55, CODEC), ("encode", "ffmpeg", "", 0.65, CODEC), ("sound", "homemade", "tick + tock", 0.75, CODEC)]))],
 24: [(1, "counter", "", dict(n=808, label="lines in one script"))],
 25: [(1, "grid", "", dict(src="code", times=[4, 9, 12, 18, 23, 27], marks=["ok", "ok", "x", "ok", "x", "ok"], title="Its test pictures found problems",
      note="Frames shown are from its finished video, at the steps it re-checked: heading overflow (step 3), labels crashing (steps 2 and 4)"))],
 26: [(0.55, "clip", "It redesigned the anchor: a V-shape with red pallets", dict(src="code", t0=17.0, t1=21.5, crop=ESC_CODE, label="CLAUDE CODE · close-up")),
      (0.45, "list", "", dict(title="Then it kept going", items=["Moved the summary to the left", "Shrank the headings, moved the labels", "Re-checked the escapement frame by frame"], marks=["ok", "ok", "ok"]))],
 27: [(1, "clip", "One tiny change: a darker background behind the title", dict(src="code", t0=0.4, t1=2.2, notes=[("darker behind the title", (1080, 760), (700, 560))]))],
 28: [(1, "chunks", "900 frames, rendered in 4 chunks at once", dict())],
 29: [(1, "chat", "", dict(mode="code", msgs=[("txt", "Done. 30 seconds, 1920×1080, 30 fps.")], file_card=("mechanical_clock_explainer.mp4", 0.2),
      widgets=[("my clock", "15–20 min", "Enter → MP4", 0.1, CODEC), ("format", "1080p30", "same as the app", 0.45, INK)]))],
 30: [(1, "list", "", dict(title="An AI telling you what it didn't check", items=["Checked stills from each section", "Checked one frame of the final file", "Never watched it all the way through"], marks=["ok", "ok", "x"]))],
 31: [(1, "clip", "", dict(src="code", t0=0, t1=12))],
 32: [(1, "clip", "The clock face is there from the very first second", dict(src="code", t0=1.2, t1=12, notes=[("on screen the whole time", (1180, 220), (1450, 420))]))],
 33: [(1, "clip", "A panel for every step, with a progress bar", dict(src="code", t0=5, t1=15, notes=[("step panel", (330, 230), (520, 420)), ("progress bar", (330, 800), (560, 640))]))],
 34: [(1, "clip", "Step 1: the weight drops, the cord unwinds", dict(src="code", t0=5, t1=10))],
 35: [(1, "clip", "Step 2: curved arrows show which way every wheel spins", dict(src="code", t0=10.5, t1=16.5))],
 36: [(1, "clip", "Step 3: red pallets, tick… tock…", dict(src="code", t0=16.5, t1=21.8))],
 37: [(1, "clip", "Step 4: a dashed line to the dial, and a time readout", dict(src="code", t0=22.5, t1=29.5))],
 38: [(1, "clip", "Every tick = one minute, and a note on screen says so", dict(src="code", t0=22.5, t1=29.5, notes=[("1 tick = 1 minute", (1200, 760), (1450, 620)), ("footnote says so", (330, 800), (520, 880))]))],
 39: [(1, "score", "", dict(src="code", star=True, rows=[("THE GOOD", "Mechanics right, every part linked, labels crisp and well timed", GREEN),
      ("THE WEAK", "Flat 3D, dial floats apart from the gears, faint banding, runs too fast", RED)]))],
 40: [(1, "split", "Same story, same four steps, same score", dict(ta=(3, 30), tc=(3, 30), badges=("7/10", "7/10")))],
 41: [(1, "bars", "The app finished first", dict())],
 42: [(1, "split", "Claude Code explains more on screen", dict(ta=(10, 23), tc=(10, 23), hi=1, badges=("captions only", "panels + arrows + dial")))],
 43: [(1, "split", "The extra time didn't buy a higher score. It bought a more careful teacher.", dict(ta=(16, 30), tc=(16, 30), badges=("7/10 · < 10 min", "7/10 · 15–20 min")))],
 44: [(1, "meter", "", dict(pct=78))],
 45: [(1, "title", "", dict(big="My results, not yours", sub="One prompt. One test. Run it yourself."))],
 46: [(0.6, "split", "Neither one used an AI video generator. Both drew it with code.", dict(ta=(16.5, 23), tc=(17, 21.5), crop_a=ESC_APP, crop_c=ESC_CODE, top="Every tooth in the right gap")),
      (0.4, "title", "", dict(big="Neither got a tooth wrong", sub="Code was exactly the right call"))],
 47: [(1, "title", "", dict(big="Which one should you use?", sub=""))],
 48: [(1, "split", "Short explainer, fast: start with the app", dict(ta=(0, 30), tc=(0, 30), hi=0, badges=("no terminal, just play", "")))],
 49: [(1, "split", "More explanation, more checking, easy to re-render: Claude Code", dict(ta=(0, 30), tc=(0, 30), hi=1, badges=("", "its script is easy to edit")))],
 50: [(1, "prompt", "", dict())],
 51: [(1, "split", "", dict(ta=(23, 30), tc=(23, 30), top="App or Code? Tell me in the comments"))],
}

def plan():
    b = json.load(open("bounds.json"))
    o = subprocess.run("ffmpeg -i voiceover_rest.m4a -af silencedetect=noise=-38dB:d=0.2 -f null - 2>&1", shell=True, capture_output=True, text=True).stdout
    sil = list(zip([float(x) for x in re.findall(r"silence_start: ([0-9.]+)", o)], [float(x) for x in re.findall(r"silence_end: ([0-9.]+)", o)]))
    items = []
    for j in range(1, 52):
        t0, t1 = b[j - 1], b[j]; subs = P[j]; tot = sum(s[0] for s in subs); acc = 0; st = t0
        for n, (wt, kind, cap, kw) in enumerate(subs):
            acc += wt
            if n < len(subs) - 1:
                tgt = t0 + (t1 - t0) * acc / tot
                c = [(a + e) / 2 for a, e in sil if abs((a + e) / 2 - tgt) < (t1 - t0) * 0.2]
                en = min(c, key=lambda x: abs(x - tgt)) if c else tgt
            else: en = t1
            items.append((f"{j:02d}{n}", kind, cap, kw, st, en)); st = en
    return [(k, kind, cap, kw, (round(en * FPS) - round(st * FPS)) / FPS) for k, kind, cap, kw, st, en in items]

def render(a):
    key, kind, cap, kw, dur = a
    n = max(2, int(round(dur * FPS))); od = f"scenes/_{key}"; os.makedirs(od, exist_ok=True)
    for i in range(n):
        p = i / max(1, n - 1); t = i / FPS
        img = Image.new("RGB", (W, H), BG); d = ImageDraw.Draw(img)
        KINDS[kind](d, img, p, t, **kw); caption(d, cap, p)
        if i < 3: img = Image.blend(Image.new("RGB", (W, H), BG), img, (i + 1) / 4)
        if i >= n - 3: img = Image.blend(img, Image.new("RGB", (W, H), BG), (i - (n - 3) + 1) / 4)
        img.save(f"{od}/f{i:05d}.jpg", quality=90)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", f"{od}/f%05d.jpg", "-vf", "fps=30", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-crf", "18", "-r", "30", f"scenes/scene{key}.mp4"], check=True)
    subprocess.run(["rm", "-rf", od]); return key

if __name__ == "__main__":
    items = plan()
    if sys.argv[1] == "list":
        for it in items: print(it[0], it[1], round(it[4], 2))
    else:
        os.makedirs("scenes", exist_ok=True)
        sel = [it for it in items if not sys.argv[2:] or it[0][:2] in sys.argv[2:]]
        with Pool(8) as pool:
            for r in pool.imap_unordered(render, sel): print("done", r, flush=True)
