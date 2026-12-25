import {
  isoDateStringSchema,
  movieCodeSchema,
  nonEmptyTrimmedStringSchema,
  tmdbIdSchema,
} from "./runtime.js";
import { socialPreviewFingerprintSchema } from "./social-preview.js";
import * as z from "zod";

/**
 * Application-model contracts are the source of inferred internal types and
 * fixture assertions. Runtime ingress parsing belongs in externalSchemas.ts.
 */
export const citySchema = z.object({
  name: nonEmptyTrimmedStringSchema,
  hebrewName: nonEmptyTrimmedStringSchema.nullable().optional(),
  altSpellings: z.array(nonEmptyTrimmedStringSchema),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  zoomLayer: z.number().finite().min(0).max(24),
  neighboringCities: z.array(nonEmptyTrimmedStringSchema),
});

export const theaterSchema = z.object({
  city: citySchema,
  chain: z.string(),
  address: z.string(),
  hebrewAddress: z.string().nullable().optional(),
  theaterName: z.string(),
  hebrewName: z.string().nullable().optional(),
  location: z.string(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

export const movieAltOptionSchema = z.object({
  tmdbId: tmdbIdSchema,
  title: nonEmptyTrimmedStringSchema,
  hebrewTitle: nonEmptyTrimmedStringSchema.nullable().optional(),
  year: z.number().int().nonnegative().nullable(),
  posterUrl: z.string().nullable(),
});

export const movieSchema = z.object({
  tmdbId: tmdbIdSchema,
  movieCode: movieCodeSchema.optional(),
  noCurrentShowtimes: z.literal(true).optional(),
  originalRelease: isoDateStringSchema.optional(),
  imdbVotes: z.number().int().positive().optional(),
  /** Opaque, human-facing URL code. The permanent movieCode remains an internal ID. */
  publicRouteCode: z
    .string()
    .regex(/^[a-z0-9]{8}$/)
    .optional(),
  imdbId: z.string().min(1).optional(),
  rtId: z.string().min(1).optional(),
  title: nonEmptyTrimmedStringSchema,
  hebrewTitle: nonEmptyTrimmedStringSchema.nullable().optional(),
  year: z.number().int().nonnegative(),
  releaseDate: isoDateStringSchema.optional(),
  genres: z.array(nonEmptyTrimmedStringSchema),
  imageSrc: z.string(),
  hebrewPosterSrc: z.string().optional(),
  hebrewPosterSrcSet: z.string().optional(),
  imageSrcSet: z.string().optional(),
  backdropSrc: z.string().optional(),
  backdropSrcSet: z.string().optional(),
  socialPreviewFingerprint: socialPreviewFingerprintSchema.optional(),
  trailerKey: z.string().min(1).optional(),
  imdbRating: z.number().finite().nullable(),
  lbId: z.string().min(1).optional(),
  lbRating: z.number().finite().nullable(),
  lbVotes: z.number().finite().nullable(),
  tmdbRating: z.number().finite().nullable(),
  tmdbVotes: z.number().finite().nullable(),
  rtCriticRating: z.number().finite().nullable(),
  rtCriticVotes: z.number().finite().nullable(),
  rtAudienceRating: z.number().finite().nullable(),
  rtAudienceVotes: z.number().finite().nullable(),
  runtime: z.number().int().nonnegative(),
  popularity: z.number().finite(),
  altOptions: z.array(movieAltOptionSchema).max(10),
});

export type City = z.infer<typeof citySchema>;
export type Theater = z.infer<typeof theaterSchema>;
export type Movie = z.infer<typeof movieSchema>;
export type MovieAltOption = z.infer<typeof movieAltOptionSchema>;
