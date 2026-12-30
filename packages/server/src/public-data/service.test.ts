import { describe, expect, it, vi } from "vitest";
import { getCinemaIdentityById } from "@kartiseret/contracts/cinema-identities";
import { CatalogDataIntegrityError } from "../catalog/errors.js";
import type { PublicDataRepository } from "./repository.js";
import {
  getCinemaPageData,
  getMovieByPermanentCode,
  getMovieCatalog,
  getCinemathequeData,
  getCinemathequeLinks,
  getMovieShowtimes,
  getPublicTheaterData,
  getShowtimeRange,
  getTicketAvailabilityShowtimes,
} from "./service.js";
import { PublicDataIntegrityError } from "./errors.js";

const nowPlaying = {
  tmdbId: 9100001,
  englishTitle: "Now Playing",
  releaseYear: 2026,
  genres: ["Drama"],
  enPoster: null,
  backdrop: "/now.jpg",
  enTrailer: null,
  imdbId: null,
  rtId: null,
  imdbRating: null,
  imdbVotes: null,
  rtAudienceRating: null,
  rtAudienceVotes: null,
  rtCriticRating: null,
  rtCriticVotes: null,
  lbId: null,
  lbRating: null,
  lbVotes: null,
  tmdbRating: null,
  tmdbVotes: null,
  runtime: null,
  popularity: 10,
  altOptions: [],
  soloUpdate: false,
};

const comingSoon = {
  tmdbId: 9100002,
  englishTitle: "Coming Soon",
  releaseYear: 2027,
  releaseDate: "2027-04-12",
  genres: null,
  enPoster: "/soon.jpg",
  backdrop: null,
  enTrailer: null,
  runtime: 100,
  popularity: 2,
  altOptions: [],
  soloUpdate: false,
};

const databaseShowtime = {
  tmdbId: 9100001,
  screeningCity: " Jerusalem ",
  dateOfShowing: "2026-10-20",
  cinema: " Cinema City ",
  showtime: "9:05:00",
  englishHref: "https://tickets.example/en",
  hebrewHref: "https://tickets.example/he",
  screeningTech: null,
  screeningType: null,
  dubLanguage: null,
};

function createRepository(
  overrides: Partial<PublicDataRepository> = {},
): PublicDataRepository {
  return {
    findNowPlayingRows: vi.fn(async () => [nowPlaying]),
    findMovieCodes: vi.fn(async () => new Map([["9100001", "Ab1"]])),
    findComingSoonRows: vi.fn(async () => [comingSoon]),
    findCinemathequeRows: vi.fn(async () => []),
    findShowtimeRows: vi.fn(async () => [databaseShowtime]),
    findMovieShowtimeRows: vi.fn(async () => [databaseShowtime]),
    findTheaterCityRows: vi.fn(async () => []),
    findMovieCodeByCode: vi.fn(async () => "9100001"),
    findNowPlayingMovieById: vi.fn(async () => nowPlaying),
    findComingSoonMovieById: vi.fn(async () => comingSoon),
    ...overrides,
  };
}

