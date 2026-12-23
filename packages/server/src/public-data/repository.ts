import type { CatalogRepository } from "../catalog/service.js";

export type PublicShowtimeRange = {
  cinemaNames?: readonly string[];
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
  nearbyRows?(
    id: number,
    start: string,
  ): Promise<
    Array<{
      city: string;
      date: string;
      cinema: string;
      time: string;
      tech: string | null;
      kind: string | null;
      dub: string | null;
    }>
  >;
  futureVenueFilms?(
    cities: readonly string[],
    names: readonly string[],
    after: string,
  ): Promise<
    readonly {
      city: string;
      cinema: string;
      id: string;
      code: string;
      title: string | null;
      hebrew: string | null;
      year: number | null;
    }[]
  >;
  findComingSoonRows(): Promise<readonly unknown[]>;
  findCinemathequeRows(
    range: PublicCinemathequeRange,
  ): Promise<readonly unknown[]>;
  /** Published program screenings only, using the same movie eligibility join. */
  findCinemathequeShowtimeRows?(
    range: PublicCinemathequeRange,
  ): Promise<readonly unknown[]>;
  findShowtimeRows(range: PublicShowtimeRange): Promise<readonly unknown[]>;
  findMovieShowtimeRows(
    tmdbId: string,
    fromDate: string,
  ): Promise<readonly unknown[]>;
  findTheaterCityRows(
    locationKeys?: readonly string[],
  ): Promise<readonly unknown[]>;
  listActiveCinemathequeMovieCodes?(instant: Date): Promise<readonly string[]>;
  listInactiveMovieCodes?(instant: Date): Promise<
    readonly {
      code: string;
      retained: boolean;
      hasCommercialScreening: boolean;
    }[]
  >;
  findRetainedMovieById?(tmdbId: string): Promise<{
    title: string | null;
    hebrewTitle: string | null;
    posterPath: string | null;
    hePosterPath?: string | null;
    backdropPath?: string | null;
    details?: unknown;
    releaseYear: number | null;
    inactiveSince: Date | null;
  } | null>;
  findMovieCodeByCode(movieCode: string): Promise<string | null>;
  findNowPlayingMovieById(tmdbId: string): Promise<unknown | null>;
  findComingSoonMovieById(tmdbId: string): Promise<unknown | null>;
  findNowPlayingMoviesByIds?(
    tmdbIds: readonly string[],
  ): Promise<readonly unknown[]>;
  findComingSoonMoviesByIds?(
    tmdbIds: readonly string[],
  ): Promise<readonly unknown[]>;
}
