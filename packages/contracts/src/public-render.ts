import {
  findCinemaIdentityForScreening,
  getCinemaIdentityById,
  getCinemaPath,
} from "./cinema-identities.js";
import {
  getShowtimesCityPath,
  getShowtimesCityFromPath,
} from "./showtime-routes.js";
import { getCinemaDayDate } from "./showtime-day.js";
import { addCalendarDays } from "./showtime-links.js";
import {
  movieCatalogDataSchema,
  publicCinemaPageDataSchema,
  futureCinemaFilmSchema,
  publicCinemathequeDataSchema,
  publicShowtimeSchema,
  publicTheaterDataSchema,
} from "./public-data.js";
import { movieSchema, movieAltOptionSchema } from "./movies.js";
import { appLanguageSchema, appLocationSchema } from "./preferences.js";
import { isoDateStringSchema } from "./runtime.js";
import * as z from "zod";
import {
  movieDisplayPreferenceSchema,
  preferencesSchema,
} from "./private-data.js";
import { homepageFeaturedResponseSchema } from "./homepage-featured.js";
import { publicRouteSchema } from "./public-routes.js";

/** Kept separate from the cacheable public bootstrap. */
export const privatePageDisplaySchema = z.object({
  version: z.literal(1),
  accountKey: z.string().regex(/^[a-f0-9]{64}$/),
  preferences: preferencesSchema,
  movieTreatments: z.array(movieDisplayPreferenceSchema).nullable(),
});

export type PrivatePageDisplay = z.infer<typeof privatePageDisplaySchema>;

const publicationRevisionSchema = z.string().regex(/^(0|[1-9][0-9]{0,18})$/);

const movieCollectionBootstrapSchema = movieCatalogDataSchema.extend({
  publicationRevision: publicationRevisionSchema,
});

export const publicPageBootstrapSchema = z.object({
  version: z.literal(1),
  publicRoutePaths: z
    .record(z.string().min(1).max(2048), z.string().regex(/^\/[a-z0-9]{8}$/))
    .optional(),
  resolvedRoute: z
    .object({
      route: publicRouteSchema,
      renderPath: z.string().min(1).max(2048),
    })
    .optional(),
  pathname: z.string().min(1).max(2048),
  language: appLanguageSchema.optional(),
  renderedAt: z.string().datetime({ offset: true }),
  publicationRevision: publicationRevisionSchema,
  catalogs: z.object({
    nowPlaying: movieCollectionBootstrapSchema.optional(),
    comingSoon: movieCollectionBootstrapSchema.optional(),
  }),
  movieDetail: z
    .object({
      movie: movieSchema,
      selection: z
        .object({
          path: z.string(),
          description: z.string(),
          language: appLanguageSchema,
        })
        .optional(),
      mode: z.enum(["nowPlaying", "comingSoon"]),
    })
    .optional(),
  showtimeCity: z
    .object({
      city: appLocationSchema,
      startDate: isoDateStringSchema,
      endDate: isoDateStringSchema,
      showtimes: z.array(publicShowtimeSchema),
    })
    .optional(),
  targetedMovieShowtimes: z
    .object({
      city: appLocationSchema,
      date: isoDateStringSchema,
      tmdbId: z.string().regex(/^[0-9]{1,12}$/),
      showtimes: z.array(publicShowtimeSchema),
    })
    .optional(),
  cinematheques: z
    .object({
      city: appLocationSchema,
      publicationRevision: publicationRevisionSchema,
      data: publicCinemathequeDataSchema,
    })
    .optional(),
  theaters: publicTheaterDataSchema.optional(),
  homepageFeatured: homepageFeaturedResponseSchema.optional(),
  cinema: publicCinemaPageDataSchema.optional(),
});

export type PublicPageBootstrap = z.infer<typeof publicPageBootstrapSchema>;

