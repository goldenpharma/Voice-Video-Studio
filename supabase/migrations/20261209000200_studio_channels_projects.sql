-- Phase 2 — Channel profiles and the 13-step project pipeline.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1 migration.

-- ---------------------------------------------------------------------------
-- Channels (editable channel profiles; rule 10 upload defaults seeded exactly)
-- ---------------------------------------------------------------------------
create table if not exists studio.channels (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  handle text not null default '',
  youtube_channel_id text null,
  language text not null check (language in ('en-US', 'ta')),
  made_for_kids boolean not null default false,
  altered_content text not null check (altered_content in ('yes', 'if_ai_narration')),
  default_look text not null check (default_look in ('doodle', 'cards', 'maps', 'painted')),
  script_rules text not null default '',
  title_pattern text not null default '',
  title_max_chars int not null default 90 check (title_max_chars between 10 and 100),
  title_must_include text[] not null default '{}',
  chapter_rules text not null default '',
  min_length_seconds int not null default 60 check (min_length_seconds >= 0),
  target_min_seconds int not null default 60 check (target_min_seconds >= 0),
  target_max_seconds int not null default 900 check (target_max_seconds >= 0),
  min_words int null,
  words_per_minute int not null default 179 check (words_per_minute between 60 and 400),
  brand_terms text[] not null default '{}',
  default_voice_id uuid null,
  default_voice_note text not null default '',
  voice_usually_uploaded boolean not null default false,
  category_id int not null default 28,
  schedule_time_ist time not null default '00:00',
  default_tags text[] not null default '{}',
  description_footer text not null default '',
  competitors jsonb not null default '[]'::jsonb,
  notes text not null default '',
  seed jsonb null,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid null
);

insert into studio.channels (
  slug, name, handle, youtube_channel_id, language, made_for_kids, altered_content, default_look,
  script_rules, title_pattern, chapter_rules, min_length_seconds, target_min_seconds, target_max_seconds,
  min_words, brand_terms, default_voice_note, voice_usually_uploaded, category_id, competitors, sort
) values
(
  'handset-graveyard', 'Handset Graveyard', '@handsetgraveyard', 'UCSKdlkmKyOKEVj0amwNn83w', 'en-US', false, 'yes', 'doodle',
  'Chapters, each opening with a one-line paradox. No separate intro. Voiceover text only — no stage directions or headings inside spoken blocks. Delivered in two parts. End with a list of every fact that needs checking.',
  'Every [DEAD / FAILED / WORST] [group] Explained in N Minutes (negative word in capitals)',
  'First chapter at 0:00. At least three chapters, each at least 10 seconds. Chapter names match the on-screen chapter labels.',
  480, 480, 720, null, array['iDEN', 'Cingular', 'Amp''d'],
  'Caspian (made in Decible, uploaded)', true, 28,
  '[{"name": "Sticky Tech", "handle": "", "note": ""}]'::jsonb, 1
),
(
  'prompt-to-frame', 'Prompt To Frame', '@prompttoframes', null, 'en-US', false, 'yes', 'cards',
  E'Ten parts, in this order:\n1. Hook (about 25 seconds).\n2. The rules of the test.\n3. What each tool is.\n4. Why the subject is a trap.\n5. Run A.\n6. Bridge.\n7. Run B.\n8. Side by side.\n9. Limits of the test.\n10. The surprise, the pinned-comment prompt and a comment question.\nOnly say what the session showed. Numbers spelled out for the voice.',
  '[Setup A] vs [Setup B]: [plain question]?',
  'First chapter at 0:00. At least three chapters, each at least 10 seconds.',
  480, 480, 1800, 2200, '{}',
  'Aarini (made in Decible, uploaded)', true, 28,
  '[{"name": "mr miro", "handle": "@miromotions", "note": ""}]'::jsonb, 2
),
(
  'the-vanishing-road', 'The Vanishing Road', '@thevanishingroad', null, 'en-US', false, 'yes', 'maps',
  'History and empires. Chapters with clear headings. Only say what the source says; name the source when citing.',
  '',
  'First chapter at 0:00. At least three chapters, each at least 10 seconds.',
  480, 480, 900, null, '{}',
  '', false, 27,
  '[]'::jsonb, 3
),
(
  'golden-pharma', 'Golden Pharma', '', null, 'ta', false, 'if_ai_narration', 'cards',
  '', '',
  'First chapter at 0:00. At least three chapters, each at least 10 seconds.',
  60, 60, 600, null, '{}',
  'Tamil voice from Sarvam', false, 22,
  '[]'::jsonb, 4
),
(
  'computer-world', 'Computer World', '', null, 'ta', false, 'if_ai_narration', 'cards',
  '', '',
  'First chapter at 0:00. At least three chapters, each at least 10 seconds.',
  60, 60, 600, null, '{}',
  'Tamil voice from Sarvam', false, 27,
  '[]'::jsonb, 5
)
on conflict (slug) do nothing;

