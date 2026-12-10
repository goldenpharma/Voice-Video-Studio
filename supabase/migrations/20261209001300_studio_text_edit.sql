-- Phase 13 — Edit by text.
-- One row per recording (or built video) opened in the text editor, the edit history behind Undo / Redo, the
-- re-voiced sentences and the exported videos. Only small records live here (words, cut lists, settings, upload
-- history); the recording, its proxy and every export are files in `studio-media` deleted after 24 hours (rule 6).
-- The cut list stays so it can be re-applied when the same file is uploaded again (A13.6).
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–12 migrations.

-- ---------------------------------------------------------------------------
-- Text edits.
-- words:  [{w, s, e, f?, fn?}]  — word, start/end seconds, filler name and the number of words in the filler.
-- pauses: [{i, s, e}]           — the silent part between word i and i+1 (i = -1: before the first word).
-- state:  {cut: [[from, to], ...] word-index ranges, short: {pause i: kept seconds}, fixes: {word i: text},
--          revoices: [{id, from, to, path, d, words}]}
-- source_fingerprint: "<bytes>:<sha-256 of the first MiB>" — the same file uploaded again re-attaches the cuts.
-- ---------------------------------------------------------------------------
create table if not exists studio.text_edits (
  id uuid primary key default gen_random_uuid(),
  project_id uuid null references studio.projects (id) on delete cascade,
  source_kind text not null check (source_kind in ('upload', 'render')),
  source_asset_id uuid null,
  source_render_id uuid null references studio.renders (id) on delete set null,
  source_path text null check (source_path is null or char_length(source_path) <= 400),
  source_bytes bigint null check (source_bytes is null or source_bytes >= 0),
  name text not null default '' check (char_length(name) <= 200),
  language text not null default 'en-US' check (language in ('en-US', 'ta')),
  duration_seconds numeric null check (duration_seconds is null or duration_seconds >= 0),
  has_video boolean not null default true,
  width int null,
  height int null,
  fps numeric null,
  status text not null default 'reading' check (status in ('reading', 'ready', 'exporting', 'exported', 'failed')),
  words jsonb not null default '[]'::jsonb,
  pauses jsonb not null default '[]'::jsonb,
  state jsonb not null default '{}'::jsonb,
  proxy_path text null,
  poster_path text null,
  peaks_path text null,
  source_fingerprint text null check (source_fingerprint is null or char_length(source_fingerprint) <= 120),
  private_checked_by uuid null,
  private_checked_at timestamptz null,
  caption_style_id uuid null,
  caption_options jsonb not null default '{}'::jsonb,
  burn_captions boolean not null default false,
  job_id uuid null,
  note text not null default '' check (char_length(note) <= 300),
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists text_edits_recent_idx on studio.text_edits (created_at desc);
create index if not exists text_edits_project_idx on studio.text_edits (project_id);
create index if not exists text_edits_fingerprint_idx on studio.text_edits (source_fingerprint);

-- ---------------------------------------------------------------------------
-- Edit history (same command-stack pattern as Phase 12): seq goes up per edit; Undo applies `inverse` and marks the
-- row undone, Redo applies `op` again; a new edit drops the undone rows. Last 200 kept per edit.
-- op / inverse: {kind: cut|restore|shorten_pauses|remove_fillers|fix_word|revoice, patch: {...state keys}}
-- ---------------------------------------------------------------------------
create table if not exists studio.text_edit_ops (
  id uuid primary key default gen_random_uuid(),
  edit_id uuid not null references studio.text_edits (id) on delete cascade,
  seq bigint not null check (seq >= 1),
  op jsonb not null default '{}'::jsonb,
  inverse jsonb not null default '{}'::jsonb,
  label text not null default '' check (char_length(label) <= 200),
  undone boolean not null default false,
  created_by uuid null,
  created_at timestamptz not null default now(),
  unique (edit_id, seq)
);
create index if not exists text_edit_ops_edit_idx on studio.text_edit_ops (edit_id, seq desc);

-- ---------------------------------------------------------------------------
-- Re-voiced sentences. sentence_from / sentence_to are word numbers (first and last word of the sentence).
-- ---------------------------------------------------------------------------
create table if not exists studio.text_edit_revoices (
  id uuid primary key default gen_random_uuid(),
  edit_id uuid not null references studio.text_edits (id) on delete cascade,
  sentence_from int not null check (sentence_from >= 0),
  sentence_to int not null check (sentence_to >= sentence_from),
  new_text text not null check (char_length(new_text) between 1 and 1000),
  voice_id uuid null,
  status text not null default 'making' check (status in ('making', 'ready', 'failed', 'used')),
  audio_path text null,
  duration_seconds numeric null,
  words jsonb not null default '[]'::jsonb,
  cost_inr numeric not null default 0 check (cost_inr >= 0),
  job_id uuid null,
  created_by uuid null,
  created_at timestamptz not null default now()
);
create index if not exists text_edit_revoices_edit_idx on studio.text_edit_revoices (edit_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Exports (the MP4 and SRT files are `final`: deleted 24 hours after they are made).
-- ---------------------------------------------------------------------------
create table if not exists studio.text_edit_exports (
  id uuid primary key default gen_random_uuid(),
  edit_id uuid not null references studio.text_edits (id) on delete cascade,
  status text not null default 'exporting' check (status in ('exporting', 'ready', 'failed')),
  video_path text null,
  srt_path text null,
  duration_seconds numeric null,
  duration_audio numeric null,
  lufs numeric null,
  true_peak_db numeric null,
  cuts int not null default 0 check (cuts >= 0),
  burn_captions boolean not null default false,
  auto_checks jsonb not null default '[]'::jsonb,
  job_id uuid null,
  created_by uuid null,
  created_at timestamptz not null default now()
);
create index if not exists text_edit_exports_edit_idx on studio.text_edit_exports (edit_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.text_edits enable row level security;
alter table studio.text_edit_ops enable row level security;
alter table studio.text_edit_revoices enable row level security;
alter table studio.text_edit_exports enable row level security;

grant all on studio.text_edits, studio.text_edit_ops, studio.text_edit_revoices, studio.text_edit_exports to service_role;
revoke all on studio.text_edits, studio.text_edit_ops, studio.text_edit_revoices, studio.text_edit_exports from anon, authenticated;
