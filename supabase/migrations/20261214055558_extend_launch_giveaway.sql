UPDATE app_auth.giveaways
SET ends_at = TIMESTAMP '2026-12-21 23:59' AT TIME ZONE 'Asia/Jerusalem'
WHERE slug = 'launch'
  AND ends_at = TIMESTAMP '2026-12-21 00:00' AT TIME ZONE 'Asia/Jerusalem'
  AND NOT closed AND NOT completed;
