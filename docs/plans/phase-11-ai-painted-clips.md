# Phase 11 — AI-painted scenes and AI video clips (budget-capped)

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** For scenes where no real photo or drawing fits, the app can paint a picture with AI in one of 11 house styles, or make one short AI video clip.
**What you'll see:** In a scene, a **Paint with AI** button with a style picker (small sample pictures) and the cost in ₹ before it runs. For clips, **Make AI clip** shows "About ₹29 — 1 of 1 clips allowed in this video".
**Who uses it:** Editors and you.
**Why it helps:** It fills gaps without paid credits elsewhere, and it can never spend past your ₹1,000 monthly limit.
**Needs from you:** A RunPod account and key pasted in Settings.

## Goal
Members can generate AI pictures (11 style presets) and AI video clips for scenes through one provider adapter, with costs shown first, per-video clip cap and monthly budget enforced; a whole video can use the "AI-painted" look.

## Who uses it
Owner and editors, desktop.

## Business rules involved
- Rule 1 (current text): "There is NO built-in 'no faces / no living things' rule. People, faces and animals are allowed in drawn, painted and AI-generated visuals. Do not add any prompt guard, negative prompt, blocker or warning for people/faces/animals."
- Rule 2: "Real photos for physical objects (phones, screens, devices, towers, buildings) — never AI-generated fakes of real products."
- Rule 3: "No 'AI illustration' or similar labels burned into frames. Videos are declared as AI-generated on upload instead (altered/synthetic content = Yes)."
- Rule 4: "Monthly running budget cap: ₹1,000 … The app must stop any paid action (AI clips, paid voices, Sarvam) that would cross the cap, and warn at 80%."
- Rule 5: "AI video clips are capped per video (default 1 per video, owner-adjustable) and per month by the budget."
- Build decisions: "AI-painted scene styles: our own versions of the looks Viducer offers (whiteboard doodle, rough doodle, napkin sketch, soft crayon, deadpan vector, cutaway, field guide, painted stage, cinematic illustration, epic comic, chunky cartoon) — own prompts and own names, any subject, including people, faces and animals".
- Build decisions (still in force): "no gambling, alcohol, dating, magic/fortune telling, idol stories, immodest images or riba products in generated content."
- Design system: "Every paid action shows its ₹ cost before it runs."
- Tech stack: "AI video clips: RunPod serverless video models (e.g. Wan 2.2 / Seedance), budget-capped."

## Screens

### 1. Scene edit panel → kind "AI picture"
- **Layout:** Style picker (grid of 11 cards, each with our own sample tile and name); Prompt box ("Describe what to show", pre-filled by the scene planner); the content check line (Phase 7 component); "Move": Push-in / Pull-out / Pan left / Pan right / Still with sway; cost tag ("About ₹0.50"); **Paint with AI**. Below: up to 4 past results for this scene as thumbnails — click one to use it; **Paint again** (new cost each time); **Remove**.
- **States:** RunPod key missing → "Not connected yet — add your key in Settings"; cap reached → red limit message, button disabled; 80% → amber note; real product named in prompt → amber "Real products must be real photos, not AI. Switch this scene to a photo?" and the button stays disabled (rule 2); content rule hit → red line, disabled; painting → progress "Painting — about 20 seconds"; failed twice → "The picture service did not answer." / "Try this instead: use a real photo or a drawn scene here, or try again later."

