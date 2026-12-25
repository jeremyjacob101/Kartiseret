import { timeCatalogStage, measureRead } from "../catalog-timing.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { HttpError } from "../http-errors.js";
import { and, asc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import type {
  ApplicationDatabase,
  ApplicationTransaction,
} from "../db/client.js";
import {
  cities,
  finalMovies,
  finalThequeMovies,
  finalTheques,
  finalShowtimes,
  finalSoons,
  movieReleaseDates,
  movieCodes,
  retainedMoviePages,
  theaters,
} from "../db/schema.js";
import { CatalogDatabaseError } from "./errors.js";
import type { CatalogRepository } from "./service.js";
import type {
  PublicDataRepository,
  PublicShowtimeRange,
  TicketScope,
  DiscoveryScope,
  TicketCandidate,
  PublicCinemathequeRange,
} from "../public-data/repository.js";

function venue(
  column: typeof finalShowtimes.cinema | typeof finalTheques.cinema,
  names: readonly string[],
) {
  return inArray(
    sql`lower(trim(regexp_replace(normalize(${column},NFKC),'[[:space:]]+',' ','g')))`,
    names.map((name) =>
      name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase(),
    ),
  );
}
// The allocator still sees the pair during quarantine. Public readers must not.
const publicOwner = sql`not exists (
  select 1 from public.retained_movie_pages r where r.tmdb_id = ${movieCodes.tmdbId}
  and r.inactive_since <= statement_timestamp() - interval '1440 hours'
)`;
const MOVIE_CODE_QUERY_CHUNK_SIZE = 500;

function retainedProjection(extras: boolean) {
  return {
    title: retainedMoviePages.title,
    hebrewTitle: retainedMoviePages.hebrewTitle,
    releaseYear: retainedMoviePages.releaseYear,
    posterPath: retainedMoviePages.posterPath,
    hePosterPath: extras ? retainedMoviePages.hePosterPath : sql<null>`null`,
    backdropPath: extras ? retainedMoviePages.backdropPath : sql<null>`null`,
    inactiveSince: retainedMoviePages.inactiveSince,
    details: !extras
      ? sql<null>`null`
      : sql<unknown>`case when ${retainedMoviePages.inactiveSince} is not null then public.retained_movie_extras(${retainedMoviePages.tmdbId}) end`,
  };
}

function comingSoonOrder() {
  return [
    asc(finalSoons.releaseDate),
    sql`${finalSoons.popularity} DESC NULLS LAST`,
    asc(finalSoons.id),
  ];
}

const nowPlayingProjection = {
  tmdbId: finalMovies.tmdbId,
  englishTitle: finalMovies.englishTitle,
  hebrewTitle: finalMovies.hebrewTitle,
  releaseYear: finalMovies.releaseYear,
  genres: finalMovies.genres,
  enPoster: finalMovies.enPoster,
  hePoster: finalMovies.hePoster,
  backdrop: finalMovies.backdrop,
  socialPreviewFingerprint: finalMovies.socialPreviewFingerprint,
  enTrailer: finalMovies.enTrailer,
  imdbId: finalMovies.imdbId,
  rtId: finalMovies.rtId,
  imdbRating: finalMovies.imdbRating,
  imdbVotes: finalMovies.imdbVotes,
  rtAudienceRating: finalMovies.rtAudienceRating,
  rtAudienceVotes: finalMovies.rtAudienceVotes,
  rtCriticRating: finalMovies.rtCriticRating,
  rtCriticVotes: finalMovies.rtCriticVotes,
  lbId: finalMovies.lbId,
  lbRating: finalMovies.lbRating,
  lbVotes: finalMovies.lbVotes,
  tmdbRating: finalMovies.tmdbRating,
  tmdbVotes: finalMovies.tmdbVotes,
  runtime: finalMovies.runtime,
  popularity: finalMovies.popularity,
  altOptions: sql<unknown[]>`'[]'::jsonb`.as("alt_options"),
  soloUpdate: finalMovies.soloUpdate,
};

const comingSoonProjection = {
  tmdbId: finalSoons.tmdbId,
  englishTitle: finalSoons.englishTitle,
  hebrewTitle: finalSoons.hebrewTitle,
  releaseYear: finalSoons.releaseYear,
  releaseDate: finalSoons.releaseDate,
  genres: finalSoons.genres,
  enPoster: finalSoons.enPoster,
  hePoster: finalSoons.hePoster,
  backdrop: finalSoons.backdrop,
  socialPreviewFingerprint: finalSoons.socialPreviewFingerprint,
  enTrailer: finalSoons.enTrailer,
  runtime: finalSoons.runtime,
  popularity: finalSoons.popularity,
  altOptions: sql<unknown[]>`'[]'::jsonb`.as("alt_options"),
  soloUpdate: finalSoons.soloUpdate,
};

// Each commercial caller fixes either the city or the integer movie ID by
// exact equality. Restore that constant once per row at the repository edge.
const screeningFields = {
  dateOfShowing: finalShowtimes.dateOfShowing,
  cinema: finalShowtimes.cinema,
  showtime: finalShowtimes.showtime,
  englishHref: finalShowtimes.englishHref,
  hebrewHref: finalShowtimes.hebrewHref,
  screeningTech: finalShowtimes.screeningTech,
  screeningType: finalShowtimes.screeningType,
  dubLanguage: finalShowtimes.dubLanguage,
};

const cinemathequeMovieProjection = {
  tmdbId: finalThequeMovies.tmdbId,
  englishTitle: finalThequeMovies.englishTitle,
  hebrewTitle: finalThequeMovies.hebrewTitle,
  releaseYear: finalThequeMovies.releaseYear,
  genres: finalThequeMovies.genres,
  enPoster: finalThequeMovies.enPoster,
  backdrop: finalThequeMovies.backdrop,
  socialPreviewFingerprint: finalThequeMovies.socialPreviewFingerprint,
  enTrailer: finalThequeMovies.enTrailer,
  imdbId: finalThequeMovies.imdbId,
  rtId: finalThequeMovies.rtId,
  imdbRating: finalThequeMovies.imdbRating,
  imdbVotes: sql<string | null>`${finalThequeMovies.imdbVotes}::text`,
  rtAudienceRating: finalThequeMovies.rtAudienceRating,
  rtAudienceVotes: sql<
    string | null
  >`${finalThequeMovies.rtAudienceVotes}::text`,
  rtCriticRating: finalThequeMovies.rtCriticRating,
  rtCriticVotes: sql<string | null>`${finalThequeMovies.rtCriticVotes}::text`,
  lbId: finalThequeMovies.lbId,
  lbRating: finalThequeMovies.lbRating,
  lbVotes: sql<string | null>`${finalThequeMovies.lbVotes}::text`,
  tmdbRating: finalThequeMovies.tmdbRating,
  tmdbVotes: sql<string | null>`${finalThequeMovies.tmdbVotes}::text`,
  runtime: finalThequeMovies.runtime,
  popularity: finalThequeMovies.popularity,
  altOptions: sql<unknown[]>`'[]'::jsonb`.as("alt_options"),
  soloUpdate: finalThequeMovies.soloUpdate,
};

const cinemathequeShowtimeProjection = {
  tmdbId: finalTheques.tmdbId,
  screeningCity: finalTheques.screeningCity,
  dateOfShowing: finalTheques.dateOfShowing,
  cinema: finalTheques.cinema,
  showtime: finalTheques.showtime,
  englishHref: finalTheques.englishHref,
  hebrewHref: finalTheques.hebrewHref,
  screeningTech: finalTheques.screeningTech,
  screeningType: finalTheques.screeningType,
  dubLanguage: finalTheques.dubLanguage,
};

// Match String.trim() at findTheaterByCinemaId, including Unicode spaces.
// A positive proof only. All unusual links still go through v1 validation.
const simpleBookingUrl = "^https?://[a-z0-9]+([.][a-z0-9]+)*[.][a-z]+/";
const locationTrimCharacters =
  " \t\n\r\f\v\u00a0\ufeff\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000";

type ProgramSession = [
  city: string,
  date: string,
  cinema: string,
  showtime: string,
  englishHref: string | null,
  hebrewHref: string | null,
  tech: string | null,
  type: string | null,
  dub: string | null,
];

function cinemathequeFilter(range: PublicCinemathequeRange) {
  return and(
    gte(finalTheques.dateOfShowing, range.startDate),
    eq(finalThequeMovies.soloUpdate, false),
    range.cinemaNames
      ? venue(finalTheques.cinema, range.cinemaNames)
      : undefined,
    range.city ? eq(finalTheques.screeningCity, range.city) : undefined,
    range.endDate ? lte(finalTheques.dateOfShowing, range.endDate) : undefined,
    range.tmdbId ? eq(finalTheques.tmdbId, Number(range.tmdbId)) : undefined,
  );
}

// Date and movie ID precede these fields in the public order. Keep collation,
// NULL ordering and UUID ties in PostgreSQL for both projections.
const screeningOrder = [
  asc(finalTheques.cinema),
  asc(finalTheques.showtime),
  asc(finalTheques.screeningTech),
  asc(finalTheques.screeningType),
  asc(finalTheques.dubLanguage),
  asc(finalTheques.id),
];

function movieIds(ids: readonly string[]) {
  return [...new Set(ids)]
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647);
}

