-- Phase 9 — Video builder core: doodle engine, 2-minute sample (STOP 2), full video, sound, music, quality check.
-- Renders (sample / full) with their measured numbers, the quality-check ticks, and background music tracks.
-- Projects get the sound settings. Price row for AI-made music (ElevenLabs Music, paid meter, rule 4).
-- Video files themselves live in `studio-media` and are deleted after 24 hours (rule 6); these rows are small records.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–8 migrations.

-- ---------------------------------------------------------------------------
-- Renders: one row per build of the 2-minute sample or the full video.
-- status: building | ready | failed | approved (sample, by the owner — STOP 2) | changes_asked | superseded.
-- auto_checks: [{key, ok, line, numbers...}] from the worker and the app.
-- Extra (decided during build): parts (films over 20 minutes are built in two halves, then joined),
-- frames (the contact-sheet frames: time, scene, chapter label, file path), more_frames ("More frames": one late frame per scene), sound (the sound settings used),
-- scenes_drawn / scenes_reused ("Build again" redraws only changed scenes), failed_scene (the scene a failed build stopped at).
-- ---------------------------------------------------------------------------
create table if not exists studio.renders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  kind text not null check (kind in ('sample', 'full')),
  look text not null default 'doodle',
  plan_id uuid null references studio.scene_plans (id) on delete set null,
  status text not null default 'building' check (status in ('building', 'ready', 'failed', 'approved', 'changes_asked', 'superseded')),
  t_end numeric null,
  video_path text null,
  sheet_path text null,
  duration_video numeric null,
  duration_audio numeric null,
  lufs numeric null,
  true_peak_db numeric null,
  bytes bigint null,
  auto_checks jsonb not null default '[]'::jsonb,
  frames jsonb not null default '[]'::jsonb,
  more_frames jsonb not null default '[]'::jsonb,
  parts jsonb not null default '[]'::jsonb,
  sound jsonb not null default '{}'::jsonb,
  scenes_drawn int null,
  scenes_reused int null,
  failed_scene int null,
  job_id uuid null references studio.jobs (id) on delete set null,
  approved_by uuid null,
  approved_at timestamptz null,
  change_comment text null check (change_comment is null or char_length(change_comment) <= 1000),
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists renders_project_idx on studio.renders (project_id, kind, created_at desc);

-- ---------------------------------------------------------------------------
-- Quality-check ticks (step 7): manual ticks by anyone; overrides of a red automatic check by the owner only
-- (override_reason is set). One row per render and key.
-- ---------------------------------------------------------------------------
create table if not exists studio.qc_ticks (
  render_id uuid not null references studio.renders (id) on delete cascade,
  key text not null check (key ~ '^[a-z_]{2,40}$'),
  ticked_by uuid null,
  ticked_at timestamptz not null default now(),
  override_reason text null check (override_reason is null or char_length(override_reason) between 3 and 500),
  primary key (render_id, key)
);

-- ---------------------------------------------------------------------------
-- Music tracks: one per project at most in use (projects.music_track_id). Uploads need the rights tick;
-- AI-made tracks (ElevenLabs Music) carry their prompt and ₹ cost. Kept as a record after the file is deleted.
-- ---------------------------------------------------------------------------
create table if not exists studio.music_tracks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  asset_id uuid null references studio.assets (id) on delete set null,
  source text not null check (source in ('upload', 'ai')),
  provider text null,
  title text not null default '' check (char_length(title) <= 200),
  artist text not null default '' check (char_length(artist) <= 200),
  licence_note text not null default '' check (char_length(licence_note) <= 300),
  credit_line text not null default '' check (char_length(credit_line) <= 500),
  rights_confirmed_by uuid null,
  rights_confirmed_at timestamptz null,
  prompt text null check (prompt is null or char_length(prompt) <= 1000),
  duration_seconds numeric null,
  lufs numeric null,
  cost_inr numeric not null default 0,
  state text not null default 'checking' check (state in ('checking', 'ready', 'failed')),
  job_id uuid null references studio.jobs (id) on delete set null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  check (source <> 'upload' or rights_confirmed_by is not null)
);
create index if not exists music_tracks_project_idx on studio.music_tracks (project_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Projects: sound settings. Music is OFF by default (music_enabled from Phase 2).
-- ---------------------------------------------------------------------------
alter table studio.projects add column if not exists sfx_enabled boolean not null default true;
alter table studio.projects add column if not exists sfx_level_db int not null default -20;
alter table studio.projects add column if not exists music_track_id uuid null;
alter table studio.projects add column if not exists music_under_voice_db int not null default -20;
alter table studio.projects add column if not exists music_fade_in numeric not null default 2;
alter table studio.projects add column if not exists music_fade_out numeric not null default 3;
alter table studio.projects add column if not exists music_loop boolean not null default true;

do $$ begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where connamespace = 'studio'::regnamespace and conname = 'projects_music_under_voice_check'
  ) then
    alter table studio.projects
      add constraint projects_music_under_voice_check check (music_under_voice_db between -22 and -18);
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where connamespace = 'studio'::regnamespace and conname = 'projects_sfx_level_check'
  ) then
    alter table studio.projects
      add constraint projects_sfx_level_check check (sfx_level_db in (-24, -20, -16));
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where connamespace = 'studio'::regnamespace and conname = 'projects_music_track_fk'
  ) then
    alter table studio.projects
      add constraint projects_music_track_fk foreign key (music_track_id) references studio.music_tracks (id) on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Price: ElevenLabs Music, $0.50 per minute of music (Assumed A9.3), on the paid meter (the ₹1,000 cap).
-- ---------------------------------------------------------------------------
insert into studio.price_table (key, label, unit_label, price_usd, meter) values
  ('elevenlabs.music', 'ElevenLabs Music', 'minute', 0.50, 'paid')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.renders enable row level security;
alter table studio.qc_ticks enable row level security;
alter table studio.music_tracks enable row level security;

grant all on studio.renders, studio.qc_ticks, studio.music_tracks to service_role;
revoke all on studio.renders, studio.qc_ticks, studio.music_tracks from anon, authenticated;
