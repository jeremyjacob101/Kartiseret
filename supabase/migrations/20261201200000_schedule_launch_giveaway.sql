-- Open at the start of December 14 and accept entries through December 20 in Israel.
INSERT INTO app_auth.giveaways (slug, starts_at, ends_at, announcement_enabled)
VALUES (
  'launch',
  TIMESTAMP '2026-12-14 00:00:00' AT TIME ZONE 'Asia/Jerusalem',
  TIMESTAMP '2026-12-21 00:00:00' AT TIME ZONE 'Asia/Jerusalem',
  true
)
ON CONFLICT (slug) DO NOTHING;
