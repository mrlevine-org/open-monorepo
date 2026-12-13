-- The park's War Room counts lists with something on them (Mr. Levine, 2026-11-18), so each digest is marked "items"
-- or "empty" when sent; digests already sent are marked from their wording while it's still there (cleared at 30 days).
UPDATE messages SET actions = 'empty' WHERE kind = 'digest' AND direction = 'out' AND actions IS NULL AND body IS NOT NULL
  AND (body LIKE '%All clear%' OR body LIKE '%Nothing in the next%' OR body LIKE '%can''t tell what''s coming up%');
UPDATE messages SET actions = 'items' WHERE kind = 'digest' AND direction = 'out' AND actions IS NULL AND body IS NOT NULL;
