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
    // One ordinary link at the latest eligible minute proves the final answer.
    // For ambiguous hosts or malformed links, retain every candidate for that
    // film and apply the original bilingual URL validation and grouping.
    const { rows } = await this.db.execute<{
      tmdb_id: number;
      last_minute: number;
      en: string | null;
      he: string | null;
    }>(sql`
      WITH candidates AS (
        SELECT t.tmdb_id, t.english_href, t.hebrew_href,
          (t.date_of_showing - ${today}::date)*1440 +
          extract(hour from t.showtime)::int*60 + extract(minute from t.showtime)::int AS m
        FROM public."finalShowtimes" t
        JOIN public.movie_release_dates r ON r.tmdb_id=t.tmdb_id
        WHERE r.local_release_date >= ${today}::date AND t.date_of_showing >= ${today}::date
          AND t.showtime < time '24:00' AND (t.english_href IS NOT NULL OR t.hebrew_href IS NOT NULL)
      ), screenings AS MATERIALIZED (
        SELECT tmdb_id, english_href, hebrew_href,
          m + CASE WHEN m % 1440 < ${SHOWTIME_DAY_CUTOFF_MINUTES} THEN 1440 ELSE 0 END AS starts
        FROM candidates
      ), last_slot AS (
        SELECT DISTINCT ON (tmdb_id) * FROM screenings
        WHERE starts >= ${earliest}
        ORDER BY tmdb_id, starts DESC
      ), confirmed AS MATERIALIZED (
        SELECT tmdb_id, starts FROM last_slot
        WHERE english_href ~* ${ordinary} OR hebrew_href ~* ${ordinary}
      ), remaining AS (
        SELECT s.*, s.english_href ~* ${ordinary} OR s.hebrew_href ~* ${ordinary} AS ordinary
        FROM screenings s
        WHERE starts >= ${earliest}
          AND NOT EXISTS (SELECT FROM confirmed c WHERE c.tmdb_id = s.tmdb_id)
      )
      SELECT tmdb_id, starts AS last_minute, NULL::text AS en, NULL::text AS he FROM confirmed
      UNION ALL
      SELECT tmdb_id, max(starts) AS last_minute,
        CASE WHEN NOT coalesce(ordinary,false) THEN english_href END AS en,
        CASE WHEN NOT coalesce(ordinary,false) THEN hebrew_href END AS he
      FROM remaining GROUP BY 1, 3, 4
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
    let expiry = 1440 + SHOWTIME_DAY_CUTOFF_MINUTES;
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
