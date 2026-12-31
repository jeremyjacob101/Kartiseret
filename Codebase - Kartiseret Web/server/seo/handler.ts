import { getMovieCatalog, getCinemathequeLinks, getCinemathequeData, getCinemaPageData, getMovieByPermanentCode, getMovieShowtimes, getPublicTheaterData, getShowtimeRange, withPublicationSnapshot, type PublicCinemaPageContext } from "@kartiseret/server/public-data";
import { privatePageDisplaySchema, publicPageBootstrapSchema, type PrivatePageDisplay, type PublicPageBootstrap, CITY_PREFETCH_DAYS, type CompactProgramBootstrap, type CompactCityBootstrap, type CompactCinemaBootstrap } from "@kartiseret/contracts/public-render";
import { getZonedDateTimeParts, SHOWTIME_GRACE_PERIOD_MINUTES, createShowtimeInclusionPredicate, getCinemaDayDate, shouldIncludeShowtime, SHOWTIME_TIME_ZONE } from "@kartiseret/contracts/showtime-day";
import { getPublicRouteRenderPath, isSecureEmailActionPath, isNamedPagePath, isIndexableNamedPagePath, isReservedRouteSegment } from "@kartiseret/contracts/public-routes";
import { injectRenderedApplication, injectSeoPage, SITE_ORIGIN, buildSitemapXml, safeHttpUrl, getRequestOrigin } from "./renderHtml.js";
import { recordEligibility, timeCatalogStage, timeCatalogStageSync, timeSampledStage } from "@kartiseret/server/catalog-timing";
import { CINEMA_IDENTITIES, getCinemaIdentityFromPath, getCinemaPath } from "@kartiseret/contracts/cinema-identities";
import { cinemaIdForLocation, findCinemaIdentityForScreening, getCinemaIdentityById } from "./identities.js";
import { PostgresPublicRouteRegistry, resolveLegacyPublicRoute } from "@kartiseret/server/page-routes";
import { getShowtimesCityFromPath, getShowtimesCityPath } from "@kartiseret/contracts/showtime-routes";
import { parseExcludedCinemaIds, parseMovieRouteCode } from "@kartiseret/contracts/showtime-links";
import { localizePathname, stripHebrewRoutePrefix } from "../../src/i18n/localeRouting.js";
import { getProductionPublicDataRepository } from "@kartiseret/server/public-production";
import { filterShowtimeRows, resolvePreviewRouteSelection } from "../og/previewData.js";
import { DEFAULT_LOCATION, type AppLocation } from "@kartiseret/contracts/preferences";
import { preloadPublicRenderer, renderBuiltPublicApplication } from "./renderer.js";
import { getProductionDataRuntime } from "@kartiseret/server/public-production";
import { listingSeo, cinemaSeo, filmSeo } from "../../src/routing/publicSeo.js";
import { HomepageFeaturedService } from "@kartiseret/server/homepage-featured";
import { compactProgramDocument, compactCityDocument } from "./compactCity.js";
import { homepageCachePolicy } from "@kartiseret/contracts/homepage-featured";
import { socialPreviewImageUrl } from "@kartiseret/contracts/social-preview";
import type { VercelRequest, VercelResponse } from "../og/vercelTypes.js";
import type { PublicShowtime } from "@kartiseret/contracts/public-data";
import type { PublicRoute } from "@kartiseret/contracts/public-routes";
import { ALL_LOCATIONS } from "@kartiseret/contracts/preferences";
import { logErrorSafely } from "@kartiseret/server/logging";
import { compactCinemaDocument } from "./compactCinema.js";
import { filmInventory } from "./inventory.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const PRIVATE_PAGE_CACHE = "private, no-store";
export const PUBLIC_CATALOG_CACHE_TAG = "public-catalog";
const PUBLIC_CATALOG_CACHE_TTL_SECONDS = 300;
const PUBLIC_CATALOG_STALE_SECONDS = 300;
const PRIVATE_DISPLAY_BUDGET_MS = 1200;
let preferenceReader:
  Promise<typeof import("@kartiseret/server/production")> | undefined;

async function readPrivateDisplay(cookie: string) {
  return timeCatalogStage("page_preferences", async () => {
    preferenceReader ??= import("@kartiseret/server/production").catch((
      error,
    ) => {
      preferenceReader = undefined;
      throw error;
    });
    const { readProductionPagePreferences } = await preferenceReader;
    return readProductionPagePreferences(cookie);
  });
}

function getPageMovieIds(bootstrap: PublicPageBootstrap): string[] {
  const ids = new Set<string>();
  for (const catalog of Object.values(bootstrap.catalogs)) {
    for (const movie of catalog?.movies ?? []) ids.add(movie.tmdbId);
  }
  if (bootstrap.movieDetail) ids.add(bootstrap.movieDetail.movie.tmdbId);
  for (const { movie } of bootstrap.cinema?.screenings ?? [])
    ids.add(movie.tmdbId);
  for (const movie of bootstrap.cinematheques?.data.movies ?? [])
    ids.add(movie.tmdbId);
  return [...ids].filter((id) => /^[0-9]{1,12}$/.test(id));
}
const PUBLIC_PAGE_DEADLINE_MS = 25_000;
const SSR_RENDER_BUDGET_MS = 12_000;
const CLIENT_ONLY_PUBLIC_PATHS = new Set([
  "/user",
  "/support",
  "/accessibility",
  "/privacy",
  "/terms",
  "/attribution",
  "/reset-password",
  "/confirm-account-deletion",
  "/unsubscribe/letterboxd",
]);
const HOME_CALLBACK_QUERY_KEYS = [
  "verified",
  "accountDeleted",
  "authError",
  "error",
] as const;

function getHomeCallbackSearch(query: VercelRequest["query"]): string {
  const search = new URLSearchParams();
  for (const key of HOME_CALLBACK_QUERY_KEYS) {
    const value = query[key];
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof item === "string") search.append(key, item);
    }
  }
  return search.toString();
}

