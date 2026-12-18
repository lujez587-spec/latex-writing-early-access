-- METRICS only. Same rotating anonymous key as solo_reach, never an account ID.
CREATE TABLE IF NOT EXISTS referral_visits (
  day TEXT NOT NULL,
  cohort TEXT NOT NULL CHECK(cohort IN ('live','test')),
  visitor_hash TEXT NOT NULL CHECK(length(visitor_hash)=64),
  site TEXT NOT NULL CHECK(length(site) BETWEEN 1 AND 120 AND site NOT GLOB '*[^a-z0-9.-]*'),
  PRIMARY KEY(day,cohort,visitor_hash)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS referral_browser ON referral_visits(cohort,visitor_hash,day);