describe("public movie catalog service", () => {
  it("returns normalized, ordered movie data with one batched code lookup", async () => {
    const repository = createRepository({
      findNowPlayingRows: vi.fn(async () => [
        { ...nowPlaying, tmdbId: 9100002, popularity: null },
        { ...nowPlaying, tmdbId: 9100003, popularity: 0 },
        { ...nowPlaying, tmdbId: 9100001, soloUpdate: true },
      ]),
      findMovieCodes: vi.fn(async (ids) => {
        expect(ids).toEqual(["9100003", "9100002"]);
        return new Map([
          ["9100003", "Ab3"],
          ["9100002", "Ab2"],
        ]);
      }),
    });

    const result = await getMovieCatalog(repository, "nowPlaying");

    expect(result).toMatchObject({
      mode: "nowPlaying",
      movieCodesStatus: "ready",
      movies: [
        { tmdbId: "9100003", movieCode: "Ab3", popularity: 0 },
        { tmdbId: "9100002", movieCode: "Ab2", popularity: 0 },
      ],
    });
    expect(repository.findMovieCodes).toHaveBeenCalledTimes(1);
  });

  it("uses the balanced ranking for the public now-playing catalog", async () => {
    const repository = createRepository({
      findNowPlayingRows: vi.fn(async () => [
        {
          ...nowPlaying,
          tmdbId: 9100003,
          popularity: 30,
          upcomingShowtimeCount: 0,
          localReleaseDate: "2024-01-01",
        },
        {
          ...nowPlaying,
          tmdbId: 9100002,
          popularity: 10,
          upcomingShowtimeCount: 30,
          localReleaseDate: "2024-01-01",
        },
        {
          ...nowPlaying,
          tmdbId: 9100001,
          popularity: 20,
          upcomingShowtimeCount: 15,
          localReleaseDate: "2024-01-01",
        },
      ]),
      findMovieCodes: vi.fn(async () => new Map()),
    });

    const result = await getMovieCatalog(repository, "nowPlaying");

    expect(result.movies.map((movie) => movie.tmdbId)).toEqual([
      "9100001",
      "9100002",
      "9100003",
    ]);
  });

  it("applies the poor-ratings reduction in the public now-playing catalog", async () => {
    const repository = createRepository({
      findNowPlayingRows: vi.fn(async () =>
        Array.from({ length: 10 }, (_, index) => {
          const tmdbId = 9_100_001 + index;
          const topMovie = index === 9;
          return {
            ...nowPlaying,
            tmdbId,
            popularity: index + 1,
            upcomingShowtimeCount: index + 1,
            localReleaseDate: "2024-01-01",
            imdbRating: topMovie ? 5.9 : 7,
            rtCriticRating: topMovie ? 59 : 80,
          };
        }),
      ),
      findMovieCodes: vi.fn(async () => new Map()),
    });

    const result = await getMovieCatalog(repository, "nowPlaying");

    expect(result.movies.map((movie) => movie.tmdbId)).toEqual([
      "9100009",
      "9100010",
      "9100008",
      "9100007",
      "9100006",
      "9100005",
      "9100004",
      "9100003",
      "9100002",
      "9100001",
    ]);
  });

  it("keeps a usable catalog and reports code lookup failure as a settled status", async () => {
    const lookupError = new Error("private database details");
    const onFailure = vi.fn();
    const repository = createRepository({
      findMovieCodes: vi.fn(async () => {
        throw lookupError;
      }),
    });

    const result = await getMovieCatalog(repository, "nowPlaying", onFailure);

    expect(result.movieCodesStatus).toBe("failed");
    expect(result.movies).toHaveLength(1);
    expect(result.movies[0]?.movieCode).toBeUndefined();
    expect(onFailure).toHaveBeenCalledWith(lookupError);
  });

  it("orders coming-soon movies by date and popularity and excludes pending work", async () => {
    const repository = createRepository({
      findComingSoonRows: vi.fn(async () => [
        { ...comingSoon, tmdbId: 9100003, releaseDate: "2027-05-01" },
        {
          ...comingSoon,
          tmdbId: 9100002,
          releaseDate: "2027-04-12",
          popularity: 1,
        },
        {
          ...comingSoon,
          tmdbId: 9100001,
          releaseDate: "2027-04-12",
          popularity: 5,
        },
        { ...comingSoon, tmdbId: 9100004, soloUpdate: true },
      ]),
      findMovieCodes: vi.fn(async () => new Map()),
    });

    const result = await getMovieCatalog(repository, "comingSoon");

    expect(result.movies.map((movie) => movie.tmdbId)).toEqual([
      "9100001",
      "9100002",
      "9100003",
    ]);
    expect(result.movies[0]?.genres).toEqual([]);
    expect(result.movies[0]?.releaseDate).toBe("2027-04-12");
  });

  it("uses a single code lookup while preserving the original movie choice", async () => {
    const findMovieSourcesByCode = vi.fn(async () => ({
      tmdbId: "9100001",
      nowPlaying,
      comingSoon,
      retained: null,
    }));
    const repo = createRepository({ findMovieSourcesByCode });
    await expect(getMovieByPermanentCode(repo, "Ab1")).resolves.toEqual(
      await getMovieByPermanentCode(createRepository(), "Ab1"),
    );
    expect(findMovieSourcesByCode).toHaveBeenCalledExactlyOnceWith("Ab1");
    expect(repo.findMovieCodeByCode).not.toHaveBeenCalled();
    expect(repo.findNowPlayingMovieById).not.toHaveBeenCalled();
    expect(repo.findComingSoonMovieById).not.toHaveBeenCalled();
    expect(repo.findCinemathequeRows).not.toHaveBeenCalled();
  });

  it("does not fall back to another owner on a miss, an out-of-range ID or an error", async () => {
    const read = vi
      .fn<NonNullable<PublicDataRepository["findMovieSourcesByCode"]>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        tmdbId: "9007199254740993",
        nowPlaying,
        comingSoon,
        retained: null,
      })
      .mockRejectedValueOnce(new Error("offline"));
    const repo = createRepository({ findMovieSourcesByCode: read });
    await expect(getMovieByPermanentCode(repo, "Ab1")).resolves.toBeNull();
    await expect(getMovieByPermanentCode(repo, "Ab1")).resolves.toBeNull();
    await expect(getMovieByPermanentCode(repo, "Ab1")).rejects.toThrow(
      "offline",
    );
    expect(repo.findMovieCodeByCode).not.toHaveBeenCalled();
    expect(repo.findCinemathequeRows).not.toHaveBeenCalled();
  });

  it("prefers a now-playing row when a permanent code exists in both catalogs", async () => {
    const repository = createRepository();
    await expect(
      getMovieByPermanentCode(repository, "Ab1"),
    ).resolves.toMatchObject({
      isComingSoon: false,
      movie: { tmdbId: "9100001", movieCode: "Ab1", title: "Now Playing" },
    });
    expect(repository.findNowPlayingMovieById).toHaveBeenCalledWith("9100001");
    expect(repository.findComingSoonMovieById).toHaveBeenCalledWith("9100001");
  });

  it("renders retained metadata after a film leaves the active catalogs", async () => {
    const repository = createRepository({
      findNowPlayingMovieById: vi.fn(async () => null),
      findComingSoonMovieById: vi.fn(async () => null),
      findRetainedMovieById: vi.fn(async () => ({
        title: "Retained",
        details: {
          runtime: 122,
          genres: ["Drama", 23],
          average: 7.85,
          en_trailer: "abcdefghijk",
          imdb_id: "tt1234567",
          rt_id: "https://wrong.test",
          originalRelease: "2026-02-30",
          lbRating: 99,
        },
        hebrewTitle: null,
        posterPath: "https://example.test/poster.jpg",
        releaseYear: 2026,
        inactiveSince: new Date(),
      })),
    });
    await expect(
      getMovieByPermanentCode(repository, "Ab1"),
    ).resolves.toMatchObject({
      isComingSoon: false,
      movie: {
        movieCode: "Ab1",
        title: "Retained",
        noCurrentShowtimes: true,
        runtime: 122,
        genres: ["Drama"],
        tmdbRating: 79,
        trailerKey: "abcdefghijk",
        imdbId: "tt1234567",
        lbRating: null,
      },
    });
  });

  it("shows a returning commercial movie before its retention flag is cleared", async () => {
    const repository = createRepository({
      findComingSoonMovieById: vi.fn(async () => null),
      findRetainedMovieById: vi.fn(async () => ({
        title: "Formerly retained",
        hebrewTitle: null,
        posterPath: null,
        releaseYear: 2026,
        inactiveSince: new Date("2026-10-01"),
      })),
      findMovieShowtimeRows: vi.fn(async () => [
        { ...databaseShowtime, showtime: "19:30:00" },
      ]),
    });
    const result = await getMovieByPermanentCode(
      repository,
      "Ab1",
      new Date("2026-10-20T10:00:00Z"),
    );
    expect(result?.movie.title).toBe("Now Playing");
    expect(result?.movie.noCurrentShowtimes).toBeUndefined();
  });

  it("resolves a cinematheque-only movie and returns its screenings", async () => {
    const repository = createRepository({
      findNowPlayingMovieById: vi.fn(async () => null),
      findComingSoonMovieById: vi.fn(async () => null),
      findMovieShowtimeRows: vi.fn(async () => []),
      findCinemathequeRows: vi.fn(async () => [
        {
          movie: { ...nowPlaying, englishTitle: "Cinematheque-only film" },
          showtime: {
            ...databaseShowtime,
            cinema: "Jerusalem Cinematheque",
            showtime: "19:30:00",
          },
        },
      ]),
    });
    const result = await getMovieByPermanentCode(
      repository,
      "Ab1",
      new Date("2026-10-20T10:00:00Z"),
    );
    expect(result?.movie).toMatchObject({
      title: "Cinematheque-only film",
      movieCode: "Ab1",
    });
    await expect(
      getMovieShowtimes(repository, "9100001", "2026-10-20"),
    ).resolves.toMatchObject([
      { cinema: "Jerusalem Cinematheque", showtime: "19:30" },
    ]);
  });

  it("does not round a bigint code target beyond the movie-table integer range", async () => {
    const repository = createRepository({
      findMovieCodeByCode: vi.fn(async () => "9007199254740993"),
    });

    await expect(
      getMovieByPermanentCode(repository, "Ab1"),
    ).resolves.toBeNull();
    expect(repository.findNowPlayingMovieById).not.toHaveBeenCalled();
    expect(repository.findComingSoonMovieById).not.toHaveBeenCalled();
  });
});

