-- The old database's six tables we copy as they stand after its 57 migrations (2026-12-06). Test fixture only: no data.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  sendTime TEXT,                                   -- local time of the daily digest, "HH:mm"
  skipDays TEXT,                                   -- JSON list of weekdays to skip, 0 = Sunday
  timeZone TEXT,
  lookAheadDays INTEGER,
  nextSendAt TEXT,                                 -- set by the scheduler
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  optedOut INTEGER NOT NULL DEFAULT 0,
  queuedFor TEXT,
  featuresUsed TEXT NOT NULL DEFAULT '[]',
  tipsShown TEXT NOT NULL DEFAULT '[]',
  muted TEXT NOT NULL DEFAULT '{}',
  quietKey TEXT,
  greeting TEXT,
  name TEXT,
  maxItems INTEGER,
  showClass INTEGER
, listIds TEXT NOT NULL DEFAULT '[]', tipsHeld INTEGER NOT NULL DEFAULT 0, lastTipAt TEXT, legalName TEXT, schoolEmail TEXT, signedUpAt TEXT, inactiveSince TEXT, inviteCode TEXT, invitedBy TEXT, thankedAt TEXT, importedAt TEXT, source TEXT);
CREATE TABLE "events" (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  dateTime TEXT,                                   -- empty for a to-do
  input TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
, remindAt TEXT, remindedAt TEXT, repeat TEXT, allDay INTEGER NOT NULL DEFAULT 0, externalId TEXT, course TEXT, hidden INTEGER NOT NULL DEFAULT 0, appointment INTEGER NOT NULL DEFAULT 0);
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users (id),
  direction TEXT NOT NULL,                         -- "in" or "out"
  kind TEXT NOT NULL,                              -- in: "text"; out: "reply", "digest", "reminder" or "habit"
  channel TEXT NOT NULL,                           -- the input or output it went through, e.g. "Bandwidth"
  body TEXT,                                       -- the wording, cleared after 30 days
  actions TEXT,                                    -- in: Action types, a keyword, "chitChat" or "unsorted"
  aiResponse TEXT,                                 -- in: the AI's raw answer when any of it couldn't be used, cleared after 30 days
  replyTo TEXT,                                    -- out: the text this replies to
  eventId TEXT,                                    -- out: the reminder's or habit's event (no foreign key: it's often deleted)
  messageId TEXT,                                  -- out: from the output, once sent
  error TEXT,                                      -- what went wrong, for /reflect
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
, status TEXT, attempts INTEGER NOT NULL DEFAULT 0, sentAt TEXT, receivedAt TEXT, aiMs INTEGER, deliveryError TEXT, failedAt TEXT, segments INTEGER);
CREATE TABLE connections (
  userId TEXT NOT NULL REFERENCES users (id),
  input TEXT NOT NULL,         -- e.g. "canvas"
  domain TEXT NOT NULL,        -- e.g. the school's Canvas address
  accountId TEXT,              -- the user's ID there, e.g. their Canvas user ID
  accessToken TEXT NOT NULL,   -- encrypted
  refreshToken TEXT,           -- encrypted
  expiresAt TEXT,              -- when the access token runs out, UTC ISO
  connectedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), lastPullAt TEXT, lastPullItems INTEGER, lastPullStopped INTEGER NOT NULL DEFAULT 0, brokenAt TEXT, courses TEXT NOT NULL DEFAULT '[]', groups TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (userId, input)
);
CREATE TABLE links (
  tokenHash TEXT PRIMARY KEY,  -- SHA-256 of the token, hex
  userId TEXT NOT NULL REFERENCES users (id),
  purpose TEXT NOT NULL,       -- which input it connects, e.g. "canvas"
  domain TEXT,                 -- the address picked on the way, e.g. a school's Canvas site
  expiresAt TEXT NOT NULL,     -- UTC ISO
  usedAt TEXT,                 -- set once the link has done its job, so it works only once
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
, domainName TEXT);

CREATE TABLE contacts (
  userId TEXT NOT NULL REFERENCES users (id),
  output TEXT NOT NULL,
  address TEXT NOT NULL, refusedInRow INTEGER NOT NULL DEFAULT 0, stoppedAt TEXT, stoppedWhy TEXT,
  PRIMARY KEY (output, address)
);
