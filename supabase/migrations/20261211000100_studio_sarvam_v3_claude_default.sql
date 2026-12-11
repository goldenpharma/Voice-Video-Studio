-- Live-test fixes, 11/12/2026. Only the studio schema. Safe to run twice.
--
-- 1. Sarvam retired bulbul:v2. Its current model bulbul:v3 has no "anushka" or "karun" speaker, so the two
--    seeded Tamil voices are renamed in place to Vijay and Gokul (Sarvam's Tamil narration voices on v3).
--    The rows keep their ids, so channel defaults and earlier takes still point at a Tamil voice.
update studio.voices
   set provider_voice_id = 'vijay', name = 'Vijay', style = 'Narration'
 where provider = 'sarvam' and provider_voice_id = 'anushka'
   and not exists (select 1 from studio.voices where provider = 'sarvam' and provider_voice_id = 'vijay');

update studio.voices
   set provider_voice_id = 'gokul', name = 'Gokul', style = 'Narration, warm'
 where provider = 'sarvam' and provider_voice_id = 'karun'
   and not exists (select 1 from studio.voices where provider = 'sarvam' and provider_voice_id = 'gokul');

-- 2. The Claude API no longer accepts claude-sonnet-4-5. Move the default to claude-sonnet-5-5 at its prices
--    ($2 in / $10 out per million tokens) - only where the owner has not changed them from the old default.
update studio.settings set value = '"claude-sonnet-5-5"'::jsonb
 where key = 'claude_model' and value = '"claude-sonnet-4-5"'::jsonb;

update studio.settings set value = '2'::jsonb
 where key = 'claude_price_in_usd_per_mtok' and value = '3'::jsonb
   and exists (select 1 from studio.settings where key = 'claude_model' and value = '"claude-sonnet-5-5"'::jsonb);

update studio.settings set value = '10'::jsonb
 where key = 'claude_price_out_usd_per_mtok' and value = '15'::jsonb
   and exists (select 1 from studio.settings where key = 'claude_model' and value = '"claude-sonnet-5-5"'::jsonb);
