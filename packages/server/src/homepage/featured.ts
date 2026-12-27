import { timeSampledStage } from "../catalog-timing.js";
import type { ApplicationDatabase } from "../db/client.js";
import {
  HOMEPAGE_TTL_MS,
  homepageFeaturedResponseSchema,
} from "@kartiseret/contracts/homepage-featured";
import { httpUrlSchema } from "@kartiseret/contracts/runtime";
import { sql } from "drizzle-orm";
import {
  getZonedDateTimeParts,
  SHOWTIME_DAY_CUTOFF_MINUTES,
  SHOWTIME_GRACE_PERIOD_MINUTES,
  getCinemaDayDate,
  SHOWTIME_TIME_ZONE,
} from "@kartiseret/contracts/showtime-day";

export function homepageWeekStart(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  const daysSinceThursday = (parsed.getUTCDay() + 3) % 7;
  parsed.setUTCDate(parsed.getUTCDate() - daysSinceThursday);
  return parsed.toISOString().slice(0, 10);
}

export class HomepageFeaturedService {
  constructor(private readonly db: ApplicationDatabase) {}

  private async ticketAvailability(today: string, instant: Date) {
    const clock = getZonedDateTimeParts(SHOWTIME_TIME_ZONE, instant);
    const nowMinute =
      clock.hour * 60 + clock.minute + (clock.date === today ? 0 : 1440);
    // Fast path for ordinary ASCII DNS hosts. Let the existing URL parser
    // decide all other forms (ports, IP literals, international domains).
    const ordinary =
      "^https?://((?!xn--)[a-z0-9-]+[.])+[a-z]{2,63}(/[^[:space:]]*)?$";
    const earliest = Math.max(
      nowMinute - SHOWTIME_GRACE_PERIOD_MINUTES,
      clock.date === today ? 0 : 1440,
    );
    const dayEnd = 1440 + SHOWTIME_DAY_CUTOFF_MINUTES;
    // The date and movie index can find the last day without fetching URLs.
    // A valid ticket on a later date lasts at least until dayEnd, the refresh
    // cap. If the probe is inconclusive, check every eligible day as before.
    const { rows } = await this.db.execute<{
      tmdb_id: number;
      last_minute: number;
      en: string | null;
      he: string | null;
    }>(sql`
      WITH last_days AS (
        SELECT t.tmdb_id, max(t.date_of_showing) AS last_day
        FROM public."finalShowtimes" t
        JOIN public.movie_release_dates r ON r.tmdb_id = t.tmdb_id
        WHERE r.local_release_date >= ${today}::date AND t.date_of_showing >= ${today}::date
        GROUP BY t.tmdb_id
      ), films AS MATERIALIZED (
        SELECT d.tmdb_id, coalesce((
          SELECT t.english_href ~* ${ordinary} OR t.hebrew_href ~* ${ordinary}
          FROM public."finalShowtimes" t
          WHERE d.last_day > ${today}::date
            AND t.tmdb_id = d.tmdb_id AND t.date_of_showing = d.last_day
            AND t.showtime < time '24:00' AND (t.english_href IS NOT NULL OR t.hebrew_href IS NOT NULL)
          LIMIT 1
        ), false) AS future_ticket
        FROM last_days d
      )
      SELECT tmdb_id, ${dayEnd}::int AS last_minute, NULL::text AS en, NULL::text AS he
      FROM films WHERE future_ticket
      UNION ALL
      SELECT f.tmdb_id, detail.last_minute, detail.en, detail.he
      FROM films f
      CROSS JOIN LATERAL (
        -- A failed probe must check earlier dates, but only for this film.
        WITH candidates AS (
          SELECT t.english_href, t.hebrew_href,
            (t.date_of_showing - ${today}::date)*1440 +
            extract(hour from t.showtime)::int*60 + extract(minute from t.showtime)::int AS m
          FROM public."finalShowtimes" t
          WHERE t.tmdb_id = f.tmdb_id AND t.date_of_showing >= ${today}::date
            AND t.showtime < time '24:00' AND (t.english_href IS NOT NULL OR t.hebrew_href IS NOT NULL)
        ), screenings AS MATERIALIZED (
          SELECT english_href, hebrew_href,
            m + CASE WHEN m % 1440 < ${SHOWTIME_DAY_CUTOFF_MINUTES} THEN 1440 ELSE 0 END AS starts
          FROM candidates
        ), last_slot AS (
          SELECT * FROM screenings
          WHERE starts >= ${earliest}
          ORDER BY starts DESC LIMIT 1
        ), confirmed AS MATERIALIZED (
          SELECT starts FROM last_slot
          WHERE english_href ~* ${ordinary} OR hebrew_href ~* ${ordinary}
        ), remaining AS (
          -- Only the latest eligible minute per exact bilingual pair matters.
          SELECT max(starts) AS starts,
            CASE WHEN english_href ~* ${ordinary} OR hebrew_href ~* ${ordinary}
              THEN NULL ELSE ARRAY[english_href, hebrew_href] END AS links
          FROM screenings
          WHERE starts >= ${earliest} AND NOT EXISTS (SELECT FROM confirmed)
          GROUP BY english_href, hebrew_href
        )
        SELECT starts AS last_minute, NULL::text AS en, NULL::text AS he FROM confirmed
        UNION ALL
        SELECT max(starts), links[1], links[2] FROM remaining GROUP BY links
      ) detail
      WHERE NOT f.future_ticket
    `);
    const latest = new Map<string, number>();
    for (const row of rows) {
      if (
        (row.en !== null || row.he !== null) &&
        !httpUrlSchema.safeParse(row.en).success &&
        !httpUrlSchema.safeParse(row.he).success
      )
        continue;
      const id = String(row.tmdb_id);
      latest.set(id, Math.max(latest.get(id) ?? 0, Number(row.last_minute)));
    }
    const minuteStart = Math.floor(instant.getTime() / 60000) * 60000;
    let expiry = dayEnd;
    for (const last of latest.values())
      expiry = Math.min(
        expiry,
        last + SHOWTIME_GRACE_PERIOD_MINUTES + 1,
        (Math.floor(last / 1440) + 1) * 1440,
      );
    let refreshAt = Math.min(
      instant.getTime() + HOMEPAGE_TTL_MS,
      minuteStart + (expiry - nowMinute) * 60000,
    );
    // Never reuse a wall-clock expiry across an Israel DST transition.
    const end = getZonedDateTimeParts(SHOWTIME_TIME_ZONE, new Date(refreshAt));
    if (
      (nowMinute + Math.floor((refreshAt - minuteStart) / 60000)) % 1440 !==
      end.hour * 60 + end.minute
    )
      refreshAt = minuteStart + 60000;
    return { ids: [...latest.keys()].sort(), refreshAt };
  }

