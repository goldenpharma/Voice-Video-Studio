# Phase 8 — Photos & media library with quality gate and credits

Status: Approved — 09/12/2026

## Simple explanation
**What it is:** A place to collect the real photos and screen recordings a video needs, with the credit for each one saved automatically.
**What you'll see:** For every scene that needs a photo, a search box that looks in Wikimedia Commons (a free photo site), plus **Upload** and **Paste a link**. Each photo shows its width and a sharpness number with a green "Good" or a red "Too blurry — sharpness 62, needs 90". A Credits list grows as you pick photos.
**Who uses it:** Editors mostly; you when you want to supply a special photo.
**Why it helps:** No more hunting for photos by hand, no blurry photos slipping into a render, and the credits are ready for the YouTube description.
**Needs from you:** Nothing. (Photos of real, identifiable people must be uploaded by you.)

## Goal
Members can fill every "Needs photo" / "Needs recording" scene with a checked asset from search, upload or link; each asset has licence and credit; cut-out and photo-card versions are made; the project has a live credits list.

## Who uses it
Owner and editors, desktop.

## Business rules involved
- Rule 2: "Real photos for physical objects (phones, screens, devices, towers, buildings) — never AI-generated fakes of real products."
- Rule 18: "Photo quality gate: reject photos narrower than ~2,400 px for full-frame push-ins (or use them smaller) and photos with sharpness (Laplacian variance) below ~90; say the number when rejecting."
- Rule 6 (24-hour deletion of media; small records such as credits are kept).
- Rule 7 (only the `studio` schema and `studio-media` bucket).
- Build decisions: "Photos: app searches free photo sites (Wikimedia Commons etc., licence + credit saved); owner uploads; owner pastes a link (app asks for credit line). Quality gate applies. Credits list kept as photos are collected."
- Build decisions: "Real photos of real, identifiable people: still only when the owner uploads them himself (copyright/likeness risk with press photos) — the photo search does not go looking for named real people."
- Build decisions: "Scrub frames for private data." and "Photo() tilted white card with shadow; cutout() flood-fill background removal with feathered alpha."
- Rule 1 (current): no blocker or warning for people/faces/animals in visuals.

## Screens

