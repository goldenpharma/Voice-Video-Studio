#!/bin/bash
# Joins: hook (0..HOOK_END) + first-part video (HOOK_END..FIRST_END) + rebuilt part 2, with
# the first part's own audio up to FIRST_END and the new voiceover after it, then one loudness pass.
# Usage: bash assemble.sh hook.mp4 part_first.mp4 video_rest.mp4 voiceover_rest.m4a 26.6 113.1 out.mp4
set -e
HOOK=$1; FIRST=$2; REST=$3; VO=$4; HE=$5; FE=$6; OUT=$7
A=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$VO")
ffmpeg -y -loglevel error -i "$HOOK" -i "$FIRST" -i "$REST" -i "$FIRST" -i "$VO" -filter_complex \
"[0:v]setsar=1,fps=30,format=yuv420p[h];[1:v]trim=start=$HE:end=$FE,setpts=PTS-STARTPTS,setsar=1,fps=30,format=yuv420p[m];\
[2:v]tpad=stop_mode=clone:stop_duration=0.5,trim=duration=$A,setpts=PTS-STARTPTS,setsar=1,fps=30,format=yuv420p[r];[h][m][r]concat=n=3:v=1:a=0[v];\
[3:a]atrim=end=$FE,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[a0];[4:a]aformat=sample_rates=48000:channel_layouts=stereo[a1];\
[a0][a1]concat=n=2:v=0:a=1[a];[a]loudnorm=I=-14:TP=-1.5:LRA=11[an]" \
-map "[v]" -map "[an]" -c:v libx264 -preset veryfast -crf 18 -c:a aac -b:a 192k -ar 48000 -movflags +faststart "$OUT"
for s in v a; do ffprobe -v error -select_streams $s -show_entries stream=duration -of csv=p=0 "$OUT"; done
