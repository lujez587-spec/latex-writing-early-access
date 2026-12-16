-- Apply to LIST after accounts.sql. R2 keys depend on both user_id and id.
-- Keep the account until its objects have been purged, including pending writes.
CREATE TABLE IF NOT EXISTS vault_snapshots (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES account_users(id),
  created INTEGER NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 32 AND 16777248),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  state TEXT NOT NULL CHECK (state IN ('pending','ready','trash'))
);
CREATE INDEX IF NOT EXISTS vault_owner ON vault_snapshots(user_id,state,seq);
CREATE INDEX IF NOT EXISTS vault_cleanup ON vault_snapshots(state,created);

CREATE TABLE IF NOT EXISTS vault_writes (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

-- Trial access is granted out of band. The browser cannot grant or extend it.
CREATE TABLE IF NOT EXISTS solo_access (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL CHECK (expires_at >= 0)
);
