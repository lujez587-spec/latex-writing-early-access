-- UTC dates. Internal traffic and preview experiments are kept separate.
SELECT cohort, event, plan, source, placement, SUM(total) AS hits
FROM daily_counts
WHERE day >= date('now', '-27 days')
GROUP BY cohort, event, plan, source, placement
ORDER BY cohort, event, hits DESC;
