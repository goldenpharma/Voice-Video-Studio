# Maps every script paragraph to the exact second it starts in the voiceover.
# Needs: script.txt (paragraphs split by blank lines; '@@N' lines mark Decibel chunks),
#        asr_full.txt (from asr.py), voiceover_rest.m4a.  Writes durs.json + bounds.json.
# After running, print the words around each cut (see SKILL.md step 7) and put any
# hand-checked fixes here: {paragraph_number: cut_time_in_seconds}.
OVERRIDES = {}
import re, json, difflib, subprocess
def norm(w): return re.sub(r"[^a-z0-9']", "", w.lower())
parts = open("script.txt").read().split("@@")[1:]
paras = []
for pt in parts: paras += [x.strip() for x in pt.split("\n", 1)[1].strip().split("\n\n") if x.strip()]
sw, pstart = [], []
for p in paras:
    pstart.append(len(sw)); sw += [norm(w) for w in p.split() if norm(w)]
asr = [(float(x.split(":")[0]), norm(x.split(":")[1])) for x in open("asr_full.txt").read().split()]
aw = [w for _, w in asr]
sm = difflib.SequenceMatcher(None, sw, aw, autojunk=False)
m = {}
for b in sm.get_matching_blocks():
    if b.size >= 2:
        for k in range(b.size): m[b.a + k] = asr[b.b + k][0]
print("matched", len(m), "of", len(sw))
# interpolate time for every script word
known = sorted(m.items()); T = [None] * len(sw)
for i in range(len(sw)):
    prev = max((k for k in known if k[0] <= i), default=None, key=lambda k: k[0])
    nxt = min((k for k in known if k[0] >= i), default=None, key=lambda k: k[0])
    if prev and nxt and nxt[0] != prev[0]: T[i] = prev[1] + (nxt[1] - prev[1]) * (i - prev[0]) / (nxt[0] - prev[0])
    elif prev: T[i] = prev[1] + 0.3 * (i - prev[0])
    else: T[i] = nxt[1] - 0.3 * (nxt[0] - i)
out = subprocess.run("ffmpeg -i voiceover_rest.m4a -af silencedetect=noise=-38dB:d=0.2 -f null - 2>&1", shell=True, capture_output=True, text=True).stdout
ss = [float(x) for x in re.findall(r"silence_start: ([0-9.]+)", out)]; se = [float(x) for x in re.findall(r"silence_end: ([0-9.]+)", out)]
sil = list(zip(ss, se))
TOT = float(subprocess.run(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0","voiceover_rest.m4a"],capture_output=True,text=True).stdout)
bounds = [0.0]; rep = []
for j in range(1, len(paras)):
    t = T[pstart[j]]
    cands = [(a, b) for a, b in sil if b > t - 1.5 and a < t + 0.6]
    if cands:
        a, b = min(cands, key=lambda s: abs(s[1] - t)); cut = max(a, b - 0.12)
    else: cut = t - 0.1
    if j + 1 in OVERRIDES: cut = OVERRIDES[j + 1]
    rep.append((j + 1, round(t, 2), round(cut, 2), paras[j][:40]))
    bounds.append(cut)
bounds.append(TOT)
durs = [bounds[i + 1] - bounds[i] for i in range(len(paras))]
json.dump(durs, open("durs.json", "w")); json.dump(bounds, open("bounds.json","w"))
for r in rep: print(r)
print("sum", sum(durs), "min", min(durs))