describe("public showtime service", () => {
  it("returns unique cinematheque movies with their joined screenings", async () => {
    const morePopularMovie = {
      ...nowPlaying,
      tmdbId: 9100002,
      englishTitle: "More Popular Cinematheque Film",
      popularity: 20,
    };
    const range = {
      city: "Jerusalem",
      startDate: "2026-10-20",
      endDate: "2026-10-21",
    };
    const repository = createRepository({
      findCinemathequeRows: vi.fn(async () => [
        {
          movie: nowPlaying,
          showtime: {
            ...databaseShowtime,
            cinema: "Jerusalem Cinematheque",
          },
        },
        {
          movie: nowPlaying,
          showtime: {
            ...databaseShowtime,
            cinema: "Jaffa Cinema",
            dateOfShowing: "2026-10-21",
            showtime: "20:00:00",
          },
        },
        {
          movie: morePopularMovie,
          showtime: {
            ...databaseShowtime,
            tmdbId: 9100002,
            cinema: "Tel Aviv Cinematheque",
          },
        },
        {
          movie: { ...nowPlaying, tmdbId: 9100003, soloUpdate: true },
          showtime: { ...databaseShowtime, tmdbId: 9100003 },
        },
      ]),
      findMovieCodes: vi.fn(async (ids) => {
        expect(ids).toEqual(["9100002", "9100001"]);
        return new Map([
          ["9100001", "Ab1"],
          ["9100002", "Ab2"],
        ]);
      }),
    });

    const result = await getCinemathequeData(
      repository,
      range,
      undefined,
      new Date("2026-10-19T10:00Z"),
    );

    expect(result.movieCodesStatus).toBe("ready");
    expect(result.movies.map((movie) => movie.tmdbId)).toEqual([
      "9100002",
      "9100001",
    ]);
    expect(result.movies.map((movie) => movie.movieCode)).toEqual([
      "Ab2",
      "Ab1",
    ]);
    expect(result.showtimes).toMatchObject([
      {
        tmdbId: "9100001",
        cinema: "Jerusalem Cinematheque",
        showtime: "09:05",
      },
      {
        tmdbId: "9100001",
        cinema: "Jaffa Cinema",
        dateOfShowing: "2026-10-21",
        showtime: "20:00",
      },
      {
        tmdbId: "9100002",
        cinema: "Tel Aviv Cinematheque",
      },
    ]);
    expect(repository.findCinemathequeRows).toHaveBeenCalledWith(range);
  });

  it("keeps cinematheque screenings available when movie-code hydration fails", async () => {
    const failure = new Error("private database error");
    const onFailure = vi.fn();
    const repository = createRepository({
      findCinemathequeRows: vi.fn(async () => [
        {
          movie: nowPlaying,
          showtime: {
            ...databaseShowtime,
            cinema: "Jerusalem Cinematheque",
          },
        },
      ]),
      findMovieCodes: vi.fn(async () => {
        throw failure;
      }),
    });

    const result = await getCinemathequeData(
      repository,
      {
        city: "Jerusalem",
        startDate: "2026-10-20",
        endDate: "2026-10-20",
      },
      onFailure,
    );

    expect(result.movieCodesStatus).toBe("failed");
    expect(result.movies[0]?.movieCode).toBeUndefined();
    expect(result.showtimes).toHaveLength(1);
    expect(onFailure).toHaveBeenCalledWith(failure);
  });

  it("preserves local wall time and filters invalid availability rows without limiting cities", async () => {
    const repository = createRepository({
      findMovieShowtimeRows: vi.fn(async () => [
        databaseShowtime,
        { ...databaseShowtime, screeningCity: "Haifa" },
        { ...databaseShowtime, screeningCity: null },
        { ...databaseShowtime, englishHref: "not a URL", hebrewHref: null },
        { ...databaseShowtime, englishHref: "not a URL" },
      ]),
    });

    const result = await getTicketAvailabilityShowtimes(
      repository,
      "9100001",
      "2026-10-20",
    );

    expect(result).toEqual([
      {
        screeningCity: "Jerusalem",
        dateOfShowing: "2026-10-20",
        cinema: "Cinema City",
        showtime: "09:05",
        screeningType: "",
        screeningTech: "",
        dubLanguage: null,
        englishHref: "https://tickets.example/en",
        hebrewHref: "https://tickets.example/he",
      },
      {
        screeningCity: "Haifa",
        dateOfShowing: "2026-10-20",
        cinema: "Cinema City",
        showtime: "09:05",
        screeningType: "",
        screeningTech: "",
        dubLanguage: null,
        englishHref: "https://tickets.example/en",
        hebrewHref: "https://tickets.example/he",
      },
      {
        screeningCity: "Jerusalem",
        dateOfShowing: "2026-10-20",
        cinema: "Cinema City",
        showtime: "09:05",
        screeningType: "",
        screeningTech: "",
        dubLanguage: null,
        englishHref: null,
        hebrewHref: "https://tickets.example/he",
      },
    ]);
  });

  it("keeps published movie screenings when neither booking link is available", async () => {
    const repository = createRepository({
      findMovieShowtimeRows: vi.fn(async () => [
        {
          ...databaseShowtime,
          englishHref: null,
          hebrewHref: null,
        },
        { ...databaseShowtime, tmdbId: 9100002, screeningCity: "Haifa" },
        { ...databaseShowtime, cinema: "  " },
      ]),
    });

    const result = await getMovieShowtimes(repository, "9100001", "2026-10-20");

    expect(repository.findMovieShowtimeRows).toHaveBeenCalledWith(
      "9100001",
      "2026-10-20",
    );
    expect(result).toEqual([
      {
        tmdbId: "9100001",
        screeningCity: "Jerusalem",
        dateOfShowing: "2026-10-20",
        cinema: "Cinema City",
        showtime: "09:05",
        englishHref: null,
        hebrewHref: null,
        screeningTech: "",
        screeningType: "",
        dubLanguage: null,
      },
    ]);
  });

  it("fails the showtime range for malformed stored local data", async () => {
    const repository = createRepository({
      findShowtimeRows: vi.fn(async () => [
        { ...databaseShowtime, showtime: "25:90" },
      ]),
    });
    await expect(
      getShowtimeRange(repository, {
        city: "Jerusalem",
        startDate: "2026-10-20",
        endDate: "2026-10-20",
      }),
    ).rejects.toBeInstanceOf(CatalogDataIntegrityError);
  });

  it("combines regular and cinematheque showtimes and removes exact duplicates", async () => {
    const cinemathequeShowtime = {
      ...databaseShowtime,
      cinema: "Jerusalem Cinematheque",
      showtime: "20:15:00",
      screeningTech: "35mm",
      screeningType: "Film",
    };
    const repository = createRepository({
      findShowtimeRows: vi.fn(async () => [
        databaseShowtime,
        cinemathequeShowtime,
      ]),
      findCinemathequeRows: vi.fn(async () => [
        { movie: nowPlaying, showtime: cinemathequeShowtime },
      ]),
    });

    const result = await getShowtimeRange(repository, {
      city: "Jerusalem",
      startDate: "2026-10-20",
      endDate: "2026-10-20",
      tmdbId: "9100001",
    });

    expect(result.map((showtime) => showtime.cinema)).toEqual([
      "Cinema City",
      "Jerusalem Cinematheque",
    ]);
    expect(result[1]).toMatchObject({
      screeningCity: "Jerusalem",
      dateOfShowing: "2026-10-20",
      showtime: "20:15",
      screeningTech: "35mm",
      screeningType: "Film",
    });
    expect(repository.findCinemathequeRows).toHaveBeenCalledWith({
      city: "Jerusalem",
      startDate: "2026-10-20",
      endDate: "2026-10-20",
      tmdbId: "9100001",
    });
  });

  it("normalizes legacy Planet Cinema labels at the public API boundary", async () => {
    const repository = createRepository({
      findShowtimeRows: vi.fn(async () => [
        { ...databaseShowtime, cinema: "Yes Planet" },
      ]),
      findTheaterCityRows: vi.fn(async () => [
        {
          chain: "Yes Planet",
          address: "1 Road",
          location: "https://tickets.example/planet-cinema",
          theaterName: "Yes Planet Jerusalem",
          theaterLatitude: 31.77,
          theaterLongitude: 35.21,
          cityName: "Jerusalem",
          altSpellings: [],
          cityLatitude: 31.7683,
          cityLongitude: 35.2137,
          zoomLayer: 10,
          neighboringCities: [],
        },
      ]),
    });

    const showtimes = await getShowtimeRange(repository, {
      city: "Jerusalem",
      startDate: "2026-10-20",
      endDate: "2026-10-20",
    });
    const theaters = await getPublicTheaterData(repository);

    expect(showtimes[0]?.cinema).toBe("Planet Cinema");
    expect(theaters.theaters[0]).toMatchObject({
      chain: "Planet Cinema",
      theaterName: "Planet Cinema Jerusalem",
    });
  });
});

