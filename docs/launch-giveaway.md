# Launch giveaway

The English and Hebrew pages are at `/giveaway` and `/he/giveaway`. Both use the `launch` campaign. No environment variables are needed beyond the existing database and server configuration.

After approval, apply the giveaway migration through the normal production migration workflow. Add a campaign row using approved dates with an explicit timezone offset. The page displays deadlines in Israel time. With no row, submissions stay closed to entry and the homepage announcement stays hidden.

```sql
INSERT INTO app_auth.giveaways (slug, starts_at, ends_at, announcement_enabled)
VALUES ('launch', '<approved opening with timezone>', '<approved deadline with timezone>', true);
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

Before opening entries, review the dates, final terms, eligibility, privacy notice, retention and prize conditions. Replace placeholder copy in `GiveawayPage.tsx` and preview metadata in `src/routing/giveawayMetadata.ts`. The preview currently uses the existing homepage image at `/og/home.jpg`.
