-- Who pays for their own MyTextMate (#1338). Stripe holds the card, the plan and the receipts; this holds only what we
-- need to know whether someone is paid up, and to send them to Stripe to change it.
CREATE TABLE subscriptions (
  userId TEXT PRIMARY KEY REFERENCES users (id),
  customerId TEXT,       -- Stripe's names for them and for the subscription
  subscriptionId TEXT,
  status TEXT NOT NULL,  -- 'active', 'pastDue', 'paused' or 'ended'
  updatedAt TEXT NOT NULL
);
