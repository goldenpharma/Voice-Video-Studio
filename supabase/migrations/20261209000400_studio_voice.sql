-- Phase 4 — Voice Studio: voices, favourites, pronunciations, takes and their paragraph chunks.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–3 migrations.

-- ---------------------------------------------------------------------------
-- Voices (stock, paid and the owner's own clone)
-- ---------------------------------------------------------------------------
create table if not exists studio.voices (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('kokoro', 'chatterbox', 'elevenlabs', 'google_chirp', 'sarvam')),
  provider_voice_id text not null,
  name text not null check (char_length(name) between 1 and 80),
  style text not null default '',
  accent text not null default '',
  language text not null default 'en-US' check (language in ('en-US', 'ta')),
  category text not null default 'Documentary',
  is_paid boolean not null default false,
  is_clone boolean not null default false,
  sample_path text null,
  preview_path text null,
  -- Rule 9: the exact sentence ticked, who ticked it and when. Required for a clone.
  consent_text text null,
  consent_by uuid null,
  consent_at timestamptz null,
  default_settings jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  created_by uuid null,
  created_at timestamptz not null default now(),
  unique (provider, provider_voice_id),
  constraint voices_clone_needs_consent check (
    not is_clone or (consent_text is not null and consent_by is not null and consent_at is not null)
  )
);
create index if not exists voices_list_idx on studio.voices (enabled, provider, name);

create table if not exists studio.voice_favourites (
  member_id uuid not null references studio.members (id) on delete cascade,
  voice_id uuid not null references studio.voices (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (member_id, voice_id)
);

-- Written form → spoken form. channel_id null = every channel.
create table if not exists studio.pronunciations (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid null references studio.channels (id) on delete cascade,
  written text not null check (char_length(written) between 1 and 100),
  spoken text not null check (char_length(spoken) between 1 and 200),
  created_at timestamptz not null default now()
);
create unique index if not exists pronunciations_unique_idx
  on studio.pronunciations (coalesce(channel_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(written));

-- ---------------------------------------------------------------------------
-- Takes (one generated voiceover) and their chunks (one per paragraph, or part of one)
-- ---------------------------------------------------------------------------
create table if not exists studio.voice_takes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid null references studio.projects (id) on delete cascade,
  voice_id uuid null references studio.voices (id) on delete set null,
  settings jsonb not null default '{}'::jsonb,
  language text not null default 'en-US' check (language in ('en-US', 'ta')),
  script_text text not null default '',
  chars int not null default 0 check (chars >= 0),
  status text not null default 'draft' check (status in ('draft', 'making', 'review', 'ready', 'failed')),
  wav_path text null,
  mp3_path text null,
  duration_seconds numeric null,
  peaks jsonb null,
  chosen boolean not null default false,
  job_id uuid null,
  cost_inr numeric not null default 0,
  created_by uuid null,
  created_at timestamptz not null default now()
);
create index if not exists voice_takes_list_idx on studio.voice_takes (created_by, created_at desc);
create index if not exists voice_takes_project_idx on studio.voice_takes (project_id, created_at desc);

create table if not exists studio.voice_chunks (
  id uuid primary key default gen_random_uuid(),
  take_id uuid not null references studio.voice_takes (id) on delete cascade,
  idx int not null check (idx >= 0),
  paragraph int not null default 0 check (paragraph >= 0),
  text text not null,
  chars int not null default 0 check (chars >= 0),
  status text not null default 'waiting' check (status in ('waiting', 'making', 'checking', 'good', 'check', 'failed', 'changed')),
  audio_path text null,
  duration_seconds numeric null,
  md5 text null,
  heard_text text null,
  match_percent numeric null,
  check_note text null,
  accepted_by uuid null,
  attempt int not null default 0,
  created_at timestamptz not null default now(),
  unique (take_id, idx)
);

-- ---------------------------------------------------------------------------
-- Channels: the default voice now points at a voice (the picker replaces the text note).
-- ---------------------------------------------------------------------------
do $$ begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where connamespace = 'studio'::regnamespace and conname = 'channels_default_voice_fk'
  ) then
    alter table studio.channels
      add constraint channels_default_voice_fk foreign key (default_voice_id) references studio.voices (id) on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Seeds: 8 Kokoro voices, 8 Google Chirp 3 HD voices, 2 Sarvam Tamil voices (Assumed A4.1, A4.9)
