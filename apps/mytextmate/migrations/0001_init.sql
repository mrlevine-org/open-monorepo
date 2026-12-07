-- MyTextMate's tables, named after its nouns (ADR 0001, GLOSSARY.md). Every column the old database's matching
-- table had is kept, so the new Worker can work out the same texts; columns get trimmed once the new code shows
-- what it uses. src/fill.ts copies the old database into these.

-- Person: someone who texts MyTextMate, with their settings. `id` is the old users.id, unchanged.
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  sendTime TEXT,                    -- local time their list comes, "HH:mm"
  skipDays TEXT,                    -- JSON list of weekdays with no list, 0 = Sunday
  timeZone TEXT,
  lookAheadDays INTEGER,
  nextSendAt TEXT,                  -- set by the scheduler
  list TEXT NOT NULL DEFAULT '[]',  -- the item IDs of their last list, item 1 first, so "done 3" means item 3
  optedOut INTEGER NOT NULL DEFAULT 0,
  queuedFor TEXT,
  featuresUsed TEXT NOT NULL DEFAULT '[]',
  tipsShown TEXT NOT NULL DEFAULT '[]',
  tipsHeld INTEGER NOT NULL DEFAULT 0,
  lastTipAt TEXT,
  muted TEXT NOT NULL DEFAULT '{}',
  quietKey TEXT,
  greeting TEXT,
  name TEXT,
  maxItems INTEGER,
  showClass INTEGER,
  legalName TEXT,
  schoolEmail TEXT,
  signedUpAt TEXT,
  inactiveSince TEXT,
  inviteCode TEXT,
  invitedBy TEXT,
  thankedAt TEXT,
  importedAt TEXT,
  cameFrom TEXT,                    -- how they started (was users.source; "source" is a noun here)
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Item: anything on a list. A habit is an item that repeats daily.
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  personId TEXT NOT NULL REFERENCES people (id),
  title TEXT NOT NULL,
  dateTime TEXT,                    -- empty for a to-do
  allDay INTEGER NOT NULL DEFAULT 0,
  appointment INTEGER NOT NULL DEFAULT 0,
  repeat TEXT,
  remindAt TEXT,
  remindedAt TEXT,
  source TEXT,                      -- the source it came from, e.g. "canvas"; empty when it came from a text
  externalId TEXT,                  -- its ID at the source
  course TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX items_person ON items (personId);

-- Text: every text in and out.
CREATE TABLE texts (
  id TEXT PRIMARY KEY,
  personId TEXT NOT NULL REFERENCES people (id),
  direction TEXT NOT NULL,          -- "in" or "out"
  kind TEXT NOT NULL,               -- in: "text"; out: "reply", "list", "reminder", "habit" and others
  channel TEXT NOT NULL,            -- what it went through, e.g. "Bandwidth"
  body TEXT,                        -- the wording, cleared after 30 days
  actions TEXT,                     -- in: what the AI did with it
  aiResponse TEXT,                  -- in: the AI's raw answer when any of it couldn't be used, cleared after 30 days
  replyTo TEXT,                     -- out: the text this replies to
  itemId TEXT,                      -- out: the reminder's or habit's item (no foreign key: it's often deleted)
  messageId TEXT,                   -- out: the carrier's ID, once sent
  status TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  segments INTEGER,
  aiMs INTEGER,
  error TEXT,
  deliveryError TEXT,
  receivedAt TEXT,
  sentAt TEXT,
  failedAt TEXT,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX texts_person ON texts (personId, createdAt);

-- Source: where items come from, other than texts. One per person and kind. Tokens stay encrypted.
CREATE TABLE sources (
  personId TEXT NOT NULL REFERENCES people (id),
  kind TEXT NOT NULL,               -- e.g. "canvas"
  domain TEXT NOT NULL,             -- e.g. the school's Canvas address
  accountId TEXT,                   -- their ID there
  accessToken TEXT NOT NULL,        -- encrypted
  refreshToken TEXT,                -- encrypted
  expiresAt TEXT,
  courses TEXT NOT NULL DEFAULT '[]',
  groups TEXT NOT NULL DEFAULT '[]',
  lastPullAt TEXT,
  lastPullItems INTEGER,
  lastPullStopped INTEGER NOT NULL DEFAULT 0,
  brokenAt TEXT,
  connectedAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (personId, kind)
);

-- One-time web links, for connecting a source or opening settings. Plumbing, not a noun. Only a hash of each token.
CREATE TABLE links (
  tokenHash TEXT PRIMARY KEY,
  personId TEXT NOT NULL REFERENCES people (id),
  purpose TEXT NOT NULL,            -- e.g. "canvas"
  domain TEXT,
  domainName TEXT,
  expiresAt TEXT NOT NULL,
  usedAt TEXT,
  createdAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
