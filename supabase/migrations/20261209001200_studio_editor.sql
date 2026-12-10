-- Phase 12 — Timeline editor.
-- The edit log behind Undo / Redo (one row per edit, with the patch and its inverse), per-scene notes (the owner's
-- comments at STOP 2, "scene 14: wrong phone"), caption word fixes (captions and the SRT only — never the voice),
-- the scene hashes a render was built from ("Changed — not rebuilt yet"), the waveform peaks files, and the approved
-- scene list kept at STOP 1 (for "Reset this scene").
-- Sound effects are NOT a table: they stay in scenes.spec.sfx.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–11 migrations.

-- ---------------------------------------------------------------------------
-- Edit log. seq goes up per project; Undo applies `inverse` and marks the row undone, Redo applies `patch` again.
-- A new edit drops the undone rows (the redo branch). Only the last 200 rows are kept per project (A12.3).
-- patch / inverse: {scenes?: {set: [...scene data], drop: [scene ids]}, captions?: {set: {word_index: {...} | null}},
--                   sound?: {...sound settings}}
-- ---------------------------------------------------------------------------
create table if not exists studio.scene_revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  seq bigint not null check (seq >= 1),
  patch jsonb not null default '{}'::jsonb,
  inverse jsonb not null default '{}'::jsonb,
  label text not null default '' check (char_length(label) <= 200),
  undone boolean not null default false,
  created_by uuid null,
  created_at timestamptz not null default now(),
  unique (project_id, seq)
);
create index if not exists scene_revisions_project_idx on studio.scene_revisions (project_id, seq desc);

-- ---------------------------------------------------------------------------
-- Notes per scene (Notes drawer). Resolved notes stay as records; the project card shows the unresolved count.
-- scene_id has no foreign key: a plan rewrite replaces scene rows, and a note must not vanish with them.
-- ---------------------------------------------------------------------------
create table if not exists studio.scene_notes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  scene_id uuid null,
  scene_idx int null check (scene_idx is null or scene_idx >= 1),
  text text not null check (char_length(text) between 1 and 1000),
  resolved boolean not null default false,
  created_by uuid null,
  created_at timestamptz not null default now(),
  resolved_by uuid null,
  resolved_at timestamptz null
);
create index if not exists scene_notes_project_idx on studio.scene_notes (project_id, resolved, created_at desc);

-- ---------------------------------------------------------------------------
-- Caption word fixes, keyed by the word's place in the timed words of the current voiceover.
-- `word` is the word as heard when the fix was made: a fix whose word no longer matches (new voiceover) is ignored.
-- ---------------------------------------------------------------------------
create table if not exists studio.caption_overrides (
  project_id uuid not null references studio.projects (id) on delete cascade,
  word_index int not null check (word_index >= 0),
  word text not null default '' check (char_length(word) <= 80),
  text text not null default '' check (char_length(text) <= 80),
  new_cue boolean not null default false,
  updated_by uuid null,
  updated_at timestamptz not null default now(),
  primary key (project_id, word_index)
);

-- ---------------------------------------------------------------------------
-- Renders: the hash of every scene as it was built ({scene id: hash}). A scene whose hash now differs is "changed".
-- Waveform peaks files (JSON, 20 points a second) for the voiceover and the music track.
-- Scene plans: the scene list as the owner approved it at STOP 1 (for "Reset this scene").
-- ---------------------------------------------------------------------------
alter table studio.renders add column if not exists scene_hashes jsonb not null default '{}'::jsonb;
alter table studio.voiceovers add column if not exists peaks_path text null;
alter table studio.music_tracks add column if not exists peaks_path text null;
alter table studio.scene_plans add column if not exists approved_scenes jsonb null;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.scene_revisions enable row level security;
alter table studio.scene_notes enable row level security;
alter table studio.caption_overrides enable row level security;

grant all on studio.scene_revisions, studio.scene_notes, studio.caption_overrides to service_role;
revoke all on studio.scene_revisions, studio.scene_notes, studio.caption_overrides from anon, authenticated;
