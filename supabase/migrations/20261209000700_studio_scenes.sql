-- Phase 7 — Scene plan with Claude and STOP 1.
-- Scene plans (one row per version; the newest is the current plan), the scenes of each plan as data
-- (timing + kind + spec, shared by every render engine), and the content-check events the owner can review.
-- Projects get a doodle character style. There is NO rule about people, faces or animals (removed by the owner).
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–6 migrations.

-- ---------------------------------------------------------------------------
-- Scene plans: one per planning run (version goes up). Only the owner approves one (STOP 1).
-- counts: {scenes, photos, photos_missing, ai_clips, ai_pictures, sfx, longest, chapters, ...}
-- approved_counts: the counts when the owner approved (later edits are compared with them, 10% rule).
-- ---------------------------------------------------------------------------
create table if not exists studio.scene_plans (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  version int not null default 1 check (version >= 1),
  look text not null check (look in ('doodle', 'cards', 'maps', 'painted')),
  character_style text not null default 'stick' check (character_style in ('stick', 'round_head', 'none')),
  status text not null default 'draft' check (status in ('planning', 'draft', 'awaiting_owner', 'approved', 'changes_asked')),
  summary_lines text[] not null default '{}' check (coalesce(array_length(summary_lines, 1), 0) <= 10),
  counts jsonb not null default '{}'::jsonb,
  notes text not null default '' check (char_length(notes) <= 2000),
  music_on boolean not null default false,
  approved_counts jsonb null,
  approved_look text null,
  approved_by uuid null,
  approved_at timestamptz null,
  changes_comment text null,
  job_id uuid null references studio.jobs (id) on delete set null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, version)
);
create index if not exists scene_plans_project_idx on studio.scene_plans (project_id, version desc);

-- ---------------------------------------------------------------------------
-- Scenes: one row per scene of a plan, in order (idx from 1). Times in seconds of the voiceover.
-- needs: photo | recording | ai | attention
-- ---------------------------------------------------------------------------
create table if not exists studio.scenes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  plan_id uuid not null references studio.scene_plans (id) on delete cascade,
  idx int not null check (idx >= 1),
  chapter_no int not null default 1 check (chapter_no >= 1),
  t0 numeric not null check (t0 >= 0),
  t1 numeric not null,
  sentence_from int not null default 0 check (sentence_from >= 0),
  sentence_to int not null default 0 check (sentence_to >= 0),
  kind text not null check (kind ~ '^[a-z_]{2,30}$'),
  description text not null default '' check (char_length(description) <= 500),
  spec jsonb not null default '{}'::jsonb,
  needs text[] not null default '{}',
  asset_ids uuid[] not null default '{}',
  prompt text null check (prompt is null or char_length(prompt) <= 2000),
  style_slug text null,
  spec_hash text not null default '',
  thumb_path text null,
  updated_by uuid null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (t1 > t0),
  check (needs <@ array['photo', 'recording', 'ai', 'attention']::text[]),
  unique (plan_id, idx)
);
create index if not exists scenes_project_idx on studio.scenes (project_id);

-- ---------------------------------------------------------------------------
-- Content check events: when typed text hit a content rule (for the owner's review).
-- Only the matched terms are stored, never the full prompt text.
-- ---------------------------------------------------------------------------
create table if not exists studio.content_check_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid null references studio.projects (id) on delete cascade,
  where_text text not null default '' check (char_length(where_text) <= 200),
  matched text[] not null default '{}',
  created_by uuid null,
  created_at timestamptz not null default now()
);
create index if not exists content_check_events_idx on studio.content_check_events (created_at desc);

-- ---------------------------------------------------------------------------
-- Projects: the doodle character style (stick figures by default; one available style, not a requirement).
-- ---------------------------------------------------------------------------
alter table studio.projects add column if not exists character_style text not null default 'stick';

do $$ begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where connamespace = 'studio'::regnamespace and conname = 'projects_character_style_check'
  ) then
    alter table studio.projects
      add constraint projects_character_style_check check (character_style in ('stick', 'round_head', 'none'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.scene_plans enable row level security;
alter table studio.scenes enable row level security;
alter table studio.content_check_events enable row level security;

grant all on studio.scene_plans, studio.scenes, studio.content_check_events to service_role;
revoke all on studio.scene_plans, studio.scenes, studio.content_check_events from anon, authenticated;
