import { retainedMovie } from "./retained.js";
import { timeCatalogStage, mapSampledRows } from "../catalog-timing.js";
import {
  movieCatalogModeSchema,
  movieCatalogDataSchema,
  publicCinemathequeDataSchema,
  publicShowtimeSchema,
  publicTheaterDataSchema,
  ticketAvailabilityShowtimeSchema,
  type MovieCatalogData,
  type MovieCatalogMode,
  type PublicCinemathequeData,
  type PublicShowtime,
  type PublicTheaterData,
  type PublicCinemaPageData,
  type TicketAvailabilityShowtime,
} from "@kartiseret/contracts/public-data";
import {
  httpUrlSchema,
  movieCodeSchema,
  parseBoundary,
  tmdbIdSchema,
} from "@kartiseret/contracts/runtime";
import {
  movieSchema,
  type Movie,
  citySchema,
  theaterSchema,
} from "@kartiseret/contracts/movies";
import { CatalogDataIntegrityError } from "../catalog/errors.js";
import {
  isPendingSoloUpdate,
  toComingSoonMovie,
  toNowPlayingMovie,
} from "../catalog/movie-mapper.js";
import { orderNowPlayingRows } from "../catalog/now-playing-ranking.js";
import type {
  PublicCinemathequeRange,
  PublicDataRepository,
  PublicShowtimeRange,
} from "./repository.js";
import { PublicDataIntegrityError } from "./errors.js";
import {
  findCinemaIdentityForScreening,
  findTheaterByCinemaId,
  canonicalCinemaName,
  getCinemaIdentityById,
} from "@kartiseret/contracts/cinema-identities";
import { addCalendarDays } from "@kartiseret/contracts/showtime-links";
import {
  createShowtimeInclusionPredicate,
  getCinemaDayDate,
  shouldIncludeShowtime,
} from "@kartiseret/contracts/showtime-day";
import * as z from "zod";

function readField(value: unknown, field: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[field]
    : undefined;
}

