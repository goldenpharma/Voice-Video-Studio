-- Phase 16 — Schedule and upload (STOP 3), after-live checks and wrap-up notes (workflow steps 11, 12 and 13).
-- Rule 11: never two videos on the same channel within 6 hours (checked race-safe here, in claim_publish_slot).
-- Rule 15: Studio hand-off until the owner ticks "Audit approved" (settings audit_approved, with who and when).
-- Rule 8: each channel's YouTube sign-in (refresh token) is stored sealed in studio.secrets as yt_refresh_<slug>,
--         never in these tables and never sent to the browser.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–15 migrations.

-- ---------------------------------------------------------------------------
-- Secrets: also allow one YouTube sign-in per channel profile (yt_refresh_<channel slug>).
-- ---------------------------------------------------------------------------
alter table studio.secrets drop constraint if exists secrets_name_check;
alter table studio.secrets add constraint secrets_name_check check (
  name in (
    'worker_url', 'worker_shared_secret', 'elevenlabs_api_key', 'google_api_key',
    'google_oauth_client_id', 'google_oauth_client_secret', 'sarvam_api_key',
    'runpod_api_key', 'anthropic_api_key'
  )
  or name ~ '^yt_refresh_[a-z0-9][a-z0-9-]{0,59}$'
);

-- ---------------------------------------------------------------------------
-- YouTube connection per channel profile (owner only). The token itself is in studio.secrets.
-- scheduled_cache: the channel's own videos with a future publish time from the API (cached 10 minutes),
--                  [{video_id, title, publish_at}], used by the 6-hour clash check.
-- ---------------------------------------------------------------------------
create table if not exists studio.youtube_connections (
  channel_id uuid primary key references studio.channels (id) on delete cascade,
  google_account_email text null check (google_account_email is null or char_length(google_account_email) <= 320),
  youtube_channel_id text null check (youtube_channel_id is null or youtube_channel_id ~ '^[A-Za-z0-9_-]{10,40}$'),
  youtube_channel_title text null check (youtube_channel_title is null or char_length(youtube_channel_title) <= 200),
  connected_by uuid null,
  connected_at timestamptz not null default now(),
  last_ok_at timestamptz null,
  scheduled_cache jsonb not null default '[]'::jsonb,
  scheduled_cache_at timestamptz null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- One upload per video: hand-off (YouTube Studio) or api (direct, only after the audit).
-- summary_lines: the exactly-10-line settings summary the owner approved (STOP 3).
-- ---------------------------------------------------------------------------
create table if not exists studio.uploads (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references studio.projects (id) on delete cascade,
  channel_id uuid not null references studio.channels (id) on delete cascade,
  mode text not null default 'handoff' check (mode in ('handoff', 'api')),
  publish_at timestamptz null,
  status text not null default 'draft' check (status in (
    'draft', 'awaiting_owner', 'approved_handoff', 'uploading', 'scheduled', 'live', 'done', 'failed', 'cancelled'
  )),
  summary_lines text[] not null default '{}' check (coalesce(array_length(summary_lines, 1), 0) <= 10),
  approved_by uuid null,
  approved_at timestamptz null,
  handoff_zip_path text null check (handoff_zip_path is null or char_length(handoff_zip_path) <= 400),
  zip_job_id uuid null references studio.jobs (id) on delete set null,
  youtube_video_id text null check (youtube_video_id is null or youtube_video_id ~ '^[A-Za-z0-9_-]{6,20}$'),
  youtube_url text null check (youtube_url is null or char_length(youtube_url) <= 300),
  marked_scheduled_by uuid null,
  job_id uuid null references studio.jobs (id) on delete set null,
  fail_count int not null default 0 check (fail_count >= 0),
  error_code text null check (error_code is null or error_code ~ '^[a-z_]{2,40}$'),
  checked_on_youtube_at timestamptz null,
  step12_report text[] not null default '{}' check (coalesce(array_length(step12_report, 1), 0) <= 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists uploads_channel_publish_idx on studio.uploads (channel_id, publish_at);

-- ---------------------------------------------------------------------------
-- Step 12: after-live checks (a tick and a note each; auto = pre-filled by "Check on YouTube").
-- ---------------------------------------------------------------------------
create table if not exists studio.after_live_checks (
  upload_id uuid not null references studio.uploads (id) on delete cascade,
  key text not null check (key in ('ab_test', 'subtitles', 'chapters', 'language')),
  ok boolean not null default false,
  note text not null default '' check (char_length(note) <= 500),
  auto boolean not null default false,
  checked_by uuid null,
  checked_at timestamptz not null default now(),
  primary key (upload_id, key)
);

-- ---------------------------------------------------------------------------
-- Step 13: wrap-up notes per channel. A next-topic idea needs a YouTube search run first (build decisions).
-- ---------------------------------------------------------------------------
create table if not exists studio.channel_notes (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references studio.channels (id) on delete cascade,
  project_id uuid null references studio.projects (id) on delete set null,
  topic text not null default '' check (char_length(topic) <= 300),
  final_title text not null default '' check (char_length(final_title) <= 100),
  publish_at timestamptz null,
  worked text not null default '' check (char_length(worked) <= 2000),
  broke text not null default '' check (char_length(broke) <= 2000),
  next_topic text not null default '' check (char_length(next_topic) <= 300),
  next_topic_search_run_id uuid null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  constraint channel_notes_search_first check (next_topic = '' or next_topic_search_run_id is not null)
);
create index if not exists channel_notes_channel_idx on studio.channel_notes (channel_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Settings: "Audit approved" is now active, with who switched it and when.
-- ---------------------------------------------------------------------------
insert into studio.settings (key, value) values
  ('audit_approved_by', 'null'::jsonb),
  ('audit_approved_at', 'null'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Rule 11, race-safe: one claim per channel at a time (advisory lock), then the 6-hour check against the channel's
-- other uploads (and the busy times YouTube reported, passed in by the app), then the upload row is written.
-- Raises 'slot_clash' (detail = the clashing time, ISO) when another video is less than 6 hours away.
-- ---------------------------------------------------------------------------
create or replace function studio.claim_publish_slot(
  p_project uuid,
  p_channel uuid,
  p_publish_at timestamptz,
  p_mode text,
  p_status text,
  p_summary text[],
  p_user uuid,
  p_busy timestamptz[] default '{}'
)
returns uuid
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_clash timestamptz;
  v_id uuid;
begin
  if p_mode not in ('handoff', 'api') or p_status not in ('approved_handoff', 'uploading') then
    raise exception 'bad_input' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('studio.claim_publish_slot.' || p_channel::text));

  select u.publish_at into v_clash
  from studio.uploads u
  where u.channel_id = p_channel
    and u.project_id <> p_project
    and u.publish_at is not null
    and u.status not in ('draft', 'awaiting_owner', 'cancelled', 'failed')
    and abs(extract(epoch from (u.publish_at - p_publish_at))) < 6 * 3600
  order by abs(extract(epoch from (u.publish_at - p_publish_at)))
  limit 1;
  if v_clash is null then
    select b into v_clash
    from unnest(coalesce(p_busy, '{}'::timestamptz[])) as b
    where abs(extract(epoch from (b - p_publish_at))) < 6 * 3600
    limit 1;
  end if;
  if v_clash is not null then
    raise exception 'slot_clash' using errcode = 'P0001', detail = to_char(v_clash at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  end if;

  insert into studio.uploads (project_id, channel_id, mode, publish_at, status, summary_lines, approved_by, approved_at, fail_count, error_code, updated_at)
  values (p_project, p_channel, p_mode, p_publish_at, p_status, p_summary, p_user, now(), 0, null, now())
  on conflict (project_id) do update set
    channel_id = excluded.channel_id,
    mode = excluded.mode,
    publish_at = excluded.publish_at,
    status = excluded.status,
    summary_lines = excluded.summary_lines,
    approved_by = excluded.approved_by,
    approved_at = excluded.approved_at,
    fail_count = 0,
    error_code = null,
    updated_at = now()
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.youtube_connections enable row level security;
alter table studio.uploads enable row level security;
alter table studio.after_live_checks enable row level security;
alter table studio.channel_notes enable row level security;

grant all on studio.youtube_connections, studio.uploads, studio.after_live_checks, studio.channel_notes to service_role;
revoke all on studio.youtube_connections, studio.uploads, studio.after_live_checks, studio.channel_notes from anon, authenticated;
grant execute on function studio.claim_publish_slot(uuid, uuid, timestamptz, text, text, text[], uuid, timestamptz[]) to service_role;
revoke execute on function studio.claim_publish_slot(uuid, uuid, timestamptz, text, text, text[], uuid, timestamptz[]) from public, anon, authenticated;
