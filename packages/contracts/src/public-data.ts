import { citySchema, movieSchema, theaterSchema } from "./movies.js";
import { appLocationSchema } from "./preferences.js";
import {
  httpUrlSchema,
  isoDateStringSchema,
  nonEmptyTrimmedStringSchema,
  showtimeStringSchema,
  tmdbIdSchema,
} from "./runtime.js";
import * as z from "zod";

export const apiErrorSchema = z.object({
  code: nonEmptyTrimmedStringSchema,
  message: nonEmptyTrimmedStringSchema,
});

export const apiErrorResponseSchema = z.object({
  data: z.null(),
  error: apiErrorSchema,
});

export function apiSuccessResponseSchema<Data extends z.ZodType>(data: Data) {
  return z.object({ data, error: z.null() });
}

export const movieCatalogModeSchema = z.enum(["nowPlaying", "comingSoon"]);
export const movieCodesStatusSchema = z.enum(["ready", "failed"]);

export const movieCatalogDataSchema = z.object({
  mode: movieCatalogModeSchema,
  movies: z.array(movieSchema),
  movieCodesStatus: movieCodesStatusSchema,
});
export const movieCatalogResponseSchema = apiSuccessResponseSchema(
  movieCatalogDataSchema,
);

export const tmdbTitleSearchQuerySchema = z
  .object({
    query: z.string().trim().min(2).max(100),
  })
  .strict();
export const tmdbTitleSearchResultSchema = z.object({
  tmdbId: tmdbIdSchema,
  title: nonEmptyTrimmedStringSchema,
  releaseYear: z.number().int().min(1870).max(2200).nullable(),
  posterPath: z
    .string()
    .regex(/^\/[A-Za-z0-9_./-]+$/)
    .nullable(),
  comingSoonDate: isoDateStringSchema.nullable(),
});
export const tmdbTitleSearchDataSchema = z.object({
  titles: z.array(tmdbTitleSearchResultSchema).max(20),
});
export const tmdbTitleSearchResponseSchema = apiSuccessResponseSchema(
  tmdbTitleSearchDataSchema,
);

export const publicShowtimeSchema = z.object({
  tmdbId: tmdbIdSchema,
  screeningCity: nonEmptyTrimmedStringSchema,
  dateOfShowing: isoDateStringSchema,
  cinema: nonEmptyTrimmedStringSchema,
  showtime: showtimeStringSchema,
  englishHref: httpUrlSchema.nullable(),
  hebrewHref: httpUrlSchema.nullable(),
  screeningTech: z.string(),
  screeningType: z.string(),
  dubLanguage: z.string().nullable(),
});

export const ticketLinkClickRequestSchema = z
  .object({
    tmdbId: tmdbIdSchema
      .refine(
        (value) =>
          value.length < 19 ||
          (value.length === 19 && value <= "9223372036854775807"),
        "Expected an ID within the database range.",
      )
      .nullable()
      .optional(),
    title: nonEmptyTrimmedStringSchema.max(200),
    city: nonEmptyTrimmedStringSchema.max(200),
    cinema: nonEmptyTrimmedStringSchema.max(200),
    screeningDate: isoDateStringSchema,
    screeningTime: showtimeStringSchema,
    screeningTech: z.string().trim().max(100).nullable().optional(),
    screeningType: z.string().trim().max(100).nullable().optional(),
    dubLanguage: z.string().trim().max(100).nullable().optional(),
  })
  .strict();
export type TicketLinkClickRequest = z.infer<
  typeof ticketLinkClickRequestSchema
>;

export const publicShowtimeRangeDataSchema = z.object({
  showtimes: z.array(publicShowtimeSchema),
});
export const publicShowtimeRangeResponseSchema = apiSuccessResponseSchema(
  publicShowtimeRangeDataSchema,
);

export const publicCinemathequeDataSchema = z.object({
  movies: z.array(movieSchema),
  movieCodesStatus: movieCodesStatusSchema,
  showtimes: z.array(publicShowtimeSchema),
});
export const PROGRAM_LINKS_HEADER = "X-Kartiseret-Program-Links";
export const publicCinemathequeResponseSchema = apiSuccessResponseSchema(
  publicCinemathequeDataSchema
    .extend({
      links: z
        .array(z.object({ mode: movieCatalogModeSchema, movie: movieSchema }))
        .optional(),
    })
    .refine(({ movies, links, movieCodesStatus }) => {
      if (!links?.length) return true;
      const owners = new Map(
        movies.filter((m) => m.movieCode).map((m) => [m.movieCode, m.tmdbId]),
      );
      return (
        movieCodesStatus === "ready" &&
        links.every(
          ({ movie }) =>
            !!movie.movieCode &&
            owners.get(movie.movieCode) === movie.tmdbId &&
            owners.delete(movie.movieCode),
        )
      );
    }, "Inconsistent program links."),
);