  async readRevision() {
    const result = await this.db.execute<{ revision: string }>(
      sql`select revision::text from public.pipeline_catalog_revision where singleton`,
    );
    return result.rows[0]?.revision;
  }

  async canCache(revision: string | undefined) {
    if (!revision) return false;
    try {
      return revision === (await this.readRevision());
    } catch {
      return false;
    }
  }

  // One statement gives the initial revision and public editorial data the
  // same snapshot. Scalar subqueries avoid cartesian products and preserve
  // the response when the current lineup or revision is missing.
  private async readInitial(today: string) {
    const { rows } = await this.db.execute<{
      revision: string | null;
      lineup: unknown;
      highlights: unknown;
      promotions: unknown;
      releases: unknown;
    }>(sql`
      SELECT
        (SELECT revision::text FROM public.pipeline_catalog_revision WHERE singleton) AS revision,
        (SELECT json_build_object(
            'weekStart', week_start, 'nowPlayingIds', now_playing_ids::text[],
            'comingSoonIds', coming_soon_ids::text[])
          FROM public.homepage_featured_weekly_lineups
          WHERE week_start <= ${homepageWeekStart(today)}::date
          ORDER BY week_start DESC LIMIT 1) AS lineup,
        (SELECT json_agg(json_build_object(
            'tmdbId', tmdb_id::text, 'startsOn', starts_on, 'endsOn', ends_on,
            'priority', priority, 'label', label, 'enabled', enabled)
            ORDER BY priority DESC, created_at ASC)
          FROM public.homepage_movie_highlights
          WHERE enabled AND ${today}::date BETWEEN starts_on AND ends_on) AS highlights,
        (SELECT json_agg(json_build_object(
            'id', id, 'title', title, 'body', body, 'startsOn', starts_on,
            'endsOn', ends_on, 'priority', priority, 'ctaLabel', cta_label,
            'ctaHref', cta_href, 'enabled', enabled)
            ORDER BY priority DESC, created_at ASC)
          FROM public.homepage_promotions
          WHERE enabled AND ${today}::date BETWEEN starts_on AND ends_on) AS promotions,
        (SELECT json_object_agg(r.tmdb_id, r.local_release_date)
          FROM public.movie_release_dates r
          JOIN public."finalMovies" m ON m.tmdb_id = r.tmdb_id
          WHERE m.solo_update = false) AS releases
    `);
    return rows[0];
  }

  async readPublic(instant = new Date()) {
    const today = getCinemaDayDate(instant, SHOWTIME_TIME_ZONE);
    const initial = await timeSampledStage("homepage_initial", () =>
      this.readInitial(today),
    );
    // Keep ticket validation in the existing narrow row format. The cache
    // guard must still recheck publication after both reads and rendering.
    const showtimeRows = await timeSampledStage("homepage_tickets", () =>
      this.ticketAvailability(today, instant),
    );
    return homepageFeaturedResponseSchema.parse({
      data: {
        lineup: initial.lineup,
        highlights: initial.highlights ?? [],
        promotions: initial.promotions ?? [],
        ranking: {
          asOf: today,
          revision: initial.revision ?? undefined,
          localReleaseDates: initial.releases ?? {},
          ticketedUpcomingIds: showtimeRows.ids,
          refreshAt: showtimeRows.refreshAt,
        },
      },
      error: null,
    });
  }
}
