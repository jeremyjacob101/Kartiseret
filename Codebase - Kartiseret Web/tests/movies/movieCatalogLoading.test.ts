import { loadInitialMovieShowtimes, isMovieShowtimeDateLoaded, directMoviePageKey, directMovieForCode, loadAdditionalShowtimeDays, createEmptyShowtimeCityData, fixedAppDateString, findMovieByCode, getMovieShowtimeDays, mergeMovieShowtimeRangeResult, mergeShowtimeCityData, movieCatalogQueryKeys, movieCollectionQueryOptions, selectBroadMovieShowtimeDays, selectCityHasAnyShowtimesOnDate, setAppRenderInstant, showtimeCityQueryOptions, showtimeRangeQueryOptions } from "../../src/data/movieCatalog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCalendarDays } from "@kartiseret/contracts/showtime-links";
import { queryClient } from "../../src/lib/queryClient";
import { QueryClient } from "@tanstack/react-query";

function response(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "X-Kartiseret-Publication": "0",
    },
  });
}

function movie(overrides: Record<string, unknown> = {}) {
  return {
    tmdbId: "101",
    movieCode: "Ab1",
    title: "A Sample Movie",
    year: 2026,
    genres: ["Drama", "Comedy"],
    imageSrc: "/poster.jpg",
    backdropSrc: "/backdrop.jpg",
    trailerKey: "dQw4w9WgXcQ",
    imdbRating: 8.3,
    lbRating: 4.2,
    lbVotes: 1200,
    tmdbRating: 8.4,
    tmdbVotes: 9876,
    rtCriticRating: 80,
    rtCriticVotes: 100,
    rtAudienceRating: 92,
    rtAudienceVotes: 600,
    runtime: 125,
    popularity: 42.5,
    altOptions: [
      { tmdbId: "202", title: "Alt Movie", year: 2027, posterUrl: "alt.jpg" },
    ],
    ...overrides,
  };
}

function catalog(
  mode: "nowPlaying" | "comingSoon",
  movies: unknown[],
  movieCodesStatus = "ready",
) {
  return { data: { mode, movies, movieCodesStatus }, error: null };
}

function installFetch(
  handler: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Response | Promise<Response>,
) {
  const fetchMock = vi.fn(handler);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  setAppRenderInstant(new Date("2026-11-26T12:00:00Z"));
  queryClient.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  setAppRenderInstant(new Date());
  vi.unstubAllGlobals();
});

