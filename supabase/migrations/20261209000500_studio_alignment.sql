-- Phase 5 — Voiceover check, word timings and captions.
-- Voiceovers and their intake report, transcripts (word timings), alignments (sentence timing map),
-- chapters, the clean transcript for YouTube Auto-sync, and caption styles.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–4 migrations.

-- ---------------------------------------------------------------------------
-- Voiceovers: one row per voiceover file checked for a video (uploaded, or a take from Voice Studio)
-- ---------------------------------------------------------------------------
create table if not exists studio.voiceovers (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  source text not null check (source in ('upload', 'take')),
  take_id uuid null references studio.voice_takes (id) on delete set null,
  name text not null default '',
  original_path text not null,
  wav_path text null,
  duration_seconds numeric null,
  lufs numeric null,
  true_peak_db numeric null,
  clip_points jsonb not null default '[]'::jsonb,
  long_silences jsonb not null default '[]'::jsonb,
  -- List of [start, end] pauses in seconds (silencedetect).
  pauses jsonb not null default '[]'::jsonb,
  peaks jsonb null,
  intake_status text not null default 'checking' check (intake_status in ('checking', 'pass', 'warn', 'fail')),
  intake_report jsonb not null default '{}'::jsonb,
  -- The job working on this voiceover right now (check, timing or line replacement).
  job_id uuid null references studio.jobs (id) on delete set null,
  accepted_by uuid null,
  accepted_at timestamptz null,
  is_current boolean not null default true,
  created_by uuid null,
  created_at timestamptz not null default now()
);
create index if not exists voiceovers_project_idx on studio.voiceovers (project_id, created_at desc);
-- At most one current voiceover per video.
create unique index if not exists voiceovers_one_current_idx on studio.voiceovers (project_id) where is_current;

-- ---------------------------------------------------------------------------
-- Transcripts: what the speech model heard, word by word ({w, s, e, p}: word, start, end, probability)
-- ---------------------------------------------------------------------------
create table if not exists studio.transcripts (
  id uuid primary key default gen_random_uuid(),
  voiceover_id uuid not null references studio.voiceovers (id) on delete cascade,
  language text not null default 'en-US' check (language in ('en-US', 'ta')),
  model text not null default '',
  words jsonb not null default '[]'::jsonb,
  text text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists transcripts_voiceover_idx on studio.transcripts (voiceover_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Alignments: the sentence timing map. The newest row per project is the current one.
-- sentences: [{i, para, chapter_no, text, t0, t1, matched}]
-- ---------------------------------------------------------------------------
create table if not exists studio.alignments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  voiceover_id uuid not null references studio.voiceovers (id) on delete cascade,
  script_version int not null default 1,
  sentences jsonb not null default '[]'::jsonb,
  match_percent numeric null,
  unmatched_runs jsonb not null default '[]'::jsonb,
  -- Sentence index → start time (seconds) set by hand with the nudge arrows. Manual times win.
  overrides jsonb not null default '{}'::jsonb,
  pauses jsonb not null default '[]'::jsonb,
  duration_seconds numeric null,
  srt text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists alignments_project_idx on studio.alignments (project_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Chapters (rule 12): from heading lines in the script, or set by hand on a sentence.
-- ---------------------------------------------------------------------------
create table if not exists studio.chapters (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  no int not null check (no >= 1),
  title text not null default '' check (char_length(title) <= 100),
  sentence_index int not null check (sentence_index >= 0),
  t0 numeric not null default 0 check (t0 >= 0),
  source text not null default 'heading' check (source in ('heading', 'manual')),
  created_at timestamptz not null default now(),
  unique (project_id, no)
);

-- ---------------------------------------------------------------------------
-- The clean transcript for YouTube Auto-sync (step 3). One per video.
-- ---------------------------------------------------------------------------
create table if not exists studio.subtitle_texts (
  project_id uuid primary key references studio.projects (id) on delete cascade,
  clean_text text not null default '',
  issues jsonb not null default '[]'::jsonb,
  edited_by uuid null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Caption styles: data drawn by the worker's shared caption renderer (render/captions.py).
-- ---------------------------------------------------------------------------
create table if not exists studio.caption_styles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{1,40}$'),
  name text not null,
  config jsonb not null default '{}'::jsonb,
  builtin boolean not null default false,
  created_at timestamptz not null default now()
);

insert into studio.caption_styles (slug, name, config, builtin) values
  ('clean-bar', 'Clean bar',
   '{"mode": "line", "font": "Inter-SemiBold", "sizes": {"S": 40, "M": 50, "L": 62}, "color": "#FFFFFF", "highlight": null, "outline": null, "box": {"color": "#18181C", "opacity": 0.62, "radius": 16, "pad_x": 26, "pad_y": 14}, "position": "bottom", "words_per_cue": 8, "max_lines": 2, "uppercase": false}'::jsonb,
   true),
  ('bold-pop', 'Bold pop',
   '{"mode": "pop", "font": "Inter-ExtraBold", "sizes": {"S": 58, "M": 72, "L": 90}, "color": "#FFFFFF", "highlight": "#D03F2D", "outline": {"color": "#000000", "width": 6}, "box": null, "position": "middle", "words_per_cue": 3, "max_lines": 1, "uppercase": true}'::jsonb,
   true),
  ('big-outline', 'Big outline',
   '{"mode": "line", "font": "Inter-Bold", "sizes": {"S": 60, "M": 76, "L": 96}, "color": "#FFFFFF", "highlight": null, "outline": {"color": "#000000", "width": 8}, "box": null, "position": "bottom", "lift": 0.12, "words_per_cue": 5, "max_lines": 2, "uppercase": false}'::jsonb,
   true),
  ('typewriter', 'Typewriter',
   '{"mode": "typewriter", "font": "Inter-Medium", "sizes": {"S": 40, "M": 50, "L": 62}, "color": "#FFFFFF", "highlight": null, "outline": {"color": "#000000", "width": 4}, "box": null, "position": "bottom", "words_per_cue": 8, "max_lines": 2, "uppercase": false}'::jsonb,
   true)
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- Projects: caption choices, and when the voiceover last changed (later built items compare against it
-- to show "out of date").
-- ---------------------------------------------------------------------------
alter table studio.projects add column if not exists caption_style_id uuid null;
alter table studio.projects add column if not exists burn_captions boolean not null default false;
alter table studio.projects add column if not exists caption_options jsonb not null default '{}'::jsonb;
alter table studio.projects add column if not exists voiceover_changed_at timestamptz null;

do $$ begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where connamespace = 'studio'::regnamespace and conname = 'projects_caption_style_fk'
  ) then
    alter table studio.projects
      add constraint projects_caption_style_fk foreign key (caption_style_id) references studio.caption_styles (id) on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.voiceovers enable row level security;
alter table studio.transcripts enable row level security;
alter table studio.alignments enable row level security;
alter table studio.chapters enable row level security;
alter table studio.subtitle_texts enable row level security;
alter table studio.caption_styles enable row level security;

grant all on studio.voiceovers, studio.transcripts, studio.alignments, studio.chapters, studio.subtitle_texts, studio.caption_styles to service_role;
revoke all on studio.voiceovers, studio.transcripts, studio.alignments, studio.chapters, studio.subtitle_texts, studio.caption_styles from anon, authenticated;
