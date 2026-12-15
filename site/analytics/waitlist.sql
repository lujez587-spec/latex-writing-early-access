-- Apply ONLY in the separate, access-controlled waitlist database.
CREATE TABLE IF NOT EXISTS requests (
  cohort TEXT NOT NULL CHECK (cohort IN ('live','test')),
  email TEXT NOT NULL COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('waitlist','private-inquiry')),
  plan TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (cohort, email, kind)
) WITHOUT ROWID;
