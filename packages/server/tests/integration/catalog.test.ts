import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { asc, eq, getTableColumns, getTableName, inArray } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { HomepageFeaturedService } from "../../src/homepage/featured.js";
import { CatalogDatabaseError } from "../../src/catalog/errors.js";
import { DrizzleCatalogRepository } from "../../src/catalog/drizzle-repository.js";
import { DrizzleTicketLinkClickWriter } from "../../src/analytics/ticket-link-clicks.js";
import { TimingClient } from "../../src/db/timing-pool.js";
import { createDatabase } from "../../src/db/client.js";
import * as schema from "../../src/db/schema.js";
import {
  getMovieByPermanentCode,
  getMovieShowtimes,
} from "../../src/public-data/service.js";

const connectionString = process.env.TEST_DATABASE_URL;
const runtimeConnectionString = process.env.DATABASE_URL;
if (!connectionString || !runtimeConnectionString) {
  throw new Error(
    "TEST_DATABASE_URL is required; integration tests never skip.",
  );
}

const testTarget = new URL(connectionString);
const runtimeTarget = new URL(runtimeConnectionString);
if (
  !["localhost", "127.0.0.1", "::1"].includes(testTarget.hostname) ||
  decodeURIComponent(testTarget.pathname.replace(/^\/+/, "")) !==
    "kartiseret_test" ||
  testTarget.port !== runtimeTarget.port ||
  !["localhost", "127.0.0.1", "::1"].includes(runtimeTarget.hostname) ||
  decodeURIComponent(runtimeTarget.pathname.replace(/^\/+/, "")) !==
    "kartiseret_test"
) {
  throw new Error(
    "Integration tests only run against local disposable kartiseret_test.",
  );
}

const runtimeDatabase = createDatabase(runtimeConnectionString, { poolMax: 2 });
const adminDatabase = createDatabase(connectionString, { poolMax: 2 });
const runtimeRepository = new DrizzleCatalogRepository(runtimeDatabase.db);
const app = createApp({
  catalogRepository: runtimeRepository,
  publicDataRepository: runtimeRepository,
});

const expectedTableNames = [
  "movie_notification_events",
  "movie_notification_deliveries",
  "apns_devices",
  "movie_notification_push_deliveries",
  "cities",
  "coming_soon_date_watches",
  "letterboxd_sources",
  "admin_users",
  "allShowtimes",
  "allSoons",
  "allTheques",
  "finalMovies",
  "finalShowtimes",
  "finalSoons",
  "finalThequeMovies",
  "finalTheques",
  "homepage_featured_weekly_lineups",
  "homepage_movie_highlights",
  "homepage_promotions",
  "movieCodes",
  "movie_release_dates",
  "retained_movie_pages",
  "tableFixes",
  "tableSkips",
  "theaters",
  "ticket_alert_preferences",
  "ticket_alert_subscriptions",
  "user_movie_display_preferences",
  "user_wallet_recent_showtime_clicks",
  "ticket_link_clicks",
  "user_wallet_tickets",
  "user_wallet_ticket_qr_codes",
  "userPreferences",
  "utilAvgTime",
  "utilRunLogs",
];

// These private pipeline and operational tables deliberately stay out of
// Drizzle's applicationTables, which is granted to the public API runtime.
const expectedPipelineTableColumns = {
  movie_code_assignments: ["tmdb_id", "movie_code", "assigned_at"],
  archived_movie_ratings_cache: [
    "tmdb_id",
    "provider",
    "provider_identity",
    "rating_values",
    "outcome",
    "reason",
    "source",
    "attempts",
    "attempted_at",
    "checked_at",
  ],
  archived_movie_social_cards: ["tmdb_id", "social_preview_fingerprint"],
  utilAvgTimeHistory: [
    "name",
    "runner_machine",
    "weekday",
    "recent_times",
    "updated_at",
    "transport",
  ],
  tmdb_movie_details_cache: [
    "tmdb_id",
    "response_profile",
    "payload",
    "original_release_date",
    "fetched_at",
    "cache_format_version",
  ],
  letterboxd_event_alerts: [
    "id",
    "user_id",
    "tmdb_id",
    "event_key",
    "event_type",
    "event_payload",
    "status",
    "created_at",
    "delivery_id",
    "delivery_attempts",
    "last_delivery_attempt_at",
    "last_delivery_error",
    "notified_at",
    "resend_email_id",
  ],
  letterboxd_source_films: [
    "source_id",
    "user_id",
    "letterboxd_slug",
    "title",
    "release_year",
    "tmdb_id",
    "first_seen_at",
    "last_seen_at",
    "removed_at",
    "needs_baseline",
  ],
  pipeline_publications: [
    "publication_id",
    "category",
    "run_id",
    "fingerprint",
    "part_count",
    "status",
    "revision",
    "created_at",
    "completed_at",
  ],
  pipeline_publication_parts: ["publication_id", "part", "payload"],
  pipeline_scrape_snapshots: [
    "snapshot_id",
    "run_id",
    "attempt",
    "table_name",
    "source_name",
    "cinema",
    "status",
    "row_count",
    "failure_reason",
    "started_at",
    "completed_at",
  ],
  pipeline_publication_checkpoints: [
    "category",
    "snapshot_id",
    "input_fingerprint",
    "phase",
    "has_unresolved",
    "started_at",
    "updated_at",
    "completed_at",
  ],
} as const;

interface PhysicalColumn {
  table_name: string;
  column_name: string;
  formatted_type: string;
  is_nullable: boolean;
  has_default: boolean;
}

function normalizeSqlType(type: string): string {
  return type
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/(time|timestamp)\(6\)/g, "$1")
    .replace(/(time|timestamp) \(6\)/g, "$1")
    .replace(/(time|timestamp)(\(\d+\))? without time zone/g, "$1$2")
    .replaceAll(", ", ",");
}