describe("public theater service", () => {
  it("preserves cities without theaters and distinguishes orphaned joins", async () => {
    const repository = createRepository({
      findTheaterCityRows: vi.fn(async () => [
        {
          chain: null,
          address: null,
          location: null,
          theaterName: null,
          theaterLatitude: null,
          theaterLongitude: null,
          cityName: "Haifa",
          altSpellings: [],
          cityLatitude: 32.794,
          cityLongitude: 34.9896,
          zoomLayer: 11,
          neighboringCities: [],
        },
        {
          chain: "Cinema City",
          address: "1 Road",
          location: "https://tickets.example/theater",
          theaterName: "Cinema City Jerusalem",
          theaterLatitude: 31.77,
          theaterLongitude: 35.21,
          cityName: "Jerusalem",
          altSpellings: ["Yerushalayim"],
          cityLatitude: 31.7683,
          cityLongitude: 35.2137,
          zoomLayer: 10,
          neighboringCities: ["Mevaseret Zion"],
        },
      ]),
    });

    const result = await getPublicTheaterData(repository);
    expect(result.cities.map((item) => item.name)).toEqual([
      "Haifa",
      "Jerusalem",
    ]);
    expect(result.theaters).toHaveLength(1);

    const orphanedRepository = createRepository({
      findTheaterCityRows: vi.fn(async () => [
        {
          chain: "Cinema City",
          address: "1 Road",
          location: "https://tickets.example/theater",
          theaterName: "Cinema City",
          theaterLatitude: 31,
          theaterLongitude: 35,
          cityName: null,
          altSpellings: null,
          cityLatitude: null,
          cityLongitude: null,
          zoomLayer: null,
          neighboringCities: null,
        },
      ]),
    });
    await expect(
      getPublicTheaterData(orphanedRepository),
    ).rejects.toMatchObject({
      kind: "orphaned_theater",
    } satisfies Partial<PublicDataIntegrityError>);
  });

  it("combines verified ordinary and cinematheque screenings without linking unresolvable movies", async () => {
    const cinemaId = "smBcm2HtRvQA";
    const distant = {
      id: "9100099",
      code: "Qx9",
      title: "Future only",
      hebrew: "בעתיד",
      year: 2027,
      city: "Jerusalem",
      cinema: "Jerusalem Cinematheque",
    };
    const futureVenueFilms = vi.fn(async () => [
      distant,
      distant,
      { ...distant, id: "9100100", code: "bad!" },
      { ...distant, id: "9100101", code: "Qx8", city: "Haifa" },
      { ...distant, id: "9100001", code: "Ab1" },
      { ...distant, id: "9100102", code: "Qx7", title: null },
    ]);
    const cinemaOnlyMovie = {
      ...nowPlaying,
      tmdbId: 9100004,
      englishTitle: "Cinematheque-only film",
      popularity: 4,
    };
    const duplicateScreening = {
      ...databaseShowtime,
      cinema: "Jerusalem Cinematheque",
      screeningCity: "Jerusalem",
      dateOfShowing: "2026-10-20",
      showtime: "20:15:00",
      englishHref: null,
      hebrewHref: null,
    };
    const repository = createRepository({
      futureVenueFilms,
      findNowPlayingRows: vi.fn(async () => [nowPlaying]),
      findComingSoonRows: vi.fn(async () => []),
      findTheaterCityRows: vi.fn(async () => [
        {
          chain: "Jerusalem Cinematheque",
          address: "11 Hebron Road",
          location: "https://maps.app.goo.gl/jDuGeP2hZhQiWYbG7",
          theaterName: "Jerusalem Cinematheque",
          theaterLatitude: 31.765,
          theaterLongitude: 35.23,
          cityName: "Jerusalem",
          altSpellings: [],
          cityLatitude: 31.7683,
          cityLongitude: 35.2137,
          zoomLayer: 10,
          neighboringCities: [],
        },
      ]),
      findShowtimeRows: vi.fn(async () => [
        duplicateScreening,
        {
          ...databaseShowtime,
          screeningCity: "Ashdod",
          cinema: "Cinema City",
          dateOfShowing: "2026-10-20",
          showtime: "21:00:00",
        },
        {
          ...databaseShowtime,
          screeningCity: "Jerusalem",
          cinema: "Jerusalem Cinematheque",
          dateOfShowing: "2026-10-19",
          showtime: "10:00:00",
        },
      ]),
      findCinemathequeRows: vi.fn(async () => [
        {
          movie: nowPlaying,
          showtime: {
            ...duplicateScreening,
            englishHref: "https://tickets.example/cinema-city",
          },
        },
        {
          movie: cinemaOnlyMovie,
          showtime: {
            ...duplicateScreening,
            tmdbId: 9100004,
            dateOfShowing: "2026-10-21",
            showtime: "18:00:00",
            englishHref: "javascript:alert(1)",
          },
        },
      ]),
      findMovieCodes: vi.fn(
        async (ids: readonly string[]) =>
          new Map(
            ids.map((id) => [id, id === "9100001" ? "Ab1" : "Xy4"] as const),
          ),
      ),
    });

    const result = await getCinemaPageData(
      repository,
      cinemaId,
      new Date("2026-10-19T12:00:00.000Z"),
    );

    expect(futureVenueFilms).toHaveBeenCalledTimes(1);
    expect(futureVenueFilms).toHaveBeenCalledWith(
      ["Jerusalem"],
      expect.any(Array),
      "2026-11-17",
    );
    expect(result?.futureFilms).toEqual([
      {
        tmdbId: "9100099",
        movieCode: "Qx9",
        title: "Future only",
        hebrewTitle: "בעתיד",
        year: 2027,
      },
    ]);
    expect(
      result?.screenings.some(({ movie }) => movie.tmdbId === "9100099"),
    ).toBe(false);
    expect(result).toMatchObject({
      id: cinemaId,
      displayName: "Jerusalem Cinematheque",
      city: "Jerusalem",
      address: "11 Hebron Road",
      screenings: [
        {
          movie: { tmdbId: "9100001", movieCode: "Ab1" },
          screening: {
            dateOfShowing: "2026-10-20",
            showtime: "20:15",
            englishHref: "https://tickets.example/cinema-city",
          },
        },
        {
          movie: { tmdbId: "9100004", title: "Cinematheque-only film" },
          screening: {
            dateOfShowing: "2026-10-21",
            showtime: "18:00",
            englishHref: null,
          },
        },
      ],
    });
    expect(result?.screenings).toHaveLength(2);
    expect(result?.screenings[1]?.movie.movieCode).toBe("Xy4");
    expect(repository.findMovieCodeByCode).not.toHaveBeenCalled();
    expect(repository.findShowtimeRows).toHaveBeenCalledWith({
      city: "Jerusalem",
      startDate: "2026-10-19",
      endDate: "2026-11-17",
      cinemaNames: ["Cinematheque", "Jerusalem Cinematheque"],
    });
    expect(repository.findCinemathequeRows).toHaveBeenCalledWith({
      city: "Jerusalem",
      startDate: "2026-10-19",
      endDate: "2026-11-17",
      cinemaNames: ["Cinematheque", "Jerusalem Cinematheque"],
    });
  });

  it("limits venue detail reads to eligible IDs including distant-only films", async () => {
    const identity = getCinemaIdentityById("smBcm2HtRvQA")!;
    const screening = {
      ...databaseShowtime,
      screeningCity: "Jerusalem",
      cinema: "Jerusalem Cinematheque",
      dateOfShowing: "2026-10-20",
    };
    const repository = createRepository({
      findTheaterCityRows: vi.fn(async () => [
        {
          chain: identity.displayName,
          theaterName: identity.displayName,
          address: "11 Hebron Road",
          location: identity.locationKeys[0],
          theaterLatitude: 31.765,
          theaterLongitude: 35.23,
          cityName: "Jerusalem",
          altSpellings: [],
          cityLatitude: 31.7683,
          cityLongitude: 35.2137,
          zoomLayer: 10,
          neighboringCities: [],
        },
      ]),
      findShowtimeRows: vi.fn(async () => [
        screening,
        { ...screening, englishHref: null },
        { ...screening, tmdbId: 9100097, cinema: "Cinematheque" },
        { ...screening, tmdbId: 9100098, dateOfShowing: "2026-10-19" },
      ]),
      findCinemathequeRows: vi.fn(async () => [
        {
          movie: { ...nowPlaying, tmdbId: 9100003, englishTitle: "Art only" },
          showtime: { ...screening, tmdbId: 9100003, showtime: "20:15" },
        },
      ]),
      futureVenueFilms: vi.fn(async () => [
        {
          city: "Jerusalem",
          cinema: identity.displayName,
          id: "9100002",
          code: "Ab2",
          title: null,
          hebrew: null,
          year: null,
        },
      ]),
      findNowPlayingMoviesByIds: vi.fn(async () => [
        nowPlaying,
        { ...nowPlaying, tmdbId: 9100003, soloUpdate: true },
      ]),
      findComingSoonMoviesByIds: vi.fn(async () => [
        comingSoon,
        { ...comingSoon, tmdbId: 9100001 },
      ]),
      findMovieCodes: vi.fn(
        async (ids: readonly string[]) =>
          new Map(ids.map((id) => [id, "Ab" + id.slice(-1)])),
      ),
    });
    const page = await getCinemaPageData(
      repository,
      identity.id,
      new Date("2026-10-19T12:00Z"),
    );
    expect(
      page?.screenings.map(({ movie }) => [movie.title, movie.movieCode]),
    ).toEqual([
      ["Now Playing", "Ab1"],
      ["Art only", "Ab3"],
    ]);
    expect(page?.futureFilms).toMatchObject([
      { title: "Coming Soon", movieCode: "Ab2" },
    ]);
    expect(repository.findTheaterCityRows).toHaveBeenCalledWith(
      identity.locationKeys,
    );
    expect(repository.findNowPlayingRows).not.toHaveBeenCalled();
    expect(repository.findComingSoonRows).not.toHaveBeenCalled();
    for (const reader of [
      repository.findNowPlayingMoviesByIds,
      repository.findComingSoonMoviesByIds,
    ]) {
      expect(reader).toHaveBeenCalledExactlyOnceWith([
        "9100001",
        "9100003",
        "9100002",
      ]);
    }
    expect(repository.findMovieCodes).toHaveBeenCalledTimes(2);
    expect(repository.findMovieCodes).toHaveBeenLastCalledWith([
      "9100001",
      "9100002",
    ]);

    vi.mocked(repository.findMovieCodes).mockImplementation(async (ids) => {
      if (ids.includes("9100001")) throw new Error("lookup unavailable");
      return new Map();
    });
    await expect(
      getCinemaPageData(repository, identity.id, new Date("2026-10-19T12:00Z")),
    ).rejects.toThrow(CatalogDataIntegrityError);
  });

  it("uses only eligible screenings for day and movie schedules", async () => {
    const findCinemathequeShowtimeRows = vi.fn(async () => [
      databaseShowtime,
      { ...databaseShowtime, dubLanguage: "Hebrew" },
      { ...databaseShowtime, cinema: null },
    ]);
    const repository = createRepository({ findCinemathequeShowtimeRows });
    const range = {
      city: "Jerusalem",
      startDate: "2026-10-20",
      endDate: "2026-10-20",
      tmdbId: "9100001",
    };
    const all = await getShowtimeRange(repository, range);
    expect(all.map((s) => s.dubLanguage)).toEqual([null, "Hebrew"]);
    expect(
      await getMovieShowtimes(repository, "9100001", range.startDate),
    ).toHaveLength(3);
    expect(await getShowtimeRange(repository, range, true)).toHaveLength(1);
    expect(findCinemathequeShowtimeRows.mock.calls).toEqual([
      [range],
      [{ tmdbId: "9100001", startDate: range.startDate }],
    ]);
    expect(repository.findCinemathequeRows).not.toHaveBeenCalled();
  });

  it("uses preloaded cinema catalogs and returns a truthful empty schedule", async () => {
    const identity = getCinemaIdentityById("aK90TvH244M7");
    expect(identity).not.toBeNull();
    const repository = createRepository({
      findNowPlayingRows: vi.fn(async () => []),
      findComingSoonRows: vi.fn(async () => []),
      findTheaterCityRows: vi.fn(async () => []),
      findShowtimeRows: vi.fn(async () => []),
      findCinemathequeRows: vi.fn(async () => []),
    });

    const result = await getCinemaPageData(
      repository,
      identity!.id,
      new Date("2026-10-19T12:00:00.000Z"),
      {
        theaterCatalog: {
          cities: [],
          theaters: [
            {
              city: {
                name: "Jerusalem",
                altSpellings: [],
                latitude: 31.7683,
                longitude: 35.2137,
                zoomLayer: 10,
                neighboringCities: [],
              },
              chain: "Cinema City",
              address: "1 Road",
              theaterName: "Cinema City Jerusalem",
              location: identity!.locationKeys[0]!,
              lat: 31.77,
              lng: 35.21,
            },
          ],
        },
        nowPlaying: {
          mode: "nowPlaying",
          movies: [],
          movieCodesStatus: "ready",
        },
        comingSoon: {
          mode: "comingSoon",
          movies: [],
          movieCodesStatus: "ready",
        },
      },
    );

    expect(result?.screenings).toEqual([]);
    expect(repository.findNowPlayingRows).not.toHaveBeenCalled();
    expect(repository.findComingSoonRows).not.toHaveBeenCalled();
    expect(repository.findTheaterCityRows).not.toHaveBeenCalled();
  });
});