### 2. Scene edit panel → kind "AI clip"
- **Layout:** line "AI clips in this video: 0 of 1 allowed" (owner sees a link "Change limit" to Settings); Prompt box with content check; Length 4–8 s (default 5; must be at least the scene length, otherwise the last frame is held and the panel says so); optional "Start from this picture" (an AI picture or photo already on the scene); Style line (borrows a style preset's wording); cost tag ("About ₹29"); **Make AI clip** (always asks to confirm, whatever the amount). Result: small player, **Use**, **Make again** (counts as another paid run but the per-video cap counts clips *used in scenes*, plus a hard limit of 3 paid attempts per video — shown as "Attempts left: 2").
- **States:** as above, plus per-video cap reached → "This video already has its 1 AI clip. Remove it or ask the owner to raise the limit."

### 3. Project look "AI-painted"
- On the Scenes plan card, choosing the AI-painted look shows a style picker for the whole video and an estimate: "About 120 pictures × ₹0.50 = ₹60. This month's budget left: ₹940." The planner then makes `ai_picture` scenes (still using real photos for real products, per rule 2) with captions and text cards drawn in a matching clean style.
- **Build tab:** new line in the readiness card "AI pictures: 96 of 120 painted" with **Paint all missing** (one confirm showing the total; stops by itself when the budget would be crossed and says how many are left).

### 4. Settings → Budget tab additions (owner)
- "AI clips per video" (default 1, range 0–5); "Paid attempts per video for clips" (default 3); model names for pictures and clips (text boxes with the defaults below); **Test** on the RunPod key card (lists account status; free).

### 5. Styles — `/settings/styles` (owner; link from Settings → About)
- A list of the 11 presets: name, sample tile, the style wording (editable text), On/Off. **Reset to starting wording**. Editors cannot open it.

## Style presets (own names and own wording — inspired by the kinds of looks listed in the build decisions; no Viducer names, prompts or artwork copied)
| # | Our name | Slug | Starting style wording (prefix added to the member's prompt) |
|---|---|---|---|
| 1 | Paper Marker | `paper-marker` | clean black marker drawing on off-white paper, even line weight, simple shapes, one red accent, lots of empty space |
| 2 | Quick Scribble | `quick-scribble` | loose fast pen scribble, sketchy overlapping lines, unfinished edges, white background, playful |
| 3 | Cafe Ballpoint | `cafe-ballpoint` | blue ballpoint pen sketch on a textured paper napkin, light creases, casual hand-drawn diagram feel |
| 4 | Wax Pastel | `wax-pastel` | soft wax crayon texture, warm muted colours, visible paper grain, gentle rounded shapes |
| 5 | Flat Poster | `flat-poster` | flat vector illustration, limited palette, crisp geometric shapes, dry understated composition, no gradients |
| 6 | Inside View | `inside-view` | technical cutaway illustration showing inner parts in layers, thin outlines, labelled-diagram feel without any text |
| 7 | Explorer's Notebook | `explorers-notebook` | naturalist field-notebook page, ink and watercolour wash, aged paper, careful observational drawing |
| 8 | Gouache Stage | `gouache-stage` | painted theatre backdrop in gouache, bold flat brush strokes, deep perspective, dramatic simple lighting |
| 9 | Dusk Cinema | `dusk-cinema` | cinematic digital painting, wide shot, moody dusk light, rich atmosphere, film-still composition |
| 10 | Bold Panel | `bold-panel` | graphic-novel panel, heavy black inks, strong shadows, halftone dots, dynamic angle |
| 11 | Toy Block | `toy-block` | chunky rounded cartoon, thick outlines, bright saturated colours, simple toy-like forms |
- Every prompt sent = style wording + ", " + member prompt + ", 16:9, no text, no captions, no watermark, no logo". The "no text / no watermark" part serves rule 3 (no burned labels). There is NO negative prompt or added wording about people, faces or animals.
- Sample tiles for the picker are drawn by the builder as simple abstract swatches (a still-life of a lamp and a book in each style is generated once by the main session after the RunPod key exists and committed; until then the tiles are coloured cards with the name) (Assumed A11.6).

## How it works
- **Adapter interface (worker, `studio_worker/ai/base.py`):** `generate_image(prompt, width, height, seed) -> png + usage`, `generate_video(prompt, seconds, start_image?) -> mp4 + usage`, `price_key`. One adapter now: `runpod` (public endpoints, `POST https://api.runpod.ai/v2/<endpoint>/run` then poll `/status/<id>`, key in the `Authorization` header). Default endpoints (settings, owner-editable): pictures `black-forest-labs-flux-1-schnell` at 1344×768; clips `wan-2-2-t2v-720` (text to video, 720p, 5 s) and `wan-2-2-i2v-720` when a start picture is given. A `mock` adapter returns a gradient image / colour-bars clip for tests.
- **Jobs:** `ai.picture` (cpu; one or a batch of scenes; uploads PNG as an asset kind `ai_picture`, makes preview), `ai.clip` (cpu; polls up to 10 minutes; uploads MP4 as asset kind `ai_clip`; re-encodes to 1920×1080 30 fps with a gentle upscale), both with content check and rule-2 product check re-run on the server before sending.
- **Rendering:** shared `ai_picture` scene code scales the picture to cover 1920×1080 and applies the chosen move; `ai_clip` plays once, then holds the last frame with a 3% push-in if the scene is longer. In the doodle look, AI pictures sit inside a photo-card frame by default so they blend with the paper background (switchable to full screen).
- **Money:** `price_table` keys `runpod.image` (default $0.005 per picture) and `runpod.video_second` (default $0.06 per second, so 5 s ≈ $0.30 ≈ ₹29) on the `paid` meter. `reserveSpend` before each run (batch = reserve the whole batch, release the unused part); settle from the provider's reported cost when given, else from the price table. Cap reached → job is not sent. Per-video checks on the server: clips used in scenes ≤ `ai_clips_per_video`; paid clip attempts ≤ `ai_clip_attempts_per_video`.
- **Altered-content flag:** any project that uses an AI picture, AI clip, AI voice or AI music gets `uses_ai = true`, read by the upload phase (rule 3 / rule 10).
- **Error text:** `provider_unreachable`, `provider_refused` ("The picture service refused this prompt." / "Try this instead: describe the scene more simply."), `cap_reached`.

## Data
Migration: `supabase/migrations/20261209001100_studio_ai_media.sql` (not applied by builders).
- `studio.style_presets`: `id`, `slug text unique`, `name text`, `wording text`, `seed_wording text`, `sample_path text null`, `enabled boolean default true`, `sort int`. Seeds: the 11 rows above.
- `studio.ai_generations`: `id`, `project_id`, `scene_id uuid null`, `kind text check in ('picture','clip','music')`, `provider text`, `model text`, `style_slug text null`, `prompt_member text`, `prompt_sent text`, `seconds numeric null`, `status text check in ('queued','running','done','failed','refused')`, `asset_id uuid null`, `cost_usd numeric`, `cost_inr numeric`, `ledger_id uuid`, `job_id uuid`, `created_by`, `created_at`.
- `studio.projects` adds `uses_ai boolean default false`, `painted_style_slug text null`.
- `studio.settings` seeds: `ai_clip_attempts_per_video`=3, `runpod_image_endpoint`, `runpod_t2v_endpoint`, `runpod_i2v_endpoint`.
- `studio.price_table` seeds: `runpod.image`, `runpod.video_second`.

## Tasks (build order)
1. Migration + seeds.
2. Worker: adapter interface, `mock` and `runpod` adapters with recorded-response tests (submit, poll, timeout, refusal).
3. Worker: `ai.picture`, `ai.clip` jobs; scene rendering for `ai_picture` moves and `ai_clip` hold. — Check: fixture film with mock picture and clip renders and passes QC.
4. Web: money path and caps (monthly cap, 80% warning, per-video clip cap, attempts cap) with unit tests at tiny caps; batch reserve/release.
5. Web: AI picture and AI clip panels; prompt assembly test proves no people/animal wording or negative prompt is added and the "no text, no watermark" tail is present.
6. Web: AI-painted look on the plan card with estimate; "Paint all missing" with stop-at-budget.
7. Web: Styles page (owner), Settings additions, RunPod Test.
8. `uses_ai` flag set by AI voice (Phase 4 takes with any synthetic provider), AI music, pictures and clips.
9. Playwright smoke.

## Acceptance checklist
- Every "Paint with AI" and "Make AI clip" button shows its ₹ cost before running.
- I can pick one of 11 styles with our own names.
- A prompt with a person or an animal runs without any warning.
- A prompt naming a real phone model is refused and offered as a real photo.
- A second AI clip in the same video is refused while my limit is 1.
- When the month's ₹1,000 is used up, AI buttons stop and say why.
- Without a RunPod key the buttons say "Not connected yet — add your key in Settings".
- No AI picture carries a caption, watermark or "AI" label.

## Out of scope
- Thumbnails (rule 13: "The app does not generate thumbnails").
- Google Flow clips, or any provider other than RunPod (the adapter allows adding later).
- Training custom models or styles from the owner's pictures.
- Lip-sync, talking characters, AI voices inside clips.

## Assumptions
- A11.1 (Assumed) The 11 house style names and wordings above (own versions; the owner can edit wording and switch styles off).
- A11.2 (Assumed) Picture model: FLUX.1 schnell on RunPod at about $0.005 a picture; clip model: Wan 2.2 at 720p, about $0.06 a second; endpoint names are editable in Settings if RunPod changes them.
- A11.3 (Assumed) AI clips are 4–8 seconds (default 5), with at most 3 paid attempts per video on top of the per-video cap of clips used.
- A11.4 (Assumed) Every AI clip asks for a confirm; pictures confirm only for batches of ₹50 or more.
- A11.5 (Assumed) In the doodle look, AI pictures appear inside a photo-card frame by default.
- A11.6 (Assumed) Style sample tiles are simple name cards until the main session generates real samples once the RunPod key exists.
- A11.7 (Assumed) "no text, no watermark, no logo" is added to every AI prompt to keep frames free of labels (rule 3); nothing is added about people or animals.

## Decided during build
- Phase 10 review fixes done first (coordinator request): "Remove side C" asks first ("Remove side C and its sections and close-ups?"); region chips and their × button are 44 px; the close-up box is measured on the drawn picture (letterboxing counted); scrubber section bars are 44 px tall; looks smoke checks no sideways scroll at 380 px.
- Costs shown before running are rounded up: a picture to 5 paise (about ₹0.50), a clip to a whole rupee (5 s about ₹29). Pictures confirm only for batches of ₹50 or more (A11.4); clips always confirm, inside the panel (not a second dialog over the edit dialog).
- `provider_unreachable` is not added to the app's automatic-retry list (the app and worker lists must stay the same, and a retry would reserve again); the worker asks once more by itself inside the job, which costs nothing.
- `studio.ai_generations` also keeps `seed` and `start_asset_id` (which picture a clip started from).
- Pictures attach to their scene by themselves when painted; a clip waits for "Use". The per-video clip limit counts clips used in this video's scenes ("Make again" on the same scene replaces it, so it does not count twice). Paid attempts = clip requests that were sent (refused-before-sending ones cost nothing and do not count).
- "Paint all missing" reserves only what fits in this month's budget and sends that many (it says how many were left); the worker reports the real cost so any picture not made goes back; scenes whose prompt names a real product or hits a content rule are skipped and named. At most 300 per batch.
- The panel paints what is saved: "Paint with AI" / "Make AI clip" save the scene's draft first, keeping the panel open.
- A scene not painted yet shows a quiet card in the 2-minute sample in every look; the full video is refused until every AI picture is painted and every AI clip scene has a clip in use (the Build tab says which scenes).
- Rule 2 at render time too: an AI picture never fills a real-photo scene's slot, and AI scenes only take an asset of their own kind.
- AI pictures are not width-gated by rule 18 (that rule is for real photos); they are made at 1344×768 and scaled to cover 1920×1080 with room for the move.
- AI pictures and clips are not listed in the video's credits (they were made for it; the upload declares the video as AI instead, rule 3).
- Shared scene schema: `ai_picture` gains `move` (push_in, pull_out, pan_left, pan_right, sway), `frame` (card / full; doodle look only, card by default) and `caption`; `ai_clip` gains `style`, `start_asset_id` and `caption`.
- "Start from this picture" offers the AI pictures and photos of this video that are ready. RunPod's image-to-video endpoint is sent the picture as a base64 data link in `input.image` (Assumed; the endpoint names are editable in Settings).
- AI clip frames are extracted once at 15 fps and full 1920 width (like recordings), then drawn at 30 fps; after the clip ends its last frame holds with a 3% push-in.
- AI-painted look engine: pictures and clips full screen; title and text cards on a dark (20,20,24) backdrop in Inter; captions on a soft gradient at the bottom; small chapter label at the top left; real-product scenes stay real photos. "Preview this scene" is not offered for AI scenes (the painted results show instead) but is for the look's other scenes.
- The planner is told the chosen style's slug (saved on the video as `painted_style_slug`). Before a plan exists the estimate assumes about one picture every 6 seconds; after planning it counts the planned AI pictures.
- `uses_ai` is set when a studio-made voice take for the video finishes (every voice provider in the studio is synthetic; an uploaded recording is not), when AI music is made, when a picture is painted and when a clip is used. It is never set back by the app.
- Settings: "AI clips per video" is now 0–5 (it allowed up to 20); a stored value above 5 falls back to the default 1. The new "AI pictures and clips" card on the Budget tab holds the paid attempts and the three RunPod model names.
- A style's wording must pass the content check and the real-product check; at least one style always stays on. Sample tiles are name cards (A11.6).
- RunPod Test asks the picture endpoint's `/health` (free; nothing is painted).
- Render engine versions moved to doodle-2, cards-2 and maps-2, so cached scenes draw once more after this phase.
- Two Phase 9/10 tests that expected the painted look to be refused now check an unknown look name instead (the painted look is built); the fake Supabase used by Playwright now carries the 11 styles and the RunPod prices.
- Not connected (owner's account needed): no RunPod key is saved, so every AI button shows "Not connected yet — add your key in Settings". All AI work was tested on the mock adapter and recorded RunPod answers only; no paid call was made. The migration is written and tested on the in-memory Postgres, not applied; the worker is not deployed.
