-- Auto video, Phase A1 — the job engine (owner, 15/12/2026: docs/plans/auto/roadmap.md).
--  * studio.auto_runs: one saved run per "video from a prompt", moved forward stage by stage on the server.
--  * studio.auto_run_events: every change of a run, in plain words.
--  * studio.notifications: the bell in the app (member_id null = for the owner).
--  * Setting per_video_cap_inr (default ₹500, owner rule G1) and the optional alert link (kept locked in studio.secrets).
--  * reserve_spend: also refuses (video_cap_reached) when one video's paid + Claude spend would cross its cap.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the earlier migrations.

-- ---------------------------------------------------------------------------
-- Runs
-- ---------------------------------------------------------------------------
create table if not exists studio.auto_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references studio.projects (id) on delete cascade,
  prompt text not null check (char_length(prompt) between 1 and 4000),
  options jsonb not null default '{}'::jsonb,
  status text not null default 'running' check (status in ('running', 'paused', 'failed', 'ready', 'cancelled')),
  stage text not null default 'script',
  stage_attempt int not null default 1 check (stage_attempt between 1 and 3),
  stage_job_id uuid null,
  stage_started_at timestamptz null,
  stage_detail jsonb not null default '{}'::jsonb,
  cap_inr numeric not null default 500 check (cap_inr >= 0),
  fail_what text null,
  fail_try text null,
  lease_until timestamptz null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz null
);
create index if not exists auto_runs_status_idx on studio.auto_runs (status) where status in ('running', 'paused');
create index if not exists auto_runs_project_idx on studio.auto_runs (project_id, created_at desc);
create index if not exists auto_runs_created_idx on studio.auto_runs (created_at desc);

create table if not exists studio.auto_run_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references studio.auto_runs (id) on delete cascade,
  at timestamptz not null default now(),
  stage text null,
  kind text not null check (kind in ('start', 'done', 'retry', 'fail', 'pause', 'resume', 'note')),
  message text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists auto_run_events_run_idx on studio.auto_run_events (run_id, at desc);

-- ---------------------------------------------------------------------------
-- Notifications (the bell). member_id null = for the owner(s).
-- ---------------------------------------------------------------------------
create table if not exists studio.notifications (
  id uuid primary key default gen_random_uuid(),
  member_id uuid null,
  project_id uuid null references studio.projects (id) on delete set null,
  run_id uuid null references studio.auto_runs (id) on delete set null,
  kind text not null check (kind in ('run_failed', 'run_ready', 'run_paused', 'cap')),
  title text not null,
  body text not null default '',
  read_at timestamptz null,
  created_at timestamptz not null default now()
);
create index if not exists notifications_unread_idx on studio.notifications (created_at desc) where read_at is null;
create index if not exists notifications_member_idx on studio.notifications (member_id, created_at desc);

alter table studio.auto_runs enable row level security;
alter table studio.auto_run_events enable row level security;
alter table studio.notifications enable row level security;

-- ---------------------------------------------------------------------------
-- Settings: spend cap per video (G1). The alert link is a locked secret (never shown back in full).
-- ---------------------------------------------------------------------------
insert into studio.settings (key, value) values ('per_video_cap_inr', '500'::jsonb)
on conflict (key) do nothing;

alter table studio.secrets drop constraint if exists secrets_name_check;
alter table studio.secrets add constraint secrets_name_check check (
  name in (
    'worker_url', 'worker_shared_secret', 'elevenlabs_api_key', 'google_api_key',
    'google_oauth_client_id', 'google_oauth_client_secret', 'sarvam_api_key',
    'runpod_api_key', 'anthropic_api_key', 'notify_webhook_url'
  )
  or name ~ '^yt_refresh_[a-z0-9][a-z0-9-]{0,59}$'
);

-- ---------------------------------------------------------------------------
-- reserve_spend: the monthly checks are unchanged; a per-video check is added on top.
-- When a project is given and the meter is paid or claude, that project's reserved + final paid + Claude spend plus
-- this amount may not go over its cap: the latest auto run's cap_inr for the project, else the per_video_cap_inr
-- setting. Refused with 'video_cap_reached spent=<₹> cap=<₹>'.
-- ---------------------------------------------------------------------------
create or replace function studio.reserve_spend(
  p_meter text,
  p_provider text,
  p_action text,
  p_amount_inr numeric,
  p_amount_usd numeric,
  p_project uuid,
  p_user uuid
)
returns uuid
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_cap numeric;
  v_spent numeric;
  v_rate numeric;
  v_id uuid;
  v_video_cap numeric;
  v_video_spent numeric;
begin
  if p_meter not in ('paid', 'claude', 'modal') then
    raise exception 'unknown_meter' using errcode = '22023';
  end if;
  if p_amount_inr is null or p_amount_inr < 0 then
    raise exception 'bad_amount' using errcode = '22023';
  end if;

  -- One reservation per meter at a time, so two at once cannot both pass the cap.
  perform pg_advisory_xact_lock(hashtext('studio.reserve_spend.' || p_meter));

  v_cap := studio.meter_cap_inr(p_meter);
  v_spent := studio.month_spend(p_meter);
  if v_cap is not null and v_spent + p_amount_inr > v_cap then
    raise exception 'cap_reached' using errcode = 'P0001',
      detail = format('spent=%s cap=%s asked=%s', v_spent, v_cap, p_amount_inr);
  end if;

  -- Per-video cap (owner rule G1). The project lock is always taken after the meter lock, so it cannot deadlock.
  if p_project is not null and p_meter in ('paid', 'claude') then
    perform pg_advisory_xact_lock(hashtext('studio.reserve_spend.project.' || p_project::text));
    select r.cap_inr into v_video_cap
      from studio.auto_runs r
     where r.project_id = p_project
     order by r.created_at desc
     limit 1;
    if v_video_cap is null then
      select (s.value #>> '{}')::numeric into v_video_cap from studio.settings s where s.key = 'per_video_cap_inr';
    end if;
    if v_video_cap is not null then
      select coalesce(sum(l.amount_inr), 0) into v_video_spent
        from studio.cost_ledger l
       where l.project_id = p_project
         and l.meter in ('paid', 'claude')
         and l.status in ('reserved', 'final');
      if v_video_spent + p_amount_inr > v_video_cap then
        raise exception 'video_cap_reached spent=% cap=%', round(v_video_spent, 2), round(v_video_cap, 2)
          using errcode = 'P0001';
      end if;
    end if;
  end if;

  select (value #>> '{}')::numeric into v_rate from studio.settings where key = 'usd_inr_rate';

  insert into studio.cost_ledger (meter, provider, action, project_id, amount_inr, amount_usd, usd_inr_rate, status, created_by)
  values (p_meter, p_provider, p_action, p_project, p_amount_inr, p_amount_usd, v_rate, 'reserved', p_user)
  returning id into v_id;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service_role only.
-- ---------------------------------------------------------------------------
grant all on studio.auto_runs to service_role;
grant all on studio.auto_run_events to service_role;
grant all on studio.notifications to service_role;
revoke all on studio.auto_runs from anon, authenticated;
revoke all on studio.auto_run_events from anon, authenticated;
revoke all on studio.notifications from anon, authenticated;
grant execute on function studio.reserve_spend(text, text, text, numeric, numeric, uuid, uuid) to service_role;
revoke execute on function studio.reserve_spend(text, text, text, numeric, numeric, uuid, uuid) from public, anon, authenticated;