it.each([
  [59, true],
  [60 - 1 / 86400000, true],
  [60, false],
  [60 + 1 / 86400000, false],
  [61, false],
] as const)("handles retention after %i days", async (days, visible) => {
  const instant = new Date("2026-12-21T12:00Z");
  const repo = createRepository({
    findNowPlayingMovieById: async () => null,
    findComingSoonMovieById: async () => null,
    findCinemathequeRows: async () => [],
    findRetainedMovieById: async () => ({
      title: "Retained",
      hebrewTitle: null,
      posterPath: null,
      releaseYear: 2026,
      inactiveSince: new Date(+instant - days * 86400000),
    }),
  });
  expect(Boolean(await getMovieByPermanentCode(repo, "Ab1", instant))).toBe(
    visible,
  );
});
it.each([
  "missing",
  "malformed",
  "duplicate",
  "wrong owner",
  "expired",
  "valid",
])("checks program codes in one batch for %s", async (state) => {
  const codes = new Map<string, string>();
  if (state !== "missing")
    codes.set(
      state === "wrong owner" ? "999" : "9100001",
      state === "malformed" ? "!" : "Ab1",
    );
  if (state === "duplicate") codes.set("999", "Ab1");
  const repo = createRepository({
    findMovieCodes: vi.fn(async () => codes),
    findCinemathequeRows: async () => [
      { movie: nowPlaying, showtime: databaseShowtime },
    ],
  });
  const result = await getCinemathequeData(
    repo,
    { city: "Jerusalem", startDate: "2026-10-20" },
    undefined,
    new Date(state === "expired" ? "2026-10-22T12:00Z" : "2026-10-19T12:00Z"),
  );
  expect(result.movies[0]?.movieCode).toBe(
    state === "valid" ? "Ab1" : undefined,
  );
  expect(repo.findMovieCodes).toHaveBeenCalledTimes(1);
});

