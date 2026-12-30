import {
  findCinemaIdentityForScreening,
  getCinemaIdentityById,
  getCinemaPath,
} from "./cinema-identities.js";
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

// A venue projection must never enter a full catalog cache.
export const publicPageDocumentSchema = z.discriminatedUnion("version", [
  publicPageBootstrapSchema,
  compactCinemaBootstrapSchema,
]);
export type PublicPageDocument = z.infer<typeof publicPageDocumentSchema>;
