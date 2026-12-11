-- Sarvam Bulbul v3 price (11/12/2026): the owner's figure is ₹2 per 1,000 characters (the Phase 4 seed was ₹1.50).
-- Only the studio schema. Changes the row only while it still holds the old seeded price, so a price the owner set
-- later is kept. Safe to run twice.
update studio.price_table
   set price_inr = 0.002,
       updated_at = now()
 where key = 'sarvam.tts'
   and price_inr = 0.0015;
