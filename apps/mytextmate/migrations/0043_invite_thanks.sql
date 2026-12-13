-- Referral slice 2 (2026-11-10): when the inviter was thanked for this friend, who connected Canvas or texted their
-- first event. On the friend's row, so each friend brings one thank-you and /reflect can count them.
ALTER TABLE users ADD COLUMN thankedAt TEXT;
