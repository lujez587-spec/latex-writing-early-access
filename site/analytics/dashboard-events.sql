-- Only fixed dimensions, source domains and aggregate totals leave D1.
WITH visits AS MATERIALIZED (
  SELECT session_hash, day, seq AS visit_seq,
    CASE WHEN entry IN ('homepage', 'guide', 'writer') THEN entry ELSE 'other' END AS entry,
    CASE WHEN device IN ('desktop', 'tablet', 'phone') THEN device ELSE 'other' END AS device,
    CASE WHEN channel IN ({{CHANNELS}}) THEN channel ELSE 'other' END AS channel,
    CASE WHEN campaign IN ({{CAMPAIGNS}}) THEN campaign ELSE '' END AS campaign
  FROM journey_events
  WHERE cohort = '{{COHORT}}' AND step = 'visit' AND plan = ''
    AND day BETWEEN '{{START}}' AND '{{END}}'
),
actions AS MATERIALIZED (
  SELECT v.session_hash, e.step, e.seq,
    CASE WHEN e.plan IN ({{PLANS}}) THEN e.plan ELSE '' END AS plan,
    CASE WHEN e.step = 'open_editor' AND e.value IN ('blank', 'template', 'import') THEN e.value
         WHEN e.step = 'feedback' AND e.value IN ('useful', 'compile', 'import', 'layout', 'other') THEN e.value
         ELSE 'other' END AS value
  FROM visits v
  JOIN journey_events e ON e.cohort = '{{COHORT}}' AND e.session_hash = v.session_hash
    AND e.seq > v.visit_seq AND e.day BETWEEN v.day AND '{{END}}'
),
times AS (
  SELECT session_hash,
    MIN(seq) FILTER (WHERE step = 'start_writing') AS started,
    MIN(seq) FILTER (WHERE step = 'chooser_view') AS chosen,
    MIN(seq) FILTER (WHERE step = 'open_editor') AS opened,
    MIN(seq) FILTER (WHERE step = 'editor_ready') AS ready,
    MIN(seq) FILTER (WHERE step = 'first_edit') AS edited,
    MIN(seq) FILTER (WHERE step = 'pdf_ready') AS pdf,
    MIN(seq) FILTER (WHERE step = 'pdf_download') AS downloaded,
    MIN(seq) FILTER (WHERE step = 'source_download') AS source_downloaded,
    MIN(seq) FILTER (WHERE step = 'import_attempt') AS import_attempt,
    MIN(seq) FILTER (WHERE step = 'import_preview') AS import_preview,
    MIN(seq) FILTER (WHERE step = 'import_error') AS import_error,
    MIN(seq) FILTER (WHERE step = 'compile_error') AS compile_error,
    MIN(seq) FILTER (WHERE step = 'signup_view') AS signup_shown,
    MIN(seq) FILTER (WHERE step = 'signup_complete') AS signed_up,
    MIN(seq) FILTER (WHERE step = 'login_complete') AS logged_in,
    MIN(seq) FILTER (WHERE step = 'pricing_view') AS pricing,
    MIN(seq) FILTER (WHERE step = 'waitlist_submit') AS waitlist,
    MIN(seq) FILTER (WHERE step = 'private_inquiry' AND plan = 'private') AS private,
    MIN(seq) FILTER (WHERE step = 'payment_link_click') AS checkout,
    MIN(seq) FILTER (WHERE step = 'feedback') AS feedback
  FROM actions
  GROUP BY session_hash
),
plans AS MATERIALIZED (
  SELECT a.session_hash, a.plan,
    CASE WHEN a.plan IN ('solo', 'team') AND p.seq > a.seq THEN 1 ELSE 0 END AS confirmed
  FROM actions a
  JOIN times t ON t.session_hash = a.session_hash AND a.seq > t.pricing
  LEFT JOIN actions p ON p.session_hash = a.session_hash AND p.step = 'paid_intent' AND p.plan = a.plan
  WHERE a.step = 'plan_click' AND a.plan <> ''
),
commercial AS (
  SELECT session_hash, MAX(confirmed) AS confirmed
  FROM plans
  GROUP BY session_hash
),
open_stage AS (
  SELECT *, CASE WHEN t.opened > t.chosen THEN t.opened END AS valid_open
  FROM visits v LEFT JOIN times t USING (session_hash)
),
ready_stage AS (
  SELECT *, CASE WHEN ready > valid_open THEN ready END AS valid_ready FROM open_stage
),
edit_stage AS (
  SELECT *, CASE WHEN edited > valid_ready THEN edited END AS valid_edit FROM ready_stage
),
pdf_stage AS (
  SELECT *, CASE WHEN pdf > valid_edit THEN pdf END AS valid_pdf FROM edit_stage
),
sessions AS MATERIALIZED (
  SELECT p.*,
    c.session_hash IS NOT NULL AS had_plan_click, COALESCE(c.confirmed, 0) AS confirmed
  FROM pdf_stage p LEFT JOIN commercial c ON c.session_hash = p.session_hash
),
dimensions(group_type) AS (
  VALUES ('day'), ('channel'), ('campaign'), ('device'), ('entry')
),
breakdown AS (
  SELECT group_type,
    CASE group_type WHEN 'day' THEN day WHEN 'channel' THEN channel WHEN 'campaign' THEN campaign
      WHEN 'device' THEN device WHEN 'entry' THEN entry END AS label,
    COUNT(*) AS visits,
    SUM(valid_edit IS NOT NULL) AS edited,
    SUM(valid_pdf IS NOT NULL) AS pdf,
    SUM(pricing IS NOT NULL) AS pricing,
    SUM(confirmed) AS confirmed
  FROM sessions CROSS JOIN dimensions
  WHERE group_type <> 'campaign' OR campaign <> ''
  GROUP BY group_type, label
),
breakdown_metrics(metric) AS (
  VALUES ('visit'), ('first_edit'), ('pdf_ready'), ('pricing_view'), ('paid_intent')
),
session_metrics(metric) AS (
  VALUES ('visit'), ('start_writing'), ('chooser_view'), ('open_editor'), ('editor_ready'),
    ('first_edit'), ('pdf_ready'), ('pdf_download'), ('source_download'), ('compile_error'),
    ('import_attempt'), ('import_preview'), ('import_error'),
    ('signup_view'), ('signup_complete'), ('signup_without_view'), ('login_complete'), ('pricing_view'),
    ('plan_click'), ('paid_intent'), ('pricing_after_pdf'), ('intent_after_pdf'),
    ('waitlist_submit'), ('private_inquiry'), ('payment_link_click'), ('feedback')
),
aggregates(group_type,label,metric,total) AS (
SELECT 'summary' AS group_type, '' AS label, metric, COUNT(s.session_hash) FILTER (
  WHERE CASE metric
    WHEN 'visit' THEN 1
    WHEN 'start_writing' THEN started IS NOT NULL
    WHEN 'chooser_view' THEN chosen IS NOT NULL
    WHEN 'open_editor' THEN valid_open IS NOT NULL
    WHEN 'editor_ready' THEN valid_ready IS NOT NULL
    WHEN 'first_edit' THEN valid_edit IS NOT NULL
    WHEN 'pdf_ready' THEN valid_pdf IS NOT NULL
    WHEN 'pdf_download' THEN downloaded > valid_pdf
    WHEN 'source_download' THEN source_downloaded IS NOT NULL
    WHEN 'import_attempt' THEN import_attempt IS NOT NULL
    WHEN 'import_preview' THEN import_preview IS NOT NULL
    WHEN 'import_error' THEN import_error IS NOT NULL
    WHEN 'compile_error' THEN compile_error > valid_ready
    WHEN 'signup_view' THEN signup_shown IS NOT NULL
    WHEN 'signup_complete' THEN signed_up > signup_shown
    WHEN 'signup_without_view' THEN signed_up IS NOT NULL AND (signup_shown IS NULL OR signed_up <= signup_shown)
    WHEN 'login_complete' THEN logged_in IS NOT NULL
    WHEN 'pricing_view' THEN pricing IS NOT NULL
    WHEN 'plan_click' THEN had_plan_click
    WHEN 'paid_intent' THEN confirmed
    WHEN 'pricing_after_pdf' THEN pricing > valid_pdf
    WHEN 'intent_after_pdf' THEN pricing > valid_pdf AND confirmed
    WHEN 'waitlist_submit' THEN waitlist IS NOT NULL
    WHEN 'private_inquiry' THEN private IS NOT NULL
    WHEN 'payment_link_click' THEN checkout IS NOT NULL
    WHEN 'feedback' THEN feedback IS NOT NULL
  END
) AS total
FROM session_metrics LEFT JOIN sessions s ON 1 = 1
GROUP BY metric
UNION ALL
SELECT group_type, label, metric,
  CASE metric WHEN 'visit' THEN visits WHEN 'first_edit' THEN edited WHEN 'pdf_ready' THEN pdf
    WHEN 'pricing_view' THEN pricing WHEN 'paid_intent' THEN confirmed END AS total
FROM breakdown CROSS JOIN breakdown_metrics
),
selections(group_type,label,metric,total) AS (
SELECT 'plan', plan, 'plan_click', COUNT(*) FROM plans GROUP BY plan
UNION ALL
SELECT 'plan', plan, 'paid_intent', SUM(confirmed) FROM plans GROUP BY plan
UNION ALL
SELECT 'editor_mode', a.value, 'open_editor', COUNT(*)
FROM actions a JOIN sessions s ON s.session_hash = a.session_hash AND s.valid_open = a.seq
WHERE a.step = 'open_editor'
GROUP BY a.value
UNION ALL
SELECT 'feedback', value, 'feedback', COUNT(*)
FROM actions
WHERE step = 'feedback'
GROUP BY value
),
-- Collapse daily records before joining. Conflicting origins cannot be attributed.
browsers AS MATERIALIZED (
  SELECT cohort, visitor_hash,
    CASE WHEN MIN(origin) = MAX(origin) THEN MIN(origin) ELSE 'unknown' END AS site
  FROM (
    SELECT cohort, visitor_hash, {{SITE}} AS origin
    FROM referral_visits
    WHERE cohort = '{{COHORT}}' AND day BETWEEN '{{START}}' AND '{{END}}'
  )
  GROUP BY cohort, visitor_hash
),
reach_by_site AS MATERIALIZED (
  SELECT COALESCE(b.site, 'unknown') AS site, r.source,
    COUNT(DISTINCT r.visitor_hash) AS reached,
    COUNT(DISTINCT r.visitor_hash) FILTER (WHERE r.clicked = 1) AS clicked,
    COUNT(DISTINCT r.visitor_hash) FILTER (WHERE r.opened = 1) AS opened
  FROM solo_reach r LEFT JOIN browsers b USING (cohort, visitor_hash)
  WHERE r.cohort = '{{COHORT}}' AND r.day BETWEEN '{{START}}' AND '{{END}}'
    AND r.source IN ('pricing', 'export')
  GROUP BY COALESCE(b.site, 'unknown'), r.source
),
reach_counts(group_type,label,reached,clicked,opened) AS (
  SELECT 'site_' || source, site, reached, clicked, opened FROM reach_by_site
  UNION ALL
  SELECT 'solo_reach', source, SUM(reached), SUM(clicked), SUM(opened)
  FROM reach_by_site GROUP BY source
),
solo_funnel(group_type,label,metric,total) AS (
  SELECT group_type, label, 'reached', reached FROM reach_counts
  UNION ALL SELECT group_type, label, 'clicked', clicked FROM reach_counts
  UNION ALL SELECT group_type, label, 'opened', opened FROM reach_counts
  UNION ALL SELECT 'site', site, 'visitors', COUNT(*) FROM browsers GROUP BY site
)
SELECT * FROM aggregates
UNION ALL SELECT * FROM selections
UNION ALL SELECT * FROM solo_funnel
ORDER BY group_type, label, metric;
