# Launch giveaway

The English and Hebrew pages are at `/giveaway` and `/he/giveaway`. Both use the `launch` campaign. No environment variables are needed beyond the existing database and server configuration.

After approval, apply the giveaway migrations through the normal production migration workflow. They create the launch campaign with this schedule in Israel time:

- Opens Monday, December 14, 2026 at 00:00.
- Accepts entries through Sunday, December 20. Closes Monday, December 21 at 00:00.

The homepage announcement appears only during the entry window. The schedule migration preserves any existing campaign configuration. Confirm the launch row after applying the migrations.

```sql
SELECT starts_at AT TIME ZONE 'Asia/Jerusalem' AS opens_local,
       ends_at AT TIME ZONE 'Asia/Jerusalem' AS closes_local,
       announcement_enabled
FROM app_auth.giveaways
WHERE slug = 'launch';
```

Disable the announcement independently or close entries early using privileged database access.

```sql
UPDATE app_auth.giveaways SET announcement_enabled = false WHERE slug = 'launch';
UPDATE app_auth.giveaways SET closed = true WHERE slug = 'launch';
```

After the deadline, run this query in the privileged SQL editor. Use the count and the numbered list from the same result when drawing manually.

```sql
SELECT row_number() OVER (ORDER BY created_at, email) AS entry_number,
       count(*) OVER () AS total_entries,
       email
FROM app_auth.giveaway_entries
WHERE giveaway_slug = 'launch'
ORDER BY created_at, email;
```

After you finish the draw, mark the giveaway complete when you want the public pages to show that it has ended. Delete entrants when the applicable retention period ends. Keep the campaign row so the public status remains available.

```sql
UPDATE app_auth.giveaways SET closed = true, completed = true WHERE slug = 'launch';
DELETE FROM app_auth.giveaway_entries WHERE giveaway_slug = 'launch';
```

Before opening entries, review the final terms, eligibility, privacy notice, retention and prize conditions. Replace placeholder copy in `GiveawayPage.tsx` and preview metadata in `src/routing/giveawayMetadata.ts`. The preview currently uses the existing homepage image at `/og/home.jpg`.