export const ticketAvailabilityShowtimeSchema = publicShowtimeSchema.pick({
  screeningCity: true,
  dateOfShowing: true,
  cinema: true,
  showtime: true,
  englishHref: true,
  hebrewHref: true,
  screeningTech: true,
  screeningType: true,
  dubLanguage: true,
});
export const ticketAvailabilityDataSchema = z.object({
  showtimes: z.array(ticketAvailabilityShowtimeSchema),
});
export const ticketAvailabilityResponseSchema = apiSuccessResponseSchema(
  ticketAvailabilityDataSchema,
);

export const publicTheaterDataSchema = z.object({
  cities: z.array(citySchema),
  theaters: z.array(theaterSchema),
});
export const publicTheaterResponseSchema = apiSuccessResponseSchema(
  publicTheaterDataSchema,
);

export const futureCinemaFilmSchema = movieSchema.pick({
  tmdbId: true,
  movieCode: true,
  title: true,
  hebrewTitle: true,
  year: true,
});

export const publicCinemaPageDataSchema = z.object({
  id: nonEmptyTrimmedStringSchema,
  displayName: nonEmptyTrimmedStringSchema,
  city: nonEmptyTrimmedStringSchema,
  address: z.string(),
  mapUrl: httpUrlSchema,
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  // Discovery only. This must never extend the bookable calendar.
  futureFilms: z.array(futureCinemaFilmSchema).optional(),
  screenings: z.array(
    z.object({ movie: movieSchema, screening: publicShowtimeSchema }),
  ),
});
export const publicCinemaPageResponseSchema = apiSuccessResponseSchema(
  publicCinemaPageDataSchema,
);
export type PublicCinemaPageData = z.infer<typeof publicCinemaPageDataSchema>;

const maximumShowtimeRangeDays = 180;
const postgresIntegerMaximum = 2_147_483_647;

function calendarDayNumber(value: string): number {
  const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

export const publicShowtimeRangeQuerySchema = z
  .object({
    city: appLocationSchema,
    startDate: isoDateStringSchema,
    endDate: isoDateStringSchema,
    tmdbId: tmdbIdSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const rangeLength =
      calendarDayNumber(value.endDate) - calendarDayNumber(value.startDate) + 1;

    if (rangeLength < 1 || rangeLength > maximumShowtimeRangeDays) {
      context.addIssue({
        code: "custom",
        path: ["endDate"],
        message: `The requested range must contain 1–${maximumShowtimeRangeDays} days.`,
      });
    }

    if (
      value.tmdbId !== undefined &&
      Number(value.tmdbId) > postgresIntegerMaximum
    ) {
      context.addIssue({
        code: "custom",
        path: ["tmdbId"],
        message: "The movie ID is outside the supported database range.",
      });
    }
  });

export const publicCinemathequeQuerySchema = z
  .object({
    city: appLocationSchema.optional(),
    startDate: isoDateStringSchema,
    endDate: isoDateStringSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.endDate) {
      const rangeLength =
        calendarDayNumber(value.endDate) -
        calendarDayNumber(value.startDate) +
        1;
      if (rangeLength < 1 || rangeLength > maximumShowtimeRangeDays) {
        context.addIssue({
          code: "custom",
          path: ["endDate"],
          message: `The requested range must contain 1–${maximumShowtimeRangeDays} days.`,
        });
      }
    }
  });

export type PublicCinemathequeQuery = z.output<
  typeof publicCinemathequeQuerySchema
>;

export const ticketAvailabilityQuerySchema = z
  .object({
    tmdbId: tmdbIdSchema,
    fromDate: isoDateStringSchema,
  })
  .strict()
  .superRefine((value, context) => {
    if (Number(value.tmdbId) > postgresIntegerMaximum) {
      context.addIssue({
        code: "custom",
        path: ["tmdbId"],
        message: "The movie ID is outside the supported database range.",
      });
    }
  });

export const publicMovieCodeSchema = tmdbIdSchema;

export type MovieCatalogData = z.infer<typeof movieCatalogDataSchema>;
export type MovieCatalogMode = z.infer<typeof movieCatalogModeSchema>;
export type MovieCodesStatus = z.infer<typeof movieCodesStatusSchema>;
export type TmdbTitleSearchResult = z.infer<typeof tmdbTitleSearchResultSchema>;
export type PublicShowtime = z.infer<typeof publicShowtimeSchema>;
export type PublicCinemathequeData = z.infer<
  typeof publicCinemathequeDataSchema
>;
export type PublicShowtimeRangeQuery = z.output<
  typeof publicShowtimeRangeQuerySchema
>;
export type TicketAvailabilityShowtime = z.infer<
  typeof ticketAvailabilityShowtimeSchema
>;
export type PublicTheaterData = z.infer<typeof publicTheaterDataSchema>;

export const PUBLICATION_REVISION_HEADER = "X-Kartiseret-Publication";
