-- Phase 11 — AI-painted scenes and AI video clips (budget-capped).
-- Eleven house style presets (our own names and wording), one row per AI picture / clip asked for, the project's
-- "uses AI" flag (read by the upload phase: altered/synthetic content = Yes, rule 3 / rule 10) and the painted look's
-- style. Pictures and clips themselves are studio.assets rows (kind ai_picture / ai_clip) whose files live in
-- `studio-media` and are deleted after 24 hours (rule 6); these small records stay.
-- Rule 1 (current): there is NO rule about people, faces or animals — nothing here guards against them.
-- Rule 2: real products are real photos, never AI. Rule 4: every run is reserved against the monthly cap first.
-- Rule 5: AI clips are capped per video (settings ai_clips_per_video, ai_clip_attempts_per_video).
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–10 migrations.

-- ---------------------------------------------------------------------------
-- Style presets: the wording is added in front of the member's prompt. seed_wording is the starting wording
-- ("Reset to starting wording"). sample_path: a sample tile in studio-media, made once later (null = name card).
-- ---------------------------------------------------------------------------
create table if not exists studio.style_presets (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name text not null check (char_length(name) between 1 and 60),
  wording text not null check (char_length(wording) between 3 and 400),
  seed_wording text not null check (char_length(seed_wording) between 3 and 400),
  sample_path text null,
  enabled boolean not null default true,
  sort int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid null,
  created_at timestamptz not null default now()
);

insert into studio.style_presets (slug, name, wording, seed_wording, sort) values
  ('paper-marker', 'Paper Marker', 'clean black marker drawing on off-white paper, even line weight, simple shapes, one red accent, lots of empty space', 'clean black marker drawing on off-white paper, even line weight, simple shapes, one red accent, lots of empty space', 1),
  ('quick-scribble', 'Quick Scribble', 'loose fast pen scribble, sketchy overlapping lines, unfinished edges, white background, playful', 'loose fast pen scribble, sketchy overlapping lines, unfinished edges, white background, playful', 2),
  ('cafe-ballpoint', 'Cafe Ballpoint', 'blue ballpoint pen sketch on a textured paper napkin, light creases, casual hand-drawn diagram feel', 'blue ballpoint pen sketch on a textured paper napkin, light creases, casual hand-drawn diagram feel', 3),
  ('wax-pastel', 'Wax Pastel', 'soft wax crayon texture, warm muted colours, visible paper grain, gentle rounded shapes', 'soft wax crayon texture, warm muted colours, visible paper grain, gentle rounded shapes', 4),
  ('flat-poster', 'Flat Poster', 'flat vector illustration, limited palette, crisp geometric shapes, dry understated composition, no gradients', 'flat vector illustration, limited palette, crisp geometric shapes, dry understated composition, no gradients', 5),
  ('inside-view', 'Inside View', 'technical cutaway illustration showing inner parts in layers, thin outlines, labelled-diagram feel without any text', 'technical cutaway illustration showing inner parts in layers, thin outlines, labelled-diagram feel without any text', 6),
  ('explorers-notebook', 'Explorer''s Notebook', 'naturalist field-notebook page, ink and watercolour wash, aged paper, careful observational drawing', 'naturalist field-notebook page, ink and watercolour wash, aged paper, careful observational drawing', 7),
  ('gouache-stage', 'Gouache Stage', 'painted theatre backdrop in gouache, bold flat brush strokes, deep perspective, dramatic simple lighting', 'painted theatre backdrop in gouache, bold flat brush strokes, deep perspective, dramatic simple lighting', 8),
  ('dusk-cinema', 'Dusk Cinema', 'cinematic digital painting, wide shot, moody dusk light, rich atmosphere, film-still composition', 'cinematic digital painting, wide shot, moody dusk light, rich atmosphere, film-still composition', 9),
  ('bold-panel', 'Bold Panel', 'graphic-novel panel, heavy black inks, strong shadows, halftone dots, dynamic angle', 'graphic-novel panel, heavy black inks, strong shadows, halftone dots, dynamic angle', 10),
  ('toy-block', 'Toy Block', 'chunky rounded cartoon, thick outlines, bright saturated colours, simple toy-like forms', 'chunky rounded cartoon, thick outlines, bright saturated colours, simple toy-like forms', 11)
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- AI generations: one row per picture or clip asked for (a "Paint all missing" batch is one job, many rows).
-- prompt_sent = style wording + ", " + member prompt + ", 16:9, no text, no captions, no watermark, no logo".
-- Nothing is ever added about people, faces or animals.
-- status: queued | running | done | failed | refused (the service refused the prompt).
-- ---------------------------------------------------------------------------
create table if not exists studio.ai_generations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  scene_id uuid null,
  kind text not null check (kind in ('picture', 'clip', 'music')),
  provider text not null default 'runpod' check (char_length(provider) <= 40),
  model text not null default '' check (char_length(model) <= 120),
  style_slug text null check (style_slug is null or char_length(style_slug) <= 40),
  prompt_member text not null default '' check (char_length(prompt_member) <= 2000),
  prompt_sent text not null default '' check (char_length(prompt_sent) <= 3000),
  seconds numeric null check (seconds is null or (seconds > 0 and seconds <= 30)),
  seed int null,
  start_asset_id uuid null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'refused')),
  asset_id uuid null references studio.assets (id) on delete set null,
  cost_usd numeric not null default 0 check (cost_usd >= 0),
  cost_inr numeric not null default 0 check (cost_inr >= 0),
  ledger_id uuid null,
  job_id uuid null references studio.jobs (id) on delete set null,
  created_by uuid null,
  created_at timestamptz not null default now()
);
create index if not exists ai_generations_project_idx on studio.ai_generations (project_id, kind, created_at desc);
create index if not exists ai_generations_scene_idx on studio.ai_generations (scene_id, created_at desc);
create index if not exists ai_generations_job_idx on studio.ai_generations (job_id);

-- ---------------------------------------------------------------------------
-- Projects: uses_ai (any AI picture, AI clip, AI voice or AI music) and the painted look's style for the whole video.
-- ---------------------------------------------------------------------------
alter table studio.projects add column if not exists uses_ai boolean not null default false;
alter table studio.projects add column if not exists painted_style_slug text null;

-- ---------------------------------------------------------------------------
-- Settings and prices (owner-editable; endpoint names can change if RunPod renames them, Assumed A11.2).
-- ---------------------------------------------------------------------------
insert into studio.settings (key, value) values
  ('ai_clip_attempts_per_video', '3'::jsonb),
  ('runpod_image_endpoint', '"black-forest-labs-flux-1-schnell"'::jsonb),
  ('runpod_t2v_endpoint', '"wan-2-2-t2v-720"'::jsonb),
  ('runpod_i2v_endpoint', '"wan-2-2-i2v-720"'::jsonb)
on conflict (key) do nothing;

insert into studio.price_table (key, label, unit_label, price_usd, meter) values
  ('runpod.image', 'RunPod AI picture', 'picture', 0.005, 'paid'),
  ('runpod.video_second', 'RunPod AI clip', 'second', 0.06, 'paid')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.style_presets enable row level security;
alter table studio.ai_generations enable row level security;

grant all on studio.style_presets, studio.ai_generations to service_role;
revoke all on studio.style_presets, studio.ai_generations from anon, authenticated;
