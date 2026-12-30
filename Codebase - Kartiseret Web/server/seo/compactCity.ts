import { cityArtworkSet, compactCityBootstrapSchema, type CompactCityBootstrap, type PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { getRouteLanguage, stripHebrewRoutePrefix } from "../../src/i18n/localeRouting.js";

function compactSet(src: string | undefined, set: string | undefined) {
  return set !== undefined && cityArtworkSet(src) === set
    ? (true as const)
    : set;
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
    if (ids.delete(movie.tmdbId))
      movies.push({
        ...movie,
        imageSrcSet: compactSet(movie.imageSrc, movie.imageSrcSet),
        hebrewPosterSrcSet: compactSet(
          movie.hebrewPosterSrc,
          movie.hebrewPosterSrcSet,
        ),
        backdropSrcSet: compactSet(movie.backdropSrc, movie.backdropSrcSet),
      });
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
      showtimes: range.showtimes.map((r) => [
        r.tmdbId,
        r.dateOfShowing,
        r.cinema,
        r.showtime,
        r.englishHref,
        r.hebrewHref,
        r.screeningTech,
        r.screeningType,
        r.dubLanguage,
      ]),
      outsideNowPlaying: [...ids],
      publicationRevision,
      screeningCount: range.showtimes.length,
      movies,
      otherReleases,
    },
  };
  return compactCityBootstrapSchema.safeParse(doc).success ? doc : null;
}
