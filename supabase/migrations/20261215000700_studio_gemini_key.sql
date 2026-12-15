-- Auto video A4 (15/12/2026): an optional Gemini key from Google AI Studio for the photo check.
-- The photo check uses gemini_api_key when it is saved, else google_api_key. Like every key, it is stored sealed
-- (rule 8) and never shown back in full.
-- Recreates the secrets name check with the full current list. Only touches schema `studio`. Safe to run twice.

alter table studio.secrets drop constraint if exists secrets_name_check;
alter table studio.secrets add constraint secrets_name_check check (
  name in (
    'worker_url', 'worker_shared_secret', 'elevenlabs_api_key', 'google_api_key',
    'google_oauth_client_id', 'google_oauth_client_secret', 'sarvam_api_key',
    'runpod_api_key', 'anthropic_api_key', 'notify_webhook_url', 'gemini_api_key'
  )
  or name ~ '^yt_refresh_[a-z0-9][a-z0-9-]{0,59}$'
);
