-- Apply to LIST after accounts.sql. Existing owners, credentials and sessions
-- remain untouched. A Google subject and a local account each have one link.
CREATE TABLE IF NOT EXISTS account_google (
  sub TEXT PRIMARY KEY NOT NULL CHECK (length(sub) BETWEEN 1 AND 255),
  user_id TEXT NOT NULL UNIQUE REFERENCES account_users(id) ON DELETE CASCADE,
  linked_at INTEGER NOT NULL,
  -- Recognize new Google-only accounts until they set their first password.
  initial_salt TEXT CHECK (initial_salt IS NULL OR length(initial_salt) = 32),
  -- For a third-party mailbox, a password reset invalidates the original
  -- Google login. Keep the link reserved so it cannot silently reattach.
  provisional_salt TEXT CHECK (provisional_salt IS NULL OR length(provisional_salt) = 32)
);
