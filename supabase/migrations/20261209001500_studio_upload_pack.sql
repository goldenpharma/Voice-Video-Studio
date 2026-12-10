-- Phase 15 — Upload pack: thumbnails, titles, description, tags and pinned comment (workflow steps 8, 9 and 10).
-- The thumbnail pictures are made by the owner in ChatGPT or Gemini and uploaded (rule 13: the app never makes them);
-- the files are `working` files in `studio-media`, deleted after 24 hours by default (rule 6). Only these small
-- records stay: sizes, the picture fingerprint, the words on the picture, and the text of the pack.
-- Titles reuse `studio.project_titles` (Phase 6); chapter title edits are saved on `studio.chapters` (Phase 5).
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–14 migrations.

-- ---------------------------------------------------------------------------
-- Thumbnails A (main), B and C (tests) for YouTube's A/B test (set in Studio — the API cannot set A/B tests).
-- ok / problem: the size check (exactly 1280 × 720, JPG or PNG, at most 2 MB) in plain words.
-- phash: 64-bit perceptual hash (16 hex characters) from the worker's thumb.check, for the "almost the same" warning.
-- checked_at: when the worker confirmed the real size (the app reads the size itself first).
-- ---------------------------------------------------------------------------
create table if not exists studio.thumbnails (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  slot text not null check (slot in ('A', 'B', 'C')),
  path text null check (path is null or char_length(path) <= 400),
  preview_path text null check (preview_path is null or char_length(preview_path) <= 400),
  width int null check (width is null or width > 0),
  height int null check (height is null or height > 0),
  bytes int null check (bytes is null or bytes >= 0),
  format text null check (format is null or format in ('jpeg', 'png', 'webp', 'gif', 'other')),
  phash text null check (phash is null or phash ~ '^[0-9a-f]{16}$'),
  words_on_image text not null default '' check (char_length(words_on_image) <= 200),
  made_with text not null default 'chatgpt' check (made_with in ('chatgpt', 'gemini', 'other')),
  ok boolean not null default false,
  problem text null check (problem is null or char_length(problem) <= 300),
  job_id uuid null references studio.jobs (id) on delete set null,
  checked_at timestamptz null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, slot)
);

-- ---------------------------------------------------------------------------
-- The rest of the pack, one row per video.
-- altered_content: null = worked out automatically (rule 10 / Phase 11 uses_ai); true/false = the owner's switch
--                  (Tamil channels only, "Yes if narration is AI"), with altered_reason.
-- narration_is_ai: an uploaded voiceover the team marked as made with an AI voice.
-- sections_done:   {thumbnails, titles, description, tags, pinned, transcript, settings} → true/false
-- ---------------------------------------------------------------------------
create table if not exists studio.upload_packs (
  project_id uuid primary key references studio.projects (id) on delete cascade,
  title_must_include text[] not null default '{}',
  hook text not null default '' check (char_length(hook) <= 400),
  cta text not null default '' check (char_length(cta) <= 500),
  subscribe_line text not null default '' check (char_length(subscribe_line) <= 500),
  source_urls text[] not null default '{}',
  credits_line text not null default '' check (char_length(credits_line) <= 3000),
  hashtags text[] not null default '{}',
  tags text[] not null default '{}',
  pinned_comment text not null default '' check (char_length(pinned_comment) <= 10000),
  description_final text not null default '' check (char_length(description_final) <= 10000),
  altered_content boolean null,
  altered_reason text not null default '' check (char_length(altered_reason) <= 300),
  narration_is_ai boolean not null default false,
  spelling_ticked_by uuid null,
  readable_ticked_by uuid null,
  sections_done jsonb not null default '{}'::jsonb,
  suggest_job_id uuid null references studio.jobs (id) on delete set null,
  titles_job_id uuid null references studio.jobs (id) on delete set null,
  updated_by uuid null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.thumbnails enable row level security;
alter table studio.upload_packs enable row level security;

grant all on studio.thumbnails, studio.upload_packs to service_role;
revoke all on studio.thumbnails, studio.upload_packs from anon, authenticated;
