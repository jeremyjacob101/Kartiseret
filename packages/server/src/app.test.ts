import { getShowtimeFilterOptions } from "@kartiseret/contracts/showtime-filters";
import {
  getCinemaDayDate,
  addShowtimeCalendarDays,
} from "@kartiseret/contracts/showtime-day";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { CatalogDatabaseError } from "./catalog/errors.js";
import { CINEMA_IDENTITIES } from "@kartiseret/contracts/cinema-identities";
import type { CatalogRepository } from "./catalog/service.js";
import type { PublicDataRepository } from "./public-data/repository.js";

describe("ticket link click tracking", () => {
  const click = {
    tmdbId: "550",
    title: "Drive My Car",
    city: "Jerusalem",
    cinema: "Lev Cinema",
    screeningDate: "2026-11-30",
    screeningTime: "20:15",
    screeningTech: "",
    screeningType: "Regular",
    dubLanguage: null,
  };

  it("records every valid click without requiring or sending an account id", async () => {
    const recordClick = vi.fn(async () => undefined);
    const app = createApp({
      catalogRepository: createRepository(),
      ticketLinkClickWriter: { recordClick },
    });

    const first = await request(app)
      .post("/api/v1/ticket-link-clicks")
      .set("Cookie", "session=private-session")
      .send(click);
    const repeated = await request(app)
      .post("/api/v1/ticket-link-clicks")
      .send(click);

    expect(first.status).toBe(204);
    expect(first.headers["cache-control"]).toContain("no-store");
    expect(repeated.status).toBe(204);
    expect(recordClick).toHaveBeenNthCalledWith(1, click);
    expect(recordClick).toHaveBeenNthCalledWith(2, click);
  });

  it("rejects identity fields and booking URLs from the event payload", async () => {
    const recordClick = vi.fn(async () => undefined);
    const app = createApp({
      catalogRepository: createRepository(),
      ticketLinkClickWriter: { recordClick },
    });

    const response = await request(app)
      .post("/api/v1/ticket-link-clicks")
      .send({
        ...click,
        userId: "private-user-id",
        href: "https://tickets.example",
      });
    const outOfRangeId = await request(app)
      .post("/api/v1/ticket-link-clicks")
      .send({ ...click, tmdbId: "9223372036854775808" });

    expect(response.status).toBe(400);
    expect(outOfRangeId.status).toBe(400);
    expect(recordClick).not.toHaveBeenCalled();
  });

  it("keeps logging failures separate from the booking navigation flow", async () => {
    const recordClick = vi.fn(async () => {
      throw new Error("database details should not be returned");
    });
    const app = createApp({
      catalogRepository: createRepository(),
      ticketLinkClickWriter: { recordClick },
    });

    const response = await request(app)
      .post("/api/v1/ticket-link-clicks")
      .send(click);

    expect(response.status).toBe(500);
    expect(response.text).not.toContain("database details");
  });
});

const validMovie = {
  tmdbId: 9100001,
  englishTitle: "A Dev Film",
  releaseYear: 2024n,
  genres: ["Drama", "Drama"],
  enPoster: "/poster.jpg",
  backdrop: "/backdrop.jpg",
  enTrailer: "trailer",
  imdbId: "tt1234567",
  rtId: null,
  imdbRating: 7.4,
  imdbVotes: "120",
  rtAudienceRating: "92%",
  rtAudienceVotes: "35",
  rtCriticRating: null,
  rtCriticVotes: null,
  lbId: null,
  lbRating: 4.1,
  lbVotes: 18,
  tmdbRating: 81,
  tmdbVotes: 88,
  runtime: 118.8,
  popularity: 22.1,
  altOptions: [
    { tmdb: 9100002, title: "Alternative", year: "2023", poster_url: null },
  ],
  soloUpdate: false,
};

function createRepository(
  rows: readonly unknown[] = [validMovie],
  movieCodes: ReadonlyMap<string, string> = new Map([["9100001", "Ab1"]]),
): CatalogRepository {
  return {
    findNowPlayingRows: vi.fn(async () => rows),
    findMovieCodes: vi.fn(async () => movieCodes),
  };
}

describe("opaque public routes", () => {
  it("resolves stored shares with their original date", async () => {
    const route = {
      code: "share123",
      destinationKey: "share:expired",
      kind: "share" as const,
      destinationId: "D01",
      payload: {
        movieCode: "D01",
        city: "Jerusalem",
        date: "2020-01-01",
        filterMask: 0,
      },
    };
    const app = createApp({
      catalogRepository: createRepository(),
      publicRoutes: {
        getByCode: vi.fn(async () => route),
      } as never,
    });

    const response = await request(app).get("/api/v1/public-routes/share123");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.data.renderPath).toContain("date=2020-01-01");
  });
});

