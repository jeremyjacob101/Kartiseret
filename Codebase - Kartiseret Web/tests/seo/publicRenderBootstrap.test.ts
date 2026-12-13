import { movieCollectionQueryOptions, createEmptyShowtimeCityData, isMovieShowtimeDateCovered, mergeShowtimeCityData, movieCatalogQueryKeys } from "../../src/data/movieCatalog";
import type { PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { seedPublicPageQueries } from "../../src/publicRenderBootstrap";
import { addCalendarDays } from "@kartiseret/contracts/showtime-links";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { sampleMovie } from "../fixtures";

const renderedAt = "2026-11-03T10:00:00.000Z";
const today = "2026-11-03";

function movieBootstrap(date = today): PublicPageBootstrap {
  return {
    version: 1,
    pathname: "/Ab1",
    renderedAt,
    publicationRevision: "7",
    catalogs: {
      nowPlaying: {
        mode: "nowPlaying",
        movies: [],
        movieCodesStatus: "ready",
        publicationRevision: "7",
      },
      comingSoon: {
        mode: "comingSoon",
        movies: [sampleMovie],
        movieCodesStatus: "ready",
        publicationRevision: "7",
      },
    },
    targetedMovieShowtimes: {
      city: "Jerusalem",
      date,
      tmdbId: "101",
      showtimes: [],
    },
  };
}

describe("public route bootstrap showtime coverage", () => {
  it("reuses a still-valid rendered homepage without refreshing the catalog on mount", () => {
    const client = new QueryClient();
    const bootstrap = movieBootstrap();
    bootstrap.pathname = "/";
    const refreshAt = Date.parse(renderedAt) + 10800000;
    bootstrap.homepageFeatured = {
      data: {
        lineup: null,
        highlights: [],
        promotions: [],
        ranking: {
          asOf: today,
          localReleaseDates: {},
          ticketedUpcomingIds: [],
          refreshAt,
        },
      },
      error: null,
    };
    seedPublicPageQueries(client, bootstrap);
    const clock = vi.spyOn(Date, "now").mockReturnValue(refreshAt - 1000);
    try {
      const options = movieCollectionQueryOptions("nowPlaying", true);
      const query = client.getQueryCache().build(client, {
        queryKey: movieCatalogQueryKeys.collection("nowPlaying"),
        queryFn: options.queryFn,
      });
      const refetch = options.refetchOnMount;
      if (typeof refetch !== "function")
        throw new Error("Expected mount policy");
      expect(refetch(query)).toBe(false);
      clock.mockReturnValue(refreshAt);
      expect(refetch(query)).toBe(true);
    } finally {
      clock.mockRestore();
      client.clear();
    }
  });
  it("renders targeted screenings from a standalone movie with no catalog", () => {
    const queryClient = new QueryClient();
    const bootstrap = movieBootstrap();
    bootstrap.catalogs = {};
    bootstrap.movieDetail = { movie: sampleMovie, mode: "nowPlaying" };
    bootstrap.targetedMovieShowtimes!.showtimes = [
      {
        tmdbId: sampleMovie.tmdbId,
        screeningCity: "Jerusalem",
        dateOfShowing: today,
        cinema: "Cinema City Jerusalem",
        showtime: "18:00",
        englishHref: "https://tickets.example.test/booking",
        hebrewHref: null,
        screeningTech: "2D",
        screeningType: "Regular",
        dubLanguage: null,
      },
    ];

    seedPublicPageQueries(queryClient, bootstrap);

    const targeted = queryClient.getQueryData<
      ReturnType<typeof createEmptyShowtimeCityData>
    >(movieCatalogQueryKeys.showtimeCity("Jerusalem", "7"));
    expect(
      targeted?.movieShowtimesByTmdbId[sampleMovie.tmdbId]?.[0]?.theaters,
    ).toHaveLength(1);
    queryClient.clear();
  });

  it("keeps movie-targeted rows separate from broad city coverage", () => {
    const queryClient = new QueryClient();
    const bootstrap = movieBootstrap();

    seedPublicPageQueries(queryClient, bootstrap);

    const cityQueryKey = movieCatalogQueryKeys.showtimeCity(
      "Jerusalem",
      bootstrap.publicationRevision,
    );
    const targeted =
      queryClient.getQueryData<ReturnType<typeof createEmptyShowtimeCityData>>(
        cityQueryKey,
      );
    expect(targeted).toMatchObject({
      broadReady: false,
      broadFetchedDates: [],
      targetedFetchedDatesByTmdbId: { "101": [today] },
    });
    expect(isMovieShowtimeDateCovered(targeted, "202", today, today)).toBe(
      false,
    );

    const broad = mergeShowtimeCityData(targeted, {
      city: "Jerusalem",
      todayDate: today,
      dates: [today],
      movies: [],
      rows: [],
      scope: "broad",
      publicationRevision: bootstrap.publicationRevision,
      visibleDayCount: 1,
    });

    expect(broad.broadReady).toBe(true);
    expect(broad.broadFetchedDates).toEqual([today]);
    expect(isMovieShowtimeDateCovered(broad, "202", today, today)).toBe(true);
    queryClient.clear();
  });

  it("does not treat one far-ahead bootstrap day as a contiguous window", () => {
    const queryClient = new QueryClient();
    const farDate = addCalendarDays(today, 75)!;
    const bootstrap = movieBootstrap(farDate);

    seedPublicPageQueries(queryClient, bootstrap);

    const targeted = queryClient.getQueryData<
      ReturnType<typeof createEmptyShowtimeCityData>
    >(
      movieCatalogQueryKeys.showtimeCity(
        "Jerusalem",
        bootstrap.publicationRevision,
      ),
    );
    expect(isMovieShowtimeDateCovered(targeted, "101", farDate, today)).toBe(
      true,
    );
    expect(isMovieShowtimeDateCovered(targeted, "101", today, today)).toBe(
      false,
    );
    expect(targeted?.targetedLoadedDayCountByTmdbId["101"]).toBe(0);
    expect(
      targeted?.movieShowtimesByTmdbId["101"]?.map((day) => day.date),
    ).toContain(farDate);
    queryClient.clear();
  });
});
