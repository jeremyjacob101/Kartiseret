import { publicPageDocumentSchema, type PublicPageDocument, type CompactCinemaBootstrap, type PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { getRouteLanguage, stripHebrewRoutePrefix } from "../../src/i18n/localeRouting.js";
import { isDeepStrictEqual } from "node:util";

export function isCompactDocument(
  value: unknown,
): value is Exclude<PublicPageDocument, { version: 1 }> {
  // All compact formats bind the URL, language and route-specific data.
  const parsed = publicPageDocumentSchema.safeParse(value);
  return parsed.success && parsed.data.version === 2;
}

function usesLegacyDocument(pathname: string): boolean {
  const path = stripHebrewRoutePrefix(pathname);
  if (
    path === "/cinemas/lev-cinema-tel-aviv" &&
    process.env.KARTISERET_LEV_BOOTSTRAP === "v1"
  )
    return true;
  return (
    process.env.KARTISERET_V1_CINEMAS?.split(",").some((item) => {
      const slug = item.trim();
      return slug === "*" || path === "/cinemas/" + slug;
    }) ?? false
  );
}

// Only a complete canonical venue can replace the independent v1 document.
// The URL owns the public locale. Signed-in overrides stay in the display script.
export function compactCinemaDocument(
  page: PublicPageBootstrap,
): CompactCinemaBootstrap | null {
  const { cinema, catalogs, pathname, publicationRevision, renderedAt } = page;
  if (!cinema || page.resolvedRoute || usesLegacyDocument(pathname))
    return null;
  const now = catalogs.nowPlaying;
  if (
    !now ||
    now.mode !== "nowPlaying" ||
    now.publicationRevision !== publicationRevision ||
    (catalogs.comingSoon &&
      catalogs.comingSoon.publicationRevision !== publicationRevision)
  )
    return null;
  const ranks = new Map(now.movies.map((movie, i) => [movie.tmdbId, i]));
  const byId: CompactCinemaBootstrap["films"]["byId"] = Object.create(null);
  const screenings: CompactCinemaBootstrap["cinema"]["screenings"] = [];
  for (const { movie, screening } of cinema.screenings) {
    const id = movie.tmdbId;
    if (screening.tmdbId !== id) return null;
    const existing = byId[id];
    if (existing) {
      if (existing.movie !== movie && !isDeepStrictEqual(existing.movie, movie))
        return null;
    } else {
      byId[id] = { movie, rank: ranks.get(id) ?? null };
    }
    screenings.push(screening);
  }
  const document: CompactCinemaBootstrap = {
    version: 2,
    pathname,
    language: getRouteLanguage(pathname),
    publicationRevision,
    renderedAt,
    coverage: {
      films: "full",
      ranking: "nowPlaying",
      screenings: "cinema",
      screeningCount: screenings.length,
    },
    films: { publicationRevision, byId },
    cinema: { ...cinema, publicationRevision, screenings },
  };
  return isCompactDocument(document) ? document : null;
}