// Probe the transactional migration marker before constructing any SQL that
// mentions new columns. A missing relation cannot be caught inside a snapshot.
const extrasAvailable = sql`to_regprocedure('public.retained_movie_extras(bigint)') is not null`;

export class DrizzleCatalogRepository
  implements CatalogRepository, PublicDataRepository
{
  private readonly snapshots = new AsyncLocalStorage<{
    db: ApplicationTransaction;
    extras: boolean;
    revision: string;
  }>();

  constructor(private readonly rootDb: ApplicationDatabase) {
    this.findNowPlayingRows = measureRead("playing", this.findNowPlayingRows);
    this.findComingSoonRows = measureRead("upcoming", this.findComingSoonRows);
    this.findMovieCodes = measureRead("codes", this.findMovieCodes);
    this.nearbyRows = measureRead("nearby", this.nearbyRows);
    this.compactEligibility = measureRead(
      "eligibility",
      this.compactEligibility,
    );
    this.findShowtimeEligibilityCandidates = measureRead(
      "eligibility",
      this.findShowtimeEligibilityCandidates,
    );
    this.findShowtimeRows = measureRead("showtimes", this.findShowtimeRows);
    this.findCinemathequeShowtimeRows = measureRead(
      "showtimes",
      this.findCinemathequeShowtimeRows,
    );
    this.programGroups = measureRead("program", this.programGroups);
    this.findNowPlayingMoviesByIds = measureRead(
      "playing",
      this.findNowPlayingMoviesByIds,
    );
    this.futureVenueFilms = measureRead("program", this.futureVenueFilms);
    this.ticketCandidates = measureRead(
      "movie_sessions",
      this.ticketCandidates,
    );
    this.findMovieShowtimeRows = measureRead(
      "movie_sessions",
      this.findMovieShowtimeRows,
    );
    this.findTheaterCityRows = measureRead(
      "directory",
      this.findTheaterCityRows,
    );
    this.listActiveCinemathequeMovieCodes = measureRead(
      "codes",
      this.listActiveCinemathequeMovieCodes,
    );
    this.listInactiveMovieCodes = measureRead(
      "codes",
      this.listInactiveMovieCodes,
    );
    this.findRetainedMovieById = measureRead(
      "retained",
      this.findRetainedMovieById,
    );
    this.findMovieSourcesByCode = measureRead(
      "movie_sources",
      this.findMovieSourcesByCode,
    );
    this.findMovieCodeByCode = measureRead("codes", this.findMovieCodeByCode);
    this.findNowPlayingMovieById = measureRead(
      "playing",
      this.findNowPlayingMovieById,
    );
    this.findComingSoonMovieById = measureRead(
      "upcoming",
      this.findComingSoonMovieById,
    );
    this.findComingSoonMoviesByIds = measureRead(
      "upcoming",
      this.findComingSoonMoviesByIds,
    );
  }

  private get db() {
    return this.snapshots.getStore()?.db ?? this.rootDb;
  }

  async readSnapshot<T>(
    read: (revision: string) => Promise<T>,
    expected?: string,
  ): Promise<T> {
    const active = this.snapshots.getStore();
    if (active) {
      if (expected !== undefined && expected !== active.revision)
        throw new HttpError(
          409,
          "publication_changed",
          "Published data changed. Reload the catalog.",
        );
      return read(active.revision);
    }
    return timeCatalogStage("snapshot", () =>
      this.rootDb.transaction(
        async (tx) => {
          const result = await timeCatalogStage("revision_read", () =>
            tx.execute<{ revision: string; extras: boolean }>(
              sql`select revision::text, ${extrasAvailable} as extras from public.pipeline_catalog_revision where singleton`,
            ),
          );
          const revision = result.rows[0]?.revision;
          if (revision === undefined)
            throw new Error("Publication revision is unavailable.");
          if (expected !== undefined && expected !== revision)
            throw new HttpError(
              409,
              "publication_changed",
              "Published data changed. Reload the catalog.",
            );
          return this.snapshots.run(
            { db: tx, revision, extras: result.rows[0]!.extras },
            () => read(revision),
          );
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      ),
    );
  }

  async findNowPlayingRows(): Promise<readonly unknown[]> {
    try {
      const rankingDate = sql`(now() AT TIME ZONE 'Asia/Jerusalem')::date`;
      const futureShowtimeCounts = this.db
        .select({
          tmdbId: finalShowtimes.tmdbId,
          upcomingShowtimeCount: sql<number>`count(*)::int`.as(
            "upcoming_showtime_count",
          ),
        })
        .from(finalShowtimes)
        .where(
          and(
            isNotNull(finalShowtimes.tmdbId),
            gte(finalShowtimes.dateOfShowing, rankingDate),
          ),
        )
        .groupBy(finalShowtimes.tmdbId)
        .as("future_showtime_counts");

      return await this.db
        .select({
          ...nowPlayingProjection,
          localReleaseDate: movieReleaseDates.localReleaseDate,
          rankingDate: sql<string>`${rankingDate}::text`,
          upcomingShowtimeCount: sql<number>`coalesce(${futureShowtimeCounts.upcomingShowtimeCount}, 0)::int`,
        })
        .from(finalMovies)
        .leftJoin(
          movieReleaseDates,
          eq(finalMovies.tmdbId, movieReleaseDates.tmdbId),
        )
        .leftJoin(
          futureShowtimeCounts,
          eq(finalMovies.tmdbId, futureShowtimeCounts.tmdbId),
        )
        .where(eq(finalMovies.soloUpdate, false))
        .orderBy(asc(finalMovies.tmdbId));
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findComingSoonRows(): Promise<readonly unknown[]> {
    try {
      return await this.db
        .select(comingSoonProjection)
        .from(finalSoons)
        .where(eq(finalSoons.soloUpdate, false))
        .orderBy(
          asc(finalSoons.releaseDate),
          sql`${finalSoons.popularity} DESC NULLS LAST`,
          asc(finalSoons.englishTitle),
          asc(finalSoons.tmdbId),
          asc(finalSoons.id),
        );
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findMovieCodes(
    tmdbIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    try {
      const result = new Map<string, string>();
      if (tmdbIds.length === 0) {
        // Touch the relation even for an empty catalog so a missing codes table
        // remains detectable by the code-readiness result.
        await this.db
          .select({ tmdbId: movieCodes.tmdbId })
          .from(movieCodes)
          .limit(1);
        return result;
      }

      for (
        let offset = 0;
        offset < tmdbIds.length;
        offset += MOVIE_CODE_QUERY_CHUNK_SIZE
      ) {
        const chunk = tmdbIds.slice(
          offset,
          offset + MOVIE_CODE_QUERY_CHUNK_SIZE,
        );
        const records = await this.db
          .select({
            tmdbId: movieCodes.tmdbId,
            movieCode: movieCodes.movieCode,
          })
          .from(movieCodes)
          .where(
            and(
              publicOwner,
              inArray(
                movieCodes.tmdbId,
                chunk.map((id) => BigInt(id)),
              ),
            ),
          );
        for (const record of records) {
          result.set(record.tmdbId.toString(), record.movieCode);
        }
      }
      return result;
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async nearbyRows(id: number, start: string) {
    const result = await this.db.execute<{
      city: string;
      date: string;
      cinema: string;
      time: string;
      tech: string | null;
      kind: string | null;
      dub: string | null;
    }>(sql`
with sessions as (
select screening_city, date_of_showing, cinema,showtime,screening_tech,screening_type,dub_language from public."finalShowtimes" where tmdb_id=${id}
union all
select t.screening_city,t.date_of_showing,t.cinema,t.showtime,t.screening_tech,t.screening_type,t.dub_language from public."finalTheques" t join public."finalThequeMovies" m using(tmdb_id) where t.tmdb_id=${id} and m.solo_update=false)
select screening_city as city,date_of_showing::text as date,cinema,
max(showtime)::text as time,screening_tech as tech,screening_type as kind,dub_language as dub
from sessions where date_of_showing between ${start}::date and ${start}::date+179 and showtime<time '24:00' and trim(cinema)<>'' and trim(screening_city)<>''
group by screening_city,date_of_showing,cinema,screening_tech,screening_type,dub_language,(showtime<time '01:05') order by date`);
    return result.rows;
  }

  async compactEligibility(
    cities: readonly string[],
    start: string,
    cityEnd: string,
    end: string,
    ids: string[],
    allIds: string[] | null,
    today: string,
    minute: number,
  ) {
    // The sitemap includes venues with future-only programs. National and
    // city eligibility retain their existing date windows.
    const venueEnd = allIds ? sql`'infinity'::date` : sql`${end}`;
    const ready = sql`with screenings as (
select tmdb_id,screening_city,cinema,date_of_showing,showtime,false as art from public."finalShowtimes" where date_of_showing between ${start} and ${venueEnd}
union all
select t.tmdb_id,t.screening_city,t.cinema,t.date_of_showing,t.showtime,true from public."finalTheques" t join public."finalThequeMovies" m using(tmdb_id) where m.solo_update=false and t.date_of_showing between ${start} and ${venueEnd}),
eligible as (
select screening_city as city,cinema,date_of_showing as day,art,tmdb_id,tmdb_id=any(${sql.param(ids)}::bigint[]) as listed
from screenings where screening_city=any(${sql.param(cities)}::text[]) and trim(cinema)<>'' and showtime<time '24:00'
and (date_of_showing+ (showtime<time '01:05')::int,extract(hour from showtime)*60+extract(minute from showtime)) >= (${today}::date,${minute}::int))`;
    const result = await this.db.execute<{
      city: string;
      cinema: string;
      active: boolean;
      venue: boolean;
      national: boolean;
    }>(
      allIds
        ? sql`${ready}
select city,cinema,bool_or(listed and day<=${cityEnd}) active,bool_or(art or tmdb_id=any(${sql.param(allIds)}::bigint[])) venue,bool_or(listed and day<=${end}) national from eligible group by city,cinema`
        : sql`${ready} select '' city,'' cinema,false active,false venue,exists(select 1 from eligible where listed) national`,
    );
    return result.rows;
  }

  async findShowtimeEligibilityCandidates(
    cities: readonly string[],
    startDate: string,
    endDate: string,
  ) {
    if (cities.length === 0) return [];
    const ordinary = await this.db
      .selectDistinct({
        tmdbId: finalShowtimes.tmdbId,
        screeningCity: finalShowtimes.screeningCity,
        dateOfShowing: finalShowtimes.dateOfShowing,
        cinema: finalShowtimes.cinema,
        showtime: finalShowtimes.showtime,
      })
      .from(finalShowtimes)
      .where(
        and(
          inArray(finalShowtimes.screeningCity, cities),
          gte(finalShowtimes.dateOfShowing, startDate),
          lte(finalShowtimes.dateOfShowing, endDate),
        ),
      );
    const cinematheque = await this.db
      .selectDistinct({
        tmdbId: finalTheques.tmdbId,
        screeningCity: finalTheques.screeningCity,
        dateOfShowing: finalTheques.dateOfShowing,
        cinema: finalTheques.cinema,
        showtime: finalTheques.showtime,
      })
      .from(finalTheques)
      .innerJoin(
        finalThequeMovies,
        eq(finalTheques.tmdbId, finalThequeMovies.tmdbId),
      )
      .where(
        and(
          inArray(finalTheques.screeningCity, cities),
          gte(finalTheques.dateOfShowing, startDate),
          lte(finalTheques.dateOfShowing, endDate),
          eq(finalThequeMovies.soloUpdate, false),
        ),
      );
    return [
      ...ordinary.map((row) => ({ ...row, isCinematheque: false })),
      ...cinematheque.map((row) => ({ ...row, isCinematheque: true })),
    ];
  }

  async findShowtimeRows(
    range: PublicShowtimeRange,
  ): Promise<readonly unknown[]> {
    try {
      const city = range.city;
      const conditions = [
        eq(finalShowtimes.screeningCity, city),
        gte(finalShowtimes.dateOfShowing, range.startDate),
        lte(finalShowtimes.dateOfShowing, range.endDate),
      ];
      if (range.cinemaNames)
        conditions.push(venue(finalShowtimes.cinema, range.cinemaNames));
      if (range.tmdbId) {
        conditions.push(eq(finalShowtimes.tmdbId, Number(range.tmdbId)));
      }

      const rows = await this.db
        .select({ tmdbId: finalShowtimes.tmdbId, ...screeningFields })
        .from(finalShowtimes)
        .where(and(...conditions))
        .orderBy(
          asc(finalShowtimes.tmdbId),
          asc(finalShowtimes.dateOfShowing),
          asc(finalShowtimes.cinema),
          asc(finalShowtimes.showtime),
          asc(finalShowtimes.screeningTech),
          asc(finalShowtimes.screeningType),
          asc(finalShowtimes.dubLanguage),
          asc(finalShowtimes.id),
        );
      return rows.map((row) => ({ ...row, screeningCity: city }));
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findCinemathequeShowtimeRows(range: PublicCinemathequeRange) {
    try {
      return await this.db
        .select(cinemathequeShowtimeProjection)
        .from(finalTheques)
        .innerJoin(
          finalThequeMovies,
          eq(finalTheques.tmdbId, finalThequeMovies.tmdbId),
        )
        .where(cinemathequeFilter(range))
        .orderBy(
          asc(finalTheques.dateOfShowing),
          asc(finalTheques.tmdbId),
          ...screeningOrder,
        );
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  private async programGroups(range: PublicCinemathequeRange) {
    try {
      return await this.db
        .select({
          movie: cinemathequeMovieProjection,
          // The PK determines the complete movie projection. Keep vote counts
          // as text in that projection and aggregate only lossless text fields.
          sessions: sql<ProgramSession[]>`json_agg(json_build_array(
            ${finalTheques.screeningCity}, ${finalTheques.dateOfShowing},
            ${finalTheques.cinema}, ${finalTheques.showtime},
            ${finalTheques.englishHref}, ${finalTheques.hebrewHref},
            ${finalTheques.screeningTech}, ${finalTheques.screeningType}, ${finalTheques.dubLanguage}
          ) order by ${finalTheques.dateOfShowing}, ${sql.join(screeningOrder, sql`, `)})`,
        })
        .from(finalTheques)
        .innerJoin(
          finalThequeMovies,
          eq(finalTheques.tmdbId, finalThequeMovies.tmdbId),
        )
        .where(cinemathequeFilter(range))
        .groupBy(finalThequeMovies.tmdbId)
        .orderBy(asc(finalThequeMovies.tmdbId));
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findCinemathequeRows(range: PublicCinemathequeRange) {
    const groups = await this.programGroups(range);
    const rows = groups.flatMap(({ movie, sessions }) =>
      sessions.map(
        ([
          screeningCity,
          dateOfShowing,
          cinema,
          showtime,
          englishHref,
          hebrewHref,
          screeningTech,
          screeningType,
          dubLanguage,
        ]) => ({
          movie,
          showtime: {
            tmdbId: movie.tmdbId,
            screeningCity,
            dateOfShowing,
            cinema,
            showtime,
            englishHref,
            hebrewHref,
            screeningTech,
            screeningType,
            dubLanguage,
          },
        }),
      ),
    );
    // Stable sort on ISO date preserves the group's numeric TMDB order and
    // PostgreSQL's ordering within each movie/day, including exact duplicates.
    return rows.sort((a, b) =>
      a.showtime.dateOfShowing < b.showtime.dateOfShowing
        ? -1
        : a.showtime.dateOfShowing > b.showtime.dateOfShowing
          ? 1
          : 0,
    );
  }

  // Only called for the future tail after a fully covered first week.
  async nextMovieDate(id: string, city: string, start: string, end: string) {
    try {
      const answer = await this.db.execute<{ first: string | null }>(sql`
        select min(date_of_showing)::text as first from (
          select date_of_showing,cinema,showtime from public."finalShowtimes"
            where tmdb_id=${Number(id)} and screening_city=${city}
          union all
          select t.date_of_showing,t.cinema,t.showtime from public."finalTheques" t
            join public."finalThequeMovies" m using(tmdb_id)
            where t.tmdb_id=${Number(id)} and t.screening_city=${city} and m.solo_update=false
        ) sessions where date_of_showing between ${start} and ${end}
          and btrim(cinema,${locationTrimCharacters})<>'' and showtime is not null`);
      return answer.rows[0]?.first ?? null;
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async movieDayRows(id: string, city: string, date: string) {
    const t = finalShowtimes;
    // v1 schedule uses exact city and a metadata sort. v1 availability
    // trims the city and orders ties by UUID. Keep both orders in one read.
    try {
      const rows = await this.db
        .select({
          ...screeningFields,
          screeningCity: t.screeningCity,
          scheduleOrder: sql<number>`(row_number() over (order by ${t.cinema}, ${t.showtime}, ${t.screeningTech}, ${t.screeningType}, ${t.dubLanguage}, ${t.id}))::int`,
        })
        .from(t)
        .where(
          and(
            eq(t.tmdbId, Number(id)),
            eq(t.dateOfShowing, date),
            eq(sql`btrim(${t.screeningCity}, ${locationTrimCharacters})`, city),
          ),
        )
        .orderBy(t.showtime, t.screeningCity, t.cinema, t.id);
      return rows.map((row) => ({ ...row, tmdbId: Number(id) }));
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async discoveryRows(
    id: string,
    from: string,
    scope: DiscoveryScope,
  ): Promise<TicketCandidate[]> {
    const alternatives = "city" in scope;
    if (!alternatives && !scope.cities.length) return [];
    const schedule = alternatives && scope.schedules;
    // iOS alternatives use the schedule (including unlinked programmes).
    // All other discovery reads require a booking. A row with an unproven
    // URL must survive independently until service-side URL validation.
    const source = schedule
      ? sql`
      select screening_city,date_of_showing,cinema,showtime,screening_tech,screening_type,dub_language,null::text[] links
      from public."finalShowtimes" where tmdb_id=${Number(id)}
      union all
      select t.screening_city,t.date_of_showing,t.cinema,t.showtime,t.screening_tech,t.screening_type,t.dub_language,null::text[]
      from public."finalTheques" t join public."finalThequeMovies" m using(tmdb_id)
      where t.tmdb_id=${Number(id)} and m.solo_update=false`
      : sql`
      select screening_city,date_of_showing,cinema,showtime,screening_tech,screening_type,dub_language,
        case when english_href collate "C" ~ ${simpleBookingUrl} or hebrew_href collate "C" ~ ${simpleBookingUrl}
          then null else array[english_href,hebrew_href] end links
      from public."finalShowtimes" where tmdb_id=${Number(id)}
      and (english_href is not null or hebrew_href is not null)
      ${alternatives ? sql`` : sql`and btrim(screening_city, ${locationTrimCharacters})=any(${sql.param(scope.cities)}::text[])`}`;
    // Push the inclusive clock test before selecting a representative.
    // Split preferred dates and carryover time bands. The first raw row
    // determines Android city order, whereas eligibility uses cinema time.
    const when = alternatives
      ? sql`and date_of_showing <= ${from}::date+179
       and (btrim(screening_city,${locationTrimCharacters})<>${scope.city} or date_of_showing>${scope.date}::date)`
      : sql``;
    const preferred = alternatives
      ? sql`(date_of_showing=${scope.date}::date)`
      : sql`false`;
    try {
      const result = await this.db.execute<TicketCandidate>(sql`
       with source as (${source}), ranked as (
        select *, row_number() over (
          partition by screening_city,cinema,screening_tech,screening_type,dub_language,
            (showtime < time '01:05'), ${preferred}, links
          order by date_of_showing,showtime
        ) as pos from source
        where date_of_showing>=${from} and showtime < time '24:00'
        and btrim(cinema,${locationTrimCharacters})<>'' and btrim(screening_city,${locationTrimCharacters})<>''
        and (date_of_showing+(showtime<time '01:05')::int,
          extract(hour from showtime)*60+extract(minute from showtime)) >= (${scope.civilDate}::date,${scope.minute}::int)
        ${when}
       )
       select screening_city "screeningCity", date_of_showing::text "dateOfShowing", cinema, showtime::text showtime,
        screening_tech "screeningTech",screening_type "screeningType",dub_language "dubLanguage",links
       from ranked where pos=1 order by date_of_showing,showtime,screening_city,cinema`);
      return result.rows;
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async ticketCandidates(id: string, fromDate: string, scope: TicketScope) {
    const t = finalShowtimes;
    const city = sql`btrim(${t.screeningCity}, ${locationTrimCharacters})`;
    const page = "page" in scope ? scope.page : undefined;
    const selected =
      "city" in scope
        ? and(eq(t.dateOfShowing, scope.date), eq(city, scope.city))
        : sql`false`;
    // A deliberately narrow positive test, never a rejection rule. A plain
    // ASCII DNS host followed by "/" has no credentials or port. All other
    // links go through the same URL checks as v1, including invalid pairs.
    const plain = simpleBookingUrl;
    const proven = sql`(${t.englishHref} COLLATE "C" ~ ${plain} OR ${t.hebrewHref} COLLATE "C" ~ ${plain})`;
    try {
      const fields = {
        screeningCity: t.screeningCity,
        dateOfShowing: t.dateOfShowing,
        cinema: t.cinema,
        showtime: t.showtime,
        screeningTech: t.screeningTech,
        screeningType: t.screeningType,
        dubLanguage: t.dubLanguage,
        links: sql<
          (string | null)[] | null
        >`case when not (${page ? sql`true` : selected}) and ${proven} then null else array[${t.englishHref},${t.hebrewHref}] end`.as(
          "booking_links",
        ),
      };
      const where = and(
        eq(t.tmdbId, Number(id)),
        gte(t.dateOfShowing, fromDate),
        sql`(${t.englishHref} is not null or ${t.hebrewHref} is not null)`,
        "cities" in scope ? inArray(city, scope.cities) : undefined,
      );
      if ("page" in scope) {
        // Keep every matching booking in native cinema-day order.
        return await this.db
          .select(fields)
          .from(t)
          .where(where)
          .orderBy(
            asc(t.dateOfShowing),
            sql`(${t.showtime} < time '01:05') asc`,
            asc(t.showtime),
            asc(t.screeningCity),
            asc(t.cinema),
            asc(t.id),
          )
          .limit(scope.page.limit)
          .offset(scope.page.offset);
      }

      // Only future, proven, nonselected bookings can share a representative.
      // Same city, venue and all filter fields imply identical eligibility.
      // Retain the first raw clock in EACH band to preserve both Android's
      // insertion-order ties and the cinema-day minimum. Today still needs
      // the full grace-period check. Selected rows, including duplicates,
      // and every unproven URL pair always keep their individual identity.
      const c = this.db
        .select({ ...fields, id: t.id })
        .from(t)
        .where(where)
        .as("candidates");
      const identity = sql`case when ${c.dateOfShowing} > ${scope.today} and ${c.links} is null then null else ${c.id} end`;
      const meta = {
        screeningCity: c.screeningCity,
        dateOfShowing: c.dateOfShowing,
        cinema: c.cinema,
        screeningTech: c.screeningTech,
        screeningType: c.screeningType,
        dubLanguage: c.dubLanguage,
      };
      const earliest = sql<string | null>`min(${c.showtime})`;
      return await this.db
        .select({ ...meta, showtime: earliest, links: c.links })
        .from(c)
        .groupBy(
          ...Object.values(meta),
          c.links,
          identity,
          sql`(${c.showtime} < time '01:05')`,
        )
        .orderBy(
          asc(c.dateOfShowing),
          earliest,
          asc(c.screeningCity),
          asc(c.cinema),
          sql`min(${c.id}::text collate "C")`,
        );
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findMovieShowtimeRows(
    tmdbId: string,
    fromDate: string,
  ): Promise<readonly unknown[]> {
    try {
      const id = Number(tmdbId);
      const rows = await this.db
        .select({
          screeningCity: finalShowtimes.screeningCity,
          ...screeningFields,
        })
        .from(finalShowtimes)
        .where(
          and(
            eq(finalShowtimes.tmdbId, id),
            gte(finalShowtimes.dateOfShowing, fromDate),
          ),
        )
        .orderBy(
          asc(finalShowtimes.dateOfShowing),
          asc(finalShowtimes.showtime),
          asc(finalShowtimes.screeningCity),
          asc(finalShowtimes.cinema),
          asc(finalShowtimes.id),
        );
      return rows.map((row) => ({ ...row, tmdbId: id }));
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findTheaterCityRows(
    locationKeys?: readonly string[],
  ): Promise<readonly unknown[]> {
    try {
      return await this.db
        .select({
          chain: theaters.chain,
          address: theaters.address,
          location: theaters.location,
          theaterName: theaters.theaterName,
          hebrewName: theaters.hebrewName,
          hebrewAddress: theaters.hebrewAddress,
          theaterLatitude: theaters.latitude,
          theaterLongitude: theaters.longitude,
          cityName: cities.name,
          cityHebrewName: cities.hebrewName,
          altSpellings: cities.altSpellings,
          cityLatitude: cities.latitude,
          cityLongitude: cities.longitude,
          zoomLayer: cities.zoomLayer,
          neighboringCities: cities.neighboringCities,
        })
        .from(theaters)
        .fullJoin(cities, eq(theaters.cityName, cities.name))
        .where(
          locationKeys
            ? inArray(
                sql`btrim(${theaters.location}, ${locationTrimCharacters})`,
                locationKeys,
              )
            : undefined,
        )
        .orderBy(
          asc(cities.name),
          asc(theaters.chain),
          asc(theaters.address),
          asc(theaters.location),
        );
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  // The two schedule sources share a single round trip. No booking URLs,
  // poster data, or individual performance times leave PostgreSQL.
  async futureVenueFilms(
    cities: readonly string[],
    names: readonly string[],
    after: string,
  ) {
    const rows = await this.db.execute<{
      city: string;
      cinema: string;
      id: string;
      code: string;
      title: string | null;
      hebrew: string | null;
      year: number | null;
    }>(sql`with future as (
      select distinct tmdb_id, screening_city, cinema, false as art
      from public."finalShowtimes"
      where date_of_showing > ${after} and showtime < time '24:00'
        and screening_city = any(${sql.param(cities)}::text[])
        and ${venue(finalShowtimes.cinema, names)}
      union all
      select distinct tmdb_id, screening_city, cinema, true
      from public."finalTheques"
      where date_of_showing > ${after} and showtime < time '24:00'
        and screening_city = any(${sql.param(cities)}::text[])
        and ${venue(finalTheques.cinema, names)}
    )
    select f.screening_city as city, f.cinema, f.tmdb_id::text as id, c.movie_code as code,
      m.english_title as title, m.hebrew_title as hebrew, m.release_year::integer as year
    from future f join public."movieCodes" c using (tmdb_id)
    left join public."finalThequeMovies" m on f.art and m.tmdb_id=f.tmdb_id and not m.solo_update
    where (not f.art or m.tmdb_id is not null)
      and not exists (select from public.retained_movie_pages r where r.tmdb_id=f.tmdb_id
                      and r.inactive_since <= statement_timestamp() - interval '1440 hours')
    order by f.tmdb_id, f.art desc`);
    return rows.rows;
  }

  async listActiveCinemathequeMovieCodes(
    instant: Date,
  ): Promise<readonly string[]> {
    const localTime = sql`(${instant.toISOString()}::timestamptz AT TIME ZONE 'Asia/Jerusalem')`;
    const rows = await this.db
      .selectDistinct({ code: movieCodes.movieCode })
      .from(finalTheques)
      .innerJoin(
        finalThequeMovies,
        eq(finalThequeMovies.tmdbId, finalTheques.tmdbId),
      )
      .innerJoin(movieCodes, sql`${movieCodes.tmdbId} = ${finalTheques.tmdbId}`)
      .where(
        and(
          eq(finalThequeMovies.soloUpdate, false),
          sql`${finalTheques.dateOfShowing} >= ${localTime}::date - 1`,
          sql`public.is_visible_cinema_showtime(${finalTheques.dateOfShowing}, ${finalTheques.showtime}, ${localTime})`,
        ),
      );
    return rows.map(({ code }) => code);
  }

  async listInactiveMovieCodes(instant: Date) {
    // Keep inactive owners in the batch even after expiration. Otherwise a
    // delayed catalog refresh could put an expired code back into the XML.
    const local = sql`(${instant.toISOString()}::timestamptz AT TIME ZONE 'Asia/Jerusalem')`;
    const cutoff = new Date(instant.getTime() - 60 * 86_400_000);
    return this.db
      .select({
        code: movieCodes.movieCode,
        retained: sql<boolean>`(
          ${retainedMoviePages.inactiveSince} > ${cutoff.toISOString()}::timestamptz
          AND ${movieCodes.tmdbId} BETWEEN 1 AND 2147483647
          AND NULLIF(trim(${retainedMoviePages.title}), '') IS NOT NULL
          AND (coalesce(${retainedMoviePages.releaseYear}, 0) > 0
            OR NULLIF(trim(${retainedMoviePages.posterPath}), '') IS NOT NULL)
        )`,
        hasCommercialScreening: sql<boolean>`EXISTS (
          SELECT 1 FROM ${finalShowtimes}
          WHERE ${finalShowtimes.tmdbId} = ${movieCodes.tmdbId}
          AND ${finalShowtimes.dateOfShowing} >= ${local}::date - 1
          AND public.is_visible_cinema_showtime(${finalShowtimes.dateOfShowing}, ${finalShowtimes.showtime}, ${local})
        )`,
      })
      .from(retainedMoviePages)
      .innerJoin(movieCodes, eq(movieCodes.tmdbId, retainedMoviePages.tmdbId))
      .where(isNotNull(retainedMoviePages.inactiveSince));
  }

  private async retainedExtrasAvailable() {
    return (
      this.snapshots.getStore()?.extras ??
      (
        await this.db.execute<{ enabled: boolean }>(
          sql`select ${extrasAvailable} as enabled`,
        )
      ).rows[0]?.enabled
    );
  }

  async findRetainedMovieById(tmdbId: string) {
    const extras = await this.retainedExtrasAvailable();
    const [row] = await this.db
      .select(retainedProjection(extras))
      .from(retainedMoviePages)
      .where(eq(retainedMoviePages.tmdbId, BigInt(tmdbId)))
      .limit(1);
    return row ?? null;
  }

  // A snapshot uses a single PostgreSQL client. Joining here avoids queuing
  // the code lookup and three independent metadata reads on that client.
  async findMovieSourcesByCode(movieCode: string) {
    try {
      const extras = await this.retainedExtrasAvailable();
      const [row] = await this.db
        .select({
          tmdbId: movieCodes.tmdbId,
          nowPlaying: nowPlayingProjection,
          comingSoon: comingSoonProjection,
          // Drizzle uses the first column to recognize an absent left join.
          // A real retention record can have a null title.
          retained: {
            tmdbId: retainedMoviePages.tmdbId,
            ...retainedProjection(extras),
          },
        })
        .from(movieCodes)
        .leftJoin(
          finalMovies,
          and(
            eq(finalMovies.tmdbId, movieCodes.tmdbId),
            eq(finalMovies.soloUpdate, false),
          ),
        )
        .leftJoin(
          finalSoons,
          and(
            eq(finalSoons.tmdbId, movieCodes.tmdbId),
            eq(finalSoons.soloUpdate, false),
          ),
        )
        .leftJoin(
          retainedMoviePages,
          eq(retainedMoviePages.tmdbId, movieCodes.tmdbId),
        )
        .where(and(eq(movieCodes.movieCode, movieCode), publicOwner))
        .orderBy(...comingSoonOrder())
        .limit(1);
      if (!row) return null;
      return { ...row, tmdbId: row.tmdbId.toString() };
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findMovieCodeByCode(movieCode: string): Promise<string | null> {
    try {
      const result = await this.db
        .select({ tmdbId: movieCodes.tmdbId })
        .from(movieCodes)
        .where(and(eq(movieCodes.movieCode, movieCode), publicOwner))
        .limit(1);
      return result[0]?.tmdbId.toString() ?? null;
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findNowPlayingMovieById(tmdbId: string): Promise<unknown | null> {
    try {
      const result = await this.db
        .select(nowPlayingProjection)
        .from(finalMovies)
        .where(
          and(
            eq(finalMovies.tmdbId, Number(tmdbId)),
            eq(finalMovies.soloUpdate, false),
          ),
        )
        .limit(1);
      return result[0] ?? null;
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findComingSoonMovieById(tmdbId: string): Promise<unknown | null> {
    try {
      const result = await this.db
        .select(comingSoonProjection)
        .from(finalSoons)
        .where(
          and(
            eq(finalSoons.tmdbId, Number(tmdbId)),
            eq(finalSoons.soloUpdate, false),
          ),
        )
        .orderBy(...comingSoonOrder())
        .limit(1);
      return result[0] ?? null;
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findNowPlayingMoviesByIds(
    tmdbIds: readonly string[],
  ): Promise<readonly unknown[]> {
    const ids = movieIds(tmdbIds);
    if (!ids.length) return [];
    try {
      return await this.db
        .select(nowPlayingProjection)
        .from(finalMovies)
        .where(
          and(
            sql`${finalMovies.tmdbId} = any(${sql.param(ids)}::integer[])`,
            eq(finalMovies.soloUpdate, false),
          ),
        )
        .orderBy(asc(finalMovies.tmdbId));
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }

  async findComingSoonMoviesByIds(
    tmdbIds: readonly string[],
  ): Promise<readonly unknown[]> {
    const ids = movieIds(tmdbIds);
    if (ids.length === 0) return [];
    try {
      return await this.db
        .select(comingSoonProjection)
        .from(finalSoons)
        .where(
          and(
            sql`${finalSoons.tmdbId} = any(${sql.param(ids)}::integer[])`,
            eq(finalSoons.soloUpdate, false),
          ),
        )
        .orderBy(
          asc(finalSoons.releaseDate),
          sql`${finalSoons.popularity} DESC NULLS LAST`,
          asc(finalSoons.englishTitle),
          asc(finalSoons.tmdbId),
          asc(finalSoons.id),
        );
    } catch (error) {
      throw new CatalogDatabaseError(error);
    }
  }
}
