-- Tidy-up pass (final): small safety fixes found in the Phase 16/17 reviews.
-- Lives only in schema `studio` (CLAUDE.md rule 7). Safe to run twice.
-- Builders never apply this to the live project; the main session does, after the Phase 1–17 migrations.

-- ---------------------------------------------------------------------------
-- Modal overflow (rule 4): at most one live "modal.overflow" charge per IST day, so the hourly cleanup running twice
-- at once cannot charge the same day twice. The app treats the unique-violation as "already charged".
-- (Phase 17's cleanup only writes one row a day, so no existing rows break this index.)
-- ---------------------------------------------------------------------------
create unique index if not exists cost_ledger_modal_overflow_day_uidx
  on studio.cost_ledger (((created_at at time zone 'Asia/Kolkata')::date))
  where action = 'modal.overflow' and status <> 'released';
