-- Phase 17 — Usage page, spending guard review and the self-test.
-- transfer_log: one row per signed download link the app hands out (browser or worker), used to estimate the
--               month's Supabase data-out against the 250 GB allowance (A17.2). Rows older than 62 days are
--               deleted by the hourly cleanup route.
-- selftest_runs: one row per self-test video (one of the four looks), with a 13-row result list.
-- Rule 4: Modal use past the free credit is written to the paid meter once a day (one row per IST day).
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–16 migrations.

-- ---------------------------------------------------------------------------
-- Data sent out (estimate): bytes of every signed download link issued.
-- ---------------------------------------------------------------------------
create table if not exists studio.transfer_log (
  id uuid primary key default gen_random_uuid(),
  media_file_id uuid null references studio.media_files (id) on delete set null,
  bytes bigint not null default 0 check (bytes >= 0),
  who text not null check (who in ('browser', 'worker')),
  member_id uuid null,
  job_id uuid null,
  created_at timestamptz not null default now()
);
create index if not exists transfer_log_created_idx on studio.transfer_log (created_at);

-- ---------------------------------------------------------------------------
-- Self-test runs (owner only). steps: 13 entries [{state: todo|running|done|failed|skipped, line}].
-- state: the runner's own notes (job and render ids it is waiting for); never shown to the owner.
-- ---------------------------------------------------------------------------
create table if not exists studio.selftest_runs (
  id uuid primary key default gen_random_uuid(),
  look text not null check (look in ('doodle', 'cards', 'maps', 'painted')),
  mode text not null check (mode in ('pretend', 'real')),
  auto_approve boolean not null default true,
  project_id uuid null references studio.projects (id) on delete set null,
  steps jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  state jsonb not null default '{}'::jsonb,
  current_step int not null default 1 check (current_step between 1 and 14),
  status text not null default 'running' check (status in ('running', 'passed', 'failed')),
  cost_inr numeric not null default 0,
  claude_cost_usd numeric not null default 0,
  started_by uuid null,
  started_at timestamptz not null default now(),
  finished_at timestamptz null,
  created_at timestamptz not null default now()
);
create index if not exists selftest_runs_look_idx on studio.selftest_runs (look, started_at desc);
create index if not exists selftest_runs_project_idx on studio.selftest_runs (project_id);

-- ---------------------------------------------------------------------------
-- Prices: who changed a price last (shown as "Last changed by … on …").
-- ---------------------------------------------------------------------------
alter table studio.price_table add column if not exists updated_by uuid null;

-- ---------------------------------------------------------------------------
-- Ledger: faster month and per-video reads; one Modal overflow row per IST day.
-- ---------------------------------------------------------------------------
create index if not exists cost_ledger_meter_created_idx on studio.cost_ledger (meter, created_at);
create index if not exists cost_ledger_project_idx on studio.cost_ledger (project_id);
create unique index if not exists cost_ledger_modal_overflow_day_idx
  on studio.cost_ledger (note)
  where provider = 'modal' and action = 'modal.overflow';

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
insert into studio.settings (key, value) values
  ('modal_free_credit_usd', '30'::jsonb),
  ('egress_warn_gb', '50'::jsonb),
  ('egress_stop_warn_gb', '150'::jsonb),
  ('supabase_egress_quota_gb', '250'::jsonb),
  ('selftest_pretend', 'true'::jsonb),
  ('selftest_auto_approve', 'true'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Row Level Security: on, no policies. Grants: service_role only.
-- ---------------------------------------------------------------------------
alter table studio.transfer_log enable row level security;
alter table studio.selftest_runs enable row level security;

grant all on studio.transfer_log to service_role;
grant all on studio.selftest_runs to service_role;
revoke all on studio.transfer_log from anon, authenticated;
revoke all on studio.selftest_runs from anon, authenticated;
