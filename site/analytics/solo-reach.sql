-- METRICS only. An isolated, rotating, hashed browser key for the two Solo CTAs.
-- No association to journey sessions, PVUV, billing accounts or checkout IDs.
CREATE TABLE IF NOT EXISTS solo_reach (
  day TEXT NOT NULL,
  cohort TEXT NOT NULL CHECK(cohort IN ('live','test')),
  source TEXT NOT NULL CHECK(source IN ('pricing','export')),
  visitor_hash TEXT NOT NULL CHECK(length(visitor_hash)=64),
  clicked INTEGER NOT NULL CHECK(clicked IN (0,1)),
  opened INTEGER NOT NULL CHECK(opened IN (0,1) AND opened<=clicked),
  PRIMARY KEY(day,cohort,source,visitor_hash)
) WITHOUT ROWID;