describe("catalog artwork delivery", () => {
  const hash = "a".repeat(64);

  it.each([240, 300, 342])(
    "serves the supported %i px immutable poster from the configured store",
    async (width) => {
      const getObject = vi.fn(
        async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            headers: { "content-type": "image/webp" },
          }),
      );
      const app = createApp({
        catalogRepository: createRepository(),
        artworkStore: { getObject },
      });

      const response = await request(app).get(
        `/api/images/v1/poster/${hash}/${width}.webp`,
      );

      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toContain("image/webp");
      expect(response.headers["cache-control"]).toContain("max-age=86400");
      expect(response.headers["vercel-cdn-cache-control"]).toContain("86400");
      expect(response.body).toEqual(Buffer.from([1, 2, 3]));
      expect(getObject).toHaveBeenCalledWith(
        `artwork/v1/poster/${hash}/${width}.webp`,
      );
    },
  );

  it("rejects arbitrary paths and unavailable buckets without caching errors", async () => {
    const getObject = vi.fn();
    const app = createApp({
      catalogRepository: createRepository(),
      artworkStore: { getObject },
    });
    const invalid = await request(app).get(
      `/api/images/v1/poster/${hash}/500.webp`,
    );
    const prototypeKind = await request(app).get(
      `/api/images/v1/toString/${hash}/185.webp`,
    );
    expect(invalid.status).toBe(404);
    expect(prototypeKind.status).toBe(404);
    expect(invalid.headers["cache-control"]).toBe("no-store");
    expect(getObject).not.toHaveBeenCalled();

    getObject.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const missing = await request(app).get(
      `/api/images/v1/poster/${hash}/342.webp`,
    );
    expect(missing.status).toBe(404);
    expect(missing.headers["cache-control"]).toBe("no-store");
  });

  it("does not reveal storage errors", async () => {
    const app = createApp({
      catalogRepository: createRepository(),
      artworkStore: {
        getObject: vi.fn().mockRejectedValue(new Error("secret")),
      },
    });
    const response = await request(app).get(
      `/api/images/v1/backdrop/${hash}/1280.webp`,
    );
    expect(response.status).toBe(502);
    expect(response.text).not.toContain("secret");
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("rejects objects with the wrong type or an excessive size", async () => {
    const getObject = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("not an image", {
          headers: { "content-type": "text/plain" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array(4 * 1024 * 1024 + 1), {
          headers: { "content-type": "image/webp" },
        }),
      );
    const app = createApp({
      catalogRepository: createRepository(),
      artworkStore: { getObject },
    });

    const wrongType = await request(app).get(
      `/api/images/v1/poster/${hash}/342.webp`,
    );
    const tooLarge = await request(app).get(
      `/api/images/v1/poster/${hash}/342.webp`,
    );
    expect(wrongType.status).toBe(502);
    expect(tooLarge.status).toBe(502);
    expect(wrongType.headers["cache-control"]).toBe("no-store");
  });
});

describe("static social preview delivery", () => {
  const fingerprint = "b".repeat(64);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

  it("serves only the immutable card object with long-lived CDN caching", async () => {
    const getObject = vi.fn(
      async () =>
        new Response(jpeg, {
          headers: { "content-type": "image/jpeg" },
        }),
    );
    const app = createApp({
      catalogRepository: createRepository(),
      artworkStore: { getObject },
    });

    const response = await request(app).get(
      `/api/images/social/v1/${fingerprint}/card.jpg`,
    );

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("image/jpeg");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["cache-control"]).toContain("max-age=31536000");
    expect(response.headers["vercel-cdn-cache-control"]).toContain(
      "s-maxage=31536000",
    );
    expect(response.body).toEqual(jpeg);
    expect(getObject).toHaveBeenCalledWith(`social/v1/${fingerprint}/card.jpg`);
  });

  it("rejects unsupported keys and returns uncached missing or invalid objects", async () => {
    const getObject = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        new Response("not jpeg", {
          headers: { "content-type": "image/jpeg" },
        }),
      );
    const app = createApp({
      catalogRepository: createRepository(),
      artworkStore: { getObject },
    });

    const arbitrary = await request(app).get(
      `/api/images/social/v1/${fingerprint}/anything.jpg`,
    );
    const missing = await request(app).get(
      `/api/images/social/v1/${fingerprint}/card.jpg`,
    );
    const invalidJpeg = await request(app).get(
      `/api/images/social/v1/${fingerprint}/card.jpg`,
    );

    expect(arbitrary.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(missing.headers["cache-control"]).toBe("no-store");
    expect(invalidJpeg.status).toBe(502);
    expect(invalidJpeg.headers["cache-control"]).toBe("no-store");
    expect(getObject).toHaveBeenCalledTimes(2);
  });

  it("bounds returned data and hides bucket errors", async () => {
    const getObject = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new Uint8Array(2 * 1024 * 1024 + 1), {
          headers: { "content-type": "image/jpeg" },
        }),
      )
      .mockRejectedValueOnce(new Error("private storage detail"));
    const app = createApp({
      catalogRepository: createRepository(),
      artworkStore: { getObject },
    });

    const tooLarge = await request(app).get(
      `/api/images/social/v1/${fingerprint}/card.jpg`,
    );
    const unavailable = await request(app).get(
      `/api/images/social/v1/${fingerprint}/card.jpg`,
    );

    expect(tooLarge.status).toBe(502);
    expect(unavailable.status).toBe(502);
    expect(unavailable.text).not.toContain("private storage detail");
    expect(unavailable.headers["cache-control"]).toBe("no-store");
  });
});