-- ---------------------------------------------------------------------------
insert into studio.voices (provider, provider_voice_id, name, style, accent, language, category, is_paid, default_settings) values
  ('kokoro', 'af_heart',  'Heart',   'Warm',          'American', 'en-US', 'Storytelling',   false, '{"speed": 1.0}'),
  ('kokoro', 'af_bella',  'Bella',   'Bright',        'American', 'en-US', 'Short videos',   false, '{"speed": 1.0}'),
  ('kokoro', 'af_nicole', 'Nicole',  'Soft, close',   'American', 'en-US', 'Conversational', false, '{"speed": 1.0}'),
  ('kokoro', 'af_sarah',  'Sarah',   'Clear',         'American', 'en-US', 'Documentary',    false, '{"speed": 1.0}'),
  ('kokoro', 'am_michael','Michael', 'Steady',        'American', 'en-US', 'Documentary',    false, '{"speed": 1.0}'),
  ('kokoro', 'am_adam',   'Adam',    'Deep',          'American', 'en-US', 'Announcer',      false, '{"speed": 1.0}'),
  ('kokoro', 'am_fenrir', 'Fenrir',  'Strong',        'American', 'en-US', 'Commentary',     false, '{"speed": 1.0}'),
  ('kokoro', 'am_puck',   'Puck',    'Lively',        'American', 'en-US', 'Short videos',   false, '{"speed": 1.0}'),
  ('google_chirp', 'en-US-Chirp3-HD-Charon', 'Charon', 'Calm, informative', 'American', 'en-US', 'Documentary',    true, '{"speed": 1.0}'),
  ('google_chirp', 'en-US-Chirp3-HD-Kore',   'Kore',   'Firm',              'American', 'en-US', 'Announcer',      true, '{"speed": 1.0}'),
  ('google_chirp', 'en-US-Chirp3-HD-Puck',   'Puck HD','Upbeat',            'American', 'en-US', 'Short videos',   true, '{"speed": 1.0}'),
  ('google_chirp', 'en-US-Chirp3-HD-Fenrir', 'Fenrir HD','Excitable',       'American', 'en-US', 'Commentary',     true, '{"speed": 1.0}'),
  ('google_chirp', 'en-US-Chirp3-HD-Aoede',  'Aoede',  'Breezy',            'American', 'en-US', 'Conversational', true, '{"speed": 1.0}'),
  ('google_chirp', 'en-US-Chirp3-HD-Leda',   'Leda',   'Youthful',          'American', 'en-US', 'Storytelling',   true, '{"speed": 1.0}'),
  ('google_chirp', 'en-US-Chirp3-HD-Orus',   'Orus',   'Firm, low',         'American', 'en-US', 'Documentary',    true, '{"speed": 1.0}'),
  ('google_chirp', 'en-US-Chirp3-HD-Zephyr', 'Zephyr', 'Bright',            'American', 'en-US', 'Storytelling',   true, '{"speed": 1.0}'),
  ('sarvam', 'anushka', 'Anushka', 'Clear', 'Tamil', 'ta', 'Tamil', true, '{"speed": 1.0}'),
  ('sarvam', 'karun',   'Karun',   'Warm',  'Tamil', 'ta', 'Tamil', true, '{"speed": 1.0}')
on conflict (provider, provider_voice_id) do nothing;

-- ---------------------------------------------------------------------------
-- Prices (Assumed A4.2, A4.3). Unit = one character; `units` in the ledger is characters.
-- ---------------------------------------------------------------------------
insert into studio.price_table (key, label, unit_label, price_usd, price_inr, free_units_per_month, meter) values
  ('elevenlabs.tts', 'ElevenLabs voice', 'character', null, 0, 0, 'paid'),
  ('google.chirp3', 'Google Chirp 3 HD voice', 'character', 0.00003, null, 1000000, 'paid'),
  ('sarvam.tts', 'Sarvam Tamil voice', 'character', null, 0.0015, 0, 'paid')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.voices enable row level security;
alter table studio.voice_favourites enable row level security;
alter table studio.pronunciations enable row level security;
alter table studio.voice_takes enable row level security;
alter table studio.voice_chunks enable row level security;

grant all on studio.voices, studio.voice_favourites, studio.pronunciations, studio.voice_takes, studio.voice_chunks to service_role;
revoke all on studio.voices, studio.voice_favourites, studio.pronunciations, studio.voice_takes, studio.voice_chunks from anon, authenticated;
