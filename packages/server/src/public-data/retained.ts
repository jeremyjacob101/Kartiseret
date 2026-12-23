import { movieSchema } from "@kartiseret/contracts/movies";
import { isoDateStringSchema } from "@kartiseret/contracts/runtime";
import { toNowPlayingMovie } from "../catalog/movie-mapper.js";
import type { PublicDataRepository } from "./repository.js";

type Snapshot = NonNullable<
  Awaited<
    ReturnType<NonNullable<PublicDataRepository["findRetainedMovieById"]>>
  >
>;

// An incomplete legacy cache entry must never take the rest of a page down.
export function retainedMovie(row: Snapshot, tmdbId: string, code: string) {
  const data: Record<string, unknown> =
    row.details && typeof row.details === "object"
      ? (row.details as Record<string, unknown>)
      : {};
  function token(key: string, pattern: RegExp) {
    const value = data[key];
    return typeof value === "string" && pattern.test(value.trim())
      ? value.trim()
      : null;
  }
  function number(key: string, max = Number.MAX_SAFE_INTEGER) {
    const value = data[key];
    const n =
      typeof value === "number"
        ? value
        : typeof value === "string" && /^\d+(\.\d+)?$/.test(value)
          ? Number(value)
          : NaN;
    return n > 0 && n <= max ? n : null;
  }
  function image(key: string, width: string) {
    const path = token(key, /^\/[\w-]+\.(jpg|png|webp)$/i);
    return path && "https://image.tmdb.org/t/p/" + width + path;
  }
  const avg = number("average", 10);
  const votes = number("imdbVotes");
  const released = isoDateStringSchema.safeParse(data.originalRelease);
  const movie = toNowPlayingMovie(
    {
      tmdbId: Number(tmdbId),
      englishTitle: row.title,
      hebrewTitle: row.hebrewTitle,
      releaseYear: Math.max(0, row.releaseYear ?? 0),
      genres: Array.isArray(data.genres)
        ? data.genres.filter((g) => typeof g === "string")
        : [],
      enPoster:
        row.posterPath?.trim() ||
        image("poster_file", "w500") ||
        row.hePosterPath ||
        null,
      hePoster: row.hePosterPath,
      backdrop: row.backdropPath?.trim() || image("backdrop_file", "w1280"),
      enTrailer: token("en_trailer", /^[\w-]{11}$/),
      imdbId: token("imdb_id", /^tt\d+$/),
      rtId: token("rt_id", /^\/?m\/[\w-]+\/?$/),
      lbId: token("lb_id", /^\/?film\/[\w-]+\/?$/),
      runtime: number("runtime", 10000),
      popularity: null,
      soloUpdate: false,
      altOptions: [],
      imdbRating: number("imdbRating", 10),
      imdbVotes: null,
      lbRating: number("lbRating", 5),
      lbVotes: number("lbVotes"),
      tmdbRating: number("tmdbRating", 100) ?? (avg && Math.round(avg * 10)),
      tmdbVotes: number("tmdbVotes"),
      rtAudienceRating: number("rtAudienceRating", 100),
      rtAudienceVotes: number("rtAudienceVotes"),
      rtCriticRating: number("rtCriticRating", 100),
      rtCriticVotes: number("rtCriticVotes"),
    },
    code,
  );
  return movieSchema.parse({
    ...movie,
    noCurrentShowtimes: true,
    ...(votes && Number.isSafeInteger(votes) ? { imdbVotes: votes } : {}),
    ...(released.success ? { originalRelease: released.data } : {}),
  });
}
