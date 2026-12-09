# Approved plan — Voice Video Studio

Approved by the owner (Sidfiy) on 09/12/2026 ("i approve").
Source: Claude Doc "Voiceover + Video Studio — What We Have & What We Need" — https://claude.ai/artifact/T3xMdqEqLo96joJeM3Vjzs

## Owner's decisions
- Private tool for the owner and his team only (not sold).
- Free voices by default, with a one-click paid switch: ElevenLabs (owner already has an account) or Google Cloud Chirp 3 HD; Tamil via Sarvam Bulbul.
- English for a US audience is the main language; Tamil very rarely.
- Voices: the owner's own cloned voice (30-second recording) plus stock voices.
- Features: script → voice → captions; auto video builder; edit video by editing text; Shorts cutter.
- Video styles: doodle/whiteboard (Handset Graveyard); real photos + maps (The Vanishing Road); screen recordings + side-by-side comparisons (Prompt To Frame); AI-generated video clips.
- Every finished video is auto-uploaded and scheduled on the right YouTube channel.
- Running budget: about ₹1,000 a month for 20–30 videos.
- Videos are downloaded or kept only about a day; little long-term storage needed.
- Build inside an existing Supabase project (a new one adds $10/month), in its own separate tables and storage bucket so it never touches Golden Pharma data.

## Phases (approved)
1. **Setup:** private web app on Vercel with Supabase login for the owner and team. GPU worker on Modal. Supabase storage inside an existing project with its own separate tables and bucket, deleting videos after 24 hours. ElevenLabs key connected. Apply for the YouTube API compliance audit.
2. **Voice Studio:** paste a script and get an English voiceover. Stock voices (Kokoro), the owner's cloned voice from a 30-second recording (Chatterbox), a one-click premium switch (ElevenLabs or Google Chirp 3 HD), and Tamil through Sarvam. Redo any single paragraph without redoing the whole script.
3. **Auto captions:** word-timed subtitles for every video, as an SRT file and as burned-in caption styles.
4. **Video Builder:** the script splits into scenes, timed to the voice, and renders a 1080p 16:9 MP4 in four styles: doodle/whiteboard; real photos + maps; screen recordings + side-by-side comparisons; AI-generated video clips (capped per video to stay in budget).
5. **Edit by text:** any video, including screen recordings, gets a transcript. Delete words to cut the video, remove ums and long pauses, and re-voice one sentence.
6. **Shorts cutter:** picks the best 30–60 second moments, reframes to 9:16 and adds captions.
7. **Auto-upload and schedule:** every finished video goes to the right channel with its title, description, chapters and thumbnail, scheduled. Until YouTube approves the API audit, the upload runs through YouTube Studio in Chrome (the owner's video-upload skill).
8. **Budget guard + full test:** a monthly spend meter with a ₹1,000 cap that stops AI clips before the cap. One test video per channel from script to scheduled upload.

## Budget check (₹1,000/month for 20–30 videos)
| Item | Monthly cost |
|---|---|
| English voice (stock or clone), captions, rendering on Modal | ₹0, inside Modal's $30 free credit (estimate) |
| Video storage on Supabase (existing Pro plan) | ₹0 |
| Premium voice: Google Chirp 3 HD | ₹0 up to 1 million characters |
| Premium voice: ElevenLabs | Owner's existing plan, no new cost |
| Tamil voice on Sarvam (rare) | About ₹20–30 per video |
| AI video clips | The rest of the ₹1,000: about 35 five-second 720p clips at ~$0.30 each on RunPod, about 1 per video |

## Facts checked on 09/12/2026
- Supabase org "Golden Pharma's Org" is on Pro ($35/month: $25 plan + 2 active Micro projects − $10 credit). Storage used ≈1.8 GB of 100 GB; egress quota 250 GB/month; spend cap ON (overages are restricted, not billed — keep egress well under).
- Projects: "Golden Pharma's Project" (hsywbiqbfunvojlclrfh, 698 MB DB, no files, light load); "Golden Pharma AI Business OS" (drgbkansrpshdgdmutcf, 251 MB DB, 1.8 GB files); "KRA-KPI" paused.
- Vercel team "Golden Pharma's Team" on Pro ($20/month); $15.75 of $20 included credit used 6 days into the 03/12/2026 cycle — keep the studio's Vercel usage minimal.
- YouTube: videos uploaded via the Data API from unverified projects created after 28/07/2020 are locked private, with no appeal; an API compliance audit lifts this.

## Accounts the owner sets up
- Modal (free Starter), Google Cloud project (YouTube API + Chirp 3 HD) + YouTube API audit form, Sarvam, RunPod, a 30-second voice recording. ElevenLabs already exists. Keys are pasted into the app's Settings by the owner, never into chat.
