-- LIST only, after subscription.sql. One short-lived attribution per checkout.
-- The random join key has no connection to the first-party browser metric.
CREATE TABLE IF NOT EXISTS solo_attempts (
  attempt TEXT PRIMARY KEY NOT NULL,
  reference TEXT NOT NULL REFERENCES solo_subscriptions(reference) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK(source IN ('pricing','export')),
  pv_key TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS solo_attempt_age ON solo_attempts(created_at);

-- A production acquisition ledger. Success here never grants or revokes access.
CREATE TABLE IF NOT EXISTS solo_first_payments (
  reference TEXT PRIMARY KEY NOT NULL REFERENCES solo_subscriptions(reference) ON DELETE CASCADE,
  payment_id TEXT NOT NULL UNIQUE,
  order_id TEXT NOT NULL,
  paid_at INTEGER NOT NULL DEFAULT (unixepoch()),
  source TEXT NOT NULL DEFAULT 'unknown' CHECK(source IN ('pricing','export','unknown')),
  reversed INTEGER NOT NULL DEFAULT 0 CHECK(reversed IN (0,1)),
  attempt TEXT,
  delivery TEXT NOT NULL DEFAULT 'skipped'
    CHECK(delivery IN ('pending','linked','unlinked','sent','failed','skipped'))
);
CREATE INDEX IF NOT EXISTS solo_paid_at ON solo_first_payments(paid_at);
