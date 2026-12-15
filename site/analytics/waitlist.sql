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

-- A second visit may produce a stronger signal than the original signup.
-- Keep these choices private, with no identifier from the analytics database.
CREATE TABLE IF NOT EXISTS lead_signals (
  cohort TEXT NOT NULL CHECK (cohort IN ('live','test')),
  email TEXT NOT NULL COLLATE NOCASE,
  signal TEXT NOT NULL CHECK (signal IN ('waitlist','paid-intent','private-inquiry')),
  plan TEXT NOT NULL,
  channel TEXT NOT NULL,
  campaign TEXT NOT NULL DEFAULT '',
  heard_from TEXT NOT NULL DEFAULT '',
  offer TEXT NOT NULL DEFAULT '',
  kind TEXT GENERATED ALWAYS AS (CASE WHEN signal='private-inquiry' THEN 'private-inquiry' ELSE 'waitlist' END) VIRTUAL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(cohort,email,signal,plan),
  FOREIGN KEY(cohort,email,kind) REFERENCES requests(cohort,email,kind) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS signals_by_date ON lead_signals(cohort,created_at);
