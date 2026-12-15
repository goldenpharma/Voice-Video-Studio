-- G2, 15/12/2026: Google Chirp 3 HD Tamil voices, a second Tamil choice next to Sarvam.
-- They use the same Google key and the same 1,000,000 free characters a month as the English Google voices.
-- Only the studio schema. Safe to run twice.
insert into studio.voices (provider, provider_voice_id, name, style, accent, language, category, is_paid, default_settings) values
  ('google_chirp', 'ta-IN-Chirp3-HD-Charon', 'Charon', 'Calm, informative', 'Tamil', 'ta', 'Tamil', true, '{"speed": 1.0}'),
  ('google_chirp', 'ta-IN-Chirp3-HD-Orus',   'Orus',   'Firm, low',         'Tamil', 'ta', 'Tamil', true, '{"speed": 1.0}'),
  ('google_chirp', 'ta-IN-Chirp3-HD-Kore',   'Kore',   'Firm',              'Tamil', 'ta', 'Tamil', true, '{"speed": 1.0}'),
  ('google_chirp', 'ta-IN-Chirp3-HD-Aoede',  'Aoede',  'Breezy',            'Tamil', 'ta', 'Tamil', true, '{"speed": 1.0}')
on conflict (provider, provider_voice_id) do nothing;
