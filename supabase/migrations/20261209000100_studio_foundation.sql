-- Phase 1 — Foundation for Khasim's Dhamaka Studio.
-- Lives only in schema `studio` and bucket `studio-media` (CLAUDE.md rule 7).
-- Safe to run twice. Builders never apply this to the live project; the main session does.
-- Other schemas named here (allowed by conventions C3): storage.buckets (one insert).

create schema if not exists studio;

grant usage on schema studio to service_role;
revoke all on schema studio from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Members
-- ---------------------------------------------------------------------------
create table if not exists studio.members (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  display_name text not null default '',
  role text not null check (role in ('owner', 'editor')),
  user_id uuid null unique,
  active boolean not null default true,
  created_by uuid null,
  created_at timestamptz not null default now()
);

insert into studio.members (email, display_name, role)
values ('theofficialcomputerworld@gmail.com', 'Sidfiy', 'owner')
on conflict (email) do nothing;

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
create table if not exists studio.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid null,
  created_at timestamptz not null default now()
);

insert into studio.settings (key, value) values
  ('budget_cap_inr', '1000'::jsonb),
  ('budget_warn_percent', '80'::jsonb),
  ('usd_inr_rate', '95'::jsonb),
  ('claude_cap_usd', '100'::jsonb),
  ('ai_clips_per_video', '1'::jsonb),
  ('working_files_keep_hours', '24'::jsonb),
  ('audit_approved', 'false'::jsonb),
  ('confirm_cost_over_inr', '50'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Secrets (AES-256-GCM, unlock key only in server env STUDIO_KEYS_ENCRYPTION_KEY)
-- ---------------------------------------------------------------------------
create table if not exists studio.secrets (
  name text primary key check (name in (
    'worker_url', 'worker_shared_secret', 'elevenlabs_api_key', 'google_api_key',
    'google_oauth_client_id', 'google_oauth_client_secret', 'sarvam_api_key',
    'runpod_api_key', 'anthropic_api_key'
  )),
  ciphertext bytea not null,
  iv bytea not null,
  auth_tag bytea not null,
  last4 text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Cost ledger and price table
-- ---------------------------------------------------------------------------
create table if not exists studio.cost_ledger (
  id uuid primary key default gen_random_uuid(),
  meter text not null check (meter in ('paid', 'claude', 'modal')),
  provider text not null,
  action text not null,
  project_id uuid null,
  job_id uuid null,
  units numeric null,
  unit_label text null,
  amount_usd numeric null,
  amount_inr numeric not null,
  usd_inr_rate numeric null,
  status text not null default 'reserved' check (status in ('reserved', 'final', 'released')),
  note text null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  settled_at timestamptz null
);
create index if not exists cost_ledger_meter_created_idx on studio.cost_ledger (meter, created_at);

create table if not exists studio.price_table (
  key text primary key,
  label text not null,
  unit_label text not null,
  price_usd numeric null,
  price_inr numeric null,
  free_units_per_month numeric not null default 0,
  meter text not null check (meter in ('paid', 'claude', 'modal')),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Media files (24-hour rule, CLAUDE.md rule 6)
-- ---------------------------------------------------------------------------
create table if not exists studio.media_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid null,
  kind text not null,
  path text not null unique,
  bytes bigint null,
  content_type text null,
  retention text not null check (retention in ('final', 'working', 'keep')),
  expires_at timestamptz null,
  deleted_at timestamptz null,
  downloads int not null default 0,
  created_by uuid null,
  created_at timestamptz not null default now()
);
create index if not exists media_files_expiry_idx on studio.media_files (expires_at) where deleted_at is null;

-- ---------------------------------------------------------------------------
-- Audit log (detail never holds key values)
-- ---------------------------------------------------------------------------
create table if not exists studio.audit_log (
  id uuid primary key default gen_random_uuid(),
  member_id uuid null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_created_idx on studio.audit_log (created_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Only the server's service role reads/writes.
-- ---------------------------------------------------------------------------
alter table studio.members enable row level security;
alter table studio.settings enable row level security;
alter table studio.secrets enable row level security;
alter table studio.cost_ledger enable row level security;
alter table studio.price_table enable row level security;
alter table studio.media_files enable row level security;
alter table studio.audit_log enable row level security;

-- ---------------------------------------------------------------------------
-- Money functions
-- ---------------------------------------------------------------------------

-- Start of the current IST calendar month, as a UTC timestamp.
create or replace function studio.ist_month_start()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select (date_trunc('month', now() at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata';
$$;

-- Sum of reserved + final spend (₹) for one meter in the current IST month.
create or replace function studio.month_spend(p_meter text)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(l.amount_inr), 0)
  from studio.cost_ledger l
  where l.meter = p_meter
    and l.status in ('reserved', 'final')
    and l.created_at >= studio.ist_month_start();
$$;

-- Cap (₹) for a meter; null = no cap (modal is information only).
create or replace function studio.meter_cap_inr(p_meter text)
returns numeric
language sql
stable
set search_path = ''
as $$
  select case p_meter
    when 'paid' then (select (value #>> '{}')::numeric from studio.settings where key = 'budget_cap_inr')
    when 'claude' then
      (select (value #>> '{}')::numeric from studio.settings where key = 'claude_cap_usd')
      * coalesce((select (value #>> '{}')::numeric from studio.settings where key = 'usd_inr_rate'), 95)
    else null
  end;
$$;

-- Locks per meter, checks the cap and inserts a `reserved` row, or raises cap_reached.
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

  select (value #>> '{}')::numeric into v_rate from studio.settings where key = 'usd_inr_rate';

  insert into studio.cost_ledger (meter, provider, action, project_id, amount_inr, amount_usd, usd_inr_rate, status, created_by)
  values (p_meter, p_provider, p_action, p_project, p_amount_inr, p_amount_usd, v_rate, 'reserved', p_user)
  returning id into v_id;

  return v_id;
end;
$$;

-- Counts one download of a stored file (atomic).
create or replace function studio.count_download(p_id uuid)
returns void
language sql
volatile
set search_path = ''
as $$
  update studio.media_files set downloads = downloads + 1 where id = p_id;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service_role only.
-- ---------------------------------------------------------------------------
grant all on all tables in schema studio to service_role;
grant all on all sequences in schema studio to service_role;
grant execute on all functions in schema studio to service_role;
revoke all on all tables in schema studio from anon, authenticated;
revoke execute on all functions in schema studio from public, anon, authenticated;
alter default privileges in schema studio grant all on tables to service_role;
alter default privileges in schema studio grant all on sequences to service_role;
alter default privileges in schema studio grant execute on functions to service_role;
alter default privileges in schema studio revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- Storage: one private bucket. No storage policies (server uses signed URLs).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('studio-media', 'studio-media', false)
on conflict (id) do nothing;
