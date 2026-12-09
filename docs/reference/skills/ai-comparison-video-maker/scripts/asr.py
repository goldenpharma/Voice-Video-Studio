# Offline speech-to-text with word timestamps (pip install pocketsphinx).
# Usage: python3 asr.py <audio_or_video> <start_s> <end_s>  -> prints 't:word t:word ...'
# Rough words, good timings: use it to FIND phrases and cut points, not as a transcript.
import sys, wave, subprocess, json
from pocketsphinx import Decoder
src, t0, t1 = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
raw = subprocess.run(["ffmpeg","-loglevel","error","-ss",str(t0),"-to",str(t1),"-i",src,"-ac","1","-ar","16000","-f","s16le","-"],capture_output=True).stdout
d = Decoder(samprate=16000)
d.start_utt(); d.process_raw(raw, full_utt=True); d.end_utt()
out=[]
for s in d.seg():
    if s.word.startswith('<') or s.word.startswith('[') or s.word=='<sil>': continue
    out.append((round(t0+s.start_frame/100,2), s.word.split('(')[0]))
print(" ".join(f"{t}:{w}" for t,w in out))
