-- Each incoming text looks up the same user's previous one (a follow-up like "6am" needs it).
CREATE INDEX incomingMessagesByUser ON incomingMessages (userId, createdAt);