const comingSoonMovie = {
  tmdbId: 9100002,
  englishTitle: "A Coming Film",
  releaseYear: 2027,
  releaseDate: "2027-04-12",
  genres: null,
  enPoster: null,
  backdrop: "/coming.jpg",
  enTrailer: null,
  runtime: null,
  popularity: 4.2,
  altOptions: [],
  soloUpdate: false,
};

const showtime = {
  tmdbId: 9100001,
  screeningCity: "Jerusalem",
  dateOfShowing: "2026-10-20",
  cinema: "Cinema City",
  showtime: "9:05:00",
  englishHref: "https://tickets.example/en",
  hebrewHref: "https://tickets.example/he",
  screeningTech: "2D",
  screeningType: "Regular",
  dubLanguage: null,
};

const cinemathequeRow = {
  movie: validMovie,
  showtime: {
    ...showtime,
    cinema: "Jerusalem Cinematheque",
    showtime: "20:15:00",
    screeningTech: "35mm",
    screeningType: "Film",
  },
};

const city = {
  name: "Jerusalem",
  altSpellings: ["Yerushalayim"],
  latitude: 31.7683,
  longitude: 35.2137,
  zoomLayer: 10,
  neighboringCities: ["Mevaseret Zion"],
};

function createPublicDataRepository(
  overrides: Partial<PublicDataRepository> = {},
): PublicDataRepository {
  const catalog = createRepository();
  return {
    ...catalog,
    findComingSoonRows: vi.fn(async () => [comingSoonMovie]),
    findCinemathequeRows: vi.fn(async () => []),
    findShowtimeRows: vi.fn(async () => [showtime]),
    findMovieShowtimeRows: vi.fn(async () => [showtime]),
    findTheaterCityRows: vi.fn(async () => [
      {
        chain: "Cinema City",
        address: "1 Cinema Road",
        location: "https://tickets.example/theater",
        theaterName: "Cinema City Jerusalem",
        theaterLatitude: 31.77,
        theaterLongitude: 35.21,
        cityName: city.name,
        altSpellings: city.altSpellings,
        cityLatitude: city.latitude,
        cityLongitude: city.longitude,
        zoomLayer: city.zoomLayer,
        neighboringCities: city.neighboringCities,
      },
    ]),
    findMovieCodeByCode: vi.fn(async () => "9100001"),
    findNowPlayingMovieById: vi.fn(async () => validMovie),
    findComingSoonMovieById: vi.fn(async () => comingSoonMovie),
    ...overrides,
  };
}

