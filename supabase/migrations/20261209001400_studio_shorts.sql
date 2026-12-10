-- Phase 14 — Shorts cutter.
-- A Shorts source is a finished long video (a project's full video, or an Edit-by-text export) with the small records
-- needed to pick moments from it: its sentences with times, its pauses (every cut lands on one, rule 17), its caption
-- words and, for built projects, its scene times. Each suggested or hand-added moment is a row in `studio.shorts`;
-- the finished 1080×1920 Shorts and the "Download all" zip are `final` files in `studio-media`, deleted 24 hours
-- after they are made (rule 6). Only these small records stay.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–13 migrations.

-- ---------------------------------------------------------------------------
-- Shorts sources.
-- sentences: [{text, t0, t1, chapter_start?}]   — on the source video's clock
-- pauses:    [[a, b], ...]                       — silent parts (seconds) a cut may land in
-- words:     [{w, s, e}]                         — caption words (caption fixes applied)
-- scenes:    [{t0, t1, x?}]                      — built projects: scene times, x = the action's centre (0..1) if known
-- look:      the source's drawing look (doodle | cards | maps | painted | recording) — sets the Fit background
-- options:   the Look panel's last choices {framing, caption_style_id, size, show_channel_name}
-- ---------------------------------------------------------------------------
create table if not exists studio.short_sources (
  id uuid primary key default gen_random_uuid(),
  project_id uuid null references studio.projects (id) on delete cascade,
  render_id uuid null references studio.renders (id) on delete set null,
  text_edit_export_id uuid null references studio.text_edit_exports (id) on delete set null,
  title text not null default '' check (char_length(title) <= 200),
  video_path text null check (video_path is null or char_length(video_path) <= 400),
  duration_seconds numeric null check (duration_seconds is null or duration_seconds >= 0),
  look text not null default 'recording' check (look in ('doodle', 'cards', 'maps', 'painted', 'recording')),
  channel_name text not null default '' check (char_length(channel_name) <= 100),
  has_burned_captions boolean not null default false,
  sentences jsonb not null default '[]'::jsonb,
  pauses jsonb not null default '[]'::jsonb,
  words jsonb not null default '[]'::jsonb,
  scenes jsonb not null default '[]'::jsonb,
  options jsonb not null default '{}'::jsonb,
  find_status text not null default 'new' check (find_status in ('new', 'finding', 'found', 'failed')),
  find_job_id uuid null,
  pick_job_id uuid null,
  zip_path text null,
  zip_job_id uuid null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint short_sources_one_source check (num_nonnulls(render_id, text_edit_export_id) <= 1)
);
create index if not exists short_sources_recent_idx on studio.short_sources (created_at desc);
create index if not exists short_sources_render_idx on studio.short_sources (render_id);
create index if not exists short_sources_export_idx on studio.short_sources (text_edit_export_id);

-- ---------------------------------------------------------------------------
-- Moments and the Shorts made from them. t0 / t1 are cut points on the source clock (inside pauses).
-- caption_options: {size, position} as on the Captions card (default L, lower third).
-- ---------------------------------------------------------------------------
create table if not exists studio.shorts (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references studio.short_sources (id) on delete cascade,
  rank int not null default 0 check (rank >= 0),
  t0 numeric not null check (t0 >= 0),
  t1 numeric not null,
  score int not null default 0 check (score between 0 and 100),
  reason text not null default '' check (char_length(reason) <= 300),
  first_line text not null default '' check (char_length(first_line) <= 400),
  last_line text not null default '' check (char_length(last_line) <= 400),
  picked_by text not null default 'auto' check (picked_by in ('auto', 'claude', 'manual')),
  title text not null default '' check (char_length(title) <= 100),
  framing text not null default 'fit' check (framing in ('fit', 'fill')),
  focus numeric not null default 0.5 check (focus between 0 and 1),
  follow_action boolean not null default false,
  caption_style_id uuid null references studio.caption_styles (id) on delete set null,
  caption_options jsonb not null default '{}'::jsonb,
  show_channel_name boolean not null default true,
  selected boolean not null default false,
  status text not null default 'suggested' check (status in ('suggested', 'making', 'ready', 'failed')),
  video_path text null check (video_path is null or char_length(video_path) <= 400),
  duration_seconds numeric null,
  lufs numeric null,
  true_peak_db numeric null,
  auto_checks jsonb not null default '[]'::jsonb,
  job_id uuid null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shorts_length check (t1 - t0 >= 15 and t1 - t0 <= 60)
);
create index if not exists shorts_source_idx on studio.shorts (source_id, rank);

-- ---------------------------------------------------------------------------
-- Edit-by-text exports keep their words and pauses on the edited film's clock, so an export can be cut into Shorts
-- on its own pauses (Phase 14 "Send to Shorts").
-- ---------------------------------------------------------------------------
alter table studio.text_edit_exports add column if not exists words jsonb not null default '[]'::jsonb;
alter table studio.text_edit_exports add column if not exists pauses jsonb not null default '[]'::jsonb;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.short_sources enable row level security;
alter table studio.shorts enable row level security;

grant all on studio.short_sources, studio.shorts to service_role;
revoke all on studio.short_sources, studio.shorts from anon, authenticated;
