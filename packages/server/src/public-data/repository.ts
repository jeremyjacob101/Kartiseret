import type { CatalogRepository } from "../catalog/service.js";

export type PublicShowtimeRange = {
  city: string;
  startDate: string;
  endDate: string;
  tmdbId?: string;
};

export type PublicCinemathequeRange = Omit<
  PublicShowtimeRange,
  "city" | "endDate"
> & {
  city?: string;
  endDate?: string;
};

export interface PublicDataRepository extends CatalogRepository {
  findComingSoonRows(): Promise<readonly unknown[]>;
  findCinemathequeRows(
    range: PublicCinemathequeRange,
  ): Promise<readonly unknown[]>;
  findShowtimeRows(range: PublicShowtimeRange): Promise<readonly unknown[]>;
  findMovieShowtimeRows(
    tmdbId: string,
    fromDate: string,
  ): Promise<readonly unknown[]>;
  findTheaterCityRows(): Promise<readonly unknown[]>;
  listActiveCinemathequeMovieCodes?(instant: Date): Promise<readonly string[]>;
  listRetainedMovieCodes?(): Promise<readonly string[]>;
  findRetainedMovieById?(tmdbId: string): Promise<{
    title: string | null;
    hebrewTitle: string | null;
    posterPath: string | null;
    releaseYear: number | null;
    inactiveSince: Date | null;
  } | null>;
  findMovieCodeByCode(movieCode: string): Promise<string | null>;
  findNowPlayingMovieById(tmdbId: string): Promise<unknown | null>;
  findComingSoonMovieById(tmdbId: string): Promise<unknown | null>;
  findComingSoonMoviesByIds?(
    tmdbIds: readonly string[],
  ): Promise<readonly unknown[]>;
}
