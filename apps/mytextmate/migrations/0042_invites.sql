-- Referrals (referral slice 1, 2026-11-10): each user's own invite code, made the first time they text "invite", and
-- who invited a user, saved from their first text with a code ("<SCHOOL> K7Q2"). Visits to mytextmate.com/i/<code> are
-- counted by day, with no cookies or trackers, so /reflect can count them.
ALTER TABLE users ADD COLUMN inviteCode TEXT;
CREATE UNIQUE INDEX users_inviteCode ON users (inviteCode);
ALTER TABLE users ADD COLUMN invitedBy TEXT;
CREATE TABLE inviteVisits (
  code TEXT NOT NULL,
  date TEXT NOT NULL,          -- UTC "YYYY-MM-DD"
  visits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (code, date)
);
