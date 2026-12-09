import os, subprocess
from multiprocessing import Pool
from PIL import Image, ImageDraw, ImageFont
W, H, FPS = 1920, 1080, 15
FB = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
APPC = (40, 92, 180); CODEC = (214, 120, 40); RED = (208, 63, 45); GREEN = (40, 140, 80)
_f = {}
def F(s, b=True):
    k = (s, b)
    if k not in _f: _f[k] = ImageFont.truetype(FB if b else FR, s)
    return _f[k]
def cl(x): return max(0.0, min(1.0, x))
def bo(x, s=1.9): x = cl(x) - 1; return 1 + (s + 1) * x ** 3 + s * x ** 2
def pop(t, at, dur=0.35): return bo((t - at) / dur) if t >= at else 0.0

DUR = 26.6
# (start, text) – big caption, synced to the voice
CAPS = [(0.0, "same prompt."), (0.9, "same model."), (1.9, "same account."), (2.95, "the normal Claude app"), (7.0, "Claude Code"),
        (11.2, "30 seconds each"), (13.0, "here's the twist."), (14.1, "one: under 10 minutes"), (16.4, "the other: 15+"),
        (18.0, "they graded themselves…"), (21.2, "the exact same score."), (23.7, "worth the wait?")]
# source windows: (src, t0, t1, crop x0)
SRC = {"app": ("app", 16.5, 22.8, 600), "code": ("code", 16.5, 21.5, 548)}

def frame(src, t):
    name, t0, t1, x0 = SRC[src]
    st = t0 + (t % (t1 - t0)); idx = int(st * 15) % 450 + 1
    return Image.open(f"fr/{name}/{idx:04d}.jpg").convert("RGB").crop((x0, 0, x0 + 956, 1080))

def badge(img, d, cx, y, big, small, col, s):
    if s <= 0: return
    bw, bh = 520, 190
    lay = Image.new("RGBA", (bw, bh), (0, 0, 0, 0)); ld = ImageDraw.Draw(lay)
    ld.rounded_rectangle([0, 0, bw - 1, bh - 1], radius=28, fill=(255, 255, 255, 240))
    ld.text((bw / 2, 78), big, font=F(76), fill=col, anchor="mm")
    if small: ld.text((bw / 2, 150), small, font=F(32, False), fill=(90, 90, 96), anchor="mm")
    w, h = max(1, int(bw * s)), max(1, int(bh * s))
    lay = lay.resize((w, h), Image.LANCZOS); img.paste(lay, (int(cx - w / 2), int(y - h / 2)), lay)

def label(img, d, cx, text, sub, col, s):
    if s <= 0: return
    lay = Image.new("RGBA", (440, 130), (0, 0, 0, 0)); ld = ImageDraw.Draw(lay)
    ld.rounded_rectangle([0, 0, 439, 129], radius=22, fill=(255, 255, 255, 245))
    ld.text((220, 52), text, font=F(46), fill=col, anchor="mm"); ld.text((220, 102), sub, font=F(28, False), fill=(90, 90, 96), anchor="mm")
    w, h = max(1, int(440 * s)), max(1, int(130 * s))
    lay = lay.resize((w, h), Image.LANCZOS); img.paste(lay, (int(cx - w / 2), 50), lay)

def outline_text(d, xy, s, size):
    f = F(size)
    for dx in range(-5, 6, 2):
        for dy in range(-5, 6, 2): d.text((xy[0] + dx, xy[1] + dy), s, font=f, fill=(15, 15, 18), anchor="mm")
    d.text(xy, s, font=f, fill=(255, 255, 255), anchor="mm")

def render(i):
    t = i / FPS
    img = Image.new("RGB", (W, H), (12, 12, 14))
    L, R = frame("app", t), frame("code", t)
    # highlight the side being named
    if 2.95 <= t < 7.0: R = Image.blend(R, Image.new("RGB", R.size, (12, 12, 14)), 0.55)
    if 7.0 <= t < 11.2: L = Image.blend(L, Image.new("RGB", L.size, (12, 12, 14)), 0.55)
    img.paste(L, (0, 0)); img.paste(R, (964, 0))
    grad = Image.linear_gradient("L").resize((W, 220)).point(lambda v: min(255, int(v * 1.7)))
    img.paste((12, 12, 14), (0, H - 220), grad)
    d = ImageDraw.Draw(img)
    label(img, d, 480, "CLAUDE APP", "the chat", APPC, pop(t, 3.6))
    label(img, d, 1440, "CLAUDE CODE", "the pro tool", CODEC, pop(t, 7.4))
    if t < 18.0 or t >= 21.2:
        badge(img, d, 480, 430, "< 10 min", "finished first", APPC, pop(t, 15.2) if t < 21.2 else 0)
        badge(img, d, 1440, 430, "15+ min", "still going", CODEC, pop(t, 17.1) if t < 21.2 else 0)
    if t >= 21.2:
        badge(img, d, 480, 430, "7/10", "its own grade", RED, pop(t, 22.4))
        badge(img, d, 1440, 430, "7/10", "its own grade", RED, pop(t, 22.6))
    cap = [c for c in CAPS if c[0] <= t][-1][1]
    st = [c for c in CAPS if c[0] <= t][-1][0]
    size = int(84 * (0.85 + 0.15 * bo((t - st) / 0.25)))
    if cap == "worth the wait?": size = int(130 * (0.8 + 0.2 * bo((t - st) / 0.3)))
    outline_text(d, (960, 900 if cap != "worth the wait?" else 760), cap, size)
    if t > DUR - 0.25: img = Image.blend(img, Image.new("RGB", (W, H), (12, 12, 14)), cl((t - (DUR - 0.25)) / 0.25) * 0.0)
    img.save(f"hook/f{i:05d}.jpg", quality=90)
    return i

if __name__ == "__main__":
    os.makedirs("hook", exist_ok=True)
    n = int(round(DUR * FPS))
    with Pool(8) as p: list(p.imap_unordered(render, range(n), chunksize=8))
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", "hook/f%05d.jpg", "-vf", "fps=30", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-crf", "18", "-r", "30", "hook.mp4"], check=True)
    print(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", "hook.mp4"], capture_output=True, text=True).stdout)
