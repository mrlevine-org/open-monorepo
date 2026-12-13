-- The park's gazebo (5th house) shows admiration only (Mr. Levine, 2026-11-18): each piece of feedback is marked as
-- praise (1) or not (0) soon after it's saved, by praise.ts; empty until then. Reactions are marked without the AI.
ALTER TABLE feedback ADD COLUMN praise INTEGER;
UPDATE feedback SET praise = 1 WHERE body LIKE 'Loved %' OR body LIKE 'Liked %' OR body LIKE 'Laughed at %';
UPDATE feedback SET praise = 0 WHERE body LIKE 'Disliked %' OR body LIKE 'Questioned %' OR body LIKE 'Emphasized %';
