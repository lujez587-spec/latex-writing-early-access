-- LIST only. One coarse first-touch label on new accounts, no visit identifier.
CREATE TABLE IF NOT EXISTS account_referrals (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
  site TEXT NOT NULL CHECK(length(site) BETWEEN 1 AND 120 AND site NOT GLOB '*[^a-z0-9.-]*')
) WITHOUT ROWID;