// V2 covers one canonical cinema. A rank is the zero-based position in the
// publication's Now Playing catalog. Gaps are normal and null means unranked.
// Unlike REST inputs, dictionary keys and references must already be canonical.
const filmId = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .refine((id) => Number(id) <= 2_147_483_647);
const rankedFilm = z.strictObject({
  rank: z.number().int().nonnegative().nullable(),
  movie: movieSchema
    .extend({
      tmdbId: filmId,
      altOptions: z
        .array(movieAltOptionSchema.extend({ tmdbId: filmId }).strict())
        .max(10),
    })
    .strict(),
});
const compactCinemaBootstrapSchema = z
  .strictObject({
    version: z.literal(2),
    publicationRevision: publicationRevisionSchema,
    renderedAt: publicPageBootstrapSchema.shape.renderedAt,
    pathname: publicPageBootstrapSchema.shape.pathname,
    language: appLanguageSchema,
    coverage: z.strictObject({
      films: z.literal("full"),
      ranking: z.literal("nowPlaying"),
      screenings: z.literal("cinema"),
      screeningCount: z.number().int().nonnegative(),
    }),
    films: z.strictObject({
      publicationRevision: publicationRevisionSchema,
      // Zod records otherwise silently discard an own __proto__ key.
      byId: z
        .unknown()
        .refine((value) => !value || !Object.hasOwn(value, "__proto__"))
        .pipe(z.record(filmId, rankedFilm)),
    }),
    cinema: publicCinemaPageDataSchema
      .extend({
        publicationRevision: publicationRevisionSchema,
        screenings: z.array(
          publicShowtimeSchema.extend({ tmdbId: filmId }).strict(),
        ),
        futureFilms: z
          .array(futureCinemaFilmSchema.extend({ tmdbId: filmId }).strict())
          .optional(),
      })
      .strict(),
  })
  .refine(
    ({
      cinema,
      films,
      coverage,
      pathname,
      language,
      publicationRevision,
      renderedAt,
    }) => {
      const venue = getCinemaIdentityById(cinema.id);
      if (
        !venue ||
        venue.city !== cinema.city ||
        venue.displayName !== cinema.displayName ||
        pathname !== (language === "he" ? "/he" : "") + getCinemaPath(venue) ||
        cinema.publicationRevision !== publicationRevision ||
        films.publicationRevision !== publicationRevision ||
        coverage.screeningCount !== cinema.screenings.length
      )
        return false;

      const ranks = new Set<number>();
      const codes = new Set<string>();
      const routes = new Set<string>();
      for (const [id, { movie, rank }] of Object.entries(films.byId)) {
        if (movie.tmdbId !== id) return false;
        if (rank !== null) {
          if (ranks.has(rank)) return false;
          ranks.add(rank);
        }
        if (movie.movieCode) {
          if (codes.has(movie.movieCode)) return false;
          codes.add(movie.movieCode);
        }
        if (movie.publicRouteCode) {
          if (routes.has(movie.publicRouteCode)) return false;
          routes.add(movie.publicRouteCode);
        }
      }

      const instant = new Date(renderedAt);
      if (!Number.isFinite(instant.getTime())) return false;
      const start = getCinemaDayDate(instant);
      const end = addCalendarDays(start, 29);
      const seen = new Set<string>();
      // Each unchanged (city, cinema) pair resolves to the same venue.
      // Recheck either field on change, including aliases mid-schedule.
      let previous: (typeof cinema.screenings)[number] | undefined;
      for (const row of cinema.screenings) {
        if (
          !Object.hasOwn(films.byId, row.tmdbId) ||
          !end ||
          row.dateOfShowing < start ||
          row.dateOfShowing > end ||
          ((row.screeningCity !== previous?.screeningCity ||
            row.cinema !== previous.cinema) &&
            findCinemaIdentityForScreening(row.screeningCity, row.cinema)
              ?.id !== venue.id)
        )
          return false;
        previous = row;
        seen.add(row.tmdbId);
      }
      if (seen.size !== Object.keys(films.byId).length) return false;
      for (const movie of cinema.futureFilms ?? []) {
        if (
          seen.has(movie.tmdbId) ||
          (movie.movieCode && codes.has(movie.movieCode))
        )
          return false;
        seen.add(movie.tmdbId);
        if (movie.movieCode) codes.add(movie.movieCode);
      }
      return true;
    },
    "Inconsistent cinema bootstrap.",
  );

export type CompactCinemaBootstrap = z.infer<
  typeof compactCinemaBootstrapSchema
>;

