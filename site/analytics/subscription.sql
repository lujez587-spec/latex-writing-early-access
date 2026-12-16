-- Apply to LIST after accounts.sql and vault.sql. Never write to solo_access.
-- One opaque membership reference for all checkout attempts for this account
-- and plan. The independent buyer ID is used for Pancake's customer portal.
CREATE TABLE IF NOT EXISTS solo_subscriptions (
  scope TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES account_users(id),
  buyer TEXT NOT NULL UNIQUE,
  reference TEXT NOT NULL UNIQUE,
  managed INTEGER NOT NULL DEFAULT 0 CHECK(managed IN (0,1)),
  expires_at INTEGER NOT NULL DEFAULT 0 CHECK(expires_at >= 0),
  payment_id TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  checked_at INTEGER NOT NULL DEFAULT 0,
  checkout_until INTEGER NOT NULL DEFAULT 0,
  request_after INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(scope,user_id)
);

-- No body, token, contact information, or checkout URL. A chargeback places
-- the specific payment on hold until reviewed, never a subsequent renewal.
CREATE TABLE IF NOT EXISTS solo_events (
  reference TEXT NOT NULL REFERENCES solo_subscriptions(reference) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  event_id TEXT NOT NULL,
  held_payment TEXT,
  received_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY(reference,event_type,event_id)
);
CREATE INDEX IF NOT EXISTS solo_holds ON solo_events(reference,held_payment)
  WHERE held_payment IS NOT NULL;

-- Only confirmed refund amounts, in USD cents. Partial refunds can add up
-- to a full reversal. A replay must never count the same refund twice.
CREATE TABLE IF NOT EXISTS solo_refunds (
  reference TEXT NOT NULL REFERENCES solo_subscriptions(reference) ON DELETE CASCADE,
  payment_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  charged INTEGER NOT NULL CHECK(charged > 0),
  refunded INTEGER NOT NULL CHECK(refunded > 0),
  PRIMARY KEY(reference,payment_id,event_id)
);
