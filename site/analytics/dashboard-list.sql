-- Identities are used inside D1 for deduplication only.
WITH leads AS MATERIALIZED (
  SELECT lower(email) AS identity, signal, plan, created_at,
    CASE WHEN channel IN ({{CHANNELS}}) THEN channel ELSE 'other' END AS channel,
    CASE WHEN campaign IN ({{CAMPAIGNS}}) THEN campaign ELSE '' END AS campaign,
    CASE WHEN heard_from IN ({{HEARD_FROM}}) THEN heard_from ELSE '' END AS heard_from
  FROM lead_signals
  WHERE cohort = '{{COHORT}}'
    AND created_at >= '{{START}}' AND created_at < date('{{END}}', '+1 day')
    AND (signal IN ('waitlist', 'private-inquiry') OR (signal = 'paid-intent' AND plan IN ('solo', 'team')))
),
intent AS MATERIALIZED (
  SELECT identity, plan, channel, campaign,
    ROW_NUMBER() OVER (PARTITION BY identity ORDER BY created_at, plan) AS first_intent
  FROM leads
  WHERE signal = 'paid-intent'
),
source_answers AS (
  SELECT heard_from,
    ROW_NUMBER() OVER (PARTITION BY identity ORDER BY created_at, signal, plan) AS first_answer
  FROM leads
  WHERE heard_from <> ''
),
request_counts AS (
  SELECT CASE kind WHEN 'waitlist' THEN 'waitlist' ELSE 'private-inquiry' END AS label,
    COUNT(DISTINCT lower(email)) AS all_time,
    COUNT(DISTINCT lower(email)) FILTER (WHERE created_at >= '{{START}}') AS in_window
  FROM requests
  WHERE cohort = '{{COHORT}}' AND kind IN ('waitlist', 'private-inquiry') AND created_at < date('{{END}}', '+1 day')
  GROUP BY kind
),
-- Keep each compound SELECT small enough for Cloudflare D1.
totals(group_type,label,metric,total) AS (
SELECT 'account' AS group_type, '' AS label, 'registered' AS metric, COUNT(*) AS total
FROM account_users
WHERE cohort = '{{COHORT}}' AND created_at >= '{{START}}' AND created_at < date('{{END}}', '+1 day')
UNION ALL
SELECT 'request', label, 'all_time', all_time FROM request_counts
UNION ALL
SELECT 'request', label, 'in_window', in_window FROM request_counts
),
signups(group_type,label,metric,total) AS (
SELECT 'intent', '', 'confirmed', COUNT(*) FROM intent WHERE first_intent = 1
UNION ALL
SELECT 'intent', '', 'all_leads', COUNT(DISTINCT identity) FROM leads
UNION ALL
SELECT 'intent_plan', plan, 'confirmed', COUNT(DISTINCT identity) FROM intent GROUP BY plan
),
channels(group_type,label,metric,total) AS (
SELECT 'intent_channel', channel, 'confirmed', COUNT(*) FROM intent WHERE first_intent = 1 GROUP BY channel
UNION ALL
SELECT 'intent_campaign', campaign, 'confirmed', COUNT(*) FROM intent WHERE first_intent = 1 GROUP BY campaign
UNION ALL
SELECT 'heard_from', heard_from, 'responses', COUNT(*) FROM source_answers WHERE first_answer = 1 GROUP BY heard_from
),
solo_payment_counts AS (
  SELECT source, COUNT(*) AS paid,
    COUNT(*) FILTER (WHERE reversed = 1) AS reversed,
    COUNT(*) FILTER (WHERE reversed=0 AND delivery IN ('pending','failed','unlinked','skipped')) AS unmatched
  FROM solo_first_payments
  WHERE '{{COHORT}}' = 'live'
    AND paid_at >= unixepoch('{{START}}') AND paid_at < unixepoch('{{END}}', '+1 day')
    AND source IN ('pricing', 'export', 'unknown')
  GROUP BY source
),
solo_sales(group_type,label,metric,total) AS (
  SELECT 'solo_sales', source, 'paid', paid FROM solo_payment_counts
  UNION ALL SELECT 'solo_sales', source, 'reversed', reversed FROM solo_payment_counts
  UNION ALL SELECT 'solo_sales', source, 'unmatched', unmatched FROM solo_payment_counts
)
SELECT * FROM totals
UNION ALL SELECT * FROM signups
UNION ALL SELECT * FROM channels
UNION ALL SELECT * FROM solo_sales
ORDER BY group_type, label, metric;
