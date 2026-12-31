import { validBrowseCoverage, type CompactBrowseBootstrap, compactProgramBootstrapSchema, type CompactProgramBootstrap, cityArtworkSet, compactCityBootstrapSchema, type CompactCityBootstrap, type PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { getRouteLanguage, stripHebrewRoutePrefix } from "../../src/i18n/localeRouting.js";

function compactSet(src: string | undefined, set: string | undefined) {
  return set !== undefined && cityArtworkSet(src) === set
    ? (true as const)
    : set;
}

type Data = NonNullable<PublicPageBootstrap["cinematheques"]>["data"];
function packMovie(movie: Data["movies"][number]) {
  return {
    ...movie,
    imageSrcSet: compactSet(movie.imageSrc, movie.imageSrcSet),
    hebrewPosterSrcSet: compactSet(
      movie.hebrewPosterSrc,
      movie.hebrewPosterSrcSet,
    ),
    backdropSrcSet: compactSet(movie.backdropSrc, movie.backdropSrcSet),
  };
}

type Collection = PublicPageBootstrap["catalogs"]["nowPlaying"];

function packCollection(catalog: Collection) {
  return (
    catalog && {
      ...catalog,
      count: catalog.movies.length,
      movies: catalog.movies.map(packMovie),
    }
  );
}

// Run after SSR so the renderer can use the already validated full data.
export function compactBrowseDocument(
  page: PublicPageBootstrap,
): CompactBrowseBootstrap | null {
  if (
    process.env.KARTISERET_BROWSE_BOOTSTRAP === "v1" ||
    !["/", "/movies", "/soons"].includes(
      stripHebrewRoutePrefix(page.pathname),
    ) ||
    page.resolvedRoute ||
    page.language !== getRouteLanguage(page.pathname)
  )
    return null;

  if (
    page.theaters ||
    page.cinema ||
    page.showtimeCity ||
    page.cinematheques ||
    page.movieDetail ||
    page.targetedMovieShowtimes ||
    !page.language
  )
    return null;
  const {
    catalogs,
    pathname,
    language,
    renderedAt,
    publicationRevision,
    publicRoutePaths,
    homepageFeatured,
  } = page;
  const browse = {
    nowPlaying: packCollection(catalogs.nowPlaying),
    comingSoon: packCollection(catalogs.comingSoon),
  };
  // Keep plain documents when the image policy offers no savings.
  if (
    !Object.values(browse).some((catalog) =>
      catalog?.movies.some(
        (m) =>
          m.imageSrcSet === true ||
          m.hebrewPosterSrcSet === true ||
          m.backdropSrcSet === true,
      ))
  )
    return null;
  const wire: CompactBrowseBootstrap = {
    version: 2,
    pathname,
    language,
    renderedAt,
    publicationRevision,
    publicRoutePaths,
    homepageFeatured,
    browse,
  };
  return validBrowseCoverage(wire) ? wire : null;
}

function packRow(
  r: Data["showtimes"][number],
): CompactCityBootstrap["citySchedule"]["showtimes"][number] {
  return [
    r.tmdbId,
    r.dateOfShowing,
    r.cinema,
    r.showtime,
    r.englishHref,
    r.hebrewHref,
    r.screeningTech,
    r.screeningType,
    r.dubLanguage,
  ];
}

export function compactProgramDocument(
  page: PublicPageBootstrap,
  links: { movie: Data["movies"][number]; mode: "nowPlaying" | "comingSoon" }[],
): CompactProgramBootstrap | null {
  const {
    cinematheques: program,
    theaters,
    pathname,
    publicationRevision,
    renderedAt,
  } = page;
  if (
    !program ||
    !theaters ||
    page.resolvedRoute ||
    program.data.showtimes.some((r) => r.screeningCity !== program.city)
  )
    return null;
  const { movies, showtimes, movieCodesStatus } = program.data;
  const doc: CompactProgramBootstrap = {
    version: 2,
    language: getRouteLanguage(pathname),
    pathname,
    publicationRevision,
    renderedAt,
    theaters,
    program: {
      city: program.city,
      publicationRevision: program.publicationRevision,
      movieCodesStatus,
      screeningCount: showtimes.length,
      movies: movies.map(packMovie),
      showtimes: showtimes.map(packRow),
      links: links.map(({ movie, mode }) => ({
        movie: packMovie(movie),
        mode,
      })),
    },
  };
  return compactProgramBootstrapSchema.safeParse(doc).success ? doc : null;
}

export function compactCityDocument(
  page: PublicPageBootstrap,
): CompactCityBootstrap | null {
  const {
    showtimeCity: range,
    publicationRevision,
    theaters,
    pathname,
    renderedAt,
  } = page;
  const now = page.catalogs.nowPlaying;
  if (
    !range ||
    !theaters ||
    range.showtimes.some((row) => row.screeningCity !== range.city) ||
    page.resolvedRoute ||
    !now ||
    now.mode !== "nowPlaying" ||
    now.movieCodesStatus !== "ready" ||
    now.publicationRevision !== publicationRevision
  )
    return null;
  const ids = new Set(range.showtimes.map((row) => row.tmdbId));
  const movies: CompactCityBootstrap["citySchedule"]["movies"] = [],
    otherReleases = [];
  for (const movie of now.movies) {
    if (ids.delete(movie.tmdbId)) movies.push(packMovie(movie));
    else otherReleases.push({ tmdbId: movie.tmdbId, year: movie.year });
  }
  const doc: CompactCityBootstrap = {
    version: 2,
    pathname,
    renderedAt,
    publicationRevision,
    language: getRouteLanguage(pathname),
    theaters,
    citySchedule: {
      ...range,
      ...(stripHebrewRoutePrefix(pathname) === "/showtimes"
        ? { national: true as const }
        : {}),
      showtimes: range.showtimes.map(packRow),
      outsideNowPlaying: [...ids],
      publicationRevision,
      screeningCount: range.showtimes.length,
      movies,
      otherReleases,
    },
  };
  return compactCityBootstrapSchema.safeParse(doc).success ? doc : null;
}