it("limits commercial lookups to verified program codes and prefers Now Playing", async () => {
  const repo = createRepository({
    findNowPlayingMoviesByIds: vi.fn(async () => [
      nowPlaying,
      { ...nowPlaying, tmdbId: 9100003, soloUpdate: true },
    ]),
    findComingSoonMoviesByIds: vi.fn(async () => [
      comingSoon,
      { ...comingSoon, tmdbId: 9100001 },
    ]),
  });
  const [first] = (await getMovieCatalog(createRepository(), "nowPlaying"))
    .movies;
  const program = {
    movies: [
      first!,
      { ...first!, tmdbId: "9100002", movieCode: "Ab2" },
      { ...first!, tmdbId: "9100003", movieCode: "Ab3" },
      { ...first!, tmdbId: "9100004", movieCode: undefined },
    ],
    showtimes: [],
    movieCodesStatus: "ready" as const,
  };
  expect(await getCinemathequeLinks(repo, { ...program, movies: [] })).toEqual(
    [],
  );
  expect(repo.findNowPlayingMoviesByIds).not.toHaveBeenCalled();
  expect(await getCinemathequeLinks(repo, program)).toMatchObject([
    { mode: "nowPlaying", movie: { movieCode: "Ab1", tmdbId: "9100001" } },
    { mode: "comingSoon", movie: { movieCode: "Ab2", tmdbId: "9100002" } },
  ]);
  for (const fn of [
    repo.findNowPlayingMoviesByIds,
    repo.findComingSoonMoviesByIds,
  ])
    expect(fn).toHaveBeenCalledExactlyOnceWith([
      "9100001",
      "9100002",
      "9100003",
    ]);
  for (const fn of [
    repo.findNowPlayingRows,
    repo.findComingSoonRows,
    repo.findMovieCodes,
  ])
    expect(fn).not.toHaveBeenCalled();
  expect(await getCinemathequeLinks(createRepository(), program)).toBeNull();
});