### 1. Project → Photos tab
- **Top line:** "38 scenes need a photo · 7 done · 31 to go" with a progress bar; buttons **Find photos for all** (runs a search for each scene's search words and pre-picks the best passing result; free) and **Credits** (opens the credits drawer).
- **Left list (desktop 360 px):** scenes that need media, in order: number, time, the spoken line, search words, state (To find / Picked / Rejected by quality / Owner photo needed).
- **Main area for the selected scene:**
  - Search row: search box (pre-filled from the scene), source tabs **Wikimedia Commons** / **Openverse** (Assumed second source; same result card), **Search**.
  - Results grid (thumbnails 220 px): each card shows the picture, title, size ("3,872 × 2,592"), licence chip ("CC BY-SA 4.0", "Public domain"), author. Buttons **Use** and **Open source page**. Results narrower than 1,200 px are greyed with "Too small". Only licences that allow reuse in monetised videos are shown (public domain, CC0, CC BY, CC BY-SA); others are hidden with a count line "12 results hidden (licence does not allow this use)".
  - Other ways: **Upload a file** (JPG/PNG/WebP up to 50 MB; MP4/MOV/WebM recordings up to 2 GB) and **Paste a link** (box for the image address + required "Credit line" box + "Licence" dropdown + "Source page" box).
  - **Owner-only tick on upload:** "This photo shows a real, identifiable person (I am supplying it myself)". Editors see the line "Photos of real people are added by the owner" and cannot tick it. When ticked the app shows: "News and press photos can get a copyright claim."
- **After Use/Upload — the asset card:** large preview; quality lines: "Width 3,872 px — good for full screen" or "Width 1,600 px — too narrow for full screen (needs about 2,400). It will be used smaller, as a photo card." ; "Sharpness 214 — good" / "Sharpness 62 — too blurry (needs 90). Pick another photo." (rejected photos cannot be attached; number always shown); treatment picker with live previews: **Full screen push-in** (only if width passes), **Photo card** (tilted white card with soft shadow), **Cut-out** (background removed; shows a checkerboard preview and a "Clean edges more/less" slider), **Portrait pan** (offered when the photo is taller than wide: slides a 16:9 window down the photo); **Crop** tool (drag a box; use it to trim watermark margins); tick "I checked this photo for private details (phone numbers, prices, addresses)" — required for uploads and screenshots; credit line (pre-filled, editable); **Attach to scene** / **Remove**.
- **Phone:** scene list becomes a dropdown at the top; results two per row.
- **States:** no results → "Nothing found for 'Nextel store 2004'. Try fewer words, or upload a photo."; search service down → "Wikimedia did not answer. Try again, or upload a photo."; download failed twice → "Could not download this photo." / "Try this instead: open the source page, save the original file and upload it."; expired file → "This photo was deleted after 24 hours. Press 'Fetch again' to get it back." (**Fetch again** re-downloads from the saved source link; uploads must be uploaded again).
- **Who:** all members; the real-person tick owner only.

### 2. Photos & media — `/assets` (sidebar)
- A grid of everything collected in the last days across projects (photo, recording, AI picture, AI clip, music), with filters by project, kind and "file still here / deleted". Each card: preview (or grey "File deleted — record kept"), title, credit, quality numbers, where it is used. **Upload** button for media not tied to a scene yet. **Use in a project** attaches to a chosen scene.
- Empty: "No photos yet. Open a video's Photos tab to start."

### 3. Credits drawer (project)
- A list, in order of first use: "Motorola i1000plus phone — photo by Jane Doe, CC BY-SA 4.0, commons.wikimedia.org/…". Buttons **Copy as one line** (for the description's image credits line) and **Copy full list**. Assets with a missing credit are flagged red "Add a credit line".

## How it works
- **Search (Vercel, light fetch):** Wikimedia Commons API `action=query&generator=search&gsrnamespace=6&gsrsearch=<words> filetype:bitmap&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=440`, 30 results; licence, author (`Artist`, HTML stripped), credit and description from `extmetadata`. Openverse API `/v1/images/?q=…&license_type=commercial` as the second tab. A generic User-Agent string ("studio-media-fetcher/1.0") with no personal details.
- **Not hunting for real people:** scene search words come from the planner, which is told to describe objects and places only. In results, files whose Commons categories or description mark them as a portrait of a named person (categories containing "births", "deaths", "Portraits of", "People by name", or a `depicts` human entry) are hidden with the count line "Photos of named people are not sourced by the app — the owner can upload them." No face detection is run and nothing else about people or animals is filtered.
- **Fetch + check (worker job `asset.ingest`, cpu):** download the original (cap 60 MB), strip metadata, compute width/height and sharpness exactly as in the owner's skill (grey, resize to 900 px wide, 3×3 Laplacian kernel, variance), store original (retention `working`), make a 440-px preview. Gate: sharpness < 90 → `reject`; width < 2,400 → `small_only` (photo card / cut-out / portrait pan allowed, max drawn width = source width ÷ 1.15); else `pass`. Messages always include the numbers.
- **Treatments (worker job `asset.treat`, cpu):** `photo_card` (white border 3% of width, rotation set later by the engine, soft shadow), `cutout` (flood-fill light background from the border with tolerance from the slider, feather alpha 2–4 px, drop shadow), crop. Results cached as PNG.
- **Recordings:** `asset.ingest` for video probes duration, size and frame rate, makes a poster frame and a 15 fps proxy frame set on the worker cache for the cards engine (Phase 10).
- **Link paste:** server checks it is an http(s) image link, then the worker downloads it; credit line and licence are required fields.
- **Attach:** sets `scenes.asset_ids` and clears the scene's `photo`/`recording` need; credits are a query over attached assets (kept after files are deleted).
- **Find photos for all:** one `asset.auto_pick` job (cpu): for each needing scene, search, take the first result that passes licence, size ≥ 2,400 px and sharpness ≥ 90 (checks up to 5 candidates), attach it as "Picked — please check". Scenes with none get "To find".

## Data
Migration: `supabase/migrations/20261209000800_studio_assets.sql` (not applied by builders).
- `studio.assets`: `id`, `project_id uuid null`, `kind text check in ('photo','recording','ai_picture','ai_clip','music')`, `source text check in ('wikimedia','openverse','upload','link','ai')`, `title text`, `source_url text`, `page_url text`, `author text`, `licence text`, `licence_url text`, `credit_line text`, `width int`, `height int`, `duration_seconds numeric null`, `sharpness numeric null`, `gate text check in ('pass','small_only','reject','not_checked')`, `gate_message text`, `path text null`, `preview_path text null`, `cutout_path text null`, `card_path text null`, `crop jsonb null`, `treatment text null`, `cutout_tolerance int default 18`, `real_person_owner_supplied boolean default false`, `private_data_checked_by uuid null`, `auto_picked boolean default false`, `created_by`, `created_at`.
- `studio.scene_assets`: `scene_id`, `asset_id`, `slot text default 'main'`, primary key (`scene_id`,`slot`) (replaces direct use of `scenes.asset_ids`, which stays as a cached copy).
- View `studio.project_credits` (project_id, first_scene_idx, title, credit_line, licence, page_url).

## Tasks (build order)
1. Migration.
2. Web: Wikimedia and Openverse search helpers with licence filter and named-person category filter. — Check: recorded-response tests; NC/ND licences never returned.
3. Worker: `asset.ingest` (image + video), sharpness function with a test against two fixture images (sharp > 200, blurred < 90), metadata strip.
4. Worker: `asset.treat` (card, cut-out, crop, portrait window) with image snapshot tests.
5. Web: Photos tab (list, search, results, asset card, treatments, attach). Gate enforcement on the server too (a rejected asset cannot be attached; `small_only` cannot be set to full-screen).
6. Web: upload and paste-link paths, owner-only real-person tick (server-checked), private-data tick.
7. Worker + web: `asset.auto_pick` and "Find photos for all".
8. Credits drawer + view; `/assets` library; "Fetch again" for expired sourced files.
9. Playwright smoke at 380 px and 1280 px.

## Acceptance checklist
- I open a video's Photos tab and see which scenes still need a photo.
- I search, and every result shows its size and licence.
- A blurry photo is refused and the app tells me its sharpness number.
- A photo under about 2,400 px wide is only offered as a smaller card, not full screen.
- I can turn a phone photo into a cut-out and see the background removed.
- I can paste a link, and the app asks me for the credit line.
- The Credits list fills in by itself and I can copy it.
- An editor cannot upload a photo marked as a real, identifiable person; I can.

## Out of scope
- Google Images or any paid stock site.
- AI pictures and clips (Phase 11) and music (Phase 9) — they only appear in the library list.
- Automatic blurring of private details (a tick-box reminder only).
- Face detection or any people/animal filtering beyond not sourcing named-person portraits.

## Assumptions
- A8.1 (Assumed) Openverse is the second free source beside Wikimedia Commons.
- A8.2 (Assumed) Allowed licences: public domain, CC0, CC BY, CC BY-SA. Non-commercial, no-derivatives and "fair use" files are hidden.
- A8.3 (Assumed) "Not looking for named real people" is done by hiding Commons files categorised as portraits/named people; nothing else about people is filtered.
- A8.4 (Assumed) Only the owner can tick "real, identifiable person" on an upload.
- A8.5 (Assumed) Photos under 1,200 px wide are not offered at all; 1,200–2,399 px are "use smaller".
- A8.6 (Assumed) Sourced photos deleted at 24 hours can be fetched again from the saved link; the credit record is kept forever.
- A8.7 (Assumed) Upload limits: images 50 MB, recordings 2 GB.
- A8.8 (Assumed) "Find photos for all" auto-picks the first passing result and marks it "please check".

## Decided during build
- Sharpness uses the owner's skill recipe unchanged (grey, 900 px wide, Pillow 3×3 Laplacian, variance). Pillow leaves the 1-px border unfiltered, which adds roughly (border brightness)² × 0.56% to the number, so a blurred photo with a light edge can still read near 295. Kept as is to match the skill; the blurred test fixture uses a dark background. Worth a look by the owner if a soft, light-edged photo ever passes. **Changed after review (Phase 8 fix, built during Phase 9):** sharpness is now measured on an inner crop (5% trimmed from each edge, filter rim dropped), so a sharp border can no longer lift a blurred photo over the gate.
- Neither Wikimedia Commons nor Openverse needs a key, so photo search itself is never "Not connected". Every step that needs the worker (fetching, checking, cut-outs, uploads, Find photos for all) shows "Not connected yet" until the worker is set up.
- Named-person portraits are hidden by Commons categories and description only; the `depicts` (structured data) check is not done because it needs an extra API call per result.
- `studio.scene_assets` has no foreign key to `studio.scenes`: a Phase 7 plan rewrite replaces scene rows and would cascade-delete attached photos. Rows for scenes that no longer exist are ignored.
- `scene_assets` carries a `state` (attached / auto_picked / owner_needed) so "Owner photo needed" can exist with no photo; a check keeps `owner_needed` and an empty photo together.
- Extra `assets` columns: `fps`, `private_data_checked_at`, `for_scene_id`, `for_slot`, `fetch_state`, `fetch_error`, `job_id`, `proxy_key`, `updated_at` — for "Photos tried for this scene", the fetching card and recordings.
- Test photos are generated in the tests (detailed, blurred, phone-on-paper); only the cut-out and photo-card results are stored as snapshot PNGs.
- Treatment previews (full-screen push-in, photo card tilt, portrait pan) are live CSS previews in the browser; the cut-out and photo card files are made by the worker.
- "Paste a link" licence list: Public domain, CC0, CC BY, CC BY-SA, I have permission.
- An upload's raw file is deleted as soon as the clean copy (no metadata) is saved.
- Tasks 5 and 6 share one server module (`web/src/lib/assets.ts`) and one actions file.
- "Find photos for all" never replaces a photo attached while it ran, searches only empty photo slots (not recordings, not "Owner photo needed"), and caps one run at 200 slots.
- The media library lives at `/assets` (as the plan names it); the old menu address `/media` redirects there. "Use in a project" can attach a photo from another video's library to this one.
- No new paid action in this phase, so nothing touches the budget meter; buttons show the "Free" tag.

### Blocked / not done live
- Migration `20261209000800_studio_assets.sql` written, not applied (main session applies it).
- Worker not deployed: fetching, checking, treatments and Find photos for all were tested with recorded photo-site answers and generated images only; no live call to Wikimedia or Openverse was made.
