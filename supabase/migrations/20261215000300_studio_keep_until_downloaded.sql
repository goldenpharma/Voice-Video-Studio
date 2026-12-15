-- Keep files until the video is made and downloaded (owner, 15/12/2026). Changes business rule 6:
--  * normal keep time goes from 24 hours to 10 days (240 hours);
--  * a project's voiceover is not deleted while the project has no finished full video;
--  * a finished full video is not deleted until someone downloads it (media_files.downloaded_at).
-- The hourly cleaner enforces the two holds; these columns only record the download.
-- Only touches schema `studio`. Safe to run twice.

alter table studio.media_files add column if not exists downloaded_at timestamptz null;
alter table studio.media_files add column if not exists downloaded_by uuid null;

-- Normal keep time: 10 days. Only moves the old 24-hour default; an owner's own choice of 3 or 7 days is left alone.
update studio.settings set value = '240'::jsonb where key = 'working_files_keep_hours' and value = '24'::jsonb;

-- Files already waiting to be deleted get the new 10-day keep time, counted from when they were made.
update studio.media_files
   set expires_at = created_at + interval '240 hours'
 where deleted_at is null
   and expires_at is not null
   and retention in ('final', 'working')
   and expires_at < created_at + interval '240 hours';
