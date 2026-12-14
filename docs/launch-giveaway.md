# Launch giveaway

The English and Hebrew pages are at `/giveaway` and `/he/giveaway`. Both use the `launch` campaign. No environment variables are needed beyond the existing database and server configuration.

After approval, apply the giveaway migrations through the normal production migration workflow. They create the launch campaign with this schedule in Israel time:

- Opens Monday, December 14, 2026 at 00:00.
- Closes Monday, December 21, 2026 at 23:59.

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

The [English terms](https://gist.github.com/jeremyjacob101/2400a18faa794145f98b2984a01590d3) and [Hebrew terms](https://gist.github.com/jeremyjacob101/f2baa12df3f7ee1603417ec69448a23d) allow 72 hours for the winner to reply before a redraw. Delete entrant emails within 30 days of prize delivery.
