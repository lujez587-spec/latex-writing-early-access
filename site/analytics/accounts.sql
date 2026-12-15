-- Only in LIST. No waitlist, analytics, billing or manuscript data.
CREATE TABLE IF NOT EXISTS account_users (
  id TEXT PRIMARY KEY NOT NULL,
  cohort TEXT NOT NULL CHECK (cohort IN ('live','test')),
  email TEXT NOT NULL COLLATE NOCASE,
  salt TEXT NOT NULL CHECK (length(salt) = 32),
  verifier TEXT NOT NULL CHECK (length(verifier) = 64),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (cohort, email)
);

CREATE TABLE IF NOT EXISTS account_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_sessions_user ON account_sessions(user_id);
CREATE INDEX IF NOT EXISTS account_sessions_expiry ON account_sessions(expires_at);

CREATE TABLE IF NOT EXISTS account_limits (
  fingerprint TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_limits_expiry ON account_limits(expires_at);

-- Incremental upgrade. Existing accounts need no backfill.
CREATE TABLE IF NOT EXISTS account_security (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
  verified_at INTEGER,
  recovery_hash TEXT CHECK (recovery_hash IS NULL OR length(recovery_hash) = 64)
);

CREATE TABLE IF NOT EXISTS account_codes (
  user_id TEXT NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  challenge TEXT NOT NULL,
  code_mac TEXT NOT NULL CHECK (length(code_mac) = 64),
  binding TEXT NOT NULL CHECK (length(binding) = 64),
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0,1)),
  PRIMARY KEY (user_id,purpose)
);
CREATE INDEX IF NOT EXISTS account_codes_expiry ON account_codes(expires_at);
