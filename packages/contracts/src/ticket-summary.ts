import * as z from "zod";
import {
  ticketAlertFiltersSchema,
  notificationModeSchema,
} from "./private-data.js";
import {
  publicShowtimeSchema,
  ticketAvailabilityQuerySchema,
  ticketAvailabilityShowtimeSchema,
  apiSuccessResponseSchema,
} from "./public-data.js";
import { isoDateStringSchema, showtimeStringSchema } from "./runtime.js";

// Mobile serializers may omit empty/default groups. Clients resolve their
// preferred-city fallback before sending. An explicit [] must remain empty.
const filters = ticketAlertFiltersSchema
  .partial()
  .strict()
  .transform((input) => ({
    showType: input.showType ?? [],
    screenFormat: input.screenFormat ?? [],
    screeningTech: input.screeningTech ?? [],
    dubLanguage: input.dubLanguage ?? [],
  }));
const city = z.string().trim().min(1).max(120);
const day = z.object({ city, date: isoDateStringSchema }).strict();
const alert = z
  .object({
    cities: z.array(city).max(100),
    notificationMode: notificationModeSchema,
    filters,
  })
  .strict();
const common = {
  tmdbId: ticketAvailabilityQuerySchema.shape.tmdbId.refine(
    (id) => Number(id) <= 2147483647,
  ),
  fromDate: isoDateStringSchema,
  alert,
};
export const ticketSummaryRequestSchema = z.discriminatedUnion("client", [
  z.object({ ...common, client: z.literal("ios") }).strict(),
  z
    .object({
      ...common,
      client: z.literal("android"),
      selection: day
        .extend({
          filters,
          excludedCinemaIds: z
            .array(z.string().min(1).max(64))
            .max(100)
            .default([]),
        })
        .strict(),
    })
    .strict(),
]);

// "covered" means the alert's city rule is satisfied. first navigates to
// the matching schedule. Only the selected day may include booking URLs.
export const ticketSummaryDataSchema = z
  .object({
    version: z.literal(2),
    covered: z.boolean(),
    first: day
      .extend({ showtime: showtimeStringSchema, cinema: z.string().min(1) })
      .nullable(),
    showtimes: z.array(ticketAvailabilityShowtimeSchema),
    alternatives: z.array(day),
  })
  .strict();
export const ticketSummaryResponseSchema = apiSuccessResponseSchema(
  ticketSummaryDataSchema,
);
export type TicketSummaryRequest = z.infer<typeof ticketSummaryRequestSchema>;
export type TicketSummaryData = z.infer<typeof ticketSummaryDataSchema>;

export const ticketMatchesRequestSchema = z
  .object({
    ...common,
    offset: z.number().int().nonnegative().safe(),
  })
  .strict();
export type TicketMatchesRequest = z.infer<typeof ticketMatchesRequestSchema>;
export const ticketMatchesDataSchema = z
  .object({
    version: z.literal(2),
    showtimes: z.array(ticketAvailabilityShowtimeSchema).max(50),
    nextOffset: z.number().int().positive().nullable(),
  })
  .strict();
export const ticketMatchesResponseSchema = apiSuccessResponseSchema(
  ticketMatchesDataSchema,
);

// Movie-detail controls have different lifetimes. No selected date on a
// status read, no account criteria on a raw schedule or date-discovery read.
const movie = { tmdbId: common.tmdbId, fromDate: common.fromDate };
const excludedCinemaIds = z.array(z.string().min(1).max(120)).max(500);
const dayPreferences = z
  .object({
    filters: filters.prefault({}),
    excludedCinemaIds: excludedCinemaIds.default([]),
  })
  .strict();
export const movieDiscoveryRequestSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("status"),
      client: z.enum(["android", "web"]),
      ...common,
    })
    .strict(),
  z
    .object({
      kind: z.literal("alternatives"),
      client: z.enum(["ios", "android"]),
      ...movie,
      ...day.shape,
      filters,
      excludedCinemaIds,
    })
    .strict(),
  z
    .object({
      kind: z.literal("schedule"),
      ...movie,
      ...day.shape,
      commercialOnly: z.boolean().default(false),
      ifEmpty: dayPreferences.optional(),
    })
    .strict(),
  z.object({ kind: z.literal("window"), ...movie, city }).strict(),
  ticketMatchesRequestSchema.extend({ kind: z.literal("matches") }),
  z
    .object({
      kind: z.literal("bookings"),
      ...movie,
      cities: alert.shape.cities,
      filters: filters.prefault({}),
      offset: ticketMatchesRequestSchema.shape.offset.default(0),
      // Only opt-in deep scrolls. Offset counts candidates, not visible rows.
      batch: z.union([z.literal(250), z.literal(500)]).optional(),
    })
    .strict(),
]);
export type MovieDiscoveryRequest = z.infer<typeof movieDiscoveryRequestSchema>;
export const movieTargetsSchema = z
  .object({
    version: z.literal(2),
    targets: z.array(day.extend({ showtime: showtimeStringSchema }).strict()),
  })
  .strict();
export const movieTargetsResponseSchema =
  apiSuccessResponseSchema(movieTargetsSchema);
export const movieChoicesSchema = z
  .object({ version: z.literal(2), alternatives: z.array(day) })
  .strict();
export const movieScheduleSchema = z
  .object({
    version: z.literal(2),
    showtimes: z.array(ticketAvailabilityShowtimeSchema),
    supplement: z.array(ticketAvailabilityShowtimeSchema),
    alternatives: movieChoicesSchema.shape.alternatives.optional(),
  })
  .strict();
export const movieWindowSchema = z
  .object({
    version: z.literal(2),
    through: isoDateStringSchema,
    showtimes: z.array(publicShowtimeSchema),
  })
  .strict();
export const movieWindowResponseSchema =
  apiSuccessResponseSchema(movieWindowSchema);

export const matchingPageSchema = z
  .object({
    version: z.literal(2),
    count: z.number().int().min(0).max(200),
    columns: z.array(z.array(z.string().nullable()).max(200)).length(9),
    nextOffset: z.number().int().positive().nullable(),
  })
  .strict();

export const bookingPageSchema = matchingPageSchema.extend({
  count: z.number().int().min(0).max(500),
  columns: z.array(z.array(z.string().nullable()).max(500)).length(9),
  prefixes: z.tuple([z.string().max(256), z.string().max(256)]).optional(),
});
