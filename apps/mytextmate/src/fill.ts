// Copies the old database into the new tables (migrations/, ADR 0001 and 0002). It runs on a SQLite database
// that holds the new tables, with the old database attached as `old`. scripts/fill.ts runs it on an export.
// Rows whose person is gone are left behind: D1 checks foreign keys, so they would stop the import.

const OLD_PEOPLE = "(SELECT id FROM old.users)";

export const FILL_SQL = `
INSERT INTO people (id, sendTime, skipDays, timeZone, lookAheadDays, nextSendAt, list, optedOut, queuedFor,
  featuresUsed, tipsShown, tipsHeld, lastTipAt, muted, quietKey, greeting, name, maxItems, showClass, legalName,
  schoolEmail, signedUpAt, inactiveSince, inviteCode, invitedBy, thankedAt, importedAt, cameFrom, createdAt)
SELECT id, sendTime, skipDays, timeZone, lookAheadDays, nextSendAt, listIds, optedOut, queuedFor,
  featuresUsed, tipsShown, tipsHeld, lastTipAt, muted, quietKey, greeting, name, maxItems, showClass, legalName,
  schoolEmail, signedUpAt, inactiveSince, inviteCode, invitedBy, thankedAt, importedAt, source, createdAt
FROM old.users;

-- A person's number is on their row (ADR 0002): every person has exactly one, all through Bandwidth.
UPDATE people SET (phone, refusedInRow, stoppedAt, stoppedWhy) =
  (SELECT address, refusedInRow, stoppedAt, stoppedWhy FROM old.contacts WHERE userId = people.id AND output = 'Bandwidth')
WHERE EXISTS (SELECT 1 FROM old.contacts WHERE userId = people.id AND output = 'Bandwidth');

INSERT INTO items (id, personId, title, dateTime, allDay, appointment, repeat, remindAt, remindedAt, source,
  externalId, course, done, hidden, createdAt)
SELECT id, userId, title, dateTime, allDay, appointment, repeat, remindAt, remindedAt,
  CASE WHEN input = 'Bandwidth' THEN NULL ELSE input END,
  externalId, course, done, hidden, createdAt
FROM old.events WHERE userId IN ${OLD_PEOPLE};

INSERT INTO texts (id, personId, direction, kind, channel, body, actions, aiResponse, replyTo, itemId, messageId,
  status, attempts, segments, aiMs, error, deliveryError, receivedAt, sentAt, failedAt, createdAt)
SELECT id, userId, direction, CASE WHEN kind = 'digest' THEN 'list' ELSE kind END, channel, body, actions,
  aiResponse, replyTo, eventId, messageId, status, attempts, segments, aiMs, error, deliveryError, receivedAt,
  sentAt, failedAt, createdAt
FROM old.messages WHERE userId IN ${OLD_PEOPLE};

INSERT INTO sources (personId, kind, domain, accountId, accessToken, refreshToken, expiresAt, courses, groups,
  lastPullAt, lastPullItems, lastPullStopped, brokenAt, connectedAt)
SELECT userId, input, domain, accountId, accessToken, refreshToken, expiresAt, courses, groups,
  lastPullAt, lastPullItems, lastPullStopped, brokenAt, connectedAt
FROM old.connections WHERE userId IN ${OLD_PEOPLE};

INSERT INTO links (tokenHash, personId, purpose, domain, domainName, expiresAt, usedAt, createdAt)
SELECT tokenHash, userId, purpose, domain, domainName, expiresAt, usedAt, createdAt
FROM old.links WHERE userId IN ${OLD_PEOPLE};
`;

/** The new tables, in the order a fresh database must fill them (people first, for the foreign keys). */
export const NEW_TABLES = ["people", "items", "texts", "sources", "links"] as const;