// A city shows seven days at first paint. Keep the existing idle expansion
// in the same publication, without giving the browser a global collection.
export const CITY_INITIAL_DAYS = 7;
export const CITY_PREFETCH_DAYS = 15;
// Only replace an exact, reproducible responsive image list. A changed
// delivery policy, missing variant or custom source set travels verbatim.
export function cityArtworkSet(src: string | undefined): string | undefined {
  const match =
    /^((?:\/api\/images|https:\/\/img\.seret\.site\/artwork)\/v1\/(poster|backdrop)\/[a-f0-9]{64})\/\d+\.webp$/.exec(
      src ?? "",
    );
  if (!match) return undefined;
  const widths =
    match[2] === "poster" ? [185, 240, 300, 342, 780] : [780, 1280];
  return widths.map((w) => match[1] + "/" + w + ".webp " + w + "w").join(", ");
}
const sourceSet = z.union([z.string(), z.literal(true)]).optional();
const cityMovie = rankedFilm.shape.movie.extend({
  imageSrcSet: sourceSet,
  hebrewPosterSrcSet: sourceSet,
  backdropSrcSet: sourceSet,
});
function validArtwork(m: z.infer<typeof cityMovie>) {
  return !(
    (m.imageSrcSet === true && !cityArtworkSet(m.imageSrc)) ||
    (m.hebrewPosterSrcSet === true && !cityArtworkSet(m.hebrewPosterSrc)) ||
    (m.backdropSrcSet === true && !cityArtworkSet(m.backdropSrc))
  );
}
const row = publicShowtimeSchema.shape;
// The city is shared by the entire schedule. Retain row order and both
// booking destinations, even for program titles outside the catalogs.
const cityRow = z.tuple([
  filmId,
  row.dateOfShowing,
  row.cinema,
  row.showtime,
  row.englishHref,
  row.hebrewHref,
  row.screeningTech,
  row.screeningType,
  row.dubLanguage,
]);
const scheduleFields = {
  version: z.literal(2),
  pathname: publicPageBootstrapSchema.shape.pathname,
  language: appLanguageSchema,
  publicationRevision: publicationRevisionSchema,
  renderedAt: publicPageBootstrapSchema.shape.renderedAt,
  theaters: publicTheaterDataSchema,
};
export const compactCityBootstrapSchema = z
  .strictObject({
    ...scheduleFields,
    citySchedule: z.strictObject({
      // A national document can select a city without changing the URL.
      national: z.literal(true).optional(),
      city: z.string().min(1),
      publicationRevision: publicationRevisionSchema,
      startDate: isoDateStringSchema,
      endDate: isoDateStringSchema,
      screeningCount: z.number().int().nonnegative(),
      showtimes: z.array(cityRow),
      outsideNowPlaying: z.array(filmId),
      // Catalog order is significant. Program rows outside Now Playing stay
      // in the schedule but must not become commercial film cards.
      movies: z.array(cityMovie),
      otherReleases: z.array(
        z.strictObject({ tmdbId: filmId, year: movieSchema.shape.year }),
      ),
    }),
  })
  .refine(
    ({
      citySchedule: s,
      pathname,
      language,
      renderedAt,
      publicationRevision,
    }) => {
      const path = getShowtimesCityPath(s.city);
      const instant = new Date(renderedAt);
      if (
        !Number.isFinite(instant.getTime()) ||
        pathname !==
          (language === "he" ? "/he" : "") +
            (s.national ? "/showtimes" : path) ||
        getShowtimesCityFromPath(path) !== s.city ||
        s.publicationRevision !== publicationRevision ||
        s.startDate !== getCinemaDayDate(instant) ||
        s.endDate !== addCalendarDays(s.startDate, CITY_PREFETCH_DAYS - 1) ||
        s.screeningCount !== s.showtimes.length
      )
        return false;
      const scheduled = new Set<string>();
      for (const [id, date] of s.showtimes) {
        if (date < s.startDate || date > s.endDate) return false;
        scheduled.add(id);
      }
      const unclaimed = new Set(scheduled);
      for (const id of s.outsideNowPlaying)
        if (!unclaimed.delete(id)) return false;
      const ids = new Set<string>(),
        codes = new Set<string>(),
        routes = new Set<string>();
      for (const m of s.movies) {
        if (!unclaimed.delete(m.tmdbId)) return false;
        if (!validArtwork(m)) return false;
        ids.add(m.tmdbId);
        if (m.movieCode) {
          if (codes.has(m.movieCode)) return false;
          codes.add(m.movieCode);
        }
        if (m.publicRouteCode) {
          if (routes.has(m.publicRouteCode)) return false;
          routes.add(m.publicRouteCode);
        }
      }
      if (unclaimed.size) return false;
      for (const m of s.otherReleases) {
        if (scheduled.has(m.tmdbId) || ids.has(m.tmdbId)) return false;
        ids.add(m.tmdbId);
      }
      return true;
    },
    "Inconsistent city bootstrap.",
  );