describe("Express API composition", () => {
  it("is importable without listening and serves liveness", async () => {
    const repository = createRepository();
    const app = createApp({ catalogRepository: repository });
    const response = await request(app).get("/api/v1/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { status: "ok" }, error: null });
    expect(repository.findNowPlayingRows).not.toHaveBeenCalled();
  });

  it("returns a normalized JSON-safe catalog row, including BigInt and legacy text ratings", async () => {
    const response = await request(
      createApp({ catalogRepository: createRepository() }),
    ).get("/api/v1/catalog/now-playing");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        mode: "nowPlaying",
        movieCodesStatus: "ready",
        movies: [
          expect.objectContaining({
            tmdbId: "9100001",
            movieCode: "Ab1",
            title: "A Dev Film",
            year: 2024,
            genres: ["Drama"],
            rtAudienceRating: 92,
            runtime: 118,
            altOptions: [
              {
                tmdbId: "9100002",
                title: "Alternative",
                year: 2023,
                posterUrl: null,
              },
            ],
          }),
        ],
      },
      error: null,
    });
    expect(JSON.stringify(response.body)).not.toContain("n,");
  });

  it("returns an empty successful catalog when there are no rows", async () => {
    const response = await request(
      createApp({ catalogRepository: createRepository([], new Map()) }),
    ).get("/api/v1/catalog/now-playing");

    expect(response.status).toBe(200);
    expect(response.body.data.movies).toEqual([]);
  });

  it("excludes pending solo-update records even when a repository returns them", async () => {
    const response = await request(
      createApp({
        catalogRepository: createRepository([
          { ...validMovie, tmdbId: 9100002, soloUpdate: true },
          validMovie,
        ]),
      }),
    ).get("/api/v1/catalog/now-playing");

    expect(response.status).toBe(200);
    expect(
      response.body.data.movies.map(
        (movie: { tmdbId: string }) => movie.tmdbId,
      ),
    ).toEqual(["9100001"]);
  });

  it("rejects unsupported query input with a safe 400 response", async () => {
    const response = await request(
      createApp({ catalogRepository: createRepository() }),
    ).get("/api/v1/catalog/now-playing?limit=abc");

    expect(response.status).toBe(400);
    expect(response.body.error).toEqual({
      code: "invalid_request",
      message: "The request query is not supported.",
    });
  });

  it("returns a safe 503 when the database repository fails", async () => {
    const logger = { error: vi.fn() };
    const failedRepository: CatalogRepository = {
      findNowPlayingRows: async () => {
        throw new CatalogDatabaseError(new Error("secret connection string"));
      },
      findMovieCodes: async () => new Map(),
    };
    const response = await request(
      createApp({ catalogRepository: failedRepository, logger }),
    ).get("/api/v1/catalog/now-playing");

    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain("secret");
    expect(logger.error).toHaveBeenCalled();
  });

  it("logs nested driver codes without logging database error messages", async () => {
    const logger = { error: vi.fn() };
    const driverError = Object.assign(new Error("secret database message"), {
      code: "SELF_SIGNED_CERT_IN_CHAIN",
    });
    const drizzleError = Object.assign(new Error("Failed query: secret SQL"), {
      cause: driverError,
    });
    const failedRepository: CatalogRepository = {
      findNowPlayingRows: async () => {
        throw new CatalogDatabaseError(drizzleError);
      },
      findMovieCodes: async () => new Map(),
    };

    const response = await request(
      createApp({ catalogRepository: failedRepository, logger }),
    ).get("/api/v1/catalog/now-playing");

    expect(response.status).toBe(503);
    expect(logger.error).toHaveBeenCalledWith(
      "Catalog database query failed.",
      {
        name: "Error",
        cause: { name: "Error", code: "SELF_SIGNED_CERT_IN_CHAIN" },
      },
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("secret");
  });

  it("returns a safe error for malformed database row data", async () => {
    const response = await request(
      createApp({
        catalogRepository: createRepository([
          { ...validMovie, englishTitle: "  " },
        ]),
      }),
    ).get("/api/v1/catalog/now-playing");

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("invalid_catalog_data");
  });

  it("returns JSON 404s for unknown API routes instead of SPA HTML", async () => {
    const response = await request(
      createApp({ catalogRepository: createRepository() }),
    ).get("/api/not-a-route");

    expect(response.status).toBe(404);
    expect(response.headers["content-type"]).toContain("application/json");
    expect(response.body.error.code).toBe("not_found");
  });

  it("rejects oversized private JSON with a safe uncacheable 413", async () => {
    const result = await request(
      createApp({ catalogRepository: createRepository() }),
    )
      .patch("/api/v1/preferences")
      .send({ siteColor: "x".repeat(110_000) });
    expect(result.status).toBe(413);
    expect(result.body).toEqual({
      data: null,
      error: {
        code: "invalid_request",
        message: "The JSON request body is too large.",
      },
    });
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.headers.vary).toContain("Cookie");
    const internal = await request(
      createApp({ catalogRepository: createRepository() }),
    )
      .post("/api/internal/ticket-alert-recipients")
      .send({ userIds: ["x".repeat(110_000)] });
    expect(internal.status).toBe(413);
    expect(internal.headers["cache-control"]).toBe("no-store");
    expect(internal.headers.vary).toContain("Authorization");
  });

  it("rejects malformed JSON bodies safely", async () => {
    const response = await request(
      createApp({ catalogRepository: createRepository() }),
    )
      .post("/api/v1/catalog/now-playing")
      .set("Content-Type", "application/json")
      .send("{");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("invalid_request");
  });

  it("keeps catalog rows usable and reports failed code lookup as a completed state", async () => {
    const logger = { error: vi.fn() };
    const repository = createPublicDataRepository({
      findMovieCodes: vi.fn(async () => {
        throw new CatalogDatabaseError(new Error("private database detail"));
      }),
    });

    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
        logger,
      }),
    ).get("/api/v1/catalog/now-playing");

    expect(response.status).toBe(200);
    expect(response.body.data.movieCodesStatus).toBe("failed");
    expect(response.body.data.movies).toHaveLength(1);
    expect(response.body.data.movies[0].movieCode).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toContain(
      "private database detail",
    );
    expect(logger.error).toHaveBeenCalled();
  });

  it("returns the coming-soon catalog and preserves nullable genre normalization", async () => {
    const repository = createPublicDataRepository({
      findMovieCodes: vi.fn(async () => new Map([["9100002", "So1"]])),
    });
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get("/api/v1/catalog/coming-soon");

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ mode: "comingSoon" });
    expect(response.body.data.movies[0]).toMatchObject({
      tmdbId: "9100002",
      movieCode: "So1",
      title: "A Coming Film",
      year: 2027,
      releaseDate: "2027-04-12",
      genres: [],
    });
  });

  it("returns nearby city dates, preferring the selected date over an earlier fallback", async () => {
    const today = getCinemaDayDate(new Date());
    const first = addShowtimeCalendarDays(today, 1)!;
    const date = addShowtimeCalendarDays(today, 2)!;
    const row = {
      city: "Jerusalem",
      cinema: "Lev",
      date: first,
      time: "20:00",
      tech: null,
      kind: null,
      dub: null,
    };
    const repository = Object.assign(createPublicDataRepository(), {
      nearbyRows: async () => [
        row,
        { ...row, city: "Haifa" },
        { ...row, date },
      ],
    });
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    const options = {
      id: "9100001",
      date,
      exclude: [],
      ...getShowtimeFilterOptions([]),
    };
    const res = await request(app)
      .get("/api/v1/showtimes/nearby")
      .query({ options: JSON.stringify(options) });
    expect(res.body.data).toEqual({ Jerusalem: date, Haifa: first });
    const filtered = await request(app)
      .get("/api/v1/showtimes/nearby")
      .query({ options: JSON.stringify({ ...options, showType: [] }) });
    expect(filtered.body.data).toEqual({});
    await request(app).get("/api/v1/showtimes/nearby").expect(400);
  });

  it("normalizes bounded showtime responses without timezone-shifting local time", async () => {
    const repository = createPublicDataRepository();
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get(
      "/api/v1/showtimes?city=Jerusalem&startDate=2026-10-20&endDate=2026-10-21&tmdbId=9100001",
    );

    expect(response.status).toBe(200);
    expect(response.body.data.showtimes[0]).toEqual({
      ...showtime,
      tmdbId: "9100001",
      showtime: "09:05",
    });
    expect(repository.findShowtimeRows).toHaveBeenCalledWith({
      city: "Jerusalem",
      startDate: "2026-10-20",
      endDate: "2026-10-21",
      tmdbId: "9100001",
    });
  });

  it("returns regular and matching cinematheque venues in one showtime response", async () => {
    const repository = createPublicDataRepository({
      findCinemathequeRows: vi.fn(async () => [cinemathequeRow]),
    });
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get(
      "/api/v1/showtimes?city=Jerusalem&startDate=2026-10-20&endDate=2026-10-21&tmdbId=9100001",
    );

    expect(response.status).toBe(200);
    expect(
      response.body.data.showtimes.map((row: { cinema: string }) => row.cinema),
    ).toEqual(["Cinema City", "Jerusalem Cinematheque"]);
  });

  it.each([
    "city=Jerusalem&startDate=2026-10-20&endDate=2026-10-19",
    "city=Jerusalem&startDate=2026-02-30&endDate=2026-03-01",
    "city=&startDate=2026-10-20&endDate=2026-10-21",
    "city=Jerusalem&startDate=2026-10-20&endDate=2027-05-01",
    "city=Jerusalem&startDate=2026-10-20&endDate=2026-10-21&tmdbId=2147483648",
  ])("rejects invalid or oversized showtime query %s", async (query) => {
    const repository = createPublicDataRepository();
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get(`/api/v1/showtimes?${query}`);

    expect(response.status).toBe(400);
    expect(repository.findShowtimeRows).not.toHaveBeenCalled();
  });

  it("serves cinematheque movie details and screenings from the dedicated data path", async ({
    onTestFinished,
  }) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(new Date("2026-10-20T08:00:00Z"));
    const repository = createPublicDataRepository({
      findCinemathequeRows: vi.fn(async () => [cinemathequeRow]),
    });
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get(
      "/api/v1/cinematheques?city=Jerusalem&startDate=2026-10-20&endDate=2026-10-21",
    );

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      movieCodesStatus: "ready",
      movies: [
        expect.objectContaining({
          tmdbId: "9100001",
          movieCode: "Ab1",
          title: "A Dev Film",
        }),
      ],
      showtimes: [
        expect.objectContaining({
          tmdbId: "9100001",
          screeningCity: "Jerusalem",
          cinema: "Jerusalem Cinematheque",
          showtime: "20:15",
          screeningTech: "35mm",
          screeningType: "Film",
        }),
      ],
    });
    expect(repository.findCinemathequeRows).toHaveBeenCalledWith({
      city: "Jerusalem",
      startDate: "2026-10-20",
      endDate: "2026-10-21",
    });
    expect(repository.findShowtimeRows).not.toHaveBeenCalled();
    expect(repository.findNowPlayingRows).not.toHaveBeenCalled();
  });

  it("scopes optional commercial links to a revision-pinned open city program", async () => {
    const repository = createPublicDataRepository({
      findCinemathequeRows: vi.fn(async () => [
        {
          ...cinemathequeRow,
          showtime: {
            ...cinemathequeRow.showtime,
            dateOfShowing: "2099-10-20",
          },
        },
      ]),
      findNowPlayingMoviesByIds: vi.fn(async () => [validMovie]),
      findComingSoonMoviesByIds: vi.fn(async () => []),
    });
    const server = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    const path = "/api/v1/cinematheques?city=Jerusalem&startDate=2026-10-20";
    const active = await request(server)
      .get(path)
      .set("X-Kartiseret-Publication", "0")
      .set("X-Kartiseret-Program-Links", "1");
    expect(active.status).toBe(200);
    expect(active.headers["cache-control"]).toBe("private, no-store");
    expect(active.body.data.links).toMatchObject([
      { mode: "nowPlaying", movie: { tmdbId: "9100001" } },
    ]);
    for (const response of [
      await request(server).get(path).set("X-Kartiseret-Program-Links", "1"),
      await request(server).get(path).set("X-Kartiseret-Publication", "0"),
      await request(server)
        .get(path + "&endDate=2026-10-21")
        .set("X-Kartiseret-Publication", "0")
        .set("X-Kartiseret-Program-Links", "1"),
    ]) {
      expect(response.status).toBe(200);
      expect(response.body.data.links).toBeUndefined();
    }
    expect(repository.findNowPlayingMoviesByIds).toHaveBeenCalledTimes(1);
  });
  it("accepts an open-ended cinematheque schedule", async () => {
    const repository = createPublicDataRepository();
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get("/api/v1/cinematheques?city=Jerusalem&startDate=2026-10-20");
    expect(response.status).toBe(200);
    expect(repository.findCinemathequeRows).toHaveBeenCalledWith({
      city: "Jerusalem",
      startDate: "2026-10-20",
    });
  });

  it("serves nationwide cinematheque search results without a city filter", async () => {
    const repository = createPublicDataRepository({
      findCinemathequeRows: vi.fn(async () => [cinemathequeRow]),
    });
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get("/api/v1/cinematheques?startDate=2026-10-20&endDate=2026-10-21");

    expect(response.status).toBe(200);
    expect(response.body.data.showtimes).toEqual([
      expect.objectContaining({
        tmdbId: "9100001",
        screeningCity: "Jerusalem",
        cinema: "Jerusalem Cinematheque",
      }),
    ]);
    expect(repository.findCinemathequeRows).toHaveBeenCalledWith({
      startDate: "2026-10-20",
      endDate: "2026-10-21",
    });
  });

  it("rejects invalid cinematheque ranges before querying the repository", async () => {
    const repository = createPublicDataRepository();
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get(
      "/api/v1/cinematheques?city=Jerusalem&startDate=2026-10-21&endDate=2026-10-20",
    );

    expect(response.status).toBe(400);
    expect(repository.findCinemathequeRows).not.toHaveBeenCalled();
  });

  it("rejects oversized nationwide cinematheque ranges before querying the repository", async () => {
    const repository = createPublicDataRepository();
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get("/api/v1/cinematheques?startDate=2026-10-20&endDate=2027-05-01");

    expect(response.status).toBe(400);
    expect(repository.findCinemathequeRows).not.toHaveBeenCalled();
  });

  it("rejects extra query fields for theater data instead of ignoring them", async () => {
    const repository = createPublicDataRepository();
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get("/api/v1/theaters?limit=10");

    expect(response.status).toBe(400);
    expect(repository.findTheaterCityRows).not.toHaveBeenCalled();
  });

  it("serves verified cinema details and excludes past screenings", async () => {
    const identity = CINEMA_IDENTITIES.find(
      (candidate) => candidate.displayName === "Cinema City Jerusalem",
    )!;
    const repository = createPublicDataRepository({
      findTheaterCityRows: vi.fn(async () => [
        {
          chain: "Cinema City",
          address: "1 Cinema Road",
          location: identity.locationKeys[0],
          theaterName: identity.displayName,
          theaterLatitude: 31.77,
          theaterLongitude: 35.21,
          cityName: city.name,
          altSpellings: city.altSpellings,
          cityLatitude: city.latitude,
          cityLongitude: city.longitude,
          zoomLayer: city.zoomLayer,
          neighboringCities: city.neighboringCities,
        },
      ]),
    });
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get(`/api/v1/cinemas/${identity.id}`);

    expect(repository.findTheaterCityRows).toHaveBeenCalledExactlyOnceWith(
      identity.locationKeys,
    );
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id: identity.id,
      displayName: identity.displayName,
      city: identity.city,
      address: "1 Cinema Road",
      mapUrl: identity.locationKeys[0],
      screenings: [],
    });
  });

  it("returns 404 for unknown cinema IDs", async () => {
    const repository = createPublicDataRepository();
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get("/api/v1/cinemas/unknownId");
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("returns cities without theaters and their theater metadata in one API DTO", async () => {
    const repository = createPublicDataRepository({
      findTheaterCityRows: vi.fn(async () => [
        {
          chain: "Cinema City",
          address: "1 Cinema Road",
          location: "https://tickets.example/theater",
          theaterName: "Cinema City Jerusalem",
          theaterLatitude: 31.77,
          theaterLongitude: 35.21,
          cityName: city.name,
          altSpellings: city.altSpellings,
          cityLatitude: city.latitude,
          cityLongitude: city.longitude,
          zoomLayer: city.zoomLayer,
          neighboringCities: city.neighboringCities,
        },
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
      ]),
    });
    const response = await request(
      createApp({
        catalogRepository: repository,
        publicDataRepository: repository,
      }),
    ).get("/api/v1/theaters");

    expect(response.status).toBe(200);
    expect(
      response.body.data.cities.map((item: { name: string }) => item.name),
    ).toEqual(["Haifa", "Jerusalem"]);
    expect(response.body.data.theaters).toHaveLength(1);
    expect(response.body.data.theaters[0]).toMatchObject({
      chain: "Cinema City",
      city: { name: "Jerusalem", neighboringCities: ["Mevaseret Zion"] },
      lat: 31.77,
      lng: 35.21,
    });
  });

  it("rejects an orphaned theater and invalid city metadata with actionable error codes", async () => {
    for (const [row, code] of [
      [
        {
          chain: "Cinema City",
          address: "1 Road",
          location: "https://example.test/theater",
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
        "orphaned_theater",
      ],
      [
        {
          chain: null,
          address: null,
          location: null,
          theaterName: null,
          theaterLatitude: null,
          theaterLongitude: null,
          cityName: "Jerusalem",
          altSpellings: null,
          cityLatitude: null,
          cityLongitude: null,
          zoomLayer: null,
          neighboringCities: null,
        },
        "invalid_city_metadata",
      ],
    ] as const) {
      const repository = createPublicDataRepository({
        findTheaterCityRows: vi.fn(async () => [row]),
      });
      const response = await request(
        createApp({
          catalogRepository: repository,
          publicDataRepository: repository,
        }),
      ).get("/api/v1/theaters");

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe(code);
    }
  });

  it("provides all-city ticket candidates and keeps invalid-query failures safe", async () => {
    const repository = createPublicDataRepository();
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    const response = await request(app).get(
      "/api/v1/ticket-availability?tmdbId=9100001&fromDate=2026-10-20",
    );

    expect(response.status).toBe(200);
    expect(response.body.data.showtimes).toEqual([
      {
        screeningCity: "Jerusalem",
        dateOfShowing: "2026-10-20",
        cinema: "Cinema City",
        showtime: "09:05",
        screeningTech: "2D",
        screeningType: "Regular",
        dubLanguage: null,
        englishHref: "https://tickets.example/en",
        hebrewHref: "https://tickets.example/he",
      },
    ]);
    expect(repository.findMovieShowtimeRows).toHaveBeenCalledWith(
      "9100001",
      "2026-10-20",
    );

    const invalidResponse = await request(app).get(
      "/api/v1/ticket-availability?tmdbId=9100001&fromDate=2026-02-30",
    );
    expect(invalidResponse.status).toBe(400);
  });

  it("searches TMDb server-side and attaches only locally published Coming Soon dates", async () => {
    const repository = createPublicDataRepository({
      findComingSoonMoviesByIds: vi.fn(async (ids) => {
        expect(ids).toEqual(["9100002", "9100003"]);
        return [
          {
            tmdbId: 9100002,
            releaseDate: "2027-04-12",
          },
        ];
      }),
    });
    const tmdbSearch = vi.fn(async (query: string) => {
      expect(query).toBe("Future Film");
      return [
        {
          tmdbId: "9100002",
          title: "Future Film",
          releaseYear: 2027,
          posterPath: "/future.jpg",
        },
        {
          tmdbId: "9100003",
          title: "Uncatalogued Film",
          releaseYear: null,
          posterPath: null,
        },
      ];
    });
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
      tmdbSearch,
    });
    const response = await request(app).get(
      "/api/v1/tmdb/search?query=Future%20Film",
    );

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body.data.titles).toEqual([
      {
        tmdbId: "9100002",
        title: "Future Film",
        releaseYear: 2027,
        posterPath: "/future.jpg",
        comingSoonDate: "2027-04-12",
      },
      {
        tmdbId: "9100003",
        title: "Uncatalogued Film",
        releaseYear: null,
        posterPath: null,
        comingSoonDate: null,
      },
    ]);
    expect(JSON.stringify(response.body)).not.toContain("server-only-key");
  });

  it("bounds TMDb search input and returns a safe unavailable response", async () => {
    const repository = createPublicDataRepository();
    const tmdbSearch = vi.fn(async () => {
      throw new Error("Upstream request included a server-only-key");
    });
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
      tmdbSearch,
    });
    const invalid = await request(app).get("/api/v1/tmdb/search?query=x");
    expect(invalid.status).toBe(400);
    expect(tmdbSearch).not.toHaveBeenCalled();

    const failed = await request(app).get(
      "/api/v1/tmdb/search?query=Future%20Film",
    );
    expect(failed.status).toBe(503);
    expect(JSON.stringify(failed.body)).not.toContain("server-only-key");
  });
});

