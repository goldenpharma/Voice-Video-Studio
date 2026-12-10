-- Phase 10 — Two more looks: comparison cards (Prompt To Frame) and dark cinematic maps (The Vanishing Road).
-- Comparison videos have named "sides" (A, B and optionally C — e.g. "CLAUDE APP", "CLAUDE CODE"), each with one
-- screen recording, the sections the team marks on it (scenes may only loop inside one section) and named close-ups.
-- Scenes keep using studio.scenes.spec (no new scene columns). Recording files live in `studio-media` and are deleted
-- after 24 hours (rule 6); these rows are small records.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–9 migrations.

-- ---------------------------------------------------------------------------
-- Sides: one row per project and slot. colour is one of the cards palette names.
-- asset_id: the side's screen recording (a studio.assets row of kind 'recording'); the server only attaches a
-- recording whose private-data tick is set (assets.private_data_checked_at).
-- ---------------------------------------------------------------------------
create table if not exists studio.project_sides (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  slot text not null check (slot in ('A', 'B', 'C')),
  name text not null default '' check (char_length(name) <= 40),
  colour text not null default 'blue' check (colour in ('blue', 'orange', 'green', 'red', 'grey')),
  asset_id uuid null references studio.assets (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, slot)
);
create index if not exists project_sides_asset_idx on studio.project_sides (asset_id);

-- ---------------------------------------------------------------------------
-- Sections of a side's recording, marked by hand on a scrubber (A10.7): name + start + end in seconds.
-- ---------------------------------------------------------------------------
create table if not exists studio.recording_sections (
  id uuid primary key default gen_random_uuid(),
  side_id uuid not null references studio.project_sides (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  t0 numeric not null check (t0 >= 0),
  t1 numeric not null,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  check (t1 > t0 + 0.2)
);
create index if not exists recording_sections_side_idx on studio.recording_sections (side_id, sort);

-- ---------------------------------------------------------------------------
-- Named close-ups ("anchor close-up") for clip scenes: box = {x0, y0, x1, y1} in source pixels.
-- ---------------------------------------------------------------------------
create table if not exists studio.recording_crops (
  id uuid primary key default gen_random_uuid(),
  side_id uuid not null references studio.project_sides (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  box jsonb not null check (jsonb_typeof(box) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists recording_crops_side_idx on studio.recording_crops (side_id);

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.project_sides enable row level security;
alter table studio.recording_sections enable row level security;
alter table studio.recording_crops enable row level security;

grant all on studio.project_sides, studio.recording_sections, studio.recording_crops to service_role;
revoke all on studio.project_sides, studio.recording_sections, studio.recording_crops from anon, authenticated;