describe("movie catalog API queries", () => {
  it("fetches the normalized catalog and permanent codes in one request", async () => {
    const fetchMock = installFetch((input, init) => {
      expect(String(input)).toBe("/api/v1/catalog/now-playing");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return response(
        catalog("nowPlaying", [
          movie(),
          movie({ tmdbId: "303", movieCode: undefined, title: "Less Popular" }),
        ]),
      );
    });

    const data = await new QueryClient().fetchQuery(
      movieCollectionQueryOptions("nowPlaying"),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(data.movies.map((item) => item.tmdbId)).toEqual(["101", "303"]);
    expect(data.moviesByCode.Ab1?.tmdbId).toBe("101");
    expect(data.movieCodesStatus).toBe("ready");
  });

  it("settles failed code lookup readiness while retaining catalog movies", async () => {
    installFetch(() =>
      response(
        catalog("nowPlaying", [movie({ movieCode: undefined })], "failed"),
      ));

    const data = await new QueryClient().fetchQuery(
      movieCollectionQueryOptions("nowPlaying"),
    );

    expect(data.movieCodesStatus).toBe("failed");
    expect(data.movies).toHaveLength(1);
    expect(data.moviesByCode).toEqual({});
  });

  it("loads the coming-soon DTO from its dedicated route and indexes included codes", async () => {
    const movies = [
      movie({
        tmdbId: "3",
        movieCode: "So3",
        releaseDate: "2026-10-01",
        year: 2026,
      }),
      movie({
        tmdbId: "2",
        movieCode: "So2",
        releaseDate: "2026-10-01",
        year: 2026,
      }),
      movie({
        tmdbId: "1",
        movieCode: undefined,
        releaseDate: "2026-12-01",
        year: 2026,
      }),
    ];
    const fetchMock = installFetch((input) => {
      expect(String(input)).toBe("/api/v1/catalog/coming-soon");
      return response(catalog("comingSoon", movies));
    });

    const data = await new QueryClient().fetchQuery(
      movieCollectionQueryOptions("comingSoon"),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(data.movies.map((item) => item.tmdbId)).toEqual(["3", "2", "1"]);
    expect(data.moviesByCode.So3?.tmdbId).toBe("3");
  });

  it("rejects a mismatched server catalog mode instead of caching it under another key", async () => {
    installFetch(() => response(catalog("comingSoon", [movie()])));
    await expect(
      new QueryClient().fetchQuery(movieCollectionQueryOptions("nowPlaying")),
    ).rejects.toThrow("wrong catalog mode");
  });
});

describe("movie catalog cache selectors", () => {
  it("prefers now-playing route matches and distinguishes invalid codes", () => {
    const movie = {
      tmdbId: "101",
      movieCode: "Ab1",
    };
    queryClient.setQueryData(movieCatalogQueryKeys.collection("nowPlaying"), {
      mode: "nowPlaying",
      movies: [movie],
      moviesByCode: { Ab1: movie },
      movieCodesStatus: "ready",
    });

    expect(findMovieByCode("not-valid")).toBeNull();
    expect(findMovieByCode("Ab1")).toEqual({ movie, mode: "nowPlaying" });
  });

  it("reports city showtime presence only inside the visible broad window", () => {
    const data = {
      broadReady: true,
      broadVisibleDayCount: 2,
      movieShowtimesByTmdbId: {
        "101": [
          { date: fixedAppDateString, theaters: [] },
          {
            date: "2099-01-01",
            theaters: [{ theater: "Cinema City", showtimes: [] }],
          },
        ],
      },
    };

    expect(
      selectCityHasAnyShowtimesOnDate(data as never, fixedAppDateString),
    ).toBe(false);
    expect(selectCityHasAnyShowtimesOnDate(data as never, "2099-01-01")).toBe(
      false,
    );
  });
});

describe("showtime range loading guards", () => {
  it("fetches broad city data after a movie-targeted bootstrap and exposes another movie's rows", async () => {
    const firstMovie = movie({ tmdbId: "101", movieCode: "Ab1" });
    const secondMovie = movie({ tmdbId: "202", movieCode: "Bc2" });
    const collection = {
      publicationRevision: "0",
      mode: "nowPlaying" as const,
      movies: [firstMovie, secondMovie],
      moviesByCode: { Ab1: firstMovie, Bc2: secondMovie },
      movieCodesStatus: "ready" as const,
    };
    queryClient.setQueryData(
      movieCatalogQueryKeys.collection("nowPlaying"),
      collection,
    );
    const firstMovieRow = {
      tmdbId: firstMovie.tmdbId,
      screeningCity: "Jerusalem",
      dateOfShowing: fixedAppDateString,
      cinema: "Cinema City",
      showtime: "23:59",
      englishHref: "https://tickets.example/first",
      hebrewHref: null,
      screeningTech: "2D",
      screeningType: "Regular",
      dubLanguage: null,
    };
    const secondMovieRow = {
      ...firstMovieRow,
      tmdbId: secondMovie.tmdbId,
      englishHref: "https://tickets.example/second",
    };
    const targeted = mergeShowtimeCityData(
      createEmptyShowtimeCityData("Jerusalem"),
      {
        city: "Jerusalem",
        todayDate: fixedAppDateString,
        dates: [fixedAppDateString],
        movies: [firstMovie],
        rows: [firstMovieRow],
        scope: { tmdbId: firstMovie.tmdbId },
        publicationRevision: "0",
        visibleDayCount: 1,
      },
    );
    queryClient.setQueryData(
      movieCatalogQueryKeys.showtimeCity("Jerusalem", "0"),
      targeted,
    );
    const fetchMock = installFetch((input) => {
      const url = new URL(String(input), "https://example.test");
      expect(url.pathname).toBe("/api/v1/showtimes");
      expect(url.searchParams.get("city")).toBe("Jerusalem");
      expect(url.searchParams.has("tmdbId")).toBe(false);
      return response({
        data: { showtimes: [firstMovieRow, secondMovieRow] },
        error: null,
      });
    });

    expect(targeted.broadReady).toBe(false);
    expect(
      getMovieShowtimeDays(secondMovie.tmdbId, "Jerusalem", queryClient, "0"),
    ).toEqual([]);

    const cityData = await queryClient.fetchQuery(
      showtimeCityQueryOptions("Jerusalem", "0"),
    );

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(cityData.broadReady).toBe(true);
    expect(
      getMovieShowtimeDays("202", "Jerusalem", queryClient, "0"),
    ).toHaveLength(1);
    expect(
      getMovieShowtimeDays("202", "Jerusalem", queryClient, "0")[0]?.theaters[0]
        ?.showtimes[0]?.href,
    ).toBe("https://tickets.example/second");
    setAppRenderInstant(new Date("2026-11-26T22:00:00Z"));
    expect(
      getMovieShowtimeDays("202", "Jerusalem", queryClient, "0")[0]?.theaters,
    ).toEqual([]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(cityData.movieShowtimesByTmdbId["202"]?.[0]?.theaters).toHaveLength(
      1,
    );
  });

  it("requests a normalized same-origin range and passes cancellation", async () => {
    let requestUrl = "";
    let requestSignal: AbortSignal | undefined;
    installFetch((input, init) => {
      requestUrl = String(input);
      requestSignal = init?.signal as AbortSignal;
      return response({
        data: {
          showtimes: [
            {
              tmdbId: "101",
              screeningCity: "Jerusalem",
              dateOfShowing: "2026-09-20",
              cinema: "Cinema City",
              showtime: "20:00",
              englishHref: "https://tickets.example",
              hebrewHref: null,
              screeningTech: "2D",
              screeningType: "Regular",
              dubLanguage: null,
            },
          ],
        },
        error: null,
      });
    });

    const rows = await new QueryClient().fetchQuery(
      showtimeRangeQueryOptions({
        city: "Jerusalem",
        startDate: "2026-09-20",
        endDate: "2026-09-20",
        tmdbId: "101",
      }),
    );

    expect(new URL(requestUrl, "https://example.test").pathname).toBe(
      "/api/v1/showtimes",
    );
    expect(new URLSearchParams(requestUrl.split("?")[1]).get("tmdbId")).toBe(
      "101",
    );
    expect(requestSignal).toBeInstanceOf(AbortSignal);
    expect(rows[0]?.showtime).toBe("20:00");
  });

  it("returns no rows for inverted ranges without making an API request", async () => {
    const fetchMock = installFetch(() =>
      response({ data: { showtimes: [] }, error: null }));

    const rows = await new QueryClient().fetchQuery(
      showtimeRangeQueryOptions({
        city: "Jerusalem",
        startDate: "2026-09-20",
        endDate: "2026-09-19",
      }),
    );

    expect(rows).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it("merges a standalone cinematheque movie's next day without adding it to a catalog or broad coverage", () => {
  const standalone = movie();
  const date = "2026-11-27";
  const city = "Jerusalem";

  const merged = mergeMovieShowtimeRangeResult(
    standalone,
    { city, startDate: date, endDate: date },
    [
      {
        tmdbId: standalone.tmdbId,
        screeningCity: city,
        dateOfShowing: date,
        cinema: "Sam Spiegel Cinema",
        showtime: "20:00",
        englishHref: "https://tickets.example.test/booking",
        hebrewHref: null,
        screeningTech: "2D",
        screeningType: "Regular",
        dubLanguage: null,
      },
    ],
  );

  expect(
    getMovieShowtimeDays(standalone.tmdbId, city).find(
      (day) => day.date === date,
    ),
  ).toMatchObject({
    theaters: [
      { theater: "Sam Spiegel Cinema", showtimes: [{ time: "20:00" }] },
    ],
  });
  expect(selectBroadMovieShowtimeDays(merged, standalone.tmdbId)).toEqual([]);
  expect(
    queryClient.getQueryData(movieCatalogQueryKeys.collection("nowPlaying")),
  ).toBeUndefined();
  expect(
    queryClient.getQueryData(movieCatalogQueryKeys.collection("comingSoon")),
  ).toBeUndefined();
});

describe("isolated direct movie lookup", () => {
  it.each(["nowPlaying", "comingSoon"])(
    "uses the %s detail without filling either collection",
    async (mode) => {
      queryClient.setQueryData(["publicPagePublication"], "0");
      queryClient.setQueryData(directMoviePageKey("Ab1", "0"), {
        mode,
        movie: movie(),
      });
      const fetch = installFetch(() =>
        response({ data: { showtimes: [] }, error: null }));
      await loadAdditionalShowtimeDays("Jerusalem", 1, "101");
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch.mock.calls[0][0]).toContain("/showtimes?");
      expect(
        queryClient.getQueriesData({
          queryKey: ["movieCatalog", "collections"],
        }),
      ).toEqual([]);
    },
  );
  it("rejects a wrong owner, mode, code or publication", () => {
    const client = new QueryClient();
    client.setQueryData(["publicPagePublication"], "0");
    const key = directMoviePageKey("Ab1", "0");
    const detail = { mode: "nowPlaying", movie: movie() };
    client.setQueryData(key, { ...detail, mode: "invalid" });
    expect(directMovieForCode("Ab1", client)).toBeNull();
    client.setQueryData(key, { ...detail, movie: movie({ movieCode: "Cd2" }) });
    expect(directMovieForCode("Ab1", client)).toBeNull();
    client.setQueryData(key, detail);
    expect(directMovieForCode("Ab1", client)).toEqual(detail);
    expect(directMovieForCode("Ab1", new QueryClient())).toBeNull();
    client.setQueryData(["publicPagePublication"], "1");
    expect(directMovieForCode("Ab1", client)).toBeNull();
    const replacement = movie({ tmdbId: "202" });
    client.setQueryData(movieCatalogQueryKeys.collection("nowPlaying"), {
      publicationRevision: "0",
      moviesByCode: { Ab1: replacement },
      movies: [replacement],
    });
    expect(directMovieForCode("Ab1", client)).toBeNull();
    expect(findMovieByCode("Ab1", client)?.movie.tmdbId).toBe("202");
  });
});

describe("targeted movie days", () => {
  const day = (offset: number) => addCalendarDays(fixedAppDateString, offset)!;
  const range = (start: number, end: number) => ({
    city: "Jerusalem" as const,
    tmdbId: "101",
    startDate: day(start),
    endDate: day(end),
    publicationRevision: "0",
  });
  const row = (dateOfShowing: string) => ({
    tmdbId: "101",
    screeningCity: "Jerusalem",
    dateOfShowing,
    cinema: "Cinema City",
    showtime: "20:00",
    englishHref: "https://tickets.example",
    hebrewHref: null,
    screeningTech: "2D",
    screeningType: "Regular",
    dubLanguage: null,
  });
  beforeEach(() => {
    queryClient.setQueryData(["publicPagePublication"], "0");
    queryClient.setQueryData(directMoviePageKey("Ab1", "0"), {
      mode: "nowPlaying",
      movie: movie(),
    });
  });
  it.each([2, 90, 179, 180])(
    "preserves availability at offset %i, respecting the exclusive limit",
    async (offset) => {
      const calls: string[][] = [];
      const fetch = installFetch((input, init) => {
        if (init?.method === "POST") {
          expect(JSON.parse(String(init.body))).toEqual({
            kind: "window",
            tmdbId: "101",
            fromDate: day(0),
            city: "Jerusalem",
          });
          const through = day(Math.min(179, offset + 6));
          calls.push([day(7), through]);
          return response({
            data: {
              version: 2,
              through,
              showtimes: offset < 180 ? [row(day(offset))] : [],
            },
            error: null,
          });
        }
        const params = new URL(String(input), "https://example.test")
          .searchParams;
        const start = params.get("startDate")!,
          end = params.get("endDate")!;
        calls.push([start, end]);
        return response({
          data: {
            showtimes:
              day(offset) >= start && day(offset) <= end
                ? [row(day(offset))]
                : [],
          },
          error: null,
        });
      });
      queryClient.setQueryData(
        movieCatalogQueryKeys.showtimeCity("Jerusalem"),
        {
          ...createEmptyShowtimeCityData("Jerusalem"),
          targetedFetchedDatesByTmdbId: { "101": [day(0)] },
        },
      );
      await loadInitialMovieShowtimes("Jerusalem", "101", day(0));
      await loadInitialMovieShowtimes("Jerusalem", "101", day(0));
      expect(calls).toEqual(
        offset < 7
          ? [[day(1), day(6)]]
          : [
              [day(1), day(6)],
              [day(7), day(Math.min(179, offset + 6))],
            ],
      );
      expect(
        fetch.mock.calls.every(
          ([url, init]) =>
            init?.method === "POST" || String(url).includes("tmdbId=101"),
        ),
      ).toBe(true);
      expect(isMovieShowtimeDateLoaded("Jerusalem", "101", day(180))).toBe(
        false,
      );
      if (offset === 90)
        expect(isMovieShowtimeDateLoaded("Jerusalem", "101", day(97))).toBe(
          false,
        );
      const visible = getMovieShowtimeDays("101", "Jerusalem").filter(
        (x) => x.theaters.length,
      );
      expect(visible.map((x) => x.date)).toEqual(
        offset === 180 ? [] : [day(offset)],
      );
    },
  );
  it("keeps a deep linked day and only requests its missing neighbors on a legacy router", async () => {
    const calls: string[][] = [];
    queryClient.setQueryData(movieCatalogQueryKeys.showtimeCity("Jerusalem"), {
      ...createEmptyShowtimeCityData("Jerusalem"),
      targetedFetchedDatesByTmdbId: { "101": [day(90)] },
    });
    installFetch((input, init) => {
      if (init?.method === "POST")
        return new Response(
          JSON.stringify({
            data: null,
            error: {
              code: "not_found",
              message: "The requested API route was not found.",
            },
          }),
          { status: 404 },
        );
      const params = new URL(String(input), "https://example.test")
        .searchParams;
      calls.push([params.get("startDate")!, params.get("endDate")!]);
      return response({ data: { showtimes: [] }, error: null });
    });
    await loadInitialMovieShowtimes("Jerusalem", "101", day(90));
    expect(calls).toEqual([
      [day(0), day(6)],
      [day(7), day(89)],
      [day(91), day(179)],
    ]);
  });
  it("shares only overlapping days and keeps the other reader alive after cancellation", async () => {
    let finish!: () => void;
    const hold = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const signals: AbortSignal[] = [];
    const fetch = installFetch(async (input, init) => {
      signals.push(init?.signal as AbortSignal);
      await hold;
      return response({
        data: {
          showtimes: String(input).includes("startDate=" + day(0))
            ? [row(day(0)), row(day(5))]
            : [],
        },
        error: null,
      });
    });
    const week = showtimeRangeQueryOptions(range(0, 6));
    const pending = queryClient.fetchQuery(week).catch(() => null);
    const adjacent = queryClient.fetchQuery(
      showtimeRangeQueryOptions(range(5, 9)),
    );
    await queryClient.cancelQueries({ queryKey: week.queryKey, exact: true });
    expect(signals[0].aborted).toBe(false);
    finish();
    await pending;
    expect((await adjacent).map((x) => x.dateOfShowing)).toEqual([day(5)]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toContain("startDate=" + day(7));
  });
  it("isolates another film and city and rejects late results from a previous publication", async () => {
    let finish!: () => void;
    const hold = new Promise<void>((resolve) => {
      finish = resolve;
    });
    queryClient.setQueryData(directMoviePageKey("Cd2", "0"), {
      mode: "nowPlaying",
      movie: movie({ movieCode: "Cd2", tmdbId: "202" }),
    });
    const fetch = installFetch(async (input) => {
      if (String(input).includes("Jerusalem") && String(input).includes("101"))
        await hold;
      return response({ data: { showtimes: [] }, error: null });
    });
    const old = loadAdditionalShowtimeDays("Jerusalem", 7, "101");
    await Promise.all([
      loadAdditionalShowtimeDays("Haifa", 7, "101"),
      loadAdditionalShowtimeDays("Jerusalem", 7, "202"),
    ]);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(isMovieShowtimeDateLoaded("Jerusalem", "101", day(0))).toBe(false);
    expect(isMovieShowtimeDateLoaded("Haifa", "101", day(0))).toBe(true);
    queryClient.setQueryData(["publicPagePublication"], "1");
    finish();
    await expect(old).rejects.toMatchObject({ code: "publication_changed" });
    expect(
      queryClient.getQueryData(movieCatalogQueryKeys.showtimeCity("Jerusalem")),
    ).toBeUndefined();
  });
});