const JERUSALEM_CLOCK = new Intl.DateTimeFormat("en-CA", {
  timeZone: SHOWTIME_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function getJerusalemParts(instant: Date) {
  const parts = JERUSALEM_CLOCK.formatToParts(instant);
  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
    day: Number(parts.find((part) => part.type === "day")?.value),
    hour: Number(parts.find((part) => part.type === "hour")?.value),
    minute: Number(parts.find((part) => part.type === "minute")?.value),
    second: Number(parts.find((part) => part.type === "second")?.value),
  };
}

function getNextCinemaDayBoundary(instant: Date): Date {
  const cinemaDate = getCinemaDayDate(instant);
  const nextDate = dayOffset(cinemaDate, 1);
  const [year, month, day] = nextDate.split("-").map(Number);
  const localBoundaryAsUtc = Date.UTC(year!, month! - 1, day!, 1, 5);
  const offsetReference = new Date(localBoundaryAsUtc - 12 * 60 * 60 * 1000);
  const referenceLocal = getJerusalemParts(offsetReference);
  const referenceAsUtc = Date.UTC(
    referenceLocal.year,
    referenceLocal.month - 1,
    referenceLocal.day,
    referenceLocal.hour,
    referenceLocal.minute,
    referenceLocal.second,
  );
  const boundary = new Date(
    localBoundaryAsUtc - (referenceAsUtc - offsetReference.getTime()),
  );
  const actual = getJerusalemParts(boundary);

  // If timezone rules don't map this local boundary exactly, avoid caching it.
  if (
    actual.year !== year ||
    actual.month !== month ||
    actual.day !== day ||
    actual.hour !== 1 ||
    actual.minute !== 5 ||
    actual.second !== 0
  ) {
    return instant;
  }

  return boundary;
}

export function publicCatalogCachePolicy(
  renderInstant: Date = new Date(),
  responseInstant: Date = renderInstant,
) {
  if (getCinemaDayDate(renderInstant) !== getCinemaDayDate(responseInstant))
    return { cacheControl: "no-store" };

  const secondsToBoundary = Math.floor(
    (getNextCinemaDayBoundary(renderInstant).getTime() -
      responseInstant.getTime()) /
      1000,
  );
  if (secondsToBoundary <= 1) return { cacheControl: "no-store" };

  const freshSeconds = Math.min(
    PUBLIC_CATALOG_CACHE_TTL_SECONDS,
    secondsToBoundary - 1,
  );
  const staleSeconds = Math.min(
    PUBLIC_CATALOG_STALE_SECONDS,
    secondsToBoundary - freshSeconds - 1,
  );

  return {
    cacheControl: `public, max-age=0, s-maxage=${freshSeconds}, stale-while-revalidate=${staleSeconds}`,
    cacheTag: PUBLIC_CATALOG_CACHE_TAG,
  };
}

function withDeadline<Value>(
  operation: () => Promise<Value>,
  timeoutMs: number,
): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Public page request exceeded its deadline.")),
      timeoutMs,
    );
  });
  return Promise.race([operation(), deadline]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

let baseHtml: string | null = null;
function getBaseHtml(): string {
  if (baseHtml) return baseHtml;
  try {
    baseHtml = readFileSync(
      resolve(process.cwd(), "Codebase - Kartiseret Web/dist/index.html"),
      "utf8",
    );
  } catch {
    baseHtml =
      '<!doctype html><html lang="en" class="no-js"><head><meta charset="utf-8"><!-- SEO_META_START --><!-- SEO_META_END --></head><body><!-- SEO_CONTENT_START --><div id="seo-content"></div><!-- SEO_CONTENT_END --><div id="root"></div></body></html>';
  }
  return baseHtml;
}

function dayOffset(day: string, offset: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function normalizeShowtime(value: string): string {
  return value.trim().slice(0, 5);
}

function compareShowtimes(
  left: Pick<
    PublicShowtime,
    "dateOfShowing" | "showtime" | "screeningCity" | "cinema"
  >,
  right: Pick<
    PublicShowtime,
    "dateOfShowing" | "showtime" | "screeningCity" | "cinema"
  >,
): number {
  return (
    left.dateOfShowing.localeCompare(right.dateOfShowing) ||
    left.showtime.localeCompare(right.showtime) ||
    left.screeningCity.localeCompare(right.screeningCity) ||
    left.cinema.localeCompare(right.cinema)
  );
}

function bootstrapCatalog(
  catalog: Awaited<ReturnType<typeof getMovieCatalog>>,
  publicationRevision: string,
) {
  return { ...catalog, publicationRevision };
}

function pageBootstrapFields(
  pathname: string,
  publicationRevision: string,
  instant: Date,
  catalogs: {
    nowPlaying?: Awaited<ReturnType<typeof getMovieCatalog>>;
    comingSoon?: Awaited<ReturnType<typeof getMovieCatalog>>;
  },
  extra: Partial<PublicPageBootstrap> = {},
): PublicPageBootstrap {
  return {
    version: 1,
    pathname,
    renderedAt: instant.toISOString(),
    publicationRevision,
    catalogs: {
      nowPlaying:
        catalogs.nowPlaying &&
        bootstrapCatalog(catalogs.nowPlaying, publicationRevision),
      comingSoon:
        catalogs.comingSoon &&
        bootstrapCatalog(catalogs.comingSoon, publicationRevision),
    },
    ...extra,
  };
}

function createPageBootstrap(...args: Parameters<typeof pageBootstrapFields>) {
  return publicPageBootstrapSchema.parse(pageBootstrapFields(...args));
}

async function getMoviePage(
  routeCode: string,
  instant = new Date(),
  imageOrigin = SITE_ORIGIN,
  requestedDate?: string,
  preferredCity: AppLocation = DEFAULT_LOCATION,
  storedShareSearch?: string,
  expectedTmdbId?: string,
) {
  const selection = resolvePreviewRouteSelection(
    routeCode,
    instant,
    requestedDate,
    preferredCity,
    storedShareSearch !== undefined,
  );
  if (!selection) return null;
  const repository = getProductionPublicDataRepository();

  return withPublicationSnapshot(repository, async (publicationRevision) => {
    const result = await getMovieByPermanentCode(
      repository,
      selection.movieCode,
      instant,
    );
    if (!result || (expectedTmdbId && result.movie.tmdbId !== expectedTmdbId))
      return null;
    const movie = result.movie;
    const isComingSoon = result.isComingSoon;
    const parsedRoute = parseMovieRouteCode(routeCode);
    let rows: PublicShowtime[] = [];
    let allMovieShowtimes: PublicShowtime[] = [];
    const hasExactShareSelection =
      parsedRoute?.kind === "encoded" ||
      parsedRoute?.kind === "structured-share";
    if (
      !movie.noCurrentShowtimes &&
      (!isComingSoon || hasExactShareSelection)
    ) {
      const fromDate = getCinemaDayDate(instant);
      allMovieShowtimes = await getMovieShowtimes(
        repository,
        movie.tmdbId,
        fromDate,
        {
          city: selection.city,
          date: hasExactShareSelection ? selection.date : fromDate,
        },
      );
      rows = [...allMovieShowtimes];
      if (hasExactShareSelection) {
        rows = rows.filter(
          (row) =>
            row.screeningCity === selection.city &&
            row.dateOfShowing === selection.date,
        );
        rows = filterShowtimeRows(rows, parsedRoute.filterMask);
        const exclusions = new Set(
          parseExcludedCinemaIds(storedShareSearch ?? ""),
        );
        if (exclusions.size) {
          rows = rows.filter((row) => {
            const identity = findCinemaIdentityForScreening(
              row.screeningCity,
              row.cinema,
            );
            return !identity || !exclusions.has(identity.id);
          });
        }
      }
      rows = rows.filter((row) =>
        shouldIncludeShowtime(
          row.dateOfShowing,
          normalizeShowtime(row.showtime),
          instant,
        ));
      rows.sort(compareShowtimes);
    }
    const theaters = await getPublicTheaterData(repository);
    const posterUrl = safeHttpUrl(movie.imageSrc);
    const isEncodedSelection =
      hasExactShareSelection && !movie.noCurrentShowtimes;
    const selectedShowtimes = rows
      .slice(0, 2)
      .map((row) => `${row.cinema} at ${row.showtime}`)
      .join(" · ");
    const description = isEncodedSelection
      ? `${movie.title} showtimes in ${selection.city} on ${selection.date}${selectedShowtimes ? `: ${selectedShowtimes}` : ". No showtimes are listed for this selection"}.`
      : `${movie.title}${movie.year ? ` (${movie.year})` : ""}. ${isComingSoon ? "Coming soon information" : "Find upcoming movie showtimes at cinemas across Israel"} on Kartiseret.`;
    const openGraphImageUrl =
      (movie.socialPreviewFingerprint
        ? socialPreviewImageUrl(imageOrigin, movie.socialPreviewFingerprint)
        : null) ?? posterUrl;
    const currentDate = getCinemaDayDate(instant);
    const selectedCity = selection.city as typeof DEFAULT_LOCATION;
    const selectedDate = hasExactShareSelection ? selection.date : currentDate;
    const bootstrap = createPageBootstrap(
      `/${routeCode}`,
      publicationRevision,
      instant,
      {},
      {
        theaters,
        movieDetail: {
          movie,
          mode: isComingSoon ? "comingSoon" : "nowPlaying",
        },
        ...(!movie.noCurrentShowtimes &&
        (!isComingSoon || hasExactShareSelection)
          ? {
              targetedMovieShowtimes: {
                city: selectedCity,
                date: selectedDate,
                tmdbId: movie.tmdbId,
                showtimes: allMovieShowtimes.filter(
                  (row) =>
                    row.screeningCity === selectedCity &&
                    row.dateOfShowing === selectedDate,
                ),
              },
            }
          : {}),
      },
    );
    return {
      movie,
      isComingSoon,
      bootstrap,
      page: {
        ...filmSeo(movie, isComingSoon, "en", posterUrl),
        ...(isEncodedSelection ? { description } : {}),
        openGraphPath: `/${routeCode}`,
        imageUrl: openGraphImageUrl,
      },
    };
  });
}

async function getCinemaPage(
  cinemaId: string,
  instant: Date,
  routeLanguage: "en" | "he" | null,
) {
  const repository = getProductionPublicDataRepository();
  return withPublicationSnapshot(repository, async (publicationRevision) => {
    const identity = getCinemaIdentityById(cinemaId);
    if (!identity) return null;
    const contextPromise: Promise<PublicCinemaPageContext> = Promise.all([
      getPublicTheaterData(repository, identity.locationKeys),
      getMovieCatalog(repository, "nowPlaying"),
      getMovieCatalog(repository, "comingSoon"),
    ]).then(([theaterCatalog, nowPlaying, comingSoon]) => ({
      theaterCatalog,
      nowPlaying,
      comingSoon,
    }));
    const [cinema, context] = await Promise.all([
      getCinemaPageData(repository, cinemaId, instant, contextPromise),
      contextPromise,
    ]);
    if (!cinema) return null;
    const { nowPlaying, comingSoon } = context;
    // Delay the cinema schema pass until we know the wire format. A v2
    // response need not clone two full catalogs and a movie per screening.
    const bootstrap = pageBootstrapFields(
      getCinemaPath(identity),
      publicationRevision,
      instant,
      { nowPlaying, comingSoon },
      { cinema },
    );
    const compact =
      routeLanguage &&
      compactCinemaDocument({
        ...bootstrap,
        pathname: localizePathname(bootstrap.pathname, routeLanguage),
      });
    return {
      compact,
      bootstrap: compact
        ? bootstrap
        : publicPageBootstrapSchema.parse(bootstrap),
      page: {
        ...cinemaSeo(
          cinema,
          getCinemaPath(identity),
          "en",
          identity.cinemaNameKeys.find((name) => /^Yes Planet\s/i.test(name)),
        ),
        noindex: !cinema.screenings.length && !cinema.futureFilms?.length,
      },
    };
  });
}

type ShowtimeEligibilityRepository = ReturnType<
  typeof getProductionPublicDataRepository
>;

async function getShowtimeEligibility(
  repository: ShowtimeEligibilityRepository,
  catalog: Awaited<ReturnType<typeof getMovieCatalog>>,
  instant: Date,
  cinemaCatalog?: Awaited<ReturnType<typeof getMovieCatalog>>,
) {
  if (catalog.movieCodesStatus !== "ready") {
    throw new Error("Movie code data is unavailable.");
  }
  const startDate = getCinemaDayDate(instant);
  const cityEndDate = dayOffset(startDate, 6);
  const supportedCities = new Set<string>(ALL_LOCATIONS);
  const screeningCities = cinemaCatalog
    ? [
        ...new Set([
          ...supportedCities,
          ...CINEMA_IDENTITIES.flatMap(({ city, screeningCityKeys }) =>
            screeningCityKeys.length ? screeningCityKeys : [city]),
        ]),
      ]
    : [...supportedCities];
  if (repository.compactEligibility) {
    const clock = getZonedDateTimeParts(SHOWTIME_TIME_ZONE, instant);
    const rows = await repository.compactEligibility(
      screeningCities,
      startDate,
      cityEndDate,
      dayOffset(startDate, 29),
      catalog.movies.filter((m) => m.movieCode).map((m) => m.tmdbId),
      cinemaCatalog
        ? [...catalog.movies, ...cinemaCatalog.movies].map((m) => m.tmdbId)
        : null,
      clock.date,
      clock.hour * 60 + clock.minute - SHOWTIME_GRACE_PERIOD_MINUTES,
    );
    const activeCities = new Set<string>(),
      activeCinemaIds = new Set<string>();
    for (const row of rows) {
      if (row.active && supportedCities.has(row.city))
        activeCities.add(row.city);
      const identity =
        row.venue && findCinemaIdentityForScreening(row.city, row.cinema);
      if (
        identity &&
        (identity.screeningCityKeys.length
          ? identity.screeningCityKeys
          : [identity.city]
        ).some((name) => name.toLowerCase() === row.city.toLowerCase())
      )
        activeCinemaIds.add(identity.id);
    }
    return {
      activeCities,
      activeCinemaIds,
      hasNationalShowtimes: rows.some(
        (row) =>
          row.national && (!cinemaCatalog || supportedCities.has(row.city)),
      ),
    };
  }
  const candidates = await repository.findShowtimeEligibilityCandidates(
    screeningCities,
    startDate,
    dayOffset(startDate, 29),
  );
  const cityMovieIds = new Set(
    catalog.movies
      .filter((movie) => movie.movieCode)
      .map((movie) => movie.tmdbId),
  );
  const cinemaMovieIds = cinemaCatalog
    ? new Set(
        [...catalog.movies, ...cinemaCatalog.movies].map(
          (movie) => movie.tmdbId,
        ),
      )
    : null;
  const activeCities = new Set<string>();
  const activeCinemaIds = new Set<string>();
  let hasNationalShowtimes = false;
  const isUpcoming = createShowtimeInclusionPredicate(instant);
  for (const row of candidates) {
    const city = row.screeningCity?.trim();
    if (
      row.tmdbId === null ||
      !city ||
      !row.cinema?.trim() ||
      !row.dateOfShowing ||
      !row.showtime
    )
      continue;
    const movieId = String(row.tmdbId);
    const eligibleCity = supportedCities.has(city) && cityMovieIds.has(movieId);
    const eligibleCinema =
      cinemaMovieIds && (row.isCinematheque || cinemaMovieIds.has(movieId));
    if (
      (!eligibleCity && !eligibleCinema) ||
      !isUpcoming(row.dateOfShowing, row.showtime)
    )
      continue;
    if (eligibleCity) {
      hasNationalShowtimes = true;
      if (!cinemaCatalog) break;
      if (row.dateOfShowing <= cityEndDate) activeCities.add(city);
    }
    if (eligibleCinema) {
      const identity = findCinemaIdentityForScreening(city, row.cinema);
      const aliases = identity?.screeningCityKeys.length
        ? identity.screeningCityKeys
        : [identity?.city];
      if (
        identity &&
        aliases.some((name) => name?.toLowerCase() === city.toLowerCase())
      ) {
        activeCinemaIds.add(identity.id);
      }
    }
  }
  return { hasNationalShowtimes, activeCities, activeCinemaIds };
}

function hasIndexableCityShowtimes(
  rows: readonly PublicShowtime[],
  catalog: Awaited<ReturnType<typeof getMovieCatalog>>,
  instant: Date,
): boolean {
  const publicMovieIds = new Set(
    catalog.movies
      .filter((movie) => movie.movieCode)
      .map((movie) => movie.tmdbId),
  );
  return rows.some(
    (row) =>
      publicMovieIds.has(row.tmdbId) &&
      shouldIncludeShowtime(
        row.dateOfShowing,
        normalizeShowtime(row.showtime),
        instant,
      ),
  );
}

async function buildListingPage(
  repository: ReturnType<typeof getProductionPublicDataRepository>,
  path: string,
  catalogs?: {
    nowPlaying?: Awaited<ReturnType<typeof getMovieCatalog>>;
    comingSoon?: Awaited<ReturnType<typeof getMovieCatalog>>;
  },
  instant = new Date(),
  preferredCity: AppLocation = DEFAULT_LOCATION,
  prefetchCity = false,
) {
  let movies: Parameters<typeof listingSeo>[2] = [];
  let indexable = false;
  let cinemathequeData:
    Awaited<ReturnType<typeof getCinemathequeData>> | undefined;
  let showtimeRows: PublicShowtime[] = [];
  if (path === "/") {
    indexable = true;
  } else if (path === "/movies" || path === "/soons") {
    const mode = path === "/movies" ? "nowPlaying" : "comingSoon";
    const catalog =
      catalogs?.[mode] ?? (await getMovieCatalog(repository, mode));
    movies = catalog.movies;
    indexable = movies.some((movie) => Boolean(movie.movieCode));
  } else if (path === "/cinematheques") {
    const data = await getCinemathequeData(
      repository,
      {
        city: DEFAULT_LOCATION,
        startDate: getCinemaDayDate(instant),
      },
      undefined,
      instant,
    );
    cinemathequeData =
      preferredCity === DEFAULT_LOCATION
        ? data
        : await getCinemathequeData(
            repository,
            {
              city: preferredCity,
              startDate: getCinemaDayDate(instant),
            },
            undefined,
            instant,
          );
    indexable = data.movies.some(({ movieCode }) => Boolean(movieCode));
  } else if (path === "/showtimes") {
    const startDate = getCinemaDayDate(instant);
    const catalog =
      catalogs?.nowPlaying ?? (await getMovieCatalog(repository, "nowPlaying"));
    const [rows, eligibility] = await Promise.all([
      getShowtimeRange(repository, {
        city: preferredCity,
        startDate,
        endDate: dayOffset(
          startDate,
          prefetchCity ? CITY_PREFETCH_DAYS - 1 : 6,
        ),
      }),
      getShowtimeEligibility(repository, catalog, instant),
    ]);
    showtimeRows = rows;
    indexable = eligibility.hasNationalShowtimes;
  } else {
    const city = getShowtimesCityFromPath(path);
    if (city) {
      const startDate = getCinemaDayDate(instant);
      const endDate = dayOffset(startDate, 6);
      const [rows, catalog] = await Promise.all([
        getShowtimeRange(repository, {
          city,
          startDate,
          endDate: prefetchCity
            ? dayOffset(startDate, CITY_PREFETCH_DAYS - 1)
            : endDate,
        }),
        catalogs?.nowPlaying ?? getMovieCatalog(repository, "nowPlaying"),
      ]);
      if (catalog.movieCodesStatus !== "ready")
        throw new Error("Movie code data is unavailable.");
      showtimeRows = rows;
      indexable = hasIndexableCityShowtimes(
        rows.filter((row) => row.dateOfShowing <= endDate),
        catalog,
        instant,
      );
    }
  }
  return {
    indexable,
    ...(cinemathequeData ? { cinemathequeData } : {}),
    ...(path === "/showtimes" || getShowtimesCityFromPath(path)
      ? { showtimeRows }
      : {}),
    page: {
      ...listingSeo(path, "en", movies),
      noindex: !indexable,
    },
  };
}

async function getListingPage(
  path: string,
  instant = new Date(),
  preferredCity: AppLocation = DEFAULT_LOCATION,
  cityLanguage?: "he" | "en",
) {
  const repository = getProductionPublicDataRepository();
  // Featured content is independent of the catalog snapshot. Read it before
  // the snapshot pins the connection in the serverless pool.
  const featuredData =
    path === "/"
      ? await timeSampledStage("homepage_featured", async () =>
          new HomepageFeaturedService(
            getProductionDataRuntime().database.db,
          ).readPublic(instant)).catch((error: unknown) => {
          logErrorSafely(
            "homepage_featured_unavailable",
            error,
            "Homepage featured content could not be loaded.",
          );
          return undefined;
        })
      : undefined;
  return withPublicationSnapshot(repository, async (publicationRevision) => {
    const explicitCity = getShowtimesCityFromPath(path);
    const city = explicitCity ?? preferredCity;
    // National eligibility is independent of the selected city's display rows.
    const compactCity =
      !!cityLanguage &&
      (path === "/showtimes"
        ? process.env.KARTISERET_NATIONAL_BOOTSTRAP !== "v1"
        : !!explicitCity && process.env.KARTISERET_CITY_BOOTSTRAP !== "v1");
    const compactProgram =
      !!cityLanguage &&
      path === "/cinematheques" &&
      process.env.KARTISERET_CINEMATHEQUES_BOOTSTRAP !== "v1";
    const [nowPlaying, comingSoon, theaters] = await Promise.all([
      path === "/soons" || compactProgram
        ? undefined
        : getMovieCatalog(repository, "nowPlaying"),
      path === "/movies" || compactCity || compactProgram
        ? undefined
        : getMovieCatalog(repository, "comingSoon"),
      ["/", "/movies", "/soons"].includes(path)
        ? undefined
        : getPublicTheaterData(repository),
    ]);
    const page = await buildListingPage(
      repository,
      path,
      { nowPlaying, comingSoon },
      instant,
      preferredCity,
      compactCity,
    );
    const currentDate = getCinemaDayDate(instant);
    const extra: Partial<PublicPageBootstrap> = { theaters };
    if (featuredData) extra.homepageFeatured = featuredData;
    if (path === "/showtimes" || getShowtimesCityFromPath(path)) {
      extra.showtimeCity = {
        city,
        startDate: currentDate,
        endDate: dayOffset(currentDate, 6),
        showtimes: (page.showtimeRows ?? []).filter(
          (row) => row.dateOfShowing <= dayOffset(currentDate, 6),
        ),
      };
    }
    if (path === "/cinematheques" && page.cinemathequeData) {
      extra.cinematheques = {
        city: preferredCity,
        publicationRevision,
        data: page.cinemathequeData,
      };
    }
    if (compactProgram && cityLanguage && extra.cinematheques) {
      const links = await getCinemathequeLinks(
        repository,
        extra.cinematheques.data,
      );
      const bootstrap = pageBootstrapFields(
        path,
        publicationRevision,
        instant,
        {},
        extra,
      );
      const compact =
        links &&
        compactProgramDocument(
          { ...bootstrap, pathname: localizePathname(path, cityLanguage) },
          links,
        );
      if (compact) return { ...page, bootstrap, compact };
    }
    if (compactCity && cityLanguage && extra.showtimeCity) {
      // Keep the original week for SEO and fallback. Only the v2 reader
      // receives the rest of the existing idle window.
      const bootstrap = pageBootstrapFields(
        path,
        publicationRevision,
        instant,
        { nowPlaying },
        extra,
      );
      const compact = compactCityDocument({
        ...bootstrap,
        pathname: localizePathname(path, cityLanguage),
        showtimeCity: {
          ...extra.showtimeCity,
          endDate: dayOffset(currentDate, CITY_PREFETCH_DAYS - 1),
          showtimes: page.showtimeRows ?? [],
        },
      });
      if (compact) return { ...page, bootstrap, compact };
    }
    const bootstrap = createPageBootstrap(
      path,
      publicationRevision,
      instant,
      {
        nowPlaying: compactProgram
          ? await getMovieCatalog(repository, "nowPlaying")
          : nowPlaying,
        comingSoon:
          compactCity || compactProgram
            ? await getMovieCatalog(repository, "comingSoon")
            : comingSoon,
      },
      extra,
    );
    return { ...page, bootstrap };
  });
}

async function renderSitemap(response: VercelResponse): Promise<void> {
  const renderInstant = new Date();
  try {
    const repository = getProductionPublicDataRepository();
    const paths = await withDeadline(
      () =>
        withPublicationSnapshot(repository, async () => {
          if (
            !repository.listInactiveMovieCodes ||
            !repository.listActiveCinemathequeMovieCodes
          )
            throw new Error("Missing sitemap inventory sources");
          const [
            nowPlaying,
            comingSoon,
            theaterData,
            inactiveCodes,
            cinemathequeCodes,
          ] = await Promise.all([
            getMovieCatalog(repository, "nowPlaying"),
            getMovieCatalog(repository, "comingSoon"),
            getPublicTheaterData(repository),
            repository.listInactiveMovieCodes(renderInstant),
            repository.listActiveCinemathequeMovieCodes(renderInstant),
          ]);
          if (
            nowPlaying.movieCodesStatus !== "ready" ||
            comingSoon.movieCodesStatus !== "ready"
          ) {
            throw new Error("Movie code data is unavailable.");
          }
          const films = filmInventory(
            nowPlaying.movies,
            comingSoon.movies,
            cinemathequeCodes,
            inactiveCodes,
            getCinemaDayDate(renderInstant),
          );
          const [eligibility, cinemathequesListing] = await Promise.all([
            getShowtimeEligibility(
              repository,
              nowPlaying,
              renderInstant,
              comingSoon,
            ),
            buildListingPage(
              repository,
              "/cinematheques",
              { nowPlaying, comingSoon },
              renderInstant,
            ),
          ]);
          const eligibleCityPaths = ALL_LOCATIONS.filter((city) =>
            eligibility.activeCities.has(city)).map(getShowtimesCityPath);
          const theaterCinemaIds = new Set(
            theaterData.theaters.flatMap((theater) => {
              const cinemaId = cinemaIdForLocation(theater.location);
              return cinemaId ? [cinemaId] : [];
            }),
          );
          const cinemaPaths = CINEMA_IDENTITIES.filter(
            ({ id }) =>
              theaterCinemaIds.has(id) && eligibility.activeCinemaIds.has(id),
          ).map(getCinemaPath);
          const listingPaths = [
            ...(nowPlaying.movies.some((movie) => movie.movieCode)
              ? ["/movies"]
              : []),
            ...(comingSoon.movies.some((movie) => movie.movieCode)
              ? ["/soons"]
              : []),
            ...(eligibility.hasNationalShowtimes ? ["/showtimes"] : []),
            ...(cinemathequesListing.indexable ? ["/cinematheques"] : []),
          ];
          if (
            cinemathequesListing.cinemathequeData?.movieCodesStatus !== "ready"
          )
            throw new Error("Incomplete program inventory");
          const families = {
            hubs: ["/", ...listingPaths],
            cities: eligibleCityPaths,
            cinemas: cinemaPaths,
            films: [...films.keys()],
          };
          return Object.values(families).flat();
        }),
      PUBLIC_PAGE_DEADLINE_MS,
    );
    const xml = buildSitemapXml(paths);
    // A stale sitemap may include expired or reassigned identities. Regenerate
    // from a complete snapshot, never from the last successful process cache.
    response
      .status(200)
      .setHeader("Content-Type", "application/xml; charset=utf-8")
      .setHeader("Cache-Control", "no-store")
      .send(xml);
  } catch (error) {
    logErrorSafely(
      "public_sitemap_build_failed",
      error,
      "Could not build public sitemap.",
    );
    response
      .status(503)
      .setHeader("Content-Type", "text/plain; charset=utf-8")
      .setHeader("Cache-Control", "no-store")
      .send("Sitemap temporarily unavailable.");
  }
}

export default async function handler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  const dispatchRoute =
    request.url?.split("?", 1)[0]?.replace(/^\/api\//, "") ?? "";
  const privateRoute = [
    "private-page",
    "private-cinema",
    "private-movie",
    "private-legacy-movie",
    "private-route-code",
    "private-localized-page",
  ].includes(dispatchRoute);
  let route = privateRoute
    ? dispatchRoute.slice("private-".length)
    : dispatchRoute;
  const localizedRoute = route === "localized-page";
  let resolvedRoute: { route: PublicRoute; renderPath: string } | undefined;
  if (privateRoute) {
    response
      .setHeader("Cache-Control", PRIVATE_PAGE_CACHE)
      .setHeader("Vary", "Cookie");
  }
  if (route === "robots") {
    const isPreview = Boolean(
      process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production",
    );
    response
      .status(200)
      .setHeader("Content-Type", "text/plain; charset=utf-8")
      .setHeader("Cache-Control", "public, max-age=300")
      .send(
        isPreview
          ? "User-agent: *\nDisallow: /\n"
          : "User-agent: *\nAllow: /\nSitemap: https://seret.site/sitemap.xml\n",
      );
    return;
  }
  if (route === "sitemap") return renderSitemap(response);
  // The homepage's Vercel routes can bypass the configured headers.
  response.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  const html = getBaseHtml();
  try {
    if (localizedRoute) {
      const requestedPath = Array.isArray(request.query.path)
        ? (request.query.path.at(-1) ?? "")
        : (request.query.path ?? "");
      const logicalPath = stripHebrewRoutePrefix(requestedPath);
      request.query.path = logicalPath;
      const routeCode = /^\/([^/]+)\/?$/.exec(logicalPath)?.[1];
      if (isNamedPagePath(logicalPath) || logicalPath === "/index.html") {
        route = "page";
      } else if (isSecureEmailActionPath(logicalPath)) {
        route = "email-action";
        request.query.code = routeCode;
      } else if (
        routeCode &&
        !isReservedRouteSegment(routeCode) &&
        /^[a-z0-9]{8}$/.test(routeCode)
      ) {
        route = "route-code";
        request.query.code = routeCode;
      } else if (
        routeCode &&
        !isReservedRouteSegment(routeCode) &&
        parseMovieRouteCode(routeCode)
      ) {
        route = "movie";
        request.query.routeCode = routeCode;
      } else {
        route = "page";
      }
    }

    if (route === "email-action") {
      const code = Array.isArray(request.query.code)
        ? (request.query.code.at(-1) ?? "")
        : (request.query.code ?? "");
      const isValidAction = isSecureEmailActionPath(`/${code}`);
      if (!isValidAction) {
        response
          .status(404)
          .setHeader("Content-Type", "text/plain; charset=utf-8")
          .setHeader("X-Robots-Tag", "noindex, nofollow")
          .setHeader("Cache-Control", "no-store")
          .send("This email link is invalid or expired.");
        return;
      }
      response
        .status(200)
        .setHeader("Content-Type", "text/html; charset=utf-8")
        .setHeader("Cache-Control", "private, no-store")
        .setHeader("Referrer-Policy", "no-referrer")
        .setHeader("X-Robots-Tag", "noindex, nofollow, noarchive")
        .send(html);
      return;
    }

    const requestedPagePath = Array.isArray(request.query.path)
      ? request.query.path.at(-1)
      : request.query.path;
    if (route === "page" && requestedPagePath === "/index.html") {
      const search = getHomeCallbackSearch(request.query);
      response
        .status(308)
        .setHeader(
          "Location",
          localizePathname("/", localizedRoute ? "he" : "en") +
            (search ? `?${search}` : ""),
        )
        .setHeader(
          "Cache-Control",
          search ? "private, no-store" : "public, max-age=300",
        )
        .send("");
      return;
    }

    if (route === "movie" || route === "legacy-movie") {
      const legacyCode = Array.isArray(request.query.routeCode)
        ? (request.query.routeCode.at(-1) ?? "")
        : (request.query.routeCode ?? "");
      const parsedRoute = isReservedRouteSegment(legacyCode)
        ? null
        : parseMovieRouteCode(legacyCode);
      if (
        parsedRoute?.kind === "plain" ||
        parsedRoute?.kind === "structured-share"
      ) {
        // Permanent movie IDs and structured showtime codes render directly.
        // They do not allocate a public-route record or redirect to an opaque URL.
        route = "movie";
      } else {
        const search = new URLSearchParams();
        for (const name of ["date", "excludeCinemas"] as const) {
          const value = request.query[name];
          const selected = Array.isArray(value) ? value.at(-1) : value;
          if (selected) search.set(name, selected);
        }
        const legacyPath = `/${legacyCode}${search.size ? `?${search}` : ""}`;
        const input = resolveLegacyPublicRoute(legacyPath);
        if (!input || (input.kind !== "movie" && input.kind !== "share")) {
          response
            .status(404)
            .setHeader("Content-Type", "text/plain; charset=utf-8")
            .setHeader("X-Robots-Tag", "noindex, nofollow")
            .setHeader("Cache-Control", "no-store")
            .send("Page not found.");
          return;
        }
        const movie = await getMovieByPermanentCode(
          getProductionPublicDataRepository(),
          input.destinationId,
        );
        if (!movie) {
          response
            .status(404)
            .setHeader("Content-Type", "text/plain; charset=utf-8")
            .setHeader("X-Robots-Tag", "noindex, nofollow")
            .setHeader("Cache-Control", "no-store")
            .send("Page not found.");
          return;
        }
        const runtime = getProductionDataRuntime();
        const routeRecord = await new PostgresPublicRouteRegistry(
          runtime.publicRoutePool,
        ).getOrCreate({
          ...input,
          destinationKey: `${input.destinationKey}:tmdb:${movie.movie.tmdbId}`,
          payload: { ...input.payload, tmdbId: movie.movie.tmdbId },
        });
        response
          .status(308)
          .setHeader("Cache-Control", "public, max-age=300")
          .setHeader(
            "Location",
            localizePathname(
              `/${routeRecord.code}`,
              localizedRoute ? "he" : "en",
            ),
          )
          .send("");
        return;
      }
    }

    if (route === "route-code") {
      const code = Array.isArray(request.query.code)
        ? (request.query.code.at(-1) ?? "")
        : (request.query.code ?? "");
      const runtime = getProductionDataRuntime();
      // This lookup releases its connection before the page snapshot starts.
      // Keep allocations on the separate pool since they can run inside a snapshot.
      const storedRoute = await new PostgresPublicRouteRegistry(
        runtime.database.pool,
      ).getByCode(code);
      const renderPath = storedRoute
        ? getPublicRouteRenderPath(storedRoute)
        : null;
      if (
        !storedRoute ||
        !renderPath ||
        storedRoute.kind === "movie" ||
        storedRoute.kind === "cinema"
      ) {
        response
          .status(404)
          .setHeader("Content-Type", "text/plain; charset=utf-8")
          .setHeader("X-Robots-Tag", "noindex, nofollow")
          .setHeader("Cache-Control", "no-store")
          .send("Page not found.");
        return;
      }
      resolvedRoute = { route: storedRoute, renderPath };
      if (storedRoute.kind === "page" || storedRoute.kind === "city") {
        route = "page";
        request.query.path = renderPath;
      } else {
        route = "movie";
        const shareUrl = new URL(renderPath, SITE_ORIGIN);
        request.query.routeCode = decodeURIComponent(
          shareUrl.pathname.slice(1),
        );
        request.query.date = shareUrl.searchParams.get("date") ?? "";
        request.query.excludeCinemas =
          shareUrl.searchParams.get("excludeCinemas") ?? "";
      }
    }
    const cinemaPath = Array.isArray(request.query.path)
      ? request.query.path.at(-1)
      : request.query.path;
    if (route === "page" && cinemaPath?.startsWith("/cinemas/")) {
      route = "cinema";
      request.query.cinemaId = getCinemaIdentityFromPath(cinemaPath)?.id ?? "";
    }
    const cinemaId = Array.isArray(request.query.cinemaId)
      ? (request.query.cinemaId.at(-1) ?? "")
      : (request.query.cinemaId ?? "");
    const path = Array.isArray(request.query.path)
      ? (request.query.path.at(-1) ?? "")
      : (request.query.path ?? "");
    const normalizedPagePath = path.split("?", 1)[0] ?? "";
    if (
      route === "page" &&
      normalizedPagePath === "/third-party-licenses.txt"
    ) {
      try {
        const licenses = readFileSync(
          resolve(
            process.cwd(),
            "Codebase - Kartiseret Web/dist/third-party-licenses.txt",
          ),
          "utf8",
        );
        response
          .status(200)
          .setHeader("Content-Type", "text/plain; charset=utf-8")
          .setHeader("Cache-Control", "public, max-age=300")
          .setHeader("X-Robots-Tag", "noindex, nofollow")
          .send(licenses);
      } catch (error) {
        logErrorSafely(
          "third_party_licenses_unavailable",
          error,
          "Could not read the generated third-party license notices.",
        );
        response
          .status(503)
          .setHeader("Content-Type", "text/plain; charset=utf-8")
          .setHeader("Cache-Control", "no-store")
          .send("License notices are temporarily unavailable.");
      }
      return;
    }
    if (route === "page" && /^\/giveaway\/?$/.test(normalizedPagePath)) {
      response
        .status(308)
        .setHeader(
          "Location",
          localizePathname("/", localizedRoute ? "he" : "en"),
        )
        .setHeader(
          "Cache-Control",
          privateRoute ? PRIVATE_PAGE_CACHE : "public, max-age=300",
        )
        .send("");
      return;
    }
    const homeCallback =
      !resolvedRoute &&
      normalizedPagePath === "/" &&
      Boolean(getHomeCallbackSearch(request.query) || path.includes("?"));
    if (
      route === "page" &&
      (CLIENT_ONLY_PUBLIC_PATHS.has(normalizedPagePath) || homeCallback)
    ) {
      const accountPage =
        homeCallback ||
        normalizedPagePath === "/user" ||
        normalizedPagePath === "/reset-password" ||
        normalizedPagePath === "/confirm-account-deletion" ||
        normalizedPagePath === "/unsubscribe/letterboxd";
      if (accountPage) response.setHeader("Referrer-Policy", "no-referrer");
      const shell = html
        .replace(/<meta name="robots"[^>]*>/gi, "")
        .replace(
          "</head>",
          '<meta name="robots" content="noindex, nofollow" /></head>',
        );
      response
        .status(200)
        .setHeader("Content-Type", "text/html; charset=utf-8")
        .setHeader(
          "Cache-Control",
          accountPage || privateRoute
            ? PRIVATE_PAGE_CACHE
            : "public, max-age=60, s-maxage=300",
        )
        .setHeader("X-Robots-Tag", "noindex, nofollow")
        .send(
          localizedRoute
            ? shell.replace('<html lang="en"', '<html lang="he" dir="rtl"')
            : shell,
        );
      return;
    }
    if (route === "cinema" && !/^[A-Za-z0-9_-]{12}$/.test(cinemaId)) {
      response
        .status(404)
        .setHeader("Content-Type", "text/plain; charset=utf-8")
        .setHeader("X-Robots-Tag", "noindex")
        .setHeader("Cache-Control", "no-store")
        .send("Cinema not found.");
      return;
    }
    if (route === "page" && !isIndexableNamedPagePath(normalizedPagePath)) {
      response
        .status(404)
        .setHeader("Content-Type", "text/plain; charset=utf-8")
        .setHeader("X-Robots-Tag", "noindex")
        .setHeader("Cache-Control", "no-store")
        .send("Page not found.");
      return;
    }

    const deadlineAt = Date.now() + PUBLIC_PAGE_DEADLINE_MS;
    const privateDeadline = Date.now() + PRIVATE_DISPLAY_BUDGET_MS;
    const renderInstant = new Date();
    const cookie = request.headers.cookie;
    const identity =
      privateRoute && typeof cookie === "string"
        ? withDeadline(
            () => readPrivateDisplay(cookie),
            PRIVATE_DISPLAY_BUDGET_MS,
          ).catch(() => null)
        : Promise.resolve(null);
    // Start module loading while waiting for the first independent data read.
    preloadPublicRenderer();
    const rendered = await withDeadline(async () => {
      const result = await timeCatalogStage("public_data", async () => {
        let pageResult: {
          page: Parameters<typeof injectSeoPage>[1];
          bootstrap: PublicPageBootstrap;
          compact?:
            | CompactCinemaBootstrap
            | CompactCityBootstrap
            | CompactProgramBootstrap
            | null;
        } | null = null;
        if (route === "movie") {
          const routeCode = Array.isArray(request.query.routeCode)
            ? (request.query.routeCode.at(-1) ?? "")
            : (request.query.routeCode ?? "");
          const requestedDate = Array.isArray(request.query.date)
            ? (request.query.date.at(-1) ?? "")
            : (request.query.date ?? "");
          const movie = await getMoviePage(
            routeCode,
            renderInstant,
            getRequestOrigin(request.headers),
            requestedDate,
            parseMovieRouteCode(routeCode)?.kind === "plain"
              ? (await identity)?.preferences.location
              : undefined,
            resolvedRoute?.route.kind === "share"
              ? new URL(resolvedRoute.renderPath, SITE_ORIGIN).search
              : undefined,
            resolvedRoute?.route.kind === "share" &&
              typeof resolvedRoute.route.payload.tmdbId === "string"
              ? resolvedRoute.route.payload.tmdbId
              : undefined,
          );
          pageResult = movie
            ? { page: movie.page, bootstrap: movie.bootstrap }
            : null;
        } else if (route === "cinema") {
          pageResult = await getCinemaPage(
            cinemaId,
            renderInstant,
            resolvedRoute ? null : localizedRoute ? "he" : "en",
          );
        } else if (route === "page") {
          pageResult = await getListingPage(
            normalizedPagePath,
            renderInstant,
            normalizedPagePath === "/showtimes" ||
              normalizedPagePath === "/cinematheques"
              ? (await identity)?.preferences.location
              : undefined,
            resolvedRoute ? undefined : localizedRoute ? "he" : "en",
          );
        }
        return pageResult;
      });
      if (!result) return { result: null, output: "" };
      const account = await identity;
      let display: PrivatePageDisplay | undefined;
      if (account) {
        const budget = privateDeadline - Date.now();
        const movieTreatments =
          budget > 0
            ? await withDeadline(
                () =>
                  timeCatalogStage("page_movie_treatments", () =>
                    account.readMovieTreatments(
                      getPageMovieIds(result.bootstrap),
                    )),
                budget,
              ).catch(() => null)
            : null;
        display = privatePageDisplaySchema.parse({
          version: 1,
          accountKey: createHash("sha256").update(account.userId).digest("hex"),
          preferences: account.preferences,
          movieTreatments,
        });
      }
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 0) {
        throw new Error("Public page request exceeded its deadline.");
      }
      const pageLanguage =
        account?.preferences.language ?? (localizedRoute ? "he" : "en");
      if (pageLanguage === "he") {
        const { movieDetail, cinema, catalogs } = result.bootstrap;
        const path = result.page.canonicalPath;
        if (movieDetail)
          Object.assign(
            result.page,
            filmSeo(
              movieDetail.movie,
              movieDetail.mode === "comingSoon",
              pageLanguage,
              safeHttpUrl(movieDetail.movie.imageSrc),
            ),
          );
        else if (cinema)
          Object.assign(
            result.page,
            cinemaSeo(
              cinema,
              path,
              pageLanguage,
              getCinemaIdentityById(cinema.id)?.cinemaNameKeys.find((name) =>
                /^Yes Planet\s/i.test(name)),
            ),
          );
        else
          Object.assign(
            result.page,
            listingSeo(
              path,
              pageLanguage,
              (path === "/soons" ? catalogs.comingSoon : catalogs.nowPlaying)
                ?.movies,
            ),
          );
      }
      const bootstrappedRoute = resolvedRoute
        ? {
            ...result.bootstrap,
            pathname: localizePathname(
              `/${resolvedRoute.route.code}`,
              localizedRoute ? "he" : "en",
            ),
            language: pageLanguage,
            resolvedRoute,
          }
        : {
            ...result.bootstrap,
            pathname: localizePathname(
              stripHebrewRoutePrefix(result.bootstrap.pathname),
              localizedRoute ? "he" : "en",
            ),
            language: pageLanguage,
          };
      if (resolvedRoute && resolvedRoute.route.kind !== "share") {
        const canonicalPath = localizePathname(
          `/${resolvedRoute.route.code}`,
          localizedRoute ? "he" : "en",
        );
        result.page.canonicalPath = canonicalPath;
        result.page.openGraphPath = canonicalPath;
        if (result.page.jsonLd) {
          result.page.jsonLd = {
            ...result.page.jsonLd,
            url: `${SITE_ORIGIN}${canonicalPath}`,
          };
        }
      }
      if (
        localizedRoute &&
        (!resolvedRoute || resolvedRoute.route.kind === "share")
      ) {
        result.page.canonicalPath = localizePathname(
          result.page.canonicalPath,
          "he",
        );
        result.page.openGraphPath = localizePathname(
          result.page.openGraphPath ?? result.page.canonicalPath,
          "he",
        );
      }
      const detail = bootstrappedRoute.movieDetail;
      if (resolvedRoute?.route.kind === "share") {
        result.page.openGraphPath = bootstrappedRoute.pathname;
      }
      if (
        detail &&
        result.page.canonicalPath !== bootstrappedRoute.pathname &&
        (!resolvedRoute || resolvedRoute.route.kind === "share")
      ) {
        detail.selection = {
          path: bootstrappedRoute.pathname,
          description: result.page.description,
          language: pageLanguage,
        };
      }
      recordEligibility(
        detail
          ? detail.movie.noCurrentShowtimes
            ? "retained-film"
            : "verified-film"
          : bootstrappedRoute.cinema
            ? result.page.noindex
              ? "empty-venue"
              : "active-venue"
            : result.page.noindex
              ? "empty-listings"
              : "live-listings",
      );
      const metadataHtml = injectSeoPage(html, {
        ...result.page,
        noindex:
          result.page.noindex ||
          Boolean(
            process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production",
          ),
      });
      const document = result.compact ?? bootstrappedRoute;
      const markup = await timeCatalogStage("html_render", () =>
        renderBuiltPublicApplication(
          document,
          Math.min(SSR_RENDER_BUDGET_MS, remainingMs),
          display,
        ));
      const output = timeCatalogStageSync("html_assembly", () =>
        injectRenderedApplication(metadataHtml, markup, document, [], display));
      return { result, output };
    }, PUBLIC_PAGE_DEADLINE_MS);

    if (!rendered.result) {
      recordEligibility("missing");
      response
        .status(404)
        .setHeader("Content-Type", "text/html; charset=utf-8")
        .setHeader("X-Robots-Tag", "noindex, nofollow")
        .setHeader("Cache-Control", "no-store")
        .send(
          localizedRoute
            ? '<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>העמוד לא נמצא | כרטיסרט</title></head><body><main><h1>העמוד לא נמצא</h1><p>עמוד הסרט או הקולנוע אינו זמין.</p></main></body></html>'
            : '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>Page not found | Kartiseret</title></head><body><main><h1>Page not found</h1><p>This movie or cinema page is not available.</p></main></body></html>',
        );
      return;
    }
    const { result, output } = rendered;
    const ranking = result.bootstrap.homepageFeatured?.data.ranking;
    const cachePolicy = privateRoute
      ? { cacheControl: PRIVATE_PAGE_CACHE }
      : result.bootstrap.movieDetail?.movie.noCurrentShowtimes ||
          resolvedRoute?.route.kind === "share"
        ? { cacheControl: "no-store" }
        : normalizedPagePath === "/"
          ? homepageCachePolicy(
              ranking &&
                ranking.revision === result.bootstrap.publicationRevision &&
                (await timeSampledStage("homepage_recheck", () =>
                  new HomepageFeaturedService(
                    getProductionDataRuntime().database.db,
                  ).canCache(ranking.revision)))
                ? ranking.refreshAt
                : undefined,
            )
          : publicCatalogCachePolicy(renderInstant, new Date());
    response
      .status(200)
      .setHeader("Content-Type", "text/html; charset=utf-8")
      .setHeader("Cache-Control", cachePolicy.cacheControl);
    if (cachePolicy.cacheTag)
      response.setHeader("Vercel-Cache-Tag", cachePolicy.cacheTag);
    response
      .setHeader(
        "X-Robots-Tag",
        process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production"
          ? "noindex, nofollow"
          : result.page.noindex
            ? "noindex, nofollow"
            : "index, follow",
      )
      .send(output);
  } catch (error) {
    logErrorSafely(
      "public_seo_render_failed",
      error,
      "Could not render public SEO page.",
    );
    response
      .status(503)
      .setHeader("Content-Type", "text/plain; charset=utf-8")
      .setHeader("Cache-Control", "no-store")
      .send("Public page temporarily unavailable.");
  }
}
