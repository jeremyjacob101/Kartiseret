import { directMoviePageKey, createEmptyShowtimeCityData, mergeShowtimeCityData, movieCatalogQueryKeys, SHOWTIME_WINDOW_DAY_COUNT, showtimeRangeQueryOptions, type CityProjection, type MovieCollectionData } from "./data/movieCatalog.js";
import { CITY_INITIAL_DAYS, publicPageDocumentSchema, cityArtworkSet, type CompactBrowseBootstrap, type CompactCityBootstrap, type PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { cinemathequeQueryOptions, type CinemathequeData } from "./data/cinemathequeCatalog.js";
import { getCinemaDayDate, SHOWTIME_TIME_ZONE } from "@kartiseret/contracts/showtime-day";
import { publicCinemaKey, publicPagePublicationKey } from "./data/publicationRevision.js";
import { getCinemaIdentityFromPath } from "@kartiseret/contracts/cinema-identities";
import { getPublicRouteRenderPath } from "@kartiseret/contracts/public-routes";
import { addCalendarDays } from "@kartiseret/contracts/showtime-links";
import { homepageFeaturedQueryKey } from "./data/homepageFeatured.js";
import { stripHebrewRoutePrefix } from "./i18n/localeRouting.js";
import { theaterDataQueryOptions } from "./data/theaters.js";
import type { Movie } from "@kartiseret/contracts/movies";
import type { QueryClient } from "@tanstack/react-query";

type RenderData = Omit<PublicPageBootstrap, "version" | "cinema"> & {
  version: 1 | 2;
  programLinks?: { mode: "nowPlaying" | "comingSoon"; movie: Movie }[];
  cityProjection?: CityProjection;
  cinema?: NonNullable<PublicPageBootstrap["cinema"]> & {
    catalogOrder?: Movie[];
  };
};

function consistentV1(page: PublicPageBootstrap): boolean {
  const {
    catalogs,
    publicationRevision,
    cinematheques,
    targetedMovieShowtimes: target,
    movieDetail,
  } = page;
  const { nowPlaying, comingSoon } = catalogs;
  const ranking = page.homepageFeatured?.data.ranking;
  if (
    !/^\/(?![\\/])/.test(page.pathname) ||
    !Number.isFinite(Date.parse(page.renderedAt))
  )
    return false;
  if (
    nowPlaying &&
    (nowPlaying.mode !== "nowPlaying" ||
      nowPlaying.publicationRevision !== publicationRevision)
  )
    return false;
  if (
    comingSoon &&
    (comingSoon.mode !== "comingSoon" ||
      comingSoon.publicationRevision !== publicationRevision)
  )
    return false;
  if (
    cinematheques &&
    cinematheques.publicationRevision !== publicationRevision
  )
    return false;
  if (
    ranking?.revision !== undefined &&
    ranking.revision !== publicationRevision
  )
    return false;
  if (
    page.cinema?.screenings.some(
      ({ movie, screening }) => movie.tmdbId !== screening.tmdbId,
    )
  )
    return false;
  if (
    target &&
    ((movieDetail && target.tmdbId !== movieDetail.movie.tmdbId) ||
      target.showtimes.some(
        (row) =>
          row.tmdbId !== target.tmdbId ||
          row.dateOfShowing !== target.date ||
          row.screeningCity !== target.city,
      ))
  )
    return false;

  const route = page.resolvedRoute;
  const logicalPath = stripHebrewRoutePrefix(page.pathname).split("?")[0]!;
  if (route) {
    const expected = getPublicRouteRenderPath(route.route);
    // Legacy share documents carried the selected date in the payload alone.
    const legacyShare =
      route.route.kind === "share" &&
      expected?.split("?")[0] === route.renderPath;
    if (
      logicalPath !== "/" + route.route.code ||
      (!legacyShare && expected !== route.renderPath)
    )
      return false;
  }
  const path = route?.renderPath.split("?")[0] ?? logicalPath;
  if (path === "/movies") return !!nowPlaying;
  if (path === "/soons") return !!comingSoon;
  if (path === "/") return !!nowPlaying && !!comingSoon;
  if (path.startsWith("/cinemas/"))
    return (
      !!page.cinema && getCinemaIdentityFromPath(path)?.id === page.cinema.id
    );
  if (path.startsWith("/__cinema/"))
    return !!page.cinema && path === "/__cinema/" + page.cinema.id;
  if (path === "/cinematheques") return !!cinematheques;
  if (path === "/showtimes" || path.startsWith("/showtimes/"))
    return !!page.showtimeCity;
  if (movieDetail)
    return (
      !!movieDetail.movie.movieCode &&
      path.slice(1, 4) === movieDetail.movie.movieCode
    );
  // Older standalone film pages resolved the code from the full catalogs.
  return [nowPlaying, comingSoon].some((catalog) =>
    catalog?.movies.some((movie) => movie.movieCode === path.slice(1, 4)));
}

type Schedule = CompactCityBootstrap["citySchedule"];
const expandMovie = (m: Schedule["movies"][number]): Movie => ({
  ...m,
  imageSrcSet:
    m.imageSrcSet === true ? cityArtworkSet(m.imageSrc) : m.imageSrcSet,
  hebrewPosterSrcSet:
    m.hebrewPosterSrcSet === true
      ? cityArtworkSet(m.hebrewPosterSrc)
      : m.hebrewPosterSrcSet,
  backdropSrcSet:
    m.backdropSrcSet === true
      ? cityArtworkSet(m.backdropSrc)
      : m.backdropSrcSet,
});
function expandCollection(
  catalog: CompactBrowseBootstrap["browse"]["nowPlaying"],
) {
  if (!catalog) return undefined;
  const { mode, movies, movieCodesStatus, publicationRevision } = catalog;
  return {
    mode,
    movies: movies.map(expandMovie),
    movieCodesStatus,
    publicationRevision,
  };
}

function expandRows(city: string, rows: Schedule["showtimes"]) {
  return rows.map(([
    tmdbId,
    dateOfShowing,
    cinema,
    showtime,
    englishHref,
    hebrewHref,
    screeningTech,
    screeningType,
    dubLanguage,
  ]) => ({
    tmdbId,
    screeningCity: city,
    dateOfShowing,
    cinema,
    showtime,
    englishHref,
    hebrewHref,
    screeningTech,
    screeningType,
    dubLanguage,
  }));
}

export function parsePublicPageBootstrap(value: unknown): RenderData | null {
  const parsed = publicPageDocumentSchema.safeParse(value);
  if (!parsed.success) return null;
  const page = parsed.data;
  if (page.version === 1) return consistentV1(page) ? page : null;

  if ("browse" in page) {
    const { browse, ...document } = page;
    const catalogs = {
      nowPlaying: expandCollection(browse.nowPlaying),
      comingSoon: expandCollection(browse.comingSoon),
    };
    return consistentV1({ ...document, version: 1, catalogs })
      ? { ...document, catalogs }
      : null;
  }

  if ("program" in page) {
    const { program, ...document } = page;
    const { city, publicationRevision, movieCodesStatus, links } = program;
    return {
      ...document,
      catalogs: {},
      cinematheques: {
        city,
        publicationRevision,
        data: {
          movieCodesStatus,
          movies: program.movies.map(expandMovie),
          showtimes: expandRows(city, program.showtimes),
        },
      },
      programLinks: links.map(({ mode, movie }) => ({
        mode,
        movie: expandMovie(movie),
      })),
    };
  }
  if ("citySchedule" in page) {
    const { citySchedule, ...document } = page;
    const { city, startDate, otherReleases } = citySchedule;
    const movies = citySchedule.movies.map(expandMovie);
    const showtimes = expandRows(city, citySchedule.showtimes);
    const endDate = addCalendarDays(startDate, CITY_INITIAL_DAYS - 1)!;
    return {
      ...document,
      catalogs: {},
      showtimeCity: {
        city,
        startDate,
        endDate,
        showtimes: showtimes.filter((row) => row.dateOfShowing <= endDate),
      },
      cityProjection: {
        movies,
        otherReleases,
        endDate: citySchedule.endDate,
        showtimes: showtimes.filter((row) => row.dateOfShowing > endDate),
      },
    };
  }

  const {
    version,
    pathname,
    language,
    renderedAt,
    publicationRevision,
    films,
  } = page;
  const { screenings, publicationRevision: _revision, ...venue } = page.cinema;
  const catalogOrder = Object.values(films.byId)
    .filter((film) => film.rank !== null)
    .sort((a, b) => a.rank! - b.rank!)
    .map((film) => film.movie);
  return {
    version,
    pathname,
    language,
    renderedAt,
    publicationRevision,
    catalogs: {},
    cinema: {
      ...venue,
      catalogOrder,
      screenings: screenings.map((screening) => ({
        movie: films.byId[screening.tmdbId]!.movie,
        screening,
      })),
    },
  };
}

function asMovieCollectionData(
  data: NonNullable<PublicPageBootstrap["catalogs"]["nowPlaying"]>,
): MovieCollectionData {
  return {
    ...data,
    moviesByCode: Object.fromEntries(
      data.movies.flatMap((movie) =>
        movie.movieCode ? [[movie.movieCode, movie] as const] : []),
    ),
  };
}

export function seedPublicPageQueries(
  queryClient: QueryClient,
  bootstrap: RenderData,
): void {
  const updatedAt = new Date(bootstrap.renderedAt).getTime();
  const renderInstant = new Date(bootstrap.renderedAt);
  const renderedDate = getCinemaDayDate(renderInstant, SHOWTIME_TIME_ZONE);

  if (bootstrap.resolvedRoute) {
    queryClient.setQueryData(
      ["public-route", bootstrap.resolvedRoute.route.code],
      bootstrap.resolvedRoute,
      { updatedAt },
    );
  }
  const nowPlaying =
    bootstrap.catalogs.nowPlaying &&
    asMovieCollectionData(bootstrap.catalogs.nowPlaying);
  const comingSoon =
    bootstrap.catalogs.comingSoon &&
    asMovieCollectionData(bootstrap.catalogs.comingSoon);

  const expiry = bootstrap.homepageFeatured?.data.ranking?.refreshAt;
  if (expiry) {
    if (nowPlaying) nowPlaying.homepageRefreshAt = expiry;
    if (comingSoon) comingSoon.homepageRefreshAt = expiry;
  }
  if (nowPlaying)
    queryClient.setQueryData(
      movieCatalogQueryKeys.collection("nowPlaying"),
      nowPlaying,
      { updatedAt },
    );
  if (comingSoon)
    queryClient.setQueryData(
      movieCatalogQueryKeys.collection("comingSoon"),
      comingSoon,
      { updatedAt },
    );
  queryClient.setQueryData(
    publicPagePublicationKey,
    bootstrap.publicationRevision,
    { updatedAt },
  );
  if (bootstrap.homepageFeatured) {
    queryClient.setQueryData(
      homepageFeaturedQueryKey,
      bootstrap.homepageFeatured,
      {
        updatedAt,
      },
    );
  }
  const movieDetail = bootstrap.movieDetail;
  if (movieDetail?.movie.movieCode) {
    queryClient.setQueryData(
      directMoviePageKey(
        movieDetail.movie.movieCode,
        bootstrap.publicationRevision,
      ),
      movieDetail,
      { updatedAt },
    );
  }
  const projection = bootstrap.cityProjection;
  const movies = projection?.movies ?? [
    ...(nowPlaying?.movies ?? []),
    ...(comingSoon?.movies ?? []),
  ];
  // These are complete individual records, never a complete catalog.
  for (const movie of projection?.movies ?? []) {
    if (movie.movieCode)
      queryClient.setQueryData(
        directMoviePageKey(movie.movieCode, bootstrap.publicationRevision),
        { movie, mode: "nowPlaying" },
        { updatedAt },
      );
  }

  if (bootstrap.theaters) {
    queryClient.setQueryData(
      theaterDataQueryOptions().queryKey,
      bootstrap.theaters,
      { updatedAt },
    );
  }

  if (bootstrap.showtimeCity) {
    const { city, startDate, endDate, showtimes } = bootstrap.showtimeCity;
    const dates: string[] = [];
    for (
      let date: string | null = startDate;
      date !== null && date <= endDate;
    ) {
      dates.push(date);
      date = addCalendarDays(date, 1);
    }
    const data = mergeShowtimeCityData(createEmptyShowtimeCityData(city), {
      city,
      todayDate: renderedDate,
      renderInstant,
      dates,
      movies,
      rows: showtimes,
      scope: "broad",
      publicationRevision: bootstrap.publicationRevision,
      visibleDayCount: dates.length,
    });
    if (projection) data.cityProjection = projection;
    queryClient.setQueryData(
      movieCatalogQueryKeys.showtimeCity(city, bootstrap.publicationRevision),
      data,
      { updatedAt },
    );
  }

  if (bootstrap.targetedMovieShowtimes) {
    const { city, date, tmdbId, showtimes } = bootstrap.targetedMovieShowtimes;
    const key = movieCatalogQueryKeys.showtimeCity(
      city,
      bootstrap.publicationRevision,
    );
    const current =
      queryClient.getQueryData<ReturnType<typeof createEmptyShowtimeCityData>>(
        key,
      ) ?? createEmptyShowtimeCityData(city);
    const data = mergeShowtimeCityData(current, {
      city,
      todayDate: renderedDate,
      renderInstant,
      dates: [date],
      movies:
        movieDetail?.movie.tmdbId === tmdbId ? [movieDetail.movie] : movies,
      rows: showtimes,
      scope: { tmdbId },
      publicationRevision: bootstrap.publicationRevision,
      // The server bootstrap contains only the requested day. It is not a
      // contiguous window from today, so do not count it as one loaded day.
      targetedLoadedDayCount: 0,
      visibleDayCount: SHOWTIME_WINDOW_DAY_COUNT,
    });
    queryClient.setQueryData(key, data, { updatedAt });
    queryClient.setQueryData(
      showtimeRangeQueryOptions({
        city,
        startDate: date,
        endDate: date,
        tmdbId,
        publicationRevision: bootstrap.publicationRevision,
      }).queryKey,
      showtimes,
      { updatedAt },
    );
  }

  if (bootstrap.cinematheques) {
    const { city, data } = bootstrap.cinematheques;
    for (const link of bootstrap.programLinks ?? []) {
      if (link.movie.movieCode)
        queryClient.setQueryData(
          directMoviePageKey(
            link.movie.movieCode,
            bootstrap.publicationRevision,
          ),
          link,
          { updatedAt },
        );
    }
    queryClient.setQueryData<CinemathequeData>(
      cinemathequeQueryOptions(city, bootstrap.publicationRevision).queryKey,
      {
        ...data,
        ...(bootstrap.programLinks ? { compactProgram: true as const } : {}),
        publicationRevision: bootstrap.publicationRevision,
      },
      { updatedAt },
    );
  }

  if (bootstrap.cinema) {
    queryClient.setQueryData(
      publicCinemaKey(bootstrap.cinema.id, bootstrap.publicationRevision),
      bootstrap.cinema,
      { updatedAt },
    );
  }
}