function numericValue(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function comparePopularityDescending(left: unknown, right: unknown): number {
  const leftValue = numericValue(left);
  const rightValue = numericValue(right);
  if (leftValue === null || rightValue === null) {
    if (leftValue !== rightValue) {
      return leftValue === null ? 1 : -1;
    }
    return 0;
  }
  return rightValue - leftValue;
}

function compareTmdbIds(left: string, right: string): number {
  const leftId = BigInt(left);
  const rightId = BigInt(right);
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
}

function compareNowPlayingRows(left: unknown, right: unknown): number {
  return (
    comparePopularityDescending(
      readField(left, "popularity"),
      readField(right, "popularity"),
    ) ||
    compareTmdbIds(
      tmdbIdSchema.parse(readField(left, "tmdbId")),
      tmdbIdSchema.parse(readField(right, "tmdbId")),
    )
  );
}

function compareComingSoonRows(left: unknown, right: unknown): number {
  const leftReleaseDate = String(readField(left, "releaseDate") ?? "");
  const rightReleaseDate = String(readField(right, "releaseDate") ?? "");
  const leftTitle = String(readField(left, "englishTitle") ?? "").trim();
  const rightTitle = String(readField(right, "englishTitle") ?? "").trim();

  return (
    leftReleaseDate.localeCompare(rightReleaseDate) ||
    comparePopularityDescending(
      readField(left, "popularity"),
      readField(right, "popularity"),
    ) ||
    leftTitle.localeCompare(rightTitle) ||
    compareTmdbIds(
      tmdbIdSchema.parse(readField(left, "tmdbId")),
      tmdbIdSchema.parse(readField(right, "tmdbId")),
    )
  );
}

function buildMovieCodeIndex(
  rows: readonly unknown[],
  movieCodes: ReadonlyMap<string, string>,
): Map<string, string> {
  const index = new Map<string, string>();
  for (const row of rows) {
    const tmdbId = tmdbIdSchema.parse(readField(row, "tmdbId"));
    const movieCode = movieCodes.get(tmdbId);
    if (movieCode === undefined) {
      continue;
    }
    const parsedCode = movieCodeSchema.safeParse(movieCode);
    if (!parsedCode.success) {
      throw new CatalogDataIntegrityError(
        "A movie code row does not match the public route-code format.",
        parsedCode.error,
      );
    }
    index.set(tmdbId, parsedCode.data);
  }
  return index;
}

function isPublished(row: unknown) {
  return !isPendingSoloUpdate(readField(row, "soloUpdate"));
}

export async function getMovieCatalog(
  repository: PublicDataRepository,
  mode: MovieCatalogMode,
  onCodeLookupFailure?: (error: unknown) => void,
): Promise<MovieCatalogData> {
  const parsedMode = parseBoundary(
    movieCatalogModeSchema,
    mode,
    "movie catalog mode",
  );
  const rows = await timeCatalogStage("movie_rows", async () =>
    parsedMode === "nowPlaying"
      ? [...(await repository.findNowPlayingRows())]
      : [...(await repository.findComingSoonRows())],
  );
  const visibleRows = rows.filter(isPublished);
  const orderedRows =
    parsedMode === "nowPlaying"
      ? orderNowPlayingRows(visibleRows)
      : visibleRows.sort(compareComingSoonRows);

  const ids = orderedRows.map((row) =>
    tmdbIdSchema.parse(readField(row, "tmdbId")),
  );
  let codeMap: ReadonlyMap<string, string> = new Map();
  let movieCodesStatus: MovieCatalogData["movieCodesStatus"] = "ready";

  try {
    codeMap = await timeCatalogStage("movie_codes", () =>
      repository.findMovieCodes(ids),
    );
  } catch (error) {
    movieCodesStatus = "failed";
    onCodeLookupFailure?.(error);
  }

  const codeIndex = buildMovieCodeIndex(orderedRows, codeMap);
  const movies = mapSampledRows(() =>
    orderedRows.map((row) => {
      const tmdbId = tmdbIdSchema.parse(readField(row, "tmdbId"));
      const movieCode = codeIndex.get(tmdbId);
      return parsedMode === "nowPlaying"
        ? toNowPlayingMovie(row, movieCode)
        : toComingSoonMovie(row, movieCode);
    }),
  );

  return parseBoundary(
    movieCatalogDataSchema,
    { mode: parsedMode, movies, movieCodesStatus },
    `${parsedMode} catalog response`,
  );
}

const databaseShowtimeRowSchema = z.object({
  tmdbId: z.union([z.number().int(), z.null()]),
  screeningCity: z.string().nullable(),
  dateOfShowing: z.string().nullable(),
  cinema: z.string().nullable(),
  showtime: z.string().nullable(),
  englishHref: z.string().nullable(),
  hebrewHref: z.string().nullable(),
  screeningTech: z.string().nullable(),
  screeningType: z.string().nullable(),
  dubLanguage: z.string().nullable(),
});

const databaseCinemathequeRowSchema = z.object({
  movie: z.unknown(),
  showtime: databaseShowtimeRowSchema,
});

export function normalizeLocalTime(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(
    value.trim(),
  );
  if (!match) {
    return value;
  }
  return `${match[1]!.padStart(2, "0")}:${match[2]}`;
}

export function normalizeHttpUrl(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const result = httpUrlSchema.safeParse(value);
  return result.success ? result.data : null;
}

function mapDatabaseShowtime(value: unknown): PublicShowtime {
  const row = databaseShowtimeRowSchema.safeParse(value);
  if (!row.success) {
    throw new CatalogDataIntegrityError(
      "A showtime row does not match the expected database shape.",
      row.error,
    );
  }
  const normalized = publicShowtimeSchema.safeParse({
    tmdbId: row.data.tmdbId,
    screeningCity: row.data.screeningCity?.trim(),
    dateOfShowing: row.data.dateOfShowing,
    cinema: row.data.cinema
      ? canonicalCinemaName(row.data.cinema)
      : row.data.cinema,
    showtime: normalizeLocalTime(row.data.showtime),
    englishHref: normalizeHttpUrl(row.data.englishHref),
    hebrewHref: normalizeHttpUrl(row.data.hebrewHref),
    screeningTech: row.data.screeningTech ?? "",
    screeningType: row.data.screeningType ?? "",
    dubLanguage: row.data.dubLanguage,
  });
  if (!normalized.success) {
    throw new CatalogDataIntegrityError(
      "A showtime row could not be normalized for the public API.",
      normalized.error,
    );
  }
  return normalized.data;
}

async function programScreenings(
  repository: PublicDataRepository,
  range: PublicCinemathequeRange,
) {
  if (repository.findCinemathequeShowtimeRows)
    return repository.findCinemathequeShowtimeRows(range);
  const rows = await repository.findCinemathequeRows(range);
  return rows.flatMap((row) => {
    const parsed = databaseCinemathequeRowSchema.safeParse(row);
    return parsed.success && readField(parsed.data.movie, "soloUpdate") !== true
      ? [parsed.data.showtime]
      : [];
  });
}

export async function getShowtimeRange(
  repository: PublicDataRepository,
  range: PublicShowtimeRange,
  commercialOnly = false,
): Promise<PublicShowtime[]> {
  const [rows, cinemathequeRows] = await Promise.all([
    repository.findShowtimeRows(range),
    commercialOnly ? [] : programScreenings(repository, range),
  ]);
  return normalizeScheduleRows(rows, cinemathequeRows);
}
function normalizeScheduleRows(
  rows: readonly unknown[],
  cinemathequeRows: readonly unknown[],
) {
  const completeRows = (values: readonly unknown[]) =>
    values.filter((value) => {
      const tmdbId = readField(value, "tmdbId");
      const city = readField(value, "screeningCity");
      const date = readField(value, "dateOfShowing");
      const cinema = readField(value, "cinema");
      const showtime = readField(value, "showtime");

      // Rows with nullable identity or schedule fields cannot appear in the UI.
      return (
        tmdbId !== null &&
        city !== null &&
        typeof city === "string" &&
        city.trim().length > 0 &&
        date !== null &&
        cinema !== null &&
        typeof cinema === "string" &&
        cinema.trim().length > 0 &&
        showtime !== null &&
        typeof showtime === "string" &&
        showtime.trim().length > 0
      );
    });
  const ordinaryShowtimes = completeRows(rows).map(mapDatabaseShowtime);
  const cinemaShowtimes =
    completeRows(cinemathequeRows).map(mapDatabaseShowtime);
  const showtimesByIdentity = new Map<string, PublicShowtime>();
  for (const showtime of [...ordinaryShowtimes, ...cinemaShowtimes]) {
    const identity = [
      showtime.tmdbId,
      showtime.screeningCity,
      showtime.dateOfShowing,
      showtime.cinema,
      showtime.showtime,
      showtime.screeningTech,
      showtime.screeningType,
      showtime.dubLanguage ?? "",
      showtime.englishHref ?? "",
      showtime.hebrewHref ?? "",
    ].join("\u001f");
    showtimesByIdentity.set(identity, showtime);
  }
  return [...showtimesByIdentity.values()];
}

export type PublicCinemaPageContext = {
  theaterCatalog: PublicTheaterData;
  nowPlaying: MovieCatalogData;
  comingSoon: MovieCatalogData;
};

// Venue screenings are chronological. SSR already has both complete v1
// catalogs in global order. The API needs only referenced films. Keep that
// partial result local to this page so it cannot seed a full catalog key.
async function venueMovies(
  repository: PublicDataRepository,
  ids: readonly string[],
): Promise<Map<string, Movie>> {
  if (
    repository.findNowPlayingMoviesByIds &&
    repository.findComingSoonMoviesByIds
  ) {
    const [playing, upcoming] = await Promise.all([
      repository.findNowPlayingMoviesByIds(ids),
      repository.findComingSoonMoviesByIds(ids),
    ]);
    const now = playing.filter(isPublished);
    const soon = upcoming.filter(isPublished).sort(compareComingSoonRows);
    const rows = [...now, ...soon];
    const movieIds = [
      ...new Set(
        rows.map((row) => tmdbIdSchema.parse(readField(row, "tmdbId"))),
      ),
    ];
    let codes: ReadonlyMap<string, string>;
    try {
      codes = await timeCatalogStage("movie_codes", () =>
        repository.findMovieCodes(movieIds),
      );
    } catch (error) {
      throw new CatalogDataIntegrityError(
        "Cinema listings are temporarily unavailable.",
        error,
      );
    }
    const index = buildMovieCodeIndex(rows, codes);
    const code = (row: unknown) =>
      index.get(tmdbIdSchema.parse(readField(row, "tmdbId")));
    const movies = [
      ...soon.map((row) => toComingSoonMovie(row, code(row))),
      ...now.map((row) => toNowPlayingMovie(row, code(row))),
    ];
    return new Map(movies.map((movie) => [movie.tmdbId, movie]));
  }
  const [nowPlaying, comingSoon] = await Promise.all([
    getMovieCatalog(repository, "nowPlaying"),
    getMovieCatalog(repository, "comingSoon"),
  ]);
  return catalogMovieIndex(nowPlaying, comingSoon);
}

function catalogMovieIndex(
  nowPlaying: MovieCatalogData,
  comingSoon: MovieCatalogData,
) {
  if (
    nowPlaying.movieCodesStatus !== "ready" ||
    comingSoon.movieCodesStatus !== "ready"
  )
    throw new CatalogDataIntegrityError(
      "Cinema listings are temporarily unavailable.",
    );
  return new Map(
    [...comingSoon.movies, ...nowPlaying.movies].map((movie) => [
      movie.tmdbId,
      movie,
    ]),
  );
}

export async function getCinemaPageData(
  repository: PublicDataRepository,
  cinemaId: string,
  instant = new Date(),
  context?: PublicCinemaPageContext | Promise<PublicCinemaPageContext>,
): Promise<PublicCinemaPageData | null> {
  const identity = getCinemaIdentityById(cinemaId);
  if (!identity) return null;

  const fromDate = getCinemaDayDate(instant);
  const endDate = addCalendarDays(fromDate, 29) ?? fromDate;
  const screeningCities = [
    ...new Set(
      identity.screeningCityKeys.length
        ? identity.screeningCityKeys
        : [identity.city],
    ),
  ];
  const normalizedScreeningCities = new Set(
    screeningCities.map((city) => city.toLocaleLowerCase("en")),
  );
  const ordinaryRowsPromise = Promise.all(
    screeningCities.map((city) =>
      getShowtimeRange(
        repository,
        {
          city,
          startDate: fromDate,
          endDate,
          cinemaNames: identity.cinemaNameKeys,
        },
        true,
      ),
    ),
  );
  const cinemathequeDataPromise = Promise.all(
    screeningCities.map((city) =>
      getCinemathequeData(
        repository,
        {
          city,
          startDate: fromDate,
          endDate,
          cinemaNames: identity.cinemaNameKeys,
        },
        undefined,
        instant,
      ),
    ),
  );
  const [page, ordinaryRows, cinemathequeData] = await Promise.all([
    context ??
      getPublicTheaterData(repository, identity.locationKeys).then(
        (theaterCatalog) => ({ theaterCatalog }),
      ),
    ordinaryRowsPromise,
    cinemathequeDataPromise,
  ]);
  const preloaded =
    "nowPlaying" in page
      ? catalogMovieIndex(page.nowPlaying, page.comingSoon)
      : undefined;
  const theater = findTheaterByCinemaId(
    page.theaterCatalog.theaters,
    identity.id,
  );
  if (!theater) return null;

  const uniqueShowtimes = new Map<string, PublicShowtime>();
  for (const screening of [
    ...ordinaryRows.flat(),
    ...cinemathequeData.flatMap((data) => data.showtimes),
  ]) {
    const matchingIdentity = findCinemaIdentityForScreening(
      screening.screeningCity,
      screening.cinema,
    );
    if (
      matchingIdentity?.id !== identity.id ||
      !normalizedScreeningCities.has(
        screening.screeningCity.toLocaleLowerCase("en"),
      ) ||
      !shouldIncludeShowtime(
        screening.dateOfShowing,
        screening.showtime.trim().slice(0, 5),
        instant,
      )
    ) {
      continue;
    }
    const key = [
      screening.tmdbId,
      screening.dateOfShowing,
      screening.showtime.trim().slice(0, 5),
      screening.screeningTech.toLocaleLowerCase("en"),
      screening.screeningType.toLocaleLowerCase("en"),
      screening.dubLanguage?.toLocaleLowerCase("en") ?? "",
    ].join("|");
    const existing = uniqueShowtimes.get(key);
    if (!existing) {
      uniqueShowtimes.set(key, screening);
    } else {
      uniqueShowtimes.set(key, {
        ...existing,
        englishHref: existing.englishHref ?? screening.englishHref,
        hebrewHref: existing.hebrewHref ?? screening.hebrewHref,
      });
    }
  }

  // Include distant-only commercial releases in the same bounded detail
  // lookup. The future query intentionally omits their titles and artwork.
  const future =
    (
      await repository.futureVenueFilms?.(
        screeningCities,
        identity.cinemaNameKeys,
        endDate,
      )
    )?.filter(
      (row) =>
        normalizedScreeningCities.has(row.city.toLowerCase()) &&
        findCinemaIdentityForScreening(row.city, row.cinema)?.id ===
          identity.id &&
        movieCodeSchema.safeParse(row.code).success &&
        tmdbIdSchema.safeParse(row.id).success,
    ) ?? [];
  const ids = new Set([...uniqueShowtimes.values()].map((row) => row.tmdbId));
  for (const row of future) ids.add(row.id);
  const publicMoviesById =
    preloaded ?? (await venueMovies(repository, [...ids]));
  const moviesById = new Map(
    cinemathequeData.flatMap((data) =>
      data.movies.map((movie) => [movie.tmdbId, movie] as const),
    ),
  );
  for (const [id, movie] of publicMoviesById) moviesById.set(id, movie);

  const screenings = [...uniqueShowtimes.values()]
    .flatMap((screening) => {
      const movie = moviesById.get(screening.tmdbId);
      return movie ? [{ movie, screening }] : [];
    })
    .sort(
      (left, right) =>
        left.screening.dateOfShowing.localeCompare(
          right.screening.dateOfShowing,
        ) || left.screening.showtime.localeCompare(right.screening.showtime),
    );

  const seen = new Set(screenings.map(({ movie }) => movie.tmdbId));
  const futureFilms: NonNullable<PublicCinemaPageData["futureFilms"]> = [];
  for (const row of future) {
    if (seen.has(row.id)) continue;
    const known = publicMoviesById.get(row.id);
    if (known && known.movieCode !== row.code) continue;
    const title = known?.title ?? row.title?.trim();
    if (!title) continue;
    seen.add(row.id);
    futureFilms.push({
      tmdbId: row.id,
      movieCode: row.code,
      title,
      hebrewTitle: known?.hebrewTitle ?? row.hebrew,
      year: known?.year ?? Math.max(0, row.year ?? 0),
    });
  }
  return {
    ...(futureFilms.length ? { futureFilms } : {}),
    id: identity.id,
    displayName: identity.displayName,
    city: identity.city,
    address: theater.address,
    mapUrl: identity.locationKeys[0]!,
    latitude: theater.lat,
    longitude: theater.lng,
    screenings,
  };
}

// The open program already proved code ownership in this publication.
// Only commercial matches can open in-app. Other codes need a document load.
export async function getCinemathequeLinks(
  repository: PublicDataRepository,
  program: PublicCinemathequeData,
): Promise<{ movie: Movie; mode: MovieCatalogMode }[] | null> {
  const codes = new Map(
    program.movies.flatMap((m) =>
      m.movieCode ? [[m.tmdbId, m.movieCode] as const] : [],
    ),
  );
  if (!codes.size) return [];
  if (
    !repository.findNowPlayingMoviesByIds ||
    !repository.findComingSoonMoviesByIds
  )
    return null;
  const ids = [...codes.keys()];
  const [playing, upcoming] = await Promise.all([
    repository.findNowPlayingMoviesByIds(ids),
    repository.findComingSoonMoviesByIds(ids),
  ]);
  const links: { movie: Movie; mode: MovieCatalogMode }[] = [];
  for (const [mode, rows] of [
    ["nowPlaying", playing.filter(isPublished).sort(compareNowPlayingRows)],
    ["comingSoon", upcoming.filter(isPublished).sort(compareComingSoonRows)],
  ] as const) {
    for (const row of rows) {
      const id = tmdbIdSchema.parse(readField(row, "tmdbId"));
      const code = codes.get(id);
      if (!code) continue;
      codes.delete(id);
      links.push({
        mode,
        movie:
          mode === "nowPlaying"
            ? toNowPlayingMovie(row, code)
            : toComingSoonMovie(row, code),
      });
    }
  }
  return links;
}

export async function getCinemathequeData(
  repository: PublicDataRepository,
  range: PublicCinemathequeRange,
  onCodeLookupFailure?: (error: unknown) => void,
  instant = new Date(),
): Promise<PublicCinemathequeData> {
  const rows = await timeCatalogStage("movie_rows", () =>
    repository.findCinemathequeRows(range),
  );
  const movieRowsById = new Map<string, unknown>();
  const showtimes: PublicShowtime[] = [];

  for (const value of rows) {
    const parsed = databaseCinemathequeRowSchema.safeParse(value);
    if (!parsed.success) {
      throw new CatalogDataIntegrityError(
        "A cinematheque row does not match the expected database shape.",
        parsed.error,
      );
    }
    if (readField(parsed.data.movie, "soloUpdate") === true) {
      continue;
    }

    const tmdbId = tmdbIdSchema.parse(readField(parsed.data.movie, "tmdbId"));
    const showtime = mapDatabaseShowtime(parsed.data.showtime);
    if (showtime.tmdbId !== tmdbId) {
      throw new CatalogDataIntegrityError(
        "A cinematheque screening does not match its movie record.",
      );
    }
    movieRowsById.set(tmdbId, parsed.data.movie);
    showtimes.push(showtime);
  }

  const orderedMovieRows = [...movieRowsById.entries()]
    .map(([tmdbId, row]) => ({ row, tmdbId }))
    .sort((left, right) => compareNowPlayingRows(left.row, right.row));
  const ids = orderedMovieRows.map(({ tmdbId }) => tmdbId);
  let movieCodes: ReadonlyMap<string, string> = new Map();
  let movieCodesStatus: PublicCinemathequeData["movieCodesStatus"] = "ready";

  try {
    movieCodes = await timeCatalogStage("movie_codes", () =>
      repository.findMovieCodes(ids),
    );
  } catch (error) {
    movieCodesStatus = "failed";
    onCodeLookupFailure?.(error);
  }

  // The unique movieCodes relation supplies both sides of the mapping in
  // one batch. Only rows that also prove a live resolver match may link.
  const include = createShowtimeInclusionPredicate(instant);
  const active = new Set(
    showtimes
      .filter((row) =>
        include(row.dateOfShowing, row.showtime.trim().slice(0, 5)),
      )
      .map((row) => row.tmdbId),
  );
  const codeIndex = new Map<string, string>();
  const owners = new Set<string>();
  const ambiguous = new Set<string>();
  for (const code of movieCodes.values()) {
    if (owners.has(code)) ambiguous.add(code);
    owners.add(code);
  }
  for (const id of ids) {
    const code = movieCodes.get(id);
    if (
      code &&
      movieCodeSchema.safeParse(code).success &&
      !ambiguous.has(code) &&
      active.has(id) &&
      BigInt(id) <= 2_147_483_647n
    )
      codeIndex.set(id, code);
  }
  const movies = orderedMovieRows.map(({ row, tmdbId }) =>
    movieSchema.parse(toNowPlayingMovie(row, codeIndex.get(tmdbId))),
  );

  return parseBoundary(
    publicCinemathequeDataSchema,
    { movies, movieCodesStatus, showtimes },
    "cinematheque response",
  );
}

export async function getTicketAvailabilityShowtimes(
  repository: PublicDataRepository,
  tmdbId: string,
  fromDate: string,
): Promise<TicketAvailabilityShowtime[]> {
  const rows = await repository.findMovieShowtimeRows(tmdbId, fromDate);
  return normalizeTicketRows(rows);
}
function normalizeTicketRows(rows: readonly unknown[]) {
  return rows.flatMap((row) => {
    const parsedRow = databaseShowtimeRowSchema.safeParse(row);
    if (!parsedRow.success) {
      return [];
    }
    const normalized = ticketAvailabilityShowtimeSchema.safeParse({
      screeningCity: parsedRow.data.screeningCity?.trim(),
      dateOfShowing: parsedRow.data.dateOfShowing,
      cinema: parsedRow.data.cinema?.trim(),
      showtime: normalizeLocalTime(parsedRow.data.showtime),
      englishHref: normalizeHttpUrl(parsedRow.data.englishHref),
      hebrewHref: normalizeHttpUrl(parsedRow.data.hebrewHref),
      screeningTech: parsedRow.data.screeningTech ?? "",
      screeningType: parsedRow.data.screeningType ?? "",
      dubLanguage: parsedRow.data.dubLanguage,
    });
    if (
      !normalized.success ||
      (!normalized.data.englishHref && !normalized.data.hebrewHref)
    ) {
      return [];
    }
    return [normalized.data];
  });
}

export async function getMovieDay(
  repository: PublicDataRepository,
  id: string,
  city: string,
  date: string,
  from: string,
  commercialOnly: boolean,
) {
  if (!repository.movieDayRows) throw new Error("Missing movie day reader");
  const [rows, program] = await Promise.all([
    repository.movieDayRows(id, city, date),
    commercialOnly
      ? []
      : programScreenings(repository, {
          city,
          startDate: date,
          endDate: date,
          tmdbId: id,
        }),
  ]);
  const tickets = date >= from ? normalizeTicketRows(rows) : [];
  if (commercialOnly) return { showtimes: [], supplement: tickets };
  const showtimes = normalizeScheduleRows(
    rows
      .filter((r) => r.screeningCity === city)
      .sort((a, b) => a.scheduleOrder - b.scheduleOrder),
    program,
  ).map(({ tmdbId: _id, ...row }) => row);
  // The client merges in its programme cache before the raw ticket
  // aliases. Retain that precedence and every distinct language/URL pair.
  const key = (r: TicketAvailabilityShowtime) =>
    JSON.stringify([
      r.screeningCity,
      r.dateOfShowing,
      r.cinema,
      r.showtime,
      r.englishHref,
      r.hebrewHref,
      r.screeningTech,
      r.screeningType,
      r.dubLanguage,
    ]);
  const seen = new Set(showtimes.map(key));
  const supplement = tickets.filter((r) => {
    const k = key(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { showtimes, supplement };
}

export async function getMovieShowtimes(
  repository: PublicDataRepository,
  tmdbId: string,
  fromDate: string,
  target?: { city: string; date: string },
): Promise<PublicShowtime[]> {
  if (target)
    return getShowtimeRange(repository, {
      city: target.city,
      startDate: target.date,
      endDate: target.date,
      tmdbId,
    });
  const expectedTmdbId = tmdbIdSchema.parse(tmdbId);
  const [commercialRows, cinemathequeRows] = await Promise.all([
    repository.findMovieShowtimeRows(expectedTmdbId, fromDate),
    programScreenings(repository, {
      tmdbId: expectedTmdbId,
      startDate: fromDate,
    }),
  ]);
  const rows = [...commercialRows, ...cinemathequeRows];
  return rows
    .filter((value) => {
      const rowTmdbId = readField(value, "tmdbId");
      const city = readField(value, "screeningCity");
      const date = readField(value, "dateOfShowing");
      const cinema = readField(value, "cinema");
      const showtime = readField(value, "showtime");

      return (
        rowTmdbId !== null &&
        city !== null &&
        typeof city === "string" &&
        city.trim().length > 0 &&
        date !== null &&
        cinema !== null &&
        typeof cinema === "string" &&
        cinema.trim().length > 0 &&
        showtime !== null &&
        typeof showtime === "string" &&
        showtime.trim().length > 0
      );
    })
    .map(mapDatabaseShowtime)
    .filter((showtime) => showtime.tmdbId === expectedTmdbId);
}

const theaterCityRowSchema = z.object({
  chain: z.string().nullable(),
  address: z.string().nullable(),
  location: z.string().nullable(),
  theaterName: z.string().nullable(),
  hebrewName: z.string().nullable().optional(),
  hebrewAddress: z.string().nullable().optional(),
  theaterLatitude: z.number().nullable(),
  theaterLongitude: z.number().nullable(),
  cityName: z.string().nullable(),
  cityHebrewName: z.string().nullable().optional(),
  altSpellings: z.array(z.string()).nullable(),
  cityLatitude: z.number().nullable(),
  cityLongitude: z.number().nullable(),
  zoomLayer: z.number().nullable(),
  neighboringCities: z.array(z.string()).nullable(),
});

function mapTheaterCityRows(rows: readonly unknown[]): PublicTheaterData {
  const cityByName = new Map<string, z.infer<typeof citySchema>>();
  const theaters = [] as z.infer<typeof theaterSchema>[];

  for (const value of rows) {
    const row = theaterCityRowSchema.safeParse(value);
    if (!row.success) {
      throw new PublicDataIntegrityError(
        "invalid_theater_metadata",
        "A theater record has invalid nullable metadata.",
        row.error,
      );
    }

    if (row.data.cityName === null) {
      if (row.data.location !== null) {
        throw new PublicDataIntegrityError(
          "orphaned_theater",
          "A theater row no longer joins to its referenced city.",
        );
      }
      continue;
    }

    const cityResult = citySchema.safeParse({
      name: row.data.cityName,
      hebrewName: row.data.cityHebrewName ?? null,
      altSpellings: row.data.altSpellings,
      latitude: row.data.cityLatitude,
      longitude: row.data.cityLongitude,
      zoomLayer: row.data.zoomLayer,
      neighboringCities: row.data.neighboringCities,
    });
    if (!cityResult.success) {
      throw new PublicDataIntegrityError(
        "invalid_city_metadata",
        "A city record has invalid nullable map metadata.",
        cityResult.error,
      );
    }
    cityByName.set(cityResult.data.name, cityResult.data);

    if (row.data.location === null) {
      continue;
    }

    const theaterResult = theaterSchema.safeParse({
      city: cityResult.data,
      chain: row.data.chain
        ? canonicalCinemaName(row.data.chain)
        : row.data.chain,
      address: row.data.address,
      hebrewAddress: row.data.hebrewAddress ?? null,
      theaterName: row.data.theaterName
        ? canonicalCinemaName(row.data.theaterName)
        : row.data.theaterName,
      hebrewName: row.data.hebrewName ?? null,
      location: row.data.location,
      lat: row.data.theaterLatitude,
      lng: row.data.theaterLongitude,
    });
    if (!theaterResult.success) {
      throw new PublicDataIntegrityError(
        "invalid_theater_metadata",
        "A theater record has invalid nullable map metadata.",
        theaterResult.error,
      );
    }
    theaters.push(theaterResult.data);
  }

  theaters.sort(
    (left, right) =>
      left.city.name.localeCompare(right.city.name) ||
      left.chain.localeCompare(right.chain) ||
      left.address.localeCompare(right.address) ||
      left.location.localeCompare(right.location),
  );
  const cities = [...cityByName.values()].sort((left, right) =>
    left.name.localeCompare(right.name),
  );

  return parseBoundary(
    publicTheaterDataSchema,
    { cities, theaters },
    "theater and city response",
  );
}

export async function getPublicTheaterData(
  repository: PublicDataRepository,
  locationKeys?: readonly string[],
): Promise<PublicTheaterData> {
  return mapTheaterCityRows(await repository.findTheaterCityRows(locationKeys));
}

function hasUpcomingScreening(row: unknown, instant: Date): boolean {
  const date = readField(row, "dateOfShowing");
  const time = readField(row, "showtime");
  return (
    typeof date === "string" &&
    typeof time === "string" &&
    shouldIncludeShowtime(date, time.trim().slice(0, 5), instant)
  );
}

export async function getMovieByPermanentCode(
  repository: PublicDataRepository,
  movieCode: string,
  instant = new Date(),
): Promise<{ movie: Movie; isComingSoon: boolean } | null> {
  const parsedCode = parseBoundary(movieCodeSchema, movieCode, "movie code");
  const sources = await repository.findMovieSourcesByCode?.(parsedCode);
  const tmdbId =
    sources === undefined
      ? await repository.findMovieCodeByCode(parsedCode)
      : (sources?.tmdbId ?? null);
  if (tmdbId === null) {
    return null;
  }

  const parsedId = parseBoundary(tmdbIdSchema, tmdbId, "movie code TMDB ID");
  // finalMovies/finalSoons use PostgreSQL integer columns. movieCodes stores
  // bigint, so a syntactically valid code can still point outside that range.
  // Avoid lossy numeric casts or querying a rounded identifier.
  if (BigInt(parsedId) > 2_147_483_647n) {
    return null;
  }
  const [nowPlayingRow, comingSoonRow, retained] = sources
    ? ([sources.nowPlaying, sources.comingSoon, sources.retained] as const)
    : await Promise.all([
        repository.findNowPlayingMovieById(parsedId),
        repository.findComingSoonMovieById(parsedId),
        repository.findRetainedMovieById?.(parsedId),
      ]);
  const today = getCinemaDayDate(instant);
  if (nowPlayingRow !== null && !retained?.inactiveSince) {
    return {
      movie: toNowPlayingMovie(nowPlayingRow, parsedCode),
      isComingSoon: false,
    };
  }
  const [cinemathequeRows, commercialRows] = await Promise.all([
    repository.findCinemathequeRows({ tmdbId: parsedId, startDate: today }),
    retained?.inactiveSince && nowPlayingRow !== null
      ? repository.findMovieShowtimeRows(parsedId, today)
      : [],
  ]);
  if (
    nowPlayingRow !== null &&
    commercialRows.some((row) => hasUpcomingScreening(row, instant))
  ) {
    return {
      movie: toNowPlayingMovie(nowPlayingRow, parsedCode),
      isComingSoon: false,
    };
  }
  for (const row of cinemathequeRows) {
    const parsed = databaseCinemathequeRowSchema.safeParse(row);
    if (
      parsed.success &&
      tmdbIdSchema.safeParse(readField(parsed.data.movie, "tmdbId")).data ===
        parsedId &&
      tmdbIdSchema.safeParse(readField(parsed.data.showtime, "tmdbId")).data ===
        parsedId &&
      readField(parsed.data.movie, "soloUpdate") !== true &&
      hasUpcomingScreening(parsed.data.showtime, instant)
    ) {
      return {
        movie: toNowPlayingMovie(parsed.data.movie, parsedCode),
        isComingSoon: false,
      };
    }
  }
  const comingSoon =
    comingSoonRow === null
      ? null
      : toComingSoonMovie(comingSoonRow, parsedCode);
  if (
    comingSoon &&
    (!retained?.inactiveSince || (comingSoon.releaseDate ?? "") >= today)
  ) {
    return { movie: comingSoon, isComingSoon: true };
  }

  if (
    retained?.title?.trim() &&
    retained.inactiveSince &&
    instant.getTime() - retained.inactiveSince.getTime() < 60 * 86_400_000
  ) {
    return {
      isComingSoon: false,
      movie: retainedMovie(retained, parsedId, parsedCode),
    };
  }
  return null;
}