describe("recyclable movie URLs", () => {
  it("uses the cinema day and minute-based grace period for screening visibility", async () => {
    const { rows } = await runtimeDatabase.pool.query<{ visible: boolean }>(`
      SELECT public.is_visible_cinema_showtime(date '2026-12-08', showtime, local_now) AS visible
      FROM (VALUES
        (1, time '00:30', timestamp '2026-12-08 23:20'),
        (2, time '00:30', timestamp '2026-12-09 00:45:59'),
        (3, time '00:30', timestamp '2026-12-09 00:46'),
        (4, time '01:05', timestamp '2026-12-08 23:20'),
        (5, time '23:55', timestamp '2026-12-09 00:05')
      ) AS cases(position, showtime, local_now)
      ORDER BY position
    `);
    expect(rows.map(({ visible }) => visible)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("resolves one code in one statement with publication isolation and stable movie ordering", async () => {
    const id = 198754311;
    const code = "Nq7";
    try {
      await adminDatabase.pool.query(
        'INSERT INTO public."movieCodes" (tmdb_id,movie_code) VALUES ($1,$2)',
        [id, code],
      );
      await adminDatabase.db.insert(schema.finalMovies).values({
        tmdbId: id,
        englishTitle: "Current",
        releaseYear: 2027n,
        genres: ["Drama"],
        soloUpdate: false,
      });
      const soon = {
        tmdbId: id,
        hebrewTitle: "ראשון",
        releaseDate: "2032-01-02",
        popularity: 10,
        soloUpdate: false,
      };
      await adminDatabase.db.insert(schema.finalSoons).values([
        {
          ...soon,
          englishTitle: "Hidden",
          releaseDate: "2032-01-01",
          soloUpdate: true,
        },
        {
          ...soon,
          englishTitle: "Later",
          releaseDate: "2032-01-03",
          popularity: 100,
        },
        { ...soon, englishTitle: "Unranked", popularity: null },
        {
          ...soon,
          englishTitle: "Same rank",
          id: "00000000-0000-0000-0000-000019875435",
        },
        {
          ...soon,
          englishTitle: "Winner",
          id: "00000000-0000-0000-0000-000019875434",
        },
      ]);
      const read = () => runtimeRepository.findMovieSourcesByCode(code);
      await runtimeRepository.readSnapshot(async () => {
        const calls = vi.spyOn(TimingClient.prototype, "query");
        const result = await read().finally(() => {
          const count = calls.mock.calls.length;
          calls.mockRestore();
          expect(count).toBe(1);
        });
        expect(result?.tmdbId).toBe(String(id));
        expect(result?.nowPlaying).toEqual(
          await runtimeRepository.findNowPlayingMovieById(String(id)),
        );
        expect(result?.comingSoon).toEqual(
          await runtimeRepository.findComingSoonMovieById(String(id)),
        );
        expect(result?.comingSoon).toMatchObject({
          englishTitle: "Winner",
          hebrewTitle: "ראשון",
        });
        expect(result?.retained).toBeNull();
        await expect(
          getMovieByPermanentCode(runtimeRepository, code),
        ).resolves.toMatchObject({
          isComingSoon: false,
          movie: { tmdbId: String(id), title: "Current" },
        });
        await adminDatabase.pool.query(
          'UPDATE public."finalMovies" SET solo_update=true WHERE tmdb_id=$1',
          [id],
        );
        expect((await read())?.nowPlaying).toEqual(result?.nowPlaying);
      });
      await expect(
        runtimeRepository.readSnapshot(() =>
          getMovieByPermanentCode(runtimeRepository, code),
        ),
      ).resolves.toMatchObject({
        isComingSoon: true,
        movie: { tmdbId: String(id), title: "Winner" },
      });
      await adminDatabase.pool.query(
        'UPDATE public."finalSoons" SET solo_update=true WHERE tmdb_id=$1',
        [id],
      );
      await adminDatabase.pool.query(
        "INSERT INTO public.retained_movie_pages(tmdb_id,title,inactive_since) VALUES ($1,null,now()-interval '59 days') ON CONFLICT (tmdb_id) DO UPDATE SET title=null, inactive_since=excluded.inactive_since",
        [id],
      );
      const inactive = await runtimeRepository.readSnapshot(read);
      expect(inactive).toMatchObject({
        nowPlaying: null,
        comingSoon: null,
        retained: { title: null, inactiveSince: expect.any(Date) },
      });
      await adminDatabase.pool.query(
        "UPDATE public.retained_movie_pages SET title='Retained',release_year=2026 WHERE tmdb_id=$1",
        [id],
      );
      await expect(
        getMovieByPermanentCode(runtimeRepository, code),
      ).resolves.toMatchObject({
        isComingSoon: false,
        movie: { title: "Retained", noCurrentShowtimes: true },
      });
      await adminDatabase.pool.query(
        "UPDATE public.retained_movie_pages SET inactive_since=now()-interval '60 days' WHERE tmdb_id=$1",
        [id],
      );
      await expect(runtimeRepository.readSnapshot(read)).resolves.toBeNull();
    } finally {
      await adminDatabase.pool.query(
        'DELETE FROM public."finalMovies" WHERE tmdb_id=$1',
        [id],
      );
      await adminDatabase.pool.query(
        'DELETE FROM public."finalSoons" WHERE tmdb_id=$1',
        [id],
      );
      await adminDatabase.pool.query(
        "DELETE FROM public.retained_movie_pages WHERE tmdb_id=$1",
        [id],
      );
      await adminDatabase.pool.query(
        'DELETE FROM public."movieCodes" WHERE tmdb_id=$1',
        [id],
      );
      await adminDatabase.pool.query(
        "DELETE FROM public.movie_code_assignments WHERE tmdb_id=$1",
        [id],
      );
    }
  });

  it("bounds sitemap retention to useful, unexpired owners", async () => {
    const id = 9900213n;
    const code = "Gq3";
    const since = new Date("2026-01-01T00:00:00Z");
    await adminDatabase.db
      .insert(schema.movieCodes)
      .values({ tmdbId: id, movieCode: code });
    try {
      await adminDatabase.db
        .insert(schema.retainedMoviePages)
        .values({ tmdbId: id, title: "Archived", inactiveSince: since })
        .onConflictDoUpdate({
          target: schema.retainedMoviePages.tmdbId,
          set: {
            title: "Archived",
            inactiveSince: since,
            releaseYear: null,
            posterPath: null,
          },
        });
      const retained = async (days: number) =>
        (
          await runtimeRepository.listInactiveMovieCodes(
            new Date(since.getTime() + days * 86400000),
          )
        ).find((row) => row.code === code)?.retained;
      expect(await retained(59)).toBe(false);
      await adminDatabase.pool.query(
        "UPDATE public.retained_movie_pages SET release_year=1984 WHERE tmdb_id=$1",
        [id],
      );
      expect(await retained(59)).toBe(true);
      expect(await retained(60)).toBe(false);
    } finally {
      await adminDatabase.pool.query(
        'DELETE FROM public."movieCodes" WHERE tmdb_id=$1',
        [id],
      );
      await adminDatabase.pool.query(
        "DELETE FROM public.retained_movie_pages WHERE tmdb_id=$1",
        [id],
      );
    }
  });

  it("projects only cached public details for a legacy retained page", async () => {
    const id = 9900136;
    try {
      await adminDatabase.pool.query(
        `INSERT INTO public.tmdb_movie_details_cache(tmdb_id,response_profile,payload,cache_format_version,fetched_at)
        VALUES ($1,'en-US:external_ids,credits,videos:v1',$2,1,now())`,
        [
          id,
          JSON.stringify({
            id,
            title: "Old",
            original_title: "Old",
            external_ids: { imdb_id: "tt1234567" },
            credits: { crew: [] },
            genres: [{ name: "Drama" }],
            runtime: 91,
            videos: {
              results: [
                { site: "YouTube", type: "Trailer", key: "abcdefghijk" },
              ],
            },
            private_data: "never return",
          }),
        ],
      );
      await adminDatabase.pool.query(
        "INSERT INTO public.retained_movie_pages(tmdb_id,title,inactive_since) VALUES ($1,'Old',now())",
        [id],
      );
      // Simulate a deployment still on the pre-migration schema.
      await adminDatabase.pool.query(
        "ALTER FUNCTION public.retained_movie_extras(bigint) RENAME TO extras_not_installed",
      );
      try {
        const legacy = await runtimeRepository.readSnapshot(() =>
          runtimeRepository.findRetainedMovieById(String(id)),
        );
        expect(legacy).toMatchObject({
          title: "Old",
          details: null,
          hePosterPath: null,
          backdropPath: null,
        });
      } finally {
        await adminDatabase.pool.query(
          "ALTER FUNCTION public.extras_not_installed(bigint) RENAME TO retained_movie_extras",
        );
      }
      const row = await runtimeRepository.readSnapshot(() =>
        runtimeRepository.findRetainedMovieById(String(id)),
      );
      expect(row?.details).toEqual({
        runtime: 91,
        genres: ["Drama"],
        imdb_id: "tt1234567",
        en_trailer: "abcdefghijk",
      });
      await expect(
        runtimeDatabase.pool.query(
          "SELECT payload FROM public.tmdb_movie_details_cache",
        ),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await adminDatabase.pool.query(
        "DELETE FROM public.retained_movie_pages WHERE tmdb_id=$1",
        [id],
      );
      await adminDatabase.pool.query(
        "DELETE FROM public.tmdb_movie_details_cache WHERE tmdb_id=$1",
        [id],
      );
    }
  });

  it("serializes competing allocations and hides a reserved owner from public lookups", async () => {
    const first = await adminDatabase.pool.connect();
    const second = await adminDatabase.pool.connect();
    const insert =
      "INSERT INTO public.\"movieCodes\"(tmdb_id,movie_code) VALUES ($1, 'Zq8')";
    try {
      await first.query("BEGIN");
      await first.query(insert, [9900133]);
      const loser = expect(
        second.query(insert, [9900134]),
      ).rejects.toMatchObject({ code: "23505" });
      await first.query("COMMIT");
      await loser;
      expect(await runtimeRepository.findMovieCodeByCode("Zq8")).toBe(
        "9900133",
      );
      await first.query(
        "INSERT INTO public.retained_movie_pages(tmdb_id,inactive_since) VALUES (9900133,now()-interval '61 days')",
      );
      expect(await runtimeRepository.findMovieCodeByCode("Zq8")).toBeNull();
      expect((await runtimeRepository.findMovieCodes(["9900133"])).size).toBe(
        0,
      );
    } finally {
      await first.query("ROLLBACK");
      await first.query(
        "DELETE FROM public.retained_movie_pages WHERE tmdb_id=9900133",
      );
      await first.query(
        'DELETE FROM public."movieCodes" WHERE tmdb_id IN (9900133,9900134)',
      );
      await first.query(
        "DELETE FROM public.movie_code_assignments WHERE tmdb_id IN (9900133,9900134)",
      );
      first.release();
      second.release();
    }
  });

  it("keeps the page for 60 days, restarts the clock for new screenings, and records reuse", async () => {
    const client = await adminDatabase.pool.connect();
    const oldId = 9900131;
    const newId = 9900132;
    const code = "Zq7";
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO public."finalMovies" (tmdb_id, english_title, runtime, backdrop, en_trailer, genres)
         VALUES ($1, 'Retained film',111,'/backdrop','abcdefghijk',ARRAY['Drama'])`,
        [oldId],
      );
      await client.query(
        `INSERT INTO public."movieCodes" (tmdb_id, movie_code) VALUES ($1, $2)`,
        [oldId, code],
      );
      await client.query("SELECT public.refresh_movie_url_retention()");
      await client.query(
        `DELETE FROM public."finalMovies" WHERE tmdb_id = $1`,
        [oldId],
      );
      await client.query(
        `UPDATE public.retained_movie_pages SET inactive_since = now() - interval '59 days'
          WHERE tmdb_id = $1`,
        [oldId],
      );
      await client.query("SELECT public.refresh_movie_url_retention()");
      expect(
        (
          await client.query(
            "SELECT public.retained_movie_extras($1) AS details, backdrop_path FROM public.retained_movie_pages WHERE tmdb_id=$1",
            [oldId],
          )
        ).rows[0],
      ).toMatchObject({
        details: { runtime: 111, en_trailer: "abcdefghijk", genres: ["Drama"] },
        backdrop_path: "/backdrop",
      });
      const retained = await client.query(
        "SELECT title, inactive_since FROM public.retained_movie_pages WHERE tmdb_id = $1",
        [oldId],
      );
      expect(retained.rows[0]).toEqual({
        title: "Retained film",
        inactive_since: expect.any(Date),
      });

      const showtime = await client.query(
        `INSERT INTO public."finalShowtimes" (tmdb_id, date_of_showing, showtime)
         VALUES ($1, current_date + 1, '20:00') RETURNING id`,
        [oldId],
      );
      // A single successful category reactivates the movie without waiting
      // for the full-run retention reconciliation.
      const publication = await client.query(
        `INSERT INTO public.pipeline_publications
          (publication_id, category, run_id, fingerprint, part_count)
         VALUES (gen_random_uuid(), 'nowplayings', 9900131, repeat('a', 64), 1)
         RETURNING publication_id`,
      );
      await client.query(
        "UPDATE public.pipeline_publications SET status = 'applied' WHERE publication_id = $1",
        [publication.rows[0].publication_id],
      );
      expect(
        (
          await client.query(
            "SELECT inactive_since FROM public.retained_movie_pages WHERE tmdb_id = $1",
            [oldId],
          )
        ).rows[0],
      ).toEqual({ inactive_since: null });

      await client.query(`DELETE FROM public."finalShowtimes" WHERE id = $1`, [
        showtime.rows[0].id,
      ]);
      await client.query("SELECT public.refresh_movie_url_retention()");
      await client.query(
        `UPDATE public.retained_movie_pages SET inactive_since = now() - interval '60 days'
          WHERE tmdb_id = $1`,
        [oldId],
      );
      await client.query("SELECT public.refresh_movie_url_retention()");
      const ownership = async () =>
        (
          await client.query(
            'SELECT movie_code FROM public."movieCodes" WHERE tmdb_id=$1',
            [oldId],
          )
        ).rows[0]?.movie_code;
      expect(await ownership()).toBe(code);
      expect(
        (
          await client.query(
            "SELECT title,poster_path,details,backdrop_path,public.retained_movie_extras(tmdb_id) AS extras FROM public.retained_movie_pages WHERE tmdb_id=$1",
            [oldId],
          )
        ).rows[0],
      ).toEqual({
        title: null,
        poster_path: null,
        details: null,
        backdrop_path: null,
        extras: null,
      });
      for (const statement of [
        `INSERT INTO public."movieCodes"(tmdb_id,movie_code) VALUES (${newId},'Zq7')`,
        `DELETE FROM public."movieCodes" WHERE tmdb_id=${oldId}`,
        `UPDATE public."movieCodes" SET tmdb_id=${newId} WHERE tmdb_id=${oldId}`,
      ]) {
        await client.query("SAVEPOINT blocked");
        await expect(client.query(statement)).rejects.toMatchObject({
          code: expect.stringMatching(/^235(05|14)$/),
        });
        await client.query("ROLLBACK TO blocked");
      }
      await client.query(
        `INSERT INTO public."finalShowtimes"(tmdb_id,date_of_showing,showtime) VALUES ($1,current_date+1,'19:00')`,
        [oldId],
      );
      await client.query("SELECT public.refresh_movie_url_retention()");
      expect(await ownership()).toBe(code);
      expect(
        (
          await client.query(
            "SELECT inactive_since FROM public.retained_movie_pages WHERE tmdb_id=$1",
            [oldId],
          )
        ).rows[0].inactive_since,
      ).toBeNull();
      await client.query(
        'DELETE FROM public."finalShowtimes" WHERE tmdb_id=$1',
        [oldId],
      );
      await client.query("SELECT public.refresh_movie_url_retention()");
      expect(
        (
          await client.query(
            "SELECT inactive_since >= now() AS restarted FROM public.retained_movie_pages WHERE tmdb_id=$1",
            [oldId],
          )
        ).rows[0].restarted,
      ).toBe(true);
      // A single statement fixes statement_timestamp for both clock and refresh.
      for (const ms of [-1, 0, 1]) {
        await client.query(`DO $$ BEGIN
          UPDATE public.retained_movie_pages SET inactive_since=statement_timestamp() - interval '2160 hours' - (${ms}) * interval '1 millisecond'
          WHERE tmdb_id=${oldId};
          PERFORM public.refresh_movie_url_retention();
        END $$`);
        expect(await ownership()).toBe(ms < 0 ? code : undefined);
      }
      expect(
        (
          await client.query(
            "SELECT tmdb_id FROM public.retained_movie_pages WHERE tmdb_id = $1",
            [oldId],
          )
        ).rowCount,
      ).toBe(0);

      await client.query(
        `INSERT INTO public."movieCodes" (tmdb_id, movie_code) VALUES ($1, $2)`,
        [newId, code],
      );
      await client.query(
        'INSERT INTO public."movieCodes"(tmdb_id,movie_code) VALUES ($1,$2)',
        [oldId, "Zq9"],
      );
      expect(await ownership()).toBe("Zq9");
      const history = await client.query(
        "SELECT tmdb_id FROM public.movie_code_assignments WHERE movie_code = $1 ORDER BY assigned_at",
        [code],
      );
      expect(history.rows.map(({ tmdb_id }) => Number(tmdb_id))).toEqual([
        oldId,
        newId,
      ]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describe("PostgreSQL 17 integration", () => {
  beforeAll(async () => {
    await Promise.all([
      runtimeDatabase.pool.query("SELECT 1"),
      adminDatabase.pool.query("SELECT 1"),
    ]);
  });

  afterAll(async () => {
    await Promise.all([runtimeDatabase.close(), adminDatabase.close()]);
  });

  it("reads featured data in two statements and rechecks publication separately", async () => {
    const svc = new HomepageFeaturedService(runtimeDatabase.db);
    const highlights = [9100305, 9100306, 9100307, 9100308, 9100309];
    const ids = [
      "00000000-0000-4000-8000-000000000295",
      "00000000-0000-4000-8000-000000000296",
    ];
    const today = "2026-12-04";
    try {
      await adminDatabase.db.insert(schema.homepageMovieHighlights).values(
        highlights.map((tmdbId, i) => ({
          tmdbId,
          priority: i === 2 ? 9 : 5,
          label: i === 1 ? "kids" : null,
          startsOn: "2026-12-03",
          endsOn: i === 4 ? "2026-12-03" : today,
          enabled: i !== 3,
          createdAt: new Date(Date.UTC(2026, 11, 2, 10, 5 - i)),
        })),
      );
      await adminDatabase.db.insert(schema.homepagePromotions).values(
        ids.map((id, i) => ({
          id,
          title: "הקרנה",
          body: "Movie & festival",
          startsOn: today,
          endsOn: today,
          priority: i === 0 ? -10 : 1,
          ctaLabel: i === 0 ? null : "Read",
          ctaHref: i === 0 ? null : "/he/movies",
        })),
      );
      const queries = vi.spyOn(runtimeDatabase.pool, "query");
      try {
        const { data } = await svc.readPublic(new Date("2026-12-04T10:00:00Z"));
        expect(queries).toHaveBeenCalledTimes(2);
        const chosen = data.highlights.filter((x) =>
          highlights.includes(Number(x.tmdbId)),
        );
        expect(chosen.map((x) => x.tmdbId)).toEqual([
          "9100307",
          "9100306",
          "9100305",
        ]);
        expect(chosen[1]).toMatchObject({
          label: "kids",
          priority: 5,
          endsOn: today,
        });
        expect(chosen[2].label).toBeNull();
        expect(data.promotions.filter((x) => ids.includes(x.id))).toEqual([
          {
            id: ids[1],
            title: "הקרנה",
            body: "Movie & festival",
            startsOn: today,
            endsOn: today,
            enabled: true,
            priority: 1,
            ctaLabel: "Read",
            ctaHref: "/he/movies",
          },
          {
            id: ids[0],
            title: "הקרנה",
            body: "Movie & festival",
            startsOn: today,
            endsOn: today,
            enabled: true,
            priority: -10,
            ctaLabel: null,
            ctaHref: null,
          },
        ]);
        expect(data.ranking?.revision).toBeTruthy();
        expect(await svc.canCache(data.ranking?.revision)).toBe(true);
        expect(queries).toHaveBeenCalledTimes(3);
        expect(await svc.canCache("different-publication")).toBe(false);
        expect(await svc.canCache(undefined)).toBe(false);
      } finally {
        queries.mockRestore();
      }
    } finally {
      await adminDatabase.db
        .delete(schema.homepagePromotions)
        .where(inArray(schema.homepagePromotions.id, ids));
      await adminDatabase.db
        .delete(schema.homepageMovieHighlights)
        .where(inArray(schema.homepageMovieHighlights.tmdbId, highlights));
    }
  });

  it("keeps the last featured lineup and follows the cinema-day cutoff for offers", async () => {
    const previousWeek = "2026-11-12";
    const futureWeek = "2026-11-26";
    const offerId = "00000000-0000-4000-8000-000000000287";
    const featured = new HomepageFeaturedService(runtimeDatabase.db);

    try {
      await adminDatabase.db
        .insert(schema.homepageFeaturedWeeklyLineups)
        .values([
          { weekStart: previousWeek, nowPlayingIds: [101], comingSoonIds: [] },
          { weekStart: futureWeek, nowPlayingIds: [202], comingSoonIds: [] },
        ]);
      await adminDatabase.db.insert(schema.homepagePromotions).values({
        id: offerId,
        title: "Wednesday offer",
        body: "Late screenings are included.",
        startsOn: "2026-11-18",
        endsOn: "2026-11-18",
      });

      // Thursday at 00:30 in Jerusalem still belongs to Wednesday's cinema day.
      const beforeCutoff = await featured.readPublic(
        new Date("2026-11-18T22:30:00Z"),
      );
      expect(beforeCutoff.data.promotions.map(({ id }) => id)).toContain(
        offerId,
      );
      const afterCutoff = await featured.readPublic(
        new Date("2026-11-18T23:05:00Z"),
      );
      expect(afterCutoff.data.promotions.map(({ id }) => id)).not.toContain(
        offerId,
      );
      expect(afterCutoff.data.lineup).toMatchObject({
        weekStart: previousWeek,
        nowPlayingIds: ["101"],
      });
    } finally {
      await adminDatabase.db
        .delete(schema.homepagePromotions)
        .where(eq(schema.homepagePromotions.id, offerId));
      await adminDatabase.db
        .delete(schema.homepageFeaturedWeeklyLineups)
        .where(
          inArray(schema.homepageFeaturedWeeklyLineups.weekStart, [
            previousWeek,
            futureWeek,
          ]),
        );
    }
  });

  it("keeps the latest valid presale minute across tied, malformed and nonstandard ticket links", async () => {
    const featured = new HomepageFeaturedService(runtimeDatabase.db);
    const ids = [9100291, 9100292, 9100293, 9100294, 9100295];
    const ticket = "https://tickets.example.test/presale";
    const slot = (
      tmdbId: number,
      showtime: string,
      englishHref: string | null,
      hebrewHref: string | null = null,
    ) => ({
      tmdbId,
      dateOfShowing: "2026-11-22",
      showtime,
      englishHref,
      hebrewHref,
    });
    try {
      await adminDatabase.db
        .insert(schema.movieReleaseDates)
        .values(
          ids.map((tmdbId) => ({ tmdbId, localReleaseDate: "2026-11-23" })),
        );
      await adminDatabase.db
        .insert(schema.finalShowtimes)
        .values([
          slot(9100291, "00:45", ticket),
          slot(9100291, "01:02", "invalid"),
          slot(9100292, "01:02", "invalid"),
          slot(9100292, "01:02", null, ticket),
          slot(9100293, "01:02", "https://localhost:8443/t"),
          slot(9100294, "01:02", null),
          slot(9100294, "01:04", "not a ticket"),
          slot(9100295, "00:45", ticket),
          slot(9100295, "01:02", ticket),
        ]);
      const selected = async (instant: string) => {
        const { data } = await featured.readPublic(new Date(instant));
        return ids.filter((id) =>
          data.ranking?.ticketedUpcomingIds.includes(String(id)),
        );
      };
      expect(await selected("2026-11-22T23:00:59Z")).toEqual([
        9100291, 9100292, 9100293, 9100295,
      ]);
      expect(await selected("2026-11-22T23:01:00Z")).toEqual([
        9100292, 9100293, 9100295,
      ]);
    } finally {
      await adminDatabase.db
        .delete(schema.finalShowtimes)
        .where(inArray(schema.finalShowtimes.tmdbId, ids));
      await adminDatabase.db
        .delete(schema.movieReleaseDates)
        .where(inArray(schema.movieReleaseDates.tmdbId, ids));
    }
  });

  it("expires repeated bilingual ticket links by the last valid minute per film", async () => {
    const featured = new HomepageFeaturedService(runtimeDatabase.db);
    const ids = [9100311, 9100312, 9100313, 9100314, 9100315, 9100316, 9100317];
    const port = "https://localhost:8443/book";
    const ordinary = "https://tickets.example.test/book";
    const slot = (
      tmdbId: number,
      showtime: string,
      englishHref: string | null,
      hebrewHref: string | null,
      dateOfShowing = "2026-11-22",
    ) => ({
      tmdbId,
      dateOfShowing,
      showtime,
      englishHref,
      hebrewHref,
    });
    try {
      await adminDatabase.db
        .insert(schema.movieReleaseDates)
        .values(
          ids.map((tmdbId) => ({ tmdbId, localReleaseDate: "2026-11-23" })),
        );
      await adminDatabase.db
        .insert(schema.finalShowtimes)
        .values([
          slot(9100311, "21:07", "bad", port),
          slot(9100311, "21:10", "bad", port),
          slot(9100311, "21:55", "bad", "bad"),
          slot(9100312, "21:07", "bad", port),
          slot(9100313, "21:09", port, null),
          slot(9100313, "21:11", port, null),
          slot(9100313, "21:55", "bad", null),
          slot(9100314, "21:30", null, "bad"),
          slot(9100314, "21:55", null, "bad"),
          slot(9100315, "01:05", null, ordinary, "2026-11-23"),
          slot(9100316, "21:07", ordinary, null),
          slot(9100316, "19:30", "bad", null, "2026-11-23"),
          slot(9100317, "24:00", ordinary, null, "2026-11-23"),
        ]);

      const check = async (
        at: string,
        expected: number[],
        expires?: string,
      ) => {
        const { data } = await featured.readPublic(
          new Date(`2026-11-22T${at}Z`),
        );
        expect(
          ids.filter((id) =>
            data.ranking?.ticketedUpcomingIds.includes(String(id)),
          ),
        ).toEqual(expected);
        if (expires)
          expect(data.ranking?.refreshAt).toBe(
            Date.parse(`2026-11-22T${expires}Z`),
          );
      };
      await check(
        "19:22:59",
        [9100311, 9100312, 9100313, 9100315, 9100316],
        "19:23:00",
      );
      await check("19:23:00", [9100311, 9100313, 9100315], "19:26:00");
      await check("19:26:00", [9100313, 9100315], "19:27:00");
      await check("19:27:00", [9100315]);
      await check("23:04:59", [9100315], "23:05:00");
    } finally {
      await adminDatabase.db
        .delete(schema.finalShowtimes)
        .where(inArray(schema.finalShowtimes.tmdbId, ids));
      await adminDatabase.db
        .delete(schema.movieReleaseDates)
        .where(inArray(schema.movieReleaseDates.tmdbId, ids));
    }
  });

  it("supplies homepage ranking dates and only counts current ticket-linked screenings", async () => {
    const featured = new HomepageFeaturedService(runtimeDatabase.db);
    const released = 9100280;
    const presale = 9100281;
    const expired = 9100282;
    const missingTicketLink = 9100283;
    const upcoming = [presale, expired, missingTicketLink];
    const allIds = [released, ...upcoming];
    const ticketUrl = "https://tickets.example.test/presale";

    try {
      await adminDatabase.db.insert(schema.finalMovies).values({
        tmdbId: released,
        englishTitle: "New release",
      });
      await adminDatabase.db.insert(schema.movieReleaseDates).values({
        tmdbId: released,
        localReleaseDate: "2026-11-18",
      });
      await adminDatabase.db.insert(schema.finalSoons).values(
        upcoming.map((tmdbId) => ({
          tmdbId,
          englishTitle: "Upcoming film",
          hebrewTitle: "Upcoming film",
          releaseDate: "2026-12-22",
        })),
      );
      await adminDatabase.db.insert(schema.finalShowtimes).values([
        {
          tmdbId: presale,
          dateOfShowing: "2026-11-22",
          showtime: "00:45",
          hebrewHref: ticketUrl,
        },
        {
          tmdbId: presale,
          dateOfShowing: "2026-11-22",
          showtime: "00:40",
          englishHref: "https://localhost:8443/booking",
        },
        {
          tmdbId: expired,
          dateOfShowing: "2026-11-22",
          showtime: "20:00",
          englishHref: ticketUrl,
        },
        {
          tmdbId: missingTicketLink,
          dateOfShowing: "2026-12-22",
          showtime: "20:00",
          englishHref: "not a ticket link",
        },
      ]);

      const { data } = await featured.readPublic(
        new Date("2026-11-22T22:30:00Z"),
      );
      expect(data.ranking?.asOf).toBe("2026-11-22");
      expect(data.ranking?.localReleaseDates[String(released)]).toBe(
        "2026-11-18",
      );
      expect(
        data.ranking?.ticketedUpcomingIds.filter(
          (id) => id === String(presale),
        ),
      ).toHaveLength(1);
      expect(data.ranking?.refreshAt).toBe(Date.parse("2026-11-22T23:01:00Z"));
      const boundary = await featured.readPublic(
        new Date("2026-11-22T23:00:59Z"),
      );
      expect(boundary.data.ranking?.ticketedUpcomingIds).toContain(
        String(presale),
      );
      const after = await featured.readPublic(new Date("2026-11-22T23:01:00Z"));
      expect(after.data.ranking?.ticketedUpcomingIds).not.toContain(
        String(presale),
      );
      expect(data.ranking?.ticketedUpcomingIds).not.toContain(String(expired));
      expect(data.ranking?.ticketedUpcomingIds).not.toContain(
        String(missingTicketLink),
      );
    } finally {
      await adminDatabase.db
        .delete(schema.finalShowtimes)
        .where(inArray(schema.finalShowtimes.tmdbId, upcoming));
      await adminDatabase.db
        .delete(schema.finalSoons)
        .where(inArray(schema.finalSoons.tmdbId, upcoming));
      await adminDatabase.db
        .delete(schema.finalMovies)
        .where(eq(schema.finalMovies.tmdbId, released));
      await adminDatabase.db
        .delete(schema.movieReleaseDates)
        .where(inArray(schema.movieReleaseDates.tmdbId, allIds));
    }
  });

  it("maps application tables and accounts for private pipeline tables", async () => {
    const mappedTables = Object.values(schema.applicationTables);
    expect(mappedTables.map((table) => getTableName(table)).sort()).toEqual(
      [...expectedTableNames].sort(),
    );

    const { rows } = await adminDatabase.pool.query<PhysicalColumn>(`
      SELECT
        c.relname AS table_name,
        a.attname AS column_name,
        pg_catalog.format_type(a.atttypid, a.atttypmod) AS formatted_type,
        NOT a.attnotnull AS is_nullable,
        d.adbin IS NOT NULL AS has_default
      FROM pg_catalog.pg_attribute AS a
      JOIN pg_catalog.pg_class AS c ON c.oid = a.attrelid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      LEFT JOIN pg_catalog.pg_attrdef AS d
        ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE n.nspname = 'public'
        AND c.relkind IN ('r', 'p')
        AND a.attnum > 0
        AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum
    `);

    const physicalTables = new Map<string, PhysicalColumn[]>();
    for (const column of rows) {
      const tableColumns = physicalTables.get(column.table_name) ?? [];
      tableColumns.push(column);
      physicalTables.set(column.table_name, tableColumns);
    }

    expect([...physicalTables.keys()].sort()).toEqual(
      [
        ...expectedTableNames,
        "pipeline_catalog_revision",
        ...Object.keys(expectedPipelineTableColumns),
      ].sort(),
    );

    for (const [tableName, expectedColumns] of Object.entries(
      expectedPipelineTableColumns,
    )) {
      expect(
        physicalTables
          .get(tableName)
          ?.map((column) => column.column_name)
          .sort(),
        `${tableName} columns`,
      ).toEqual([...expectedColumns].sort());
    }

    for (const table of mappedTables) {
      const tableName = getTableName(table);
      const mappedColumns = Object.values(getTableColumns(table));
      const actualColumns = physicalTables.get(tableName) ?? [];
      expect(
        mappedColumns.map((column) => column.name).sort(),
        `${tableName} column names`,
      ).toEqual(actualColumns.map((column) => column.column_name).sort());

      const actualByName = new Map(
        actualColumns.map((column) => [column.column_name, column]),
      );
      for (const mapped of mappedColumns) {
        const actual = actualByName.get(mapped.name);
        expect(
          actual,
          `${tableName}.${mapped.name} exists in SQL`,
        ).toBeDefined();
        expect(
          normalizeSqlType(mapped.getSQLType()),
          `${tableName}.${mapped.name} SQL type`,
        ).toBe(normalizeSqlType(actual?.formatted_type ?? ""));
        expect(mapped.notNull, `${tableName}.${mapped.name} nullability`).toBe(
          !actual?.is_nullable,
        );
        expect(mapped.hasDefault, `${tableName}.${mapped.name} default`).toBe(
          actual?.has_default,
        );
      }

      const tableConfig = getTableConfig(table);
      const mappedPrimaryKeys = [
        ...mappedColumns
          .filter((column) => column.primary)
          .map((column) => column.name),
        ...tableConfig.primaryKeys.flatMap((key) =>
          key.columns.map((column) => column.name),
        ),
      ];
      const { rows: primaryKeys } = await adminDatabase.pool.query<{
        column_name: string;
      }>(
        `
          SELECT a.attname AS column_name
          FROM pg_catalog.pg_constraint AS constraint_row
          JOIN pg_catalog.pg_class AS c ON c.oid = constraint_row.conrelid
          JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
          CROSS JOIN LATERAL unnest(constraint_row.conkey)
            WITH ORDINALITY AS key_column(attnum, position)
          JOIN pg_catalog.pg_attribute AS a
            ON a.attrelid = c.oid AND a.attnum = key_column.attnum
          WHERE n.nspname = 'public'
            AND c.relname = $1
            AND constraint_row.contype = 'p'
          ORDER BY key_column.position
        `,
        [tableName],
      );
      expect(mappedPrimaryKeys.sort(), `${tableName} primary key`).toEqual(
        primaryKeys.map((key) => key.column_name).sort(),
      );
    }

    const movieCodeConfig = getTableConfig(schema.movieCodes);
    expect(
      movieCodeConfig.uniqueConstraints.flatMap((constraint) =>
        constraint.columns.map((column) => column.name),
      ),
    ).toContain("movie_code");
    expect(
      getTableColumns(schema.finalSoons).tmdbId.isUnique,
      "finalSoons.tmdb_id is deliberately not unique",
    ).toBe(false);

    const theaterForeignKeys = getTableConfig(schema.theaters).foreignKeys;
    expect(theaterForeignKeys).toHaveLength(1);
    const cityReference = theaterForeignKeys[0]?.reference();
    expect(cityReference?.columns.map((column) => column.name)).toEqual([
      "city_name",
    ]);
    expect(cityReference?.foreignColumns.map((column) => column.name)).toEqual([
      "name",
    ]);
    const { rows: theaterForeignKeyRows } = await adminDatabase.pool.query<{
      definition: string;
    }>(`
      SELECT pg_catalog.pg_get_constraintdef(f.oid) AS definition
      FROM pg_catalog.pg_constraint AS f
      JOIN pg_catalog.pg_class AS c ON c.oid = f.conrelid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = 'theaters'
        AND f.contype = 'f'
    `);
    expect(theaterForeignKeyRows).toHaveLength(1);
    expect(theaterForeignKeyRows[0]?.definition).toContain(
      "FOREIGN KEY (city_name) REFERENCES cities(name) ON UPDATE CASCADE",
    );

    const { rows: providerForeignKeys } = await adminDatabase.pool.query<{
      table_name: string;
      definition: string;
    }>(`
      SELECT c.relname AS table_name, pg_catalog.pg_get_constraintdef(f.oid) AS definition
      FROM pg_catalog.pg_constraint AS f
      JOIN pg_catalog.pg_class AS c ON c.oid = f.conrelid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND f.contype = 'f'
        AND f.confrelid = 'app_auth.users'::regclass
      ORDER BY c.relname
    `);
    expect(providerForeignKeys.map((key) => key.table_name).sort()).toEqual(
      [
        "admin_users",
        "apns_devices",

        "coming_soon_date_watches",
        "letterboxd_event_alerts",
        "letterboxd_source_films",
        "letterboxd_sources",
        "movie_notification_deliveries",
        "movie_notification_events",
        "ticket_alert_preferences",
        "ticket_alert_subscriptions",
        "user_movie_display_preferences",
        "user_wallet_recent_showtime_clicks",
        "user_wallet_tickets",
        "userPreferences",
      ].sort(),
    );
    expect(
      providerForeignKeys.every((key) =>
        key.definition.includes(
          "REFERENCES app_auth.users(id) ON DELETE CASCADE",
        ),
      ),
    ).toBe(true);
    const { rows: sourceOwnershipKeys } = await adminDatabase.pool.query<{
      definition: string;
    }>(`
      SELECT pg_catalog.pg_get_constraintdef(f.oid) AS definition
      FROM pg_catalog.pg_constraint AS f
      JOIN pg_catalog.pg_class AS c ON c.oid = f.conrelid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = 'letterboxd_source_films'
        AND f.conname = 'letterboxd_source_films_source_user_fkey'
    `);
    expect(sourceOwnershipKeys).toEqual([
      {
        definition:
          "FOREIGN KEY (source_id, user_id) REFERENCES letterboxd_sources(id, user_id) ON DELETE CASCADE",
      },
    ]);
  });

  it("stores anonymous ticket clicks with the actual screening date", async () => {
    const writer = new DrizzleTicketLinkClickWriter(runtimeDatabase.db);
    const tmdbId = 918765432;
    const title = "Ticket click integration fixture";
    try {
      await writer.recordClick({
        tmdbId: String(tmdbId),
        title,
        city: "Jerusalem",
        cinema: "Integration Cinema",
        screeningDate: "2026-11-29",
        screeningTime: "00:45",
        screeningTech: null,
        screeningType: "Regular",
        dubLanguage: null,
      });

      const { rows } = await adminDatabase.pool.query<{
        screening_date: string;
        screening_time: string;
        clicked_at: string;
      }>(
        `
        SELECT screening_date::text, screening_time::text, clicked_at::text
        FROM public.ticket_link_clicks
        WHERE tmdb_id = $1 AND title = $2
      `,
        [tmdbId, title],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.screening_date).toBe("2026-11-30");
      expect(rows[0]?.screening_time.slice(0, 5)).toBe("00:45");
      expect(rows[0]?.clicked_at).toBeTruthy();

      const { rows: columns } = await adminDatabase.pool.query<{
        column_names: string[];
      }>(`
        SELECT array_to_json(array_agg(column_name ORDER BY ordinal_position)) AS column_names
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'ticket_link_clicks'
      `);
      expect(columns[0]?.column_names).toEqual([
        "id",
        "clicked_at",
        "tmdb_id",
        "title",
        "city",
        "cinema",
        "screening_date",
        "screening_time",
        "screening_tech",
        "screening_type",
        "dub_language",
      ]);
    } finally {
      await adminDatabase.pool.query(
        "DELETE FROM public.ticket_link_clicks WHERE tmdb_id = $1 AND title = $2",
        [tmdbId, title],
      );
    }
  });

  it("allows only anonymous append-only runtime writes for ticket clicks", async () => {
    const { rows } = await adminDatabase.pool.query<{
      row_security: boolean;
      runtime_select: boolean;
      runtime_insert: boolean;
      runtime_click_insert: boolean;
      runtime_timestamp_insert: boolean;
      runtime_delete: boolean;
      service_select: boolean;
      service_insert: boolean;
      anon_select: boolean;
      anon_insert: boolean;
      authenticated_select: boolean;
      authenticated_insert: boolean;
    }>(`
      SELECT
        relation.relrowsecurity AS row_security,
        has_table_privilege('kartiseret_runtime', relation.oid, 'SELECT') AS runtime_select,
        has_table_privilege('kartiseret_runtime', relation.oid, 'INSERT') AS runtime_insert,
        has_column_privilege('kartiseret_runtime', relation.oid, 'title', 'INSERT') AS runtime_click_insert,
        has_column_privilege('kartiseret_runtime', relation.oid, 'clicked_at', 'INSERT') AS runtime_timestamp_insert,
        has_table_privilege('kartiseret_runtime', relation.oid, 'DELETE') AS runtime_delete,
        has_table_privilege('service_role', relation.oid, 'SELECT') AS service_select,
        has_table_privilege('service_role', relation.oid, 'INSERT') AS service_insert,
        has_table_privilege('anon', relation.oid, 'SELECT') AS anon_select,
        has_table_privilege('anon', relation.oid, 'INSERT') AS anon_insert,
        has_table_privilege('authenticated', relation.oid, 'SELECT') AS authenticated_select,
        has_table_privilege('authenticated', relation.oid, 'INSERT') AS authenticated_insert
      FROM pg_catalog.pg_class AS relation
      JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND relation.relname = 'ticket_link_clicks'
    `);

    expect(rows).toEqual([
      {
        row_security: true,
        runtime_select: false,
        runtime_insert: false,
        runtime_click_insert: true,
        runtime_timestamp_insert: false,
        runtime_delete: false,
        service_select: false,
        service_insert: false,
        anon_select: false,
        anon_insert: false,
        authenticated_select: false,
        authenticated_insert: false,
      },
    ]);
  });

  it("keeps private pipeline and timing tables and RPCs service-role only", async () => {
    const { rows: tablePrivileges } = await adminDatabase.pool.query<{
      table_name: string;
      row_security: boolean;
      service_select: boolean;
      api_select: boolean;
      anon_select: boolean;
      authenticated_select: boolean;
    }>(
      `
      SELECT
        c.relname AS table_name,
        c.relrowsecurity AS row_security,
        has_table_privilege('service_role', c.oid, 'SELECT') AS service_select,
        has_table_privilege('kartiseret_api', c.oid, 'SELECT') AS api_select,
        has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
        has_table_privilege('authenticated', c.oid, 'SELECT') AS authenticated_select
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = ANY($1::text[])
      ORDER BY c.relname
    `,
      [Object.keys(expectedPipelineTableColumns)],
    );

    expect(tablePrivileges).toEqual(
      Object.keys(expectedPipelineTableColumns)
        .sort()
        .map((tableName) => ({
          table_name: tableName,
          row_security: true,
          service_select: true,
          api_select: false,
          anon_select: false,
          authenticated_select: false,
        })),
    );

    const { rows: functionPrivileges } = await adminDatabase.pool.query<{
      function_name: string;
      service_execute: boolean;
      api_execute: boolean;
      anon_execute: boolean;
      authenticated_execute: boolean;
    }>(
      `
      SELECT
        p.proname AS function_name,
        has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_execute,
        has_function_privilege('kartiseret_api', p.oid, 'EXECUTE') AS api_execute,
        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute
      FROM pg_catalog.pg_proc AS p
      JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = ANY($1::text[])
      ORDER BY p.proname
    `,
      [
        [
          "claim_pipeline_publication_checkpoint",
          "advance_pipeline_publication_checkpoint",
          "append_util_avg_time_history",
          "append_util_avg_time_transport_history",
        ],
      ],
    );

    expect(functionPrivileges).toEqual([
      {
        function_name: "advance_pipeline_publication_checkpoint",
        service_execute: true,
        api_execute: false,
        anon_execute: false,
        authenticated_execute: false,
      },
      {
        function_name: "append_util_avg_time_history",
        service_execute: true,
        api_execute: false,
        anon_execute: false,
        authenticated_execute: false,
      },
      {
        function_name: "append_util_avg_time_transport_history",
        service_execute: true,
        api_execute: false,
        anon_execute: false,
        authenticated_execute: false,
      },
      {
        function_name: "claim_pipeline_publication_checkpoint",
        service_execute: true,
        api_execute: false,
        anon_execute: false,
        authenticated_execute: false,
      },
    ]);
  });

  it("limits rolling timing history writes to the trusted service role", async () => {
    const { rows } = await adminDatabase.pool.query<{
      row_security: boolean;
      service_select: boolean;
      service_insert: boolean;
      service_update: boolean;
      service_delete: boolean;
      runtime_select: boolean;
      anon_select: boolean;
      authenticated_select: boolean;
    }>(`
      SELECT
        relation.relrowsecurity AS row_security,
        has_table_privilege('service_role', relation.oid, 'SELECT') AS service_select,
        has_table_privilege('service_role', relation.oid, 'INSERT') AS service_insert,
        has_table_privilege('service_role', relation.oid, 'UPDATE') AS service_update,
        has_table_privilege('service_role', relation.oid, 'DELETE') AS service_delete,
        has_table_privilege('kartiseret_runtime', relation.oid, 'SELECT') AS runtime_select,
        has_table_privilege('anon', relation.oid, 'SELECT') AS anon_select,
        has_table_privilege('authenticated', relation.oid, 'SELECT') AS authenticated_select
      FROM pg_catalog.pg_class AS relation
      JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND relation.relname = 'utilAvgTimeHistory'
    `);

    expect(rows).toEqual([
      {
        row_security: true,
        service_select: true,
        service_insert: true,
        service_update: true,
        service_delete: false,
        runtime_select: false,
        anon_select: false,
        authenticated_select: false,
      },
    ]);
  });

  it("keeps Coming Soon date watch data owner-scoped and delivery fields worker-only", async () => {
    const { rows } = await adminDatabase.pool.query<{
      row_security: boolean;
      runtime_select: boolean;
      runtime_insert: boolean;
      runtime_delete: boolean;
      runtime_delivery_select: boolean;
      runtime_delivery_update: boolean;
      service_select: boolean;
      service_update: boolean;
    }>(`
      SELECT
        c.relrowsecurity AS row_security,
        has_column_privilege('kartiseret_runtime', c.oid, 'title', 'SELECT') AS runtime_select,
        has_column_privilege('kartiseret_runtime', c.oid, 'title', 'INSERT') AS runtime_insert,
        has_table_privilege('kartiseret_runtime', c.oid, 'DELETE') AS runtime_delete,
        has_column_privilege('kartiseret_runtime', c.oid, 'delivery_id', 'SELECT') AS runtime_delivery_select,
        has_column_privilege('kartiseret_runtime', c.oid, 'delivery_attempts', 'UPDATE') AS runtime_delivery_update,
        has_table_privilege('service_role', c.oid, 'SELECT') AS service_select,
        has_table_privilege('service_role', c.oid, 'UPDATE') AS service_update
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = 'coming_soon_date_watches'
    `);
    expect(rows).toEqual([
      {
        row_security: true,
        runtime_select: true,
        runtime_insert: true,
        runtime_delete: true,
        runtime_delivery_select: false,
        runtime_delivery_update: false,
        service_select: true,
        service_update: true,
      },
    ]);
    const { rows: policies } = await adminDatabase.pool.query<{
      policyname: string;
      cmd: string;
    }>(`
      SELECT policyname, cmd
      FROM pg_catalog.pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'coming_soon_date_watches'
      ORDER BY policyname
    `);
    expect(policies).toEqual([
      { policyname: "api_own_delete", cmd: "DELETE" },
      { policyname: "api_own_insert", cmd: "INSERT" },
      { policyname: "api_own_select", cmd: "SELECT" },
    ]);
  });

  it("keeps Letterboxd source configuration owner-scoped and source delivery worker-only", async () => {
    const { rows: sourceRows } = await adminDatabase.pool.query<{
      row_security: boolean;
      runtime_select: boolean;
      runtime_insert: boolean;
      runtime_delete: boolean;
      runtime_update: boolean;
      service_select: boolean;
      service_update: boolean;
    }>(`
      SELECT
        c.relrowsecurity AS row_security,
        has_column_privilege('kartiseret_runtime', c.oid, 'source_url', 'SELECT') AS runtime_select,
        has_column_privilege('kartiseret_runtime', c.oid, 'source_url', 'INSERT') AS runtime_insert,
        has_table_privilege('kartiseret_runtime', c.oid, 'DELETE') AS runtime_delete,
        has_table_privilege('kartiseret_runtime', c.oid, 'UPDATE') AS runtime_update,
        has_table_privilege('service_role', c.oid, 'SELECT') AS service_select,
        has_table_privilege('service_role', c.oid, 'UPDATE') AS service_update
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = 'letterboxd_sources'
    `);
    expect(sourceRows).toEqual([
      {
        row_security: true,
        runtime_select: true,
        runtime_insert: true,
        runtime_delete: true,
        runtime_update: false,
        service_select: true,
        service_update: true,
      },
    ]);
    const { rows: internalRows } = await adminDatabase.pool.query<{
      table_name: string;
      row_security: boolean;
      runtime_select: boolean;
      service_select: boolean;
      service_update: boolean;
    }>(`
      SELECT
        c.relname AS table_name,
        c.relrowsecurity AS row_security,
        has_table_privilege('kartiseret_runtime', c.oid, 'SELECT') AS runtime_select,
        has_table_privilege('service_role', c.oid, 'SELECT') AS service_select,
        has_table_privilege('service_role', c.oid, 'UPDATE') AS service_update
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = ANY(ARRAY['letterboxd_source_films', 'letterboxd_event_alerts'])
      ORDER BY c.relname
    `);
    expect(internalRows).toEqual([
      {
        table_name: "letterboxd_event_alerts",
        row_security: true,
        runtime_select: false,
        service_select: true,
        service_update: true,
      },
      {
        table_name: "letterboxd_source_films",
        row_security: true,
        runtime_select: false,
        service_select: true,
        service_update: true,
      },
    ]);
    const { rows: policies } = await adminDatabase.pool.query<{
      policyname: string;
      cmd: string;
    }>(`
      SELECT policyname, cmd
      FROM pg_catalog.pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'letterboxd_sources'
      ORDER BY policyname
    `);
    expect(policies).toEqual([
      { policyname: "api_own_delete", cmd: "DELETE" },
      { policyname: "api_own_insert", cmd: "INSERT" },
      { policyname: "api_own_select", cmd: "SELECT" },
    ]);
  });

  it("queries the same public catalog DTO and ordering from real Postgres", async () => {
    const response = await request(app).get("/api/v1/catalog/now-playing");
    expect(response.status).toBe(200);
    expect(response.body.error).toBeNull();

    const movies = response.body.data.movies as Array<Record<string, unknown>>;
    const clock = await adminDatabase.pool.query<{ year: number }>(
      "SELECT EXTRACT(YEAR FROM CURRENT_DATE)::integer AS year",
    );
    const fixture = movies.find((movie) => movie.tmdbId === "9100001");
    expect(fixture).toMatchObject({
      movieCode: "D01",
      title: "Dev Catalog Film",
      year: clock.rows[0].year,
      genres: ["Drama", "Mystery"],
      imdbRating: 7.6,
      rtAudienceRating: 92,
      runtime: 118,
      altOptions: [],
    });
    expect(movies.some((movie) => movie.tmdbId === "9100002")).toBe(false);
    expect(movies.find((movie) => movie.tmdbId === "9100003")).toMatchObject({
      genres: [],
    });
    expect(JSON.stringify(response.body)).not.toContain("BigInt");
  });

  it("retains coming-soon release dates and updates them from later valid rows", async () => {
    const tmdbId = 9199988;
    const inserted = await adminDatabase.db
      .insert(schema.finalSoons)
      .values({
        tmdbId,
        englishTitle: "Release Date Archive Fixture",
        hebrewTitle: "Fixture",
        releaseDate: "2026-12-01",
      })
      .returning({ id: schema.finalSoons.id });

    try {
      const firstArchive = await runtimeDatabase.db
        .select({ localReleaseDate: schema.movieReleaseDates.localReleaseDate })
        .from(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));
      expect(firstArchive).toEqual([{ localReleaseDate: "2026-12-01" }]);

      await adminDatabase.db
        .update(schema.finalSoons)
        .set({ releaseDate: "2026-12-18" })
        .where(eq(schema.finalSoons.id, inserted[0]!.id));
      const updatedArchive = await runtimeDatabase.db
        .select({ localReleaseDate: schema.movieReleaseDates.localReleaseDate })
        .from(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));
      expect(updatedArchive).toEqual([{ localReleaseDate: "2026-12-18" }]);

      await expect(
        adminDatabase.pool.query(
          'UPDATE public."finalSoons" SET release_date = NULL WHERE id = $1',
          [inserted[0]!.id],
        ),
      ).rejects.toThrow();
      const afterMissingDate = await runtimeDatabase.db
        .select({ localReleaseDate: schema.movieReleaseDates.localReleaseDate })
        .from(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));
      expect(afterMissingDate).toEqual([{ localReleaseDate: "2026-12-18" }]);

      await adminDatabase.db
        .delete(schema.finalSoons)
        .where(eq(schema.finalSoons.id, inserted[0]!.id));
      const afterSoonCleanup = await runtimeDatabase.db
        .select({ localReleaseDate: schema.movieReleaseDates.localReleaseDate })
        .from(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));
      expect(afterSoonCleanup).toEqual([{ localReleaseDate: "2026-12-18" }]);
    } finally {
      await adminDatabase.db
        .delete(schema.finalSoons)
        .where(eq(schema.finalSoons.id, inserted[0]!.id));
      await adminDatabase.db
        .delete(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));
    }
  });

  it("backfills release dates from coming-soon rows present before the migration", async () => {
    const tmdbId = 9499999;
    try {
      const fixtures = await adminDatabase.db
        .select({ id: schema.finalSoons.id })
        .from(schema.finalSoons)
        .where(eq(schema.finalSoons.tmdbId, tmdbId));
      expect(fixtures).toHaveLength(1);

      const archived = await runtimeDatabase.db
        .select({ localReleaseDate: schema.movieReleaseDates.localReleaseDate })
        .from(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));

      expect(archived).toEqual([{ localReleaseDate: "2026-12-09" }]);
    } finally {
      await adminDatabase.db
        .delete(schema.finalSoons)
        .where(eq(schema.finalSoons.tmdbId, tmdbId));
      await adminDatabase.db
        .delete(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));
    }
  });

  it("can reapply the release-date migration without overwriting archived dates", async () => {
    const tmdbId = 9199967;
    const inserted = await adminDatabase.db
      .insert(schema.finalSoons)
      .values({
        tmdbId,
        englishTitle: "Idempotent Release Date Fixture",
        hebrewTitle: "מבחן אידמפוטנטי",
        releaseDate: "2026-12-09",
      })
      .returning({ id: schema.finalSoons.id });

    try {
      await adminDatabase.db
        .update(schema.movieReleaseDates)
        .set({ localReleaseDate: "2027-01-01" })
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));

      const repositoryRoot = resolve(
        dirname(fileURLToPath(import.meta.url)),
        "../../../..",
      );
      const migration = await readFile(
        resolve(
          repositoryRoot,
          "supabase/migrations/20261026081601_movie_release_date_history.sql",
        ),
        "utf8",
      );
      await adminDatabase.pool.query(migration);

      const archived = await adminDatabase.db
        .select({ localReleaseDate: schema.movieReleaseDates.localReleaseDate })
        .from(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));
      expect(archived).toEqual([{ localReleaseDate: "2027-01-01" }]);
    } finally {
      await adminDatabase.db
        .delete(schema.finalSoons)
        .where(eq(schema.finalSoons.id, inserted[0]!.id));
      await adminDatabase.db
        .delete(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));
    }
  });

  it("advances the catalog revision once per transaction when archived dates change", async () => {
    const tmdbId = 9199968;
    const client = await adminDatabase.pool.connect();
    try {
      await client.query(
        "DELETE FROM public.movie_release_dates WHERE tmdb_id = $1",
        [tmdbId],
      );
      const initial = BigInt(
        (
          await client.query(
            "SELECT revision::text FROM public.pipeline_catalog_revision WHERE singleton",
          )
        ).rows[0]!.revision,
      );

      await client.query("BEGIN");
      await client.query(
        "INSERT INTO public.movie_release_dates (tmdb_id, local_release_date) VALUES ($1, '2026-12-01')",
        [tmdbId],
      );
      await client.query(
        "UPDATE public.movie_release_dates SET local_release_date = '2026-12-18' WHERE tmdb_id = $1",
        [tmdbId],
      );
      const inTransaction = BigInt(
        (
          await client.query(
            "SELECT revision::text FROM public.pipeline_catalog_revision WHERE singleton",
          )
        ).rows[0]!.revision,
      );
      expect(inTransaction).toBe(initial + 1n);
      await client.query("COMMIT");

      const afterCommit = BigInt(
        (
          await client.query(
            "SELECT revision::text FROM public.pipeline_catalog_revision WHERE singleton",
          )
        ).rows[0]!.revision,
      );
      expect(afterCommit).toBe(initial + 1n);

      await client.query("BEGIN");
      await client.query(
        "INSERT INTO public.movie_release_dates (tmdb_id, local_release_date) VALUES ($1, '2026-12-18') ON CONFLICT (tmdb_id) DO NOTHING",
        [tmdbId],
      );
      await client.query("COMMIT");
      const afterNoop = BigInt(
        (
          await client.query(
            "SELECT revision::text FROM public.pipeline_catalog_revision WHERE singleton",
          )
        ).rows[0]!.revision,
      );
      expect(afterNoop).toBe(afterCommit);
    } finally {
      await client.query(
        "DELETE FROM public.movie_release_dates WHERE tmdb_id = $1",
        [tmdbId],
      );
      client.release();
    }
  });

  it("applies generated historical backfill SQL once and rejects a stale report", async () => {
    const tmdbId = 2120999998;
    const temporaryDirectory = await mkdtemp(
      join(tmpdir(), "release-date-backfill-"),
    );
    const repositoryRoot = resolve(
      dirname(fileURLToPath(import.meta.url)),
      "../../../..",
    );
    const backfillScript = resolve(
      repositoryRoot,
      "backend/utils/supabase/backfill_movie_release_dates.py",
    );
    const snapshotPath = join(temporaryDirectory, "snapshot.json");
    const outputDirectory = join(temporaryDirectory, "report");
    const artifactsRoot = join(temporaryDirectory, "artifacts");
    const runId = 991201;

    await mkdir(join(artifactsRoot, String(runId), "successful"), {
      recursive: true,
    });
    await writeFile(
      join(artifactsRoot, String(runId), "successful", "CCsoon-1.csv"),
      "english_title,hebrew_title,release_date,run_id\nBackfill SQL Fixture,Fixture,2031-06-20,991201\n",
    );

    try {
      await adminDatabase.db.insert(schema.finalMovies).values({
        tmdbId,
        englishTitle: "Backfill SQL Fixture",
      });
      const { rows } = await adminDatabase.pool.query<{ revision: string }>(`
        SELECT revision::text AS revision
        FROM public.pipeline_catalog_revision
        WHERE singleton
      `);
      const snapshot = {
        format_version: 1,
        project_ref: "kartiseret_test",
        catalog_revision: Number(rows[0]!.revision),
        visible_movies: [
          { tmdb_id: tmdbId, english_title: "Backfill SQL Fixture" },
        ],
        movie_titles: [
          {
            tmdb_id: tmdbId,
            title: "Backfill SQL Fixture",
            language: "en",
            source: "finalMovies",
          },
        ],
        title_fixes: [],
        release_dates: [],
        final_soon_dates: [],
        run_logs: [
          {
            run_id: runId,
            date_created: "2026-10-01 12:00:00",
            successful: false,
          },
        ],
      };
      await writeFile(snapshotPath, JSON.stringify(snapshot));

      const generated = spawnSync(
        process.env.PYTHON ?? "python3",
        [
          backfillScript,
          "--snapshot",
          snapshotPath,
          "--artifacts-root",
          artifactsRoot,
          "--output-dir",
          outputDirectory,
          "--as-of",
          "2026-10-26T00:00:00Z",
        ],
        { encoding: "utf8" },
      );
      expect(generated.status, generated.stderr || generated.stdout).toBe(0);
      const applySql = await readFile(
        join(outputDirectory, "apply.sql"),
        "utf8",
      );
      await adminDatabase.pool.query(applySql);

      const stored = await adminDatabase.pool.query<{
        local_release_date: string;
      }>(
        "SELECT local_release_date::text FROM public.movie_release_dates WHERE tmdb_id = $1",
        [tmdbId],
      );
      expect(stored.rows).toEqual([{ local_release_date: "2031-06-20" }]);

      await expect(adminDatabase.pool.query(applySql)).rejects.toThrow(
        "Backfill snapshot is stale",
      );
      const afterRetry = await adminDatabase.pool.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.movie_release_dates WHERE tmdb_id = $1",
        [tmdbId],
      );
      expect(afterRetry.rows[0]!.count).toBe(1);
    } finally {
      await adminDatabase.db
        .delete(schema.movieReleaseDates)
        .where(eq(schema.movieReleaseDates.tmdbId, tmdbId));
      await adminDatabase.db
        .delete(schema.finalMovies)
        .where(eq(schema.finalMovies.tmdbId, tmdbId));
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("counts all upcoming all-city regular screenings and applies ranking consistently in both API paths", async () => {
    const [
      fewShowtimeMovie,
      manyShowtimeMovie,
      upcomingReleaseMovie,
      todayReleaseMovie,
    ] = [9199978, 9199979, 9199980, 9199981] as const;
    const movieIds: number[] = [
      fewShowtimeMovie,
      manyShowtimeMovie,
      upcomingReleaseMovie,
      todayReleaseMovie,
    ];
    const { rows } = await adminDatabase.pool.query<{
      today: string;
      yesterday: string;
      tomorrow: string;
      day14: string;
      day15: string;
      day60: string;
    }>(`
      SELECT
        (now() AT TIME ZONE 'Asia/Jerusalem')::date::text AS today,
        ((now() AT TIME ZONE 'Asia/Jerusalem')::date - 1)::text AS yesterday,
        ((now() AT TIME ZONE 'Asia/Jerusalem')::date + 1)::text AS tomorrow,
        ((now() AT TIME ZONE 'Asia/Jerusalem')::date + 14)::text AS day14,
        ((now() AT TIME ZONE 'Asia/Jerusalem')::date + 15)::text AS day15,
        ((now() AT TIME ZONE 'Asia/Jerusalem')::date + 60)::text AS day60
    `);
    const { today, yesterday, tomorrow, day14, day15, day60 } = rows[0]!;

    try {
      await adminDatabase.db.insert(schema.finalMovies).values(
        movieIds.map((tmdbId) => ({
          tmdbId,
          englishTitle: `Ranking Fixture ${tmdbId}`,
          popularity: 20,
        })),
      );
      await adminDatabase.db.insert(schema.movieReleaseDates).values([
        { tmdbId: fewShowtimeMovie, localReleaseDate: yesterday },
        { tmdbId: manyShowtimeMovie, localReleaseDate: yesterday },
        { tmdbId: upcomingReleaseMovie, localReleaseDate: tomorrow },
        { tmdbId: todayReleaseMovie, localReleaseDate: today },
      ]);
      await adminDatabase.db.insert(schema.finalShowtimes).values([
        {
          tmdbId: fewShowtimeMovie,
          screeningCity: "Jerusalem",
          dateOfShowing: today,
          cinema: "Ranking Fixture Few A",
          showtime: "18:00:00",
        },
        {
          tmdbId: fewShowtimeMovie,
          screeningCity: "Tel Aviv",
          dateOfShowing: day14,
          cinema: "Ranking Fixture Few B",
          showtime: "20:00:00",
        },
        {
          tmdbId: fewShowtimeMovie,
          screeningCity: "Haifa",
          dateOfShowing: day15,
          cinema: "Ranking Fixture Few C",
          showtime: "21:00:00",
        },
        {
          tmdbId: fewShowtimeMovie,
          screeningCity: "Haifa",
          dateOfShowing: yesterday,
          cinema: "Ranking Fixture Past",
          showtime: "21:00:00",
        },
        {
          tmdbId: fewShowtimeMovie,
          screeningCity: "Haifa",
          dateOfShowing: null,
          cinema: "Ranking Fixture Undated",
          showtime: "21:00:00",
        },
        ...Array.from({ length: 100 }, (_, index) => ({
          tmdbId: manyShowtimeMovie,
          screeningCity: index % 2 ? "Beer Sheva" : "Eilat",
          dateOfShowing: index % 2 ? day15 : day60,
          cinema: `Ranking Fixture D ${index}`,
          showtime: "19:00:00",
        })),
      ]);
      await adminDatabase.db.insert(schema.finalTheques).values({
        tmdbId: upcomingReleaseMovie,
        englishTitle: "Ranking Fixture Cinematheque",
        showtime: "18:00:00",
        runId: 991201,
        dateOfShowing: today,
        screeningCity: "Jerusalem",
        cinema: "Ranking Fixture Cinematheque",
      });

      const loaded = await runtimeRepository.findNowPlayingRows();
      const byId = new Map(
        (loaded as Array<Record<string, unknown>>)
          .filter((row) => movieIds.includes(Number(row.tmdbId)))
          .map((row) => [Number(row.tmdbId), row]),
      );
      expect(byId.get(fewShowtimeMovie)).toMatchObject({
        upcomingShowtimeCount: 3,
        localReleaseDate: yesterday,
        rankingDate: today,
      });
      expect(byId.get(manyShowtimeMovie)).toMatchObject({
        upcomingShowtimeCount: 100,
        localReleaseDate: yesterday,
        rankingDate: today,
      });
      expect(byId.get(upcomingReleaseMovie)).toMatchObject({
        upcomingShowtimeCount: 0,
        localReleaseDate: tomorrow,
        rankingDate: today,
      });
      expect(byId.get(todayReleaseMovie)).toMatchObject({
        upcomingShowtimeCount: 0,
        localReleaseDate: today,
        rankingDate: today,
      });

      const legacyApp = createApp({ catalogRepository: runtimeRepository });
      const responses = await Promise.all([
        request(app).get("/api/v1/catalog/now-playing"),
        request(legacyApp).get("/api/v1/catalog/now-playing"),
      ]);
      const orders: string[][] = [];
      for (const response of responses) {
        expect(response.status).toBe(200);
        const movies = response.body.data.movies as Array<
          Record<string, unknown>
        >;
        const ids = movies
          .filter((movie) => movieIds.includes(Number(movie.tmdbId)))
          .map((movie) => String(movie.tmdbId));
        expect(ids).toHaveLength(4);
        expect(ids.indexOf(String(manyShowtimeMovie))).toBeLessThan(
          ids.indexOf(String(fewShowtimeMovie)),
        );
        expect(ids.indexOf(String(todayReleaseMovie))).toBeLessThan(
          ids.indexOf(String(upcomingReleaseMovie)),
        );
        for (const movie of movies) {
          expect(movie).not.toHaveProperty("rankingDate");
          expect(movie).not.toHaveProperty("upcomingShowtimeCount");
          expect(movie).not.toHaveProperty("localReleaseDate");
        }
        orders.push(ids);
      }
      expect(orders[0]).toEqual(orders[1]);
    } finally {
      await adminDatabase.db
        .delete(schema.finalShowtimes)
        .where(inArray(schema.finalShowtimes.tmdbId, movieIds));
      await adminDatabase.db
        .delete(schema.finalTheques)
        .where(inArray(schema.finalTheques.tmdbId, movieIds));
      await adminDatabase.db
        .delete(schema.movieReleaseDates)
        .where(inArray(schema.movieReleaseDates.tmdbId, movieIds));
      await adminDatabase.db
        .delete(schema.finalMovies)
        .where(inArray(schema.finalMovies.tmdbId, movieIds));
    }
  });

  it("reads coming-soon rows and permanent codes using the runtime role", async () => {
    const response = await request(app).get("/api/v1/catalog/coming-soon");
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      mode: "comingSoon",
      movieCodesStatus: "ready",
    });
    expect(response.body.data.movies).toContainEqual(
      expect.objectContaining({
        tmdbId: "9100011",
        movieCode: "D11",
        title: "Dev Coming Soon",
        releaseDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }),
    );
    expect(
      response.body.data.movies.some(
        (movie: { tmdbId: string }) => movie.tmdbId === "9100002",
      ),
    ).toBe(false);
  });

  it("reads only compact showtime eligibility candidates for the requested cities and dates", async () => {
    const { rows } = await adminDatabase.pool.query<{ date: string }>(
      "SELECT (CURRENT_DATE + 14)::text AS date",
    );
    const date = rows[0]!.date;
    const candidates = await runtimeRepository.readSnapshot(() =>
      runtimeRepository.findShowtimeEligibilityCandidates(
        ["Tel Aviv"],
        date,
        date,
      ),
    );

    const summary = await runtimeRepository.compactEligibility(
      ["Tel Aviv"],
      date,
      date,
      date,
      ["9100001"],
      null,
      date,
      1170,
    );
    expect(summary[0]?.national).toBe(true);
    expect(
      (
        await runtimeRepository.compactEligibility(
          ["Tel Aviv"],
          date,
          date,
          date,
          [],
          null,
          date,
          0,
        )
      )[0]?.national,
    ).toBe(false);
    expect(
      (await runtimeRepository.nearbyRows(9100001, date)).some(
        (row) => row.city === "Tel Aviv" && row.date === date,
      ),
    ).toBe(true);
    expect(
      await runtimeRepository.findShowtimeRows({
        city: "Tel Aviv",
        startDate: date,
        endDate: date,
        cinemaNames: ["Other venue"],
      }),
    ).toHaveLength(0);
    expect(candidates).toContainEqual({
      tmdbId: 9100001,
      screeningCity: "Tel Aviv",
      dateOfShowing: date,
      cinema: "Development Cinema Tel Aviv",
      showtime: expect.stringMatching(/^19:30/),
      isCinematheque: false,
    });
    expect(
      candidates.every(
        (row) => row.screeningCity === "Tel Aviv" && row.dateOfShowing === date,
      ),
    ).toBe(true);
    expect(
      candidates.some((row) => "englishHref" in row || "screeningTech" in row),
    ).toBe(false);
  });

  it("uses full date bounds, optional movie filtering, and preserves local showtime strings", async () => {
    const { rows } = await adminDatabase.pool.query<{ date: string }>(
      "SELECT (CURRENT_DATE + 14)::text AS date",
    );
    const date = rows[0]!.date;
    const response = await request(app).get(
      `/api/v1/showtimes?city=Tel%20Aviv&startDate=${date}&endDate=${date}`,
    );
    expect(response.status).toBe(200);
    expect(response.body.data.showtimes).toEqual([
      expect.objectContaining({
        tmdbId: "9100001",
        screeningCity: "Tel Aviv",
        dateOfShowing: date,
        cinema: "Development Cinema Tel Aviv",
        showtime: "19:30",
      }),
    ]);

    const unmatchedMovieResponse = await request(app).get(
      `/api/v1/showtimes?city=Tel%20Aviv&startDate=${date}&endDate=${date}&tmdbId=9100003`,
    );
    expect(unmatchedMovieResponse.status).toBe(200);
    expect(unmatchedMovieResponse.body.data.showtimes).toEqual([]);
  });

  it("returns every city's ticket availability and actual theater-city joins", async () => {
    const { rows } = await adminDatabase.pool.query<{ date: string }>(
      "SELECT (CURRENT_DATE + 14)::text AS date",
    );
    const date = rows[0]!.date;
    const availability = await request(app).get(
      `/api/v1/ticket-availability?tmdbId=9100001&fromDate=${date}`,
    );
    expect(availability.status).toBe(200);
    expect(
      new Set(
        availability.body.data.showtimes.map(
          (row: { screeningCity: string }) => row.screeningCity,
        ),
      ),
    ).toEqual(new Set(["Jerusalem", "Tel Aviv"]));
    expect(availability.body.data.showtimes).toContainEqual(
      expect.objectContaining({
        screeningCity: "Jerusalem",
        englishHref: "https://example.invalid/dev-screening-en",
        hebrewHref: "https://example.invalid/dev-screening-he",
      }),
    );

    const theaterResponse = await request(app).get("/api/v1/theaters");
    expect(theaterResponse.status).toBe(200);
    const jerusalem = theaterResponse.body.data.cities.find(
      (city: { name: string }) => city.name === "Jerusalem",
    );
    expect(jerusalem).toMatchObject({
      altSpellings: expect.arrayContaining(["Yerushalayim"]),
      latitude: 31.7683,
      neighboringCities: ["Mevaseret Zion"],
    });
    expect(theaterResponse.body.data.theaters).toContainEqual(
      expect.objectContaining({
        city: expect.objectContaining({ name: "Jerusalem" }),
        chain: "Development Cinema",
        location: "dev-fixture:jerusalem:cinema",
      }),
    );
  });

  it("returns more than one thousand same-day showtimes without truncation", async () => {
    const { rows } = await adminDatabase.pool.query<{ date: string }>(
      "SELECT (CURRENT_DATE + 14)::text AS date",
    );
    const date = rows[0]!.date;
    const fixtureRows = Array.from({ length: 1_001 }, (_, index) => ({
      englishTitle: "Pagination Fixture",
      screeningCity: "Tel Aviv",
      dateOfShowing: date,
      showtime: "21:00:00",
      cinema: `PR3 Pagination ${String(index).padStart(4, "0")}`,
      tmdbId: 9100001,
    }));
    const insertedRows = await adminDatabase.db
      .insert(schema.finalShowtimes)
      .values(fixtureRows)
      .returning({ id: schema.finalShowtimes.id });

    try {
      const response = await request(app).get(
        `/api/v1/showtimes?city=Tel%20Aviv&startDate=${date}&endDate=${date}&tmdbId=9100001`,
      );
      expect(response.status).toBe(200);
      expect(response.body.data.showtimes).toHaveLength(1_002);
      expect(
        response.body.data.showtimes.filter((row: { cinema: string }) =>
          row.cinema.startsWith("PR3 Pagination "),
        ),
      ).toHaveLength(1_001);
    } finally {
      await adminDatabase.db.delete(schema.finalShowtimes).where(
        inArray(
          schema.finalShowtimes.id,
          insertedRows.map((row) => row.id),
        ),
      );
    }
  });

  it("keeps SQL NULLS LAST behavior after DTO popularity normalization", async () => {
    const insertedIds = [9199991, 9199992];
    await adminDatabase.db.insert(schema.finalMovies).values([
      {
        tmdbId: 9199991,
        englishTitle: "Zero Popularity Dev Film",
        popularity: 0,
      },
      {
        tmdbId: 9199992,
        englishTitle: "Null Popularity Dev Film",
        popularity: null,
      },
    ]);
    try {
      const response = await request(app).get("/api/v1/catalog/now-playing");
      expect(response.status).toBe(200);
      expect(
        (response.body.data.movies as Array<{ tmdbId: string }>).map(
          (movie) => movie.tmdbId,
        ),
      ).toEqual(["9100001", "9199991", "9100003", "9199992"]);
    } finally {
      await adminDatabase.db
        .delete(schema.finalMovies)
        .where(inArray(schema.finalMovies.tmdbId, insertedIds));
    }
  });

  it("confirms public reads and identity-free private isolation", async () => {
    const visible = await runtimeDatabase.db
      .select({
        tmdbId: schema.finalMovies.tmdbId,
        soloUpdate: schema.finalMovies.soloUpdate,
      })
      .from(schema.finalMovies)
      .where(inArray(schema.finalMovies.tmdbId, [9100001, 9100002, 9100003]))
      .orderBy(asc(schema.finalMovies.tmdbId));

    expect(visible).toEqual([
      { tmdbId: 9100001, soloUpdate: false },
      { tmdbId: 9100002, soloUpdate: true },
      { tmdbId: 9100003, soloUpdate: false },
    ]);
    await expect(
      runtimeDatabase.db
        .select({ id: schema.finalSoons.id })
        .from(schema.finalSoons)
        .limit(1),
    ).resolves.toBeDefined();
    await expect(
      runtimeDatabase.db
        .select({ id: schema.finalShowtimes.id })
        .from(schema.finalShowtimes)
        .limit(1),
    ).resolves.toBeDefined();
    await expect(
      runtimeDatabase.db
        .select({ tmdbId: schema.finalThequeMovies.tmdbId })
        .from(schema.finalThequeMovies)
        .limit(1),
    ).resolves.toBeDefined();
    await expect(
      runtimeDatabase.db
        .select({ id: schema.finalTheques.id })
        .from(schema.finalTheques)
        .limit(1),
    ).resolves.toBeDefined();
    await expect(
      runtimeDatabase.db
        .select({ name: schema.cities.name })
        .from(schema.cities)
        .limit(1),
    ).resolves.toBeDefined();
    await expect(
      runtimeDatabase.db
        .select({ location: schema.theaters.location })
        .from(schema.theaters)
        .limit(1),
    ).resolves.toBeDefined();
    await expect(
      runtimeDatabase.db.select().from(schema.userPreferences).limit(1),
    ).resolves.toEqual([]);
    await expect(
      runtimeDatabase.db
        .select()
        .from(schema.ticketAlertSubscriptions)
        .limit(1),
    ).rejects.toThrow();
    await expect(
      runtimeDatabase.db.select().from(schema.adminUsers).limit(1),
    ).rejects.toThrow();
  });

  it("resolves a cinematheque-only short URL and includes it in active movie codes", async () => {
    const code = "Cq3";
    const tmdbId = 9100012n;
    await adminDatabase.db
      .insert(schema.movieCodes)
      .values({ tmdbId, movieCode: code });
    try {
      const { rows } = await adminDatabase.pool.query<{ instant: Date }>(
        `
        UPDATE public."finalTheques" SET showtime = time '00:30'
        WHERE tmdb_id = $1
        RETURNING (date_of_showing + time '23:20') AT TIME ZONE 'Asia/Jerusalem' AS instant
      `,
        [tmdbId],
      );
      const instant = rows[0]!.instant;
      expect(
        await runtimeRepository.futureVenueFilms(
          ["Jerusalem"],
          ["Development Cinematheque"],
          "2000-01-01",
        ),
      ).toContainEqual(
        expect.objectContaining({
          id: String(tmdbId),
          code,
          title: "Dev Cinematheque Film",
        }),
      );
      await expect(
        runtimeRepository.listActiveCinemathequeMovieCodes(instant),
      ).resolves.toContain(code);
      await expect(
        getMovieByPermanentCode(runtimeRepository, code, instant),
      ).resolves.toMatchObject({
        movie: {
          tmdbId: String(tmdbId),
          title: "Dev Cinematheque Film",
          movieCode: code,
        },
        isComingSoon: false,
      });
      await expect(
        getMovieShowtimes(
          runtimeRepository,
          String(tmdbId),
          instant.toISOString().slice(0, 10),
        ),
      ).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            cinema: "Development Cinematheque",
            showtime: "00:30",
          }),
        ]),
      );
    } finally {
      await adminDatabase.pool.query(
        `UPDATE public."finalTheques" SET showtime = time '20:00' WHERE tmdb_id = $1`,
        [tmdbId],
      );
      await adminDatabase.db
        .delete(schema.movieCodes)
        .where(eq(schema.movieCodes.tmdbId, tmdbId));
    }
  });

  it("serves seeded cinematheque screenings through the restricted API runtime", async () => {
    const dateResult = await adminDatabase.pool.query<{ date: string }>(
      "SELECT to_char(CURRENT_DATE + 21, 'YYYY-MM-DD') AS date",
    );
    const date = dateResult.rows[0]?.date;
    expect(date).toBeDefined();

    const response = await request(app).get(
      `/api/v1/cinematheques?city=Jerusalem&startDate=${date}&endDate=${date}`,
    );

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.movies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tmdbId: "9100012",
          title: "Dev Cinematheque Film",
        }),
      ]),
    );
    expect(response.body.data.showtimes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tmdbId: "9100012",
          screeningCity: "Jerusalem",
          cinema: "Development Cinematheque",
          dateOfShowing: date,
        }),
      ]),
    );

    const cinemathequeRows = await adminDatabase.db
      .select()
      .from(schema.finalTheques)
      .where(eq(schema.finalTheques.tmdbId, 9100012));
    const cinemathequeRow = cinemathequeRows.find(
      (row) => String(row.dateOfShowing) === date,
    );
    expect(cinemathequeRow).toBeDefined();
    await adminDatabase.db.insert(schema.finalShowtimes).values([
      {
        tmdbId: 9100012,
        screeningCity: "Jerusalem",
        dateOfShowing: date,
        cinema: "Development Cinema Jerusalem",
        showtime: "19:00:00",
      },
      {
        tmdbId: cinemathequeRow!.tmdbId,
        screeningCity: cinemathequeRow!.screeningCity,
        dateOfShowing: cinemathequeRow!.dateOfShowing,
        cinema: cinemathequeRow!.cinema,
        showtime: cinemathequeRow!.showtime,
        englishHref: cinemathequeRow!.englishHref,
        hebrewHref: cinemathequeRow!.hebrewHref,
        screeningTech: cinemathequeRow!.screeningTech,
        screeningType: cinemathequeRow!.screeningType,
        dubLanguage: cinemathequeRow!.dubLanguage,
      },
    ]);
    const combined = await request(app).get(
      `/api/v1/showtimes?city=Jerusalem&startDate=${date}&endDate=${date}&tmdbId=9100012`,
    );
    expect(combined.status).toBe(200);
    expect(
      combined.body.data.showtimes.map((row: { cinema: string }) => row.cinema),
    ).toEqual(["Development Cinema Jerusalem", "Development Cinematheque"]);

    const nationwide = await request(app).get(
      `/api/v1/cinematheques?startDate=${date}&endDate=${date}`,
    );
    expect(nationwide.status).toBe(200);
    expect(nationwide.body.data.showtimes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tmdbId: "9100012",
          screeningCity: "Jerusalem",
          cinema: "Development Cinematheque",
        }),
      ]),
    );
  });

  it("combines the four Jerusalem cinemas for the same film and date", async () => {
    const tmdbId = 9201001;
    const title = "Jerusalem Four Venue Fixture";
    const dateResult = await adminDatabase.pool.query<{ date: string }>(
      "SELECT to_char(CURRENT_DATE + 14, 'YYYY-MM-DD') AS date",
    );
    const date = dateResult.rows[0]?.date;
    expect(date).toBeDefined();

    await adminDatabase.db.insert(schema.finalMovies).values({
      tmdbId,
      englishTitle: title,
      releaseYear: 2026n,
      soloUpdate: false,
    });
    await adminDatabase.db.insert(schema.finalThequeMovies).values({
      tmdbId,
      englishTitle: title,
      releaseYear: 2026,
      soloUpdate: false,
    });
    await adminDatabase.db.insert(schema.finalShowtimes).values([
      {
        tmdbId,
        englishTitle: title,
        screeningCity: "Jerusalem",
        dateOfShowing: date!,
        cinema: "Cinema City Jerusalem",
        showtime: "18:00:00",
        englishHref: "https://tickets.example/cinema-city",
        screeningTech: "2D",
        screeningType: "Regular",
      },
      {
        tmdbId,
        englishTitle: title,
        screeningCity: "Jerusalem",
        dateOfShowing: date!,
        cinema: "Planet Cinema Jerusalem",
        showtime: "19:00:00",
        englishHref: "https://tickets.example/planet-cinema",
        screeningTech: "2D",
        screeningType: "Regular",
      },
    ]);
    await adminDatabase.db.insert(schema.finalTheques).values([
      {
        tmdbId,
        englishTitle: title,
        screeningCity: "Jerusalem",
        dateOfShowing: date!,
        cinema: "Sam Spiegel Cinema",
        showtime: "20:00:00",
        englishHref: "https://tickets.example/sam-spiegel",
        screeningTech: "35mm",
        screeningType: "Special",
        runId: 9100000,
      },
      {
        tmdbId,
        englishTitle: title,
        screeningCity: "Jerusalem",
        dateOfShowing: date!,
        cinema: "Jerusalem Cinematheque",
        showtime: "21:00:00",
        englishHref: "https://tickets.example/jerusalem-cinematheque",
        screeningTech: "2D",
        screeningType: "Regular",
        runId: 9100000,
      },
    ]);

    const response = await request(app).get(
      `/api/v1/showtimes?city=Jerusalem&startDate=${date}&endDate=${date}&tmdbId=${tmdbId}`,
    );
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(
      response.body.data.showtimes.map((row: { cinema: string }) => row.cinema),
    ).toEqual([
      "Cinema City Jerusalem",
      "Planet Cinema Jerusalem",
      "Jerusalem Cinematheque",
      "Sam Spiegel Cinema",
    ]);
    expect(response.body.data.showtimes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cinema: "Cinema City Jerusalem",
          englishHref: "https://tickets.example/cinema-city",
          screeningTech: "2D",
          screeningType: "Regular",
        }),
        expect.objectContaining({
          cinema: "Sam Spiegel Cinema",
          englishHref: "https://tickets.example/sam-spiegel",
          screeningTech: "35mm",
          screeningType: "Special",
        }),
      ]),
    );

    const wrongCity = await request(app).get(
      `/api/v1/showtimes?city=Tel%20Aviv&startDate=${date}&endDate=${date}&tmdbId=${tmdbId}`,
    );
    expect(wrongCity.status).toBe(200);
    expect(wrongCity.body.data.showtimes).toEqual([]);

    const wrongDateResult = await adminDatabase.pool.query<{ date: string }>(
      "SELECT to_char(CURRENT_DATE + 15, 'YYYY-MM-DD') AS date",
    );
    const wrongDate = wrongDateResult.rows[0]?.date;
    const isolatedDate = await request(app).get(
      `/api/v1/showtimes?city=Jerusalem&startDate=${wrongDate}&endDate=${wrongDate}&tmdbId=${tmdbId}`,
    );
    expect(isolatedDate.status).toBe(200);
    expect(isolatedDate.body.data.showtimes).toEqual([]);
  });

  it("uses a metadata read for an empty code lookup and never builds invalid SQL", async () => {
    await expect(
      new DrizzleCatalogRepository(runtimeDatabase.db).findMovieCodes([]),
    ).resolves.toEqual(new Map());
  });

  it("preserves PostgreSQL bigint, exact numeric, calendar date, and local-time values", async () => {
    const largeMovieId = 9_007_199_254_740_993n;
    await adminDatabase.db
      .insert(schema.movieCodes)
      .values({ tmdbId: largeMovieId, movieCode: "L01" });
    const largeMovieCode = await adminDatabase.db
      .select({ tmdbId: schema.movieCodes.tmdbId })
      .from(schema.movieCodes)
      .where(eq(schema.movieCodes.tmdbId, largeMovieId));
    expect(largeMovieCode[0]?.tmdbId).toBe(largeMovieId);

    const cinemathequeMovie = await adminDatabase.db
      .select({
        imdbRating: schema.finalThequeMovies.imdbRating,
        imdbVotes: schema.finalThequeMovies.imdbVotes,
      })
      .from(schema.finalThequeMovies)
      .where(eq(schema.finalThequeMovies.tmdbId, 9100012));
    expect(cinemathequeMovie[0]?.imdbRating).toBe("7.1");
    expect(cinemathequeMovie[0]?.imdbVotes).toBe(400n);

    const screening = await adminDatabase.db
      .select({
        dateOfShowing: schema.finalShowtimes.dateOfShowing,
        showtime: schema.finalShowtimes.showtime,
      })
      .from(schema.finalShowtimes)
      .where(
        eq(schema.finalShowtimes.id, "00000000-0000-4000-8000-000000009001"),
      );
    expect(screening[0]?.dateOfShowing).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(screening[0]?.showtime).toBe("19:30:00");

    const runLog = await adminDatabase.db
      .select({ dateCreated: schema.utilRunLogs.dateCreated })
      .from(schema.utilRunLogs)
      .where(eq(schema.utilRunLogs.runId, 9100000));
    const rawRunLog = await adminDatabase.pool.query<{
      date_created: string;
    }>(
      'SELECT date_created FROM public."utilRunLogs" WHERE run_id = $1',
      [9100000],
    );
    expect(runLog[0]?.dateCreated).toBe(rawRunLog.rows[0]?.date_created);
    expect(runLog[0]?.dateCreated).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/,
    );
    expect(runLog[0]?.dateCreated).not.toMatch(/[+-]\d{2}(?::?\d{2})?$/);

    const instant = await adminDatabase.db
      .select({ createdAt: schema.finalThequeMovies.createdAt })
      .from(schema.finalThequeMovies)
      .where(eq(schema.finalThequeMovies.tmdbId, 9100012));
    expect(instant[0]?.createdAt).toBeInstanceOf(Date);
    expect(Number.isNaN(instant[0]?.createdAt.getTime())).toBe(false);
  });

  it("uses an actual Drizzle transaction and rolls back after a later failure", async () => {
    await expect(
      adminDatabase.db.transaction(async (transaction) => {
        await transaction.insert(schema.utilRunLogs).values({ runId: 9199999 });
        throw new Error("rollback fixture transaction");
      }),
    ).rejects.toThrow("rollback fixture transaction");

    const afterRollback = await adminDatabase.db
      .select({ runId: schema.utilRunLogs.runId })
      .from(schema.utilRunLogs)
      .where(eq(schema.utilRunLogs.runId, 9199999));
    expect(afterRollback).toHaveLength(0);
  });

  it("keeps SQL CHECK failures enforced by PostgreSQL", async () => {
    await expect(
      adminDatabase.pool.query(
        "INSERT INTO public.\"movieCodes\" (tmdb_id, movie_code) VALUES (9199999, 'bad!')",
      ),
    ).rejects.toThrow();
    const absent = await adminDatabase.pool.query(
      'SELECT tmdb_id FROM public."movieCodes" WHERE tmdb_id = 9199999',
    );
    expect(absent.rows).toHaveLength(0);
  });

  it("translates an actual Drizzle/PostgreSQL repository error to a safe API response", async () => {
    const missingSchemaDatabase = createDatabase(runtimeConnectionString, {
      poolMax: 1,
      connectionOptions: "-c search_path=missing_catalog_schema",
      onPoolError: () => undefined,
    });
    try {
      const failingApp = createApp({
        catalogRepository: new DrizzleCatalogRepository(
          missingSchemaDatabase.db,
        ),
      });
      const response = await request(failingApp).get(
        "/api/v1/catalog/now-playing",
      );

      expect(response.status).toBe(503);
      expect(response.body.error).toEqual({
        code: "catalog_unavailable",
        message: "The catalog is temporarily unavailable.",
      });
      expect(JSON.stringify(response.body)).not.toContain(
        "missing_catalog_schema",
      );
    } finally {
      await missingSchemaDatabase.close();
    }
  });

  it("reports a missing movieCodes table instead of a healthy empty catalog", async () => {
    const schemaName = "catalog_readiness_test";
    await adminDatabase.pool.query(`CREATE SCHEMA ${schemaName}`);
    try {
      await adminDatabase.pool.query(`
        CREATE VIEW ${schemaName}."finalMovies" AS
        SELECT * FROM public."finalMovies"
        WHERE false
      `);
      await adminDatabase.pool.query(`
        CREATE VIEW ${schemaName}."finalShowtimes" AS
        SELECT * FROM public."finalShowtimes"
        WHERE false
      `);
      await adminDatabase.pool.query(`
        CREATE VIEW ${schemaName}."movie_release_dates" AS
        SELECT * FROM public."movie_release_dates"
        WHERE false
      `);
      await adminDatabase.pool.query(
        `GRANT USAGE ON SCHEMA ${schemaName} TO kartiseret_api`,
      );
      await adminDatabase.pool.query(
        `GRANT SELECT ON ${schemaName}."finalMovies", ${schemaName}."finalShowtimes", ${schemaName}."movie_release_dates" TO kartiseret_api`,
      );

      const readinessDatabase = createDatabase(runtimeConnectionString, {
        poolMax: 1,
        connectionOptions: `-c search_path=${schemaName}`,
        onPoolError: () => undefined,
      });
      try {
        const repository = new DrizzleCatalogRepository(readinessDatabase.db);
        expect(await repository.findNowPlayingRows()).toHaveLength(0);
        await expect(repository.findMovieCodes([])).rejects.toBeInstanceOf(
          CatalogDatabaseError,
        );
      } finally {
        await readinessDatabase.close();
      }
    } finally {
      await adminDatabase.pool.query(`DROP SCHEMA ${schemaName} CASCADE`);
    }
  });
});