-- Keep a copy of the starting values so "Reset to starting rules" can bring them back.
update studio.channels c
set seed = to_jsonb(c) - array['id', 'slug', 'seed', 'sort', 'created_at', 'updated_at', 'updated_by']
where c.seed is null;

-- ---------------------------------------------------------------------------
-- Projects (one per video)
-- ---------------------------------------------------------------------------
create table if not exists studio.projects (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references studio.channels (id),
  title text not null check (char_length(title) between 1 and 200),
  start_mode text not null check (start_mode in ('script', 'voiceover', 'research')),
  look text not null check (look in ('doodle', 'cards', 'maps', 'painted')),
  script_text text not null default '',
  script_version int not null default 1,
  facts_already_fixed text not null default '',
  planned_publish_at timestamptz null,
  status text not null default 'draft' check (status in (
    'draft', 'working', 'needs_approval', 'needs_attention', 'ready', 'scheduled', 'live', 'done'
  )),
  current_step int not null default 1 check (current_step between 1 and 13),
  cover_path text null,
  is_test boolean not null default false,
  music_enabled boolean not null default false,
  archived_at timestamptz null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists projects_list_idx on studio.projects (archived_at, updated_at desc);
create index if not exists projects_channel_idx on studio.projects (channel_id);

-- ---------------------------------------------------------------------------
-- The 13 steps of every project
-- ---------------------------------------------------------------------------
create table if not exists studio.project_steps (
  project_id uuid not null references studio.projects (id) on delete cascade,
  step_no int not null check (step_no between 1 and 13),
  state text not null default 'todo' check (state in ('todo', 'running', 'needs_owner', 'done', 'failed', 'skipped')),
  fail_count int not null default 0,
  summary text null,
  fail_what text null,
  fail_try text null,
  skip_reason text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid null,
  primary key (project_id, step_no)
);

-- ---------------------------------------------------------------------------
-- Owner decisions at the three STOP points
-- ---------------------------------------------------------------------------
create table if not exists studio.approvals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  stop_no int not null check (stop_no in (1, 2, 3)),
  decision text not null check (decision in ('approved', 'changes')),
  summary_lines text[] not null default '{}' check (coalesce(array_length(summary_lines, 1), 0) <= 10),
  comment text null,
  decided_by uuid null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists approvals_project_idx on studio.approvals (project_id, decided_at desc);

-- ---------------------------------------------------------------------------
-- Activity (plain sentences: who did what, when)
-- ---------------------------------------------------------------------------
create table if not exists studio.project_activity (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  member_id uuid null,
  text text not null,
  created_at timestamptz not null default now()
);
create index if not exists project_activity_project_idx on studio.project_activity (project_id, created_at desc);

-- Makes the 13 step rows for a new project (all "To do").
create or replace function studio.create_project_steps(p_project uuid)
returns void
language sql
volatile
set search_path = ''
as $$
  insert into studio.project_steps (project_id, step_no)
  select p_project, n from generate_series(1, 13) as n
  on conflict (project_id, step_no) do nothing;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Only the server's service role reads/writes.
-- ---------------------------------------------------------------------------
alter table studio.channels enable row level security;
alter table studio.projects enable row level security;
alter table studio.project_steps enable row level security;
alter table studio.approvals enable row level security;
alter table studio.project_activity enable row level security;

grant all on all tables in schema studio to service_role;
grant all on all sequences in schema studio to service_role;
grant execute on all functions in schema studio to service_role;
revoke all on all tables in schema studio from anon, authenticated;
revoke execute on all functions in schema studio from public, anon, authenticated;
