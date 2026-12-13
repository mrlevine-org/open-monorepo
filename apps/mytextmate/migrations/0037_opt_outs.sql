-- Opted-out numbers kept after their account is deleted for 2 years of no use (Security and Privacy Program, retention;
-- security follow-up 3, 2026-11-05). Only the number is kept, so it's never texted again: carriers require STOP to hold
-- until START. If the number texts in, its new account starts opted out and the row goes.
CREATE TABLE optOuts (
  output TEXT NOT NULL,
  address TEXT NOT NULL,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (output, address)
);
