-- Saved images (owner approved 15/12/2026): photos the team reuses in many videos.
-- A saved photo's files are kept (media_files.retention = 'keep', no expiry) instead of being
-- deleted after 24 hours (exception to business rule 6, approved by the owner). Limit 500, enforced in the app.
-- Only touches schema `studio`.

alter table studio.assets add column if not exists saved_at timestamptz null;
alter table studio.assets add column if not exists saved_by uuid null;

create index if not exists assets_saved_idx on studio.assets (saved_at desc) where saved_at is not null;