export type CompactCityBootstrap = z.infer<typeof compactCityBootstrapSchema>;
// Programs are open-ended and independent of commercial release windows.
export const compactProgramBootstrapSchema = z
  .strictObject({
    ...scheduleFields,
    program: z.strictObject({
      city: appLocationSchema,
      publicationRevision: publicationRevisionSchema,
      movieCodesStatus: publicCinemathequeDataSchema.shape.movieCodesStatus,
      screeningCount: z.number().int().nonnegative(),
      movies: z.array(cityMovie),
      showtimes: z.array(cityRow),
      links: z.array(
        z.strictObject({
          mode: z.enum(["nowPlaying", "comingSoon"]),
          movie: cityMovie,
        }),
      ),
    }),
  })
  .refine(
    ({ program, pathname, language, publicationRevision, renderedAt }) => {
      const instant = new Date(renderedAt);
      if (
        !Number.isFinite(instant.getTime()) ||
        pathname !== (language === "he" ? "/he" : "") + "/cinematheques" ||
        program.publicationRevision !== publicationRevision ||
        program.screeningCount !== program.showtimes.length
      )
        return false;
      const start = getCinemaDayDate(instant);
      const ids = new Set<string>();
      for (const [id, date] of program.showtimes) {
        if (date < start) return false;
        ids.add(id);
      }
      const owners = new Map<string, string>();
      for (const movie of program.movies) {
        if (!ids.delete(movie.tmdbId) || !validArtwork(movie)) return false;
        if (movie.movieCode) {
          if (
            owners.has(movie.movieCode) ||
            program.movieCodesStatus !== "ready"
          )
            return false;
          owners.set(movie.movieCode, movie.tmdbId);
        }
      }
      return (
        !ids.size &&
        program.links.every(
          ({ movie }) =>
            !!movie.movieCode &&
            owners.get(movie.movieCode) === movie.tmdbId &&
            owners.delete(movie.movieCode) &&
            validArtwork(movie),
        )
      );
    },
    "Inconsistent cinematheque program.",
  );
export type CompactProgramBootstrap = z.infer<
  typeof compactProgramBootstrapSchema
>;
// Browsing keeps complete, ordered catalogs. Only exact responsive image
// lists are represented by a marker. Grids cover just their own mode.
const browseMovie = movieSchema
  .extend({
    imageSrcSet: sourceSet,
    hebrewPosterSrcSet: sourceSet,
    backdropSrcSet: sourceSet,
  })
  .strict();
const browseCollection = movieCollectionBootstrapSchema
  .extend({
    movies: z.array(browseMovie),
    count: z.number().int().nonnegative(),
  })
  .strict();
const browseFields = publicPageBootstrapSchema
  .pick({
    pathname: true,
    renderedAt: true,
    publicationRevision: true,
    publicRoutePaths: true,
    homepageFeatured: true,
  })
  .extend({
    version: z.literal(2),
    language: appLanguageSchema,
    browse: z.strictObject({
      nowPlaying: browseCollection.optional(),
      comingSoon: browseCollection.optional(),
    }),
  })
  .strict();
const compactBrowseBootstrapSchema = browseFields
  .refine(validBrowseCoverage)
  .refine(({ browse }) =>
    Object.values(browse).every(
      (catalog) => !catalog || catalog.movies.every(validArtwork),
    ),
  );

export type CompactBrowseBootstrap = z.infer<typeof browseFields>;

// Also run on the already validated v1 data before selecting this encoding.
// Do not clone the full catalogs again just to check their coverage.
export function validBrowseCoverage({
  pathname,
  language,
  publicationRevision,
  browse,
  homepageFeatured,
}: CompactBrowseBootstrap): boolean {
  const prefix = language === "he" ? "/he" : "";
  const home = pathname === (prefix || "/");
  const playing = pathname === prefix + "/movies";
  const soon = pathname === prefix + "/soons";
  if ((!home && !playing && !soon) || (!home && homepageFeatured)) return false;
  for (const mode of ["nowPlaying", "comingSoon"] as const) {
    const catalog = browse[mode];
    if (!!catalog !== (home || (mode === "nowPlaying" ? playing : soon)))
      return false;
    if (!catalog) continue;
    const { movies } = catalog;
    if (
      catalog.mode !== mode ||
      catalog.publicationRevision !== publicationRevision ||
      catalog.count !== movies.length ||
      new Set(movies.map((movie) => movie.tmdbId)).size !== movies.length
    )
      return false;
  }
  return true;
}

export const publicPageDocumentSchema = z.union([
  z.discriminatedUnion("version", [
    publicPageBootstrapSchema,
    compactCinemaBootstrapSchema,
  ]),
  compactCityBootstrapSchema,
  compactProgramBootstrapSchema,
  compactBrowseBootstrapSchema,
]);
export type PublicPageDocument = z.infer<typeof publicPageDocumentSchema>;
