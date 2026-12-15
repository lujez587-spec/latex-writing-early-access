-- Counters only. No user IDs, addresses, page URLs, or event-level logs.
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
