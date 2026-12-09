-- Phase 8 — Photos & media library with the quality gate and credits.
-- Assets (real photos, screen recordings; later AI pictures, AI clips and music), which scene slot uses which
-- asset, and a credits view. Files themselves live in `studio-media` and are deleted after 24 hours (rule 6);
-- these small records (title, licence, credit line, quality numbers) are kept, so credits survive the files.
-- Rule 2: real photos for physical objects. Rule 18: the quality gate (width ~2,400 px, sharpness ~90).
-- There is NO rule about people, faces or animals; only named-person portraits are not sourced by the app search.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–7 migrations.

-- ---------------------------------------------------------------------------
-- Assets: one row per photo / recording / AI item collected. project_id is null for library uploads.
-- gate: pass (full screen ok) | small_only (photo card, cut-out or portrait pan only) | reject | not_checked.
-- fetch_state: fetching (worker job running) | ready | failed.
-- ---------------------------------------------------------------------------
create table if not exists studio.assets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid null references studio.projects (id) on delete set null,
  kind text not null check (kind in ('photo', 'recording', 'ai_picture', 'ai_clip', 'music')),
  source text not null check (source in ('wikimedia', 'openverse', 'upload', 'link', 'ai')),
  title text not null default '' check (char_length(title) <= 300),
  source_url text null check (source_url is null or char_length(source_url) <= 2000),
  page_url text null check (page_url is null or char_length(page_url) <= 2000),
  author text not null default '' check (char_length(author) <= 300),
  licence text not null default '' check (char_length(licence) <= 80),
  licence_url text null check (licence_url is null or char_length(licence_url) <= 500),
  credit_line text not null default '' check (char_length(credit_line) <= 500),
  width int null check (width is null or width > 0),
  height int null check (height is null or height > 0),
  duration_seconds numeric null,
  fps numeric null,
  sharpness numeric null,
  gate text not null default 'not_checked' check (gate in ('pass', 'small_only', 'reject', 'not_checked')),
  gate_message text not null default '' check (char_length(gate_message) <= 400),
  path text null,
  preview_path text null,
  cutout_path text null,
  card_path text null,
  crop jsonb null,
  treatment text null check (treatment is null or treatment in ('full', 'photo_card', 'cutout', 'portrait_pan')),
  cutout_tolerance int not null default 18 check (cutout_tolerance between 2 and 60),
  real_person_owner_supplied boolean not null default false,
  private_data_checked_by uuid null,
  private_data_checked_at timestamptz null,
  auto_picked boolean not null default false,
  for_scene_id uuid null,
  for_slot text null,
  fetch_state text not null default 'fetching' check (fetch_state in ('fetching', 'ready', 'failed')),
  fetch_error text null check (fetch_error is null or char_length(fetch_error) <= 300),
  job_id uuid null references studio.jobs (id) on delete set null,
  proxy_key text null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists assets_project_idx on studio.assets (project_id, created_at desc);
create index if not exists assets_scene_idx on studio.assets (for_scene_id, created_at desc);
create index if not exists assets_created_idx on studio.assets (created_at desc);

-- ---------------------------------------------------------------------------
-- Scene slots: which asset fills which slot of a scene ('main', or 'a'/'b' for pairs and splits).
-- scene_id has no foreign key on purpose: the Scenes tab rewrites a plan's scene rows on structural edits
-- (delete + insert, keeping scene ids), which a cascade would wipe. Rows go with their project.
-- state: attached | auto_picked ("Picked — please check") | owner_needed (no asset yet).
-- scenes.asset_ids stays as a cached copy for the render engines.
-- ---------------------------------------------------------------------------
create table if not exists studio.scene_assets (
  scene_id uuid not null,
  slot text not null default 'main' check (slot in ('main', 'a', 'b')),
  project_id uuid not null references studio.projects (id) on delete cascade,
  asset_id uuid null references studio.assets (id) on delete cascade,
  state text not null default 'attached' check (state in ('attached', 'auto_picked', 'owner_needed')),
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scene_id, slot),
  check ((state = 'owner_needed') = (asset_id is null))
);
create index if not exists scene_assets_project_idx on studio.scene_assets (project_id);
create index if not exists scene_assets_asset_idx on studio.scene_assets (asset_id);

-- ---------------------------------------------------------------------------
-- Credits: attached assets of each project's current scene plan, in order of first use.
-- Kept after the files are deleted (rule 6 keeps small records).
-- ---------------------------------------------------------------------------
create or replace view studio.project_credits
with (security_invoker = true)
as
select
  sa.project_id,
  min(s.idx) as first_scene_idx,
  a.id as asset_id,
  a.title,
  a.credit_line,
  a.licence,
  a.page_url
from studio.scene_assets sa
join studio.assets a on a.id = sa.asset_id
join studio.scenes s on s.id = sa.scene_id
where s.plan_id = (
  select p.id from studio.scene_plans p where p.project_id = sa.project_id order by p.version desc limit 1
)
group by sa.project_id, a.id, a.title, a.credit_line, a.licence, a.page_url;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.assets enable row level security;
alter table studio.scene_assets enable row level security;

grant all on studio.assets, studio.scene_assets to service_role;
grant select on studio.project_credits to service_role;
revoke all on studio.assets, studio.scene_assets, studio.project_credits from anon, authenticated;
