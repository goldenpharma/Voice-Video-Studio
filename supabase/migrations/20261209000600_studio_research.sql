-- Phase 6 — Research section and Fact check.
-- Research sessions and their runs (YouTube search, transcripts, Claude answers), competitor videos picked for
-- structure, the facts-to-check list per video, the three titles (A/B/C), the owner's competitor picking rules per
-- channel, and the Claude price settings. Claude spending is tracked on its own `claude` meter (cost_ledger).
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–5 migrations.

-- ---------------------------------------------------------------------------
-- Research sessions: one per topic researched for a channel.
-- state: {step, picks, angle, angles, titles, preferred, why, parts, target_minutes, ignored_lines, ...}
-- ---------------------------------------------------------------------------
create table if not exists studio.research_sessions (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references studio.channels (id) on delete cascade,
  project_id uuid null references studio.projects (id) on delete set null,
  topic text not null default '' check (char_length(topic) <= 300),
  state jsonb not null default '{}'::jsonb,
  total_cost_usd numeric not null default 0,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists research_sessions_channel_idx on studio.research_sessions (channel_id, updated_at desc);
create index if not exists research_sessions_project_idx on studio.research_sessions (project_id);

-- ---------------------------------------------------------------------------
-- Research runs: every search, transcript fetch, Claude answer, similarity check and fact check.
-- ---------------------------------------------------------------------------
create table if not exists studio.research_runs (
  id uuid primary key default gen_random_uuid(),
  session_id uuid null references studio.research_sessions (id) on delete cascade,
  project_id uuid null references studio.projects (id) on delete cascade,
  kind text not null check (kind in (
    'search', 'transcripts', 'angles', 'titles', 'script_part', 'rewrite_line', 'similarity', 'fact_list', 'fact_check'
  )),
  input jsonb not null default '{}'::jsonb,
  output jsonb null,
  tokens_in int null,
  tokens_out int null,
  searches int null,
  cost_usd numeric null,
  job_id uuid null references studio.jobs (id) on delete set null,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  created_by uuid null,
  created_at timestamptz not null default now()
);
create index if not exists research_runs_session_idx on studio.research_runs (session_id, created_at desc);
create index if not exists research_runs_project_idx on studio.research_runs (project_id, created_at desc);
create index if not exists research_runs_job_idx on studio.research_runs (job_id);

-- ---------------------------------------------------------------------------
-- Competitor videos found by a search; the picked ones are learned from for structure only.
-- ---------------------------------------------------------------------------
create table if not exists studio.competitor_videos (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references studio.channels (id) on delete cascade,
  session_id uuid not null references studio.research_sessions (id) on delete cascade,
  youtube_video_id text not null,
  title text not null default '',
  channel_title text not null default '',
  youtube_channel_id text null,
  views bigint null,
  published_at timestamptz null,
  duration_seconds int null,
  thumbnail_url text null,
  picked boolean not null default false,
  -- Why the owner's picking rules dropped this video (null = allowed).
  drop_reason text null,
  transcript text null,
  transcript_source text null check (transcript_source in ('auto', 'pasted')),
  created_at timestamptz not null default now(),
  unique (session_id, youtube_video_id)
);

-- ---------------------------------------------------------------------------
-- Facts to check for a video (producer workflow step 1).
-- ---------------------------------------------------------------------------
create table if not exists studio.fact_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  idx int not null default 0,
  claim text not null check (char_length(claim) between 1 and 2000),
  script_line text not null default '',
  sentence_index int null,
  status text not null default 'unchecked' check (status in ('unchecked', 'right', 'wrong', 'unclear')),
  finding text not null default '',
  source_urls text[] not null default '{}',
  suggested_line text not null default '',
  applied boolean not null default false,
  -- The line as it was before "Apply to script" (for the "What changed" card).
  old_line text null,
  keep_reason text null,
  rerecord_needed boolean not null default false,
  checked_by_human uuid null,
  human_note text null,
  checked_at timestamptz null,
  created_at timestamptz not null default now()
);
create index if not exists fact_items_project_idx on studio.fact_items (project_id, idx);

-- ---------------------------------------------------------------------------
-- Three titles per video for YouTube's A/B test (used again in Phase 15).
-- ---------------------------------------------------------------------------
create table if not exists studio.project_titles (
  project_id uuid not null references studio.projects (id) on delete cascade,
  slot text not null check (slot in ('A', 'B', 'C')),
  title text not null default '' check (char_length(title) <= 100),
  preferred boolean not null default false,
  why text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, slot)
);

-- ---------------------------------------------------------------------------
-- The owner's competitor picking rules, per channel profile (replace assumption A6.2).
-- ---------------------------------------------------------------------------
alter table studio.channels add column if not exists competitor_rules jsonb not null default
  '{"faceless_only": true, "max_channel_age_months": 15, "english_us_only": true, "face_channels": []}'::jsonb;

-- ---------------------------------------------------------------------------
-- Settings: Claude model and prices (owner can change them in Settings → Budget), YouTube quota counter.
-- ---------------------------------------------------------------------------
insert into studio.settings (key, value) values
  ('claude_model', '"claude-sonnet-4-5"'::jsonb),
  ('claude_price_in_usd_per_mtok', '3'::jsonb),
  ('claude_price_out_usd_per_mtok', '15'::jsonb),
  ('claude_search_usd_per_1000', '10'::jsonb),
  ('youtube_quota_today', '{"day": "", "used": 0}'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.research_sessions enable row level security;
alter table studio.research_runs enable row level security;
alter table studio.competitor_videos enable row level security;
alter table studio.fact_items enable row level security;
alter table studio.project_titles enable row level security;

grant all on studio.research_sessions, studio.research_runs, studio.competitor_videos, studio.fact_items, studio.project_titles to service_role;
revoke all on studio.research_sessions, studio.research_runs, studio.competitor_videos, studio.fact_items, studio.project_titles from anon, authenticated;
