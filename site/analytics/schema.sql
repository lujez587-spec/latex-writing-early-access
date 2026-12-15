-- Original four counters are independent of the session funnel.
CREATE TABLE IF NOT EXISTS daily_counts (
  day TEXT NOT NULL,
  cohort TEXT NOT NULL CHECK (cohort IN ('live', 'test')),
  event TEXT NOT NULL CHECK (event IN ('waitlist_submit','pricing_click','payment_link_click','article_read')),
  plan TEXT NOT NULL,
  placement TEXT NOT NULL,
  source TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (day, cohort, event, plan, placement, source)
) WITHOUT ROWID;

-- Short-lived step records only. Never join these to accounts or requests.
CREATE TABLE IF NOT EXISTS journey_events (
  day TEXT NOT NULL,
  cohort TEXT NOT NULL CHECK (cohort IN ('live','test')),
  session_hash TEXT NOT NULL CHECK (length(session_hash)=64),
  seq INTEGER NOT NULL CHECK (seq BETWEEN 1 AND 512),
  entry TEXT NOT NULL CHECK (entry IN ('homepage','guide','writer')),
  device TEXT NOT NULL CHECK (device IN ('desktop','tablet','phone')),
  channel TEXT NOT NULL,
  campaign TEXT NOT NULL DEFAULT '',
  step TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT '',
  value TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(cohort,session_hash,step,plan)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS journey_by_day ON journey_events(cohort,day);
