-- Phase 3 — The worker and the job system.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does.

-- ---------------------------------------------------------------------------
-- Jobs sent to the worker. `input` never holds keys or signed links:
-- those are added when the job is sent and are never stored.
-- ---------------------------------------------------------------------------
create table if not exists studio.jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid null references studio.projects (id) on delete set null,
  type text not null check (type ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  title text not null default '',
  compute text not null default 'cpu' check (compute in ('cpu', 'gpu')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  percent int not null default 0 check (percent between 0 and 100),
  message text null,
  input jsonb not null default '{}'::jsonb,
  result jsonb null,
  error_code text null,
  error_what text null,
  error_try text null,
  attempt int not null default 1 check (attempt between 1 and 2),
  last_seq int not null default 0,
  compute_seconds numeric null,
  step_no int null check (step_no is null or step_no between 1 and 13),
  ledger_id uuid null,
  created_by uuid null,
  created_at timestamptz not null default now(),
  started_at timestamptz null,
  last_heard_at timestamptz null,
  finished_at timestamptz null
);
create index if not exists jobs_created_idx on studio.jobs (created_at desc);
create index if not exists jobs_status_idx on studio.jobs (status) where status in ('queued', 'running');
create index if not exists jobs_project_idx on studio.jobs (project_id, created_at desc);

alter table studio.jobs enable row level security;

-- ---------------------------------------------------------------------------
-- Modal prices for the information-only `modal` meter (Assumed A3.2).
-- ---------------------------------------------------------------------------
insert into studio.price_table (key, label, unit_label, price_usd, meter) values
  ('modal.cpu_core_second', 'Worker CPU core', 'core-second', 0.0000131, 'modal'),
  ('modal.t4_second', 'Worker T4 GPU', 'GPU-second', 0.000164, 'modal'),
  ('modal.memory_gb_second', 'Worker memory', 'GB-second', 0.00000222, 'modal')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Grants: service_role only.
-- ---------------------------------------------------------------------------
grant all on studio.jobs to service_role;
revoke all on studio.jobs from anon, authenticated;