describe("private v2 ticket summaries", () => {
  const path = "/api/v2/ticket-availability";
  const input = {
    tmdbId: "9100001",
    fromDate: "2035-10-20",
    client: "ios",
    alert: {
      cities: ["Jerusalem"],
      notificationMode: "first_any_city",
      filters: {},
    },
  };
  it("rejects invalid inline preferences and unpinned or oversized scrolls", async () => {
    const repository = createPublicDataRepository();
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    const movie = { tmdbId: input.tmdbId, fromDate: input.fromDate };
    const schedule = {
      ...movie,
      kind: "schedule",
      city: "Haifa",
      date: input.fromDate,
    };
    const bookings = { ...movie, kind: "bookings", cities: ["Haifa"] };
    for (const body of [
      { ...schedule, ifEmpty: { accountId: "secret" } },
      {
        ...schedule,
        ifEmpty: { excludedCinemaIds: Array(501).fill("secret") },
      },
      { ...schedule, ifEmpty: { filters: { screenFormat: ["secret"] } } },
      { ...schedule, commercialOnly: true, ifEmpty: {} },
      { ...bookings, offset: 50 },
      { ...bookings, offset: 0, batch: 250 },
      { ...bookings, offset: -1 },
      { ...bookings, cities: null },
      { ...bookings, notificationMode: "secret" },
    ]) {
      const response = await request(app)
        .post(path + "/discover")
        .send(body)
        .expect(400);
      expect(response.text).not.toContain("secret");
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    for (const [offset, batch] of [
      [249, 250],
      [499, 500],
      [500, 501],
      [500, 0],
      [500, 200.1],
    ]) {
      await request(app)
        .post(path + "/discover")
        .set("X-Kartiseret-Publication", "0")
        .send({ ...bookings, offset, batch })
        .expect(400);
    }
  });

  it("returns a revision-bound target without nationwide rows or links", async () => {
    const repository = createPublicDataRepository({
      findMovieShowtimeRows: vi.fn(async () => [
        { ...showtime, dateOfShowing: input.fromDate },
      ]),
    });
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    const result = await request(app).post(path).send(input).expect(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(result.headers["x-kartiseret-publication"]).toBe("0");
    expect(result.body).toEqual({
      data: {
        version: 2,
        covered: true,
        first: {
          city: "Jerusalem",
          date: input.fromDate,
          showtime: "09:05",
          cinema: "Cinema City",
        },
        showtimes: [],
        alternatives: [],
      },
      error: null,
    });
    const stale = await request(app)
      .post(path)
      .set("X-Kartiseret-Publication", "99")
      .send(input)
      .expect(409);
    expect(stale.body.error.code).toBe("publication_changed");
    expect(stale.headers["cache-control"]).toBe("private, no-store");
    expect(repository.findMovieShowtimeRows).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed, oversized and misplaced criteria before any read", async () => {
    const repository = createPublicDataRepository();
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    for (const body of [
      { ...input, client: "android" },
      { ...input, tmdbId: "2147483648" },
      { ...input, fromDate: "2027-02-29" },
      { ...input, accountId: "secret" },
      {
        ...input,
        alert: { ...input.alert, cities: Array(101).fill("secret") },
      },
      {
        ...input,
        alert: { ...input.alert, filters: { screenFormat: ["secret"] } },
      },
    ]) {
      const response = await request(app).post(path).send(body).expect(400);
      expect(response.text).not.toContain("secret");
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    await request(app)
      .post(path + "?criteria=secret")
      .send(input)
      .expect(400);
    await request(app)
      .post(path)
      .type("json")
      .send("{")
      .expect(400)
      .expect("cache-control", "private, no-store");
    await request(app)
      .post(path)
      .send({ ...input, extra: "x".repeat(110000) })
      .expect(413)
      .expect("cache-control", "private, no-store");
    expect(repository.findMovieShowtimeRows).not.toHaveBeenCalled();
  });

  it("keeps failure distinct from no availability", async () => {
    const repository = createPublicDataRepository({
      findMovieShowtimeRows: vi.fn(async () => {
        throw new CatalogDatabaseError(new Error("secret"));
      }),
    });
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    const response = await request(app).post(path).send(input);
    expect(response.status).toBeGreaterThanOrEqual(500);
    expect(response.body.data).toBeNull();
    expect(response.text).not.toContain("secret");
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });
});
