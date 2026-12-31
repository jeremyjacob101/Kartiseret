import { addCalendarDays, buildMovieShowtimeShareUrl, encodeStructuredShowtimeShareCode, getJerusalemCinemaDate } from "@kartiseret/contracts/showtime-links";
import { DEFAULT_SHOWTIME_PREFERENCES } from "@kartiseret/contracts/showtime-preferences";
import { CINEMA_IDENTITIES } from "@kartiseret/contracts/cinema-identities";
import { parsePublicPageBootstrap } from "../../src/publicRenderBootstrap";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sampleMovie } from "../fixtures";

const mocks = vi.hoisted(() => ({
  template: "",
  getMovieCatalog: vi.fn(),
  getCinemathequeData: vi.fn(),
  getCinemathequeLinks: vi.fn(),
  getCinemaPageData: vi.fn(),
  getMovieByPermanentCode: vi.fn(),
  getMovieShowtimes: vi.fn(),
  getPublicTheaterData: vi.fn(),
  getShowtimeRange: vi.fn(),
  findShowtimeEligibilityCandidates: vi.fn(),
  getProductionPublicDataRepository: vi.fn(),
  withPublicationSnapshot: vi.fn(),
  readHomepageFeatured: vi.fn(),
  preloadPublicRenderer: vi.fn(),
  renderBuiltPublicApplication: vi.fn(),
  readProductionPagePreferences: vi.fn(),
  publicRouteRecords: new Map<
    string,
    {
      code: string;
      destinationKey: string;
      kind: "page" | "movie" | "cinema" | "city" | "share";
      destinationId: string;
      payload: Record<string, unknown>;
    }
  >(),
  publicRouteCounter: { value: 0 },
  readerPool: Symbol("reader"),
  allocationPool: Symbol("allocation"),
  registryPool: vi.fn(),
}));

vi.mock("@kartiseret/server/public-data", () => mocks);
vi.mock("@kartiseret/server/production", () => ({
  readProductionPagePreferences: mocks.readProductionPagePreferences,
}));
vi.mock("@kartiseret/server/public-production", () => ({
  getProductionPublicDataRepository: mocks.getProductionPublicDataRepository,
  getProductionDataRuntime: () => ({
    database: { db: {}, pool: mocks.readerPool },
    publicRoutePool: mocks.allocationPool,
  }),
}));
vi.mock("@kartiseret/server/page-routes", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@kartiseret/server/page-routes")>();
  const storeRoute = (
    input: import("@kartiseret/server/page-routes").PublicRouteInput,
  ) => {
    const existing = mocks.publicRouteRecords.get(input.destinationKey);
    if (existing) return existing;
    mocks.publicRouteCounter.value += 1;
    const route = {
      ...input,
      code: `r${mocks.publicRouteCounter.value.toString(36).padStart(7, "0")}`,
      payload: input.payload ?? {},
    };
    mocks.publicRouteRecords.set(route.destinationKey, route);
    return route;
  };
  return {
    ...actual,
    PostgresPublicRouteRegistry: class {
      constructor(pool: unknown) {
        mocks.registryPool(pool);
      }

      async getByCode(code: string) {
        return (
          [...mocks.publicRouteRecords.values()].find(
            (route) => route.code === code,
          ) ?? null
        );
      }
      async getOrCreate(
        input: import("@kartiseret/server/page-routes").PublicRouteInput,
      ) {
        return storeRoute(input);
      }
      async getOrCreateMany(
        inputs: readonly import("@kartiseret/server/page-routes").PublicRouteInput[],
      ) {
        return inputs.map(storeRoute);
      }
    },
  };
});
vi.mock("@kartiseret/server/homepage-featured", () => ({
  HomepageFeaturedService: class {
    readPublic = mocks.readHomepageFeatured;
    canCache = async () => true;
  },
}));
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  readFileSync: () =>
    mocks.template ||
    '<!doctype html><html lang="en"><head><!-- SEO_META_START --><title>base</title><!-- SEO_META_END --></head><body><div id="root"></div></body></html>',
}));
vi.mock("../../server/seo/renderer.js", () => ({
  preloadPublicRenderer: mocks.preloadPublicRenderer,
  renderBuiltPublicApplication: mocks.renderBuiltPublicApplication,
}));

const { default: dispatchSeoHandler, publicCatalogCachePolicy } =
  await import("../../server/seo/handler.js");

async function seoHandler(
  request: ReturnType<typeof createRequest>,
  response: ReturnType<typeof createResponse>,
): Promise<void> {
  await dispatchSeoHandler(request as never, response as never);
}

const cinema = CINEMA_IDENTITIES.find(
  (identity) => identity.displayName === "Cinema City Jerusalem",
)!;

function createTheater() {
  return {
    city: {
      name: cinema.city,
      altSpellings: [],
      latitude: 31.78,
      longitude: 35.2,
      zoomLayer: 10,
      neighboringCities: [],
    },
    chain: "Cinema City",
    address: "Derech Yitzhak Rabin 10",
    theaterName: cinema.displayName,
    location: cinema.locationKeys[0]!,
    lat: 31.78,
    lng: 35.2,
  };
}

function createResponse() {
  const response = {
    statusCode: 200,
    headers: new Map<string, string>(),
    body: "",
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      this.headers.set(name.toLowerCase(), String(value));
      return this;
    },
    send(body: unknown) {
      this.body = String(body);
      return this;
    },
  };
  return response;
}

function createRequest(url: string, query: Record<string, string> = {}) {
  return { url, query, headers: {} as Record<string, string> };
}

function catalog(
  movies: readonly (typeof sampleMovie)[] = [sampleMovie],
  mode: "nowPlaying" | "comingSoon" = "nowPlaying",
) {
  return {
    mode,
    movies: [...movies],
    movieCodesStatus: "ready",
  };
}

function theaterData() {
  return { theaters: [createTheater()], cities: [] };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.publicRouteRecords.clear();
  mocks.publicRouteCounter.value = 0;
  mocks.readHomepageFeatured.mockReset().mockResolvedValue(undefined);
  mocks.getProductionPublicDataRepository.mockReset().mockReturnValue({
    listInactiveMovieCodes: async () => [],
    listActiveCinemathequeMovieCodes: async () => [],
    findShowtimeEligibilityCandidates: mocks.findShowtimeEligibilityCandidates,
  });
  mocks.findShowtimeEligibilityCandidates.mockReset().mockResolvedValue([]);
  mocks.withPublicationSnapshot.mockImplementation(async (
    _repository: unknown,
    callback: (revision: string) => unknown,
  ) => callback("7"));
  mocks.getMovieCatalog.mockImplementation(async (_repository, mode) =>
    mode === "nowPlaying" ? catalog([sampleMovie], mode) : catalog([], mode));
  mocks.getCinemathequeLinks.mockResolvedValue([]);
  mocks.getCinemathequeData.mockResolvedValue({
    movies: [],
    movieCodesStatus: "ready",
    showtimes: [],
  });
  mocks.getMovieByPermanentCode.mockResolvedValue({
    movie: sampleMovie,
    isComingSoon: false,
  });
  mocks.getCinemaPageData.mockResolvedValue({
    id: cinema.id,
    displayName: cinema.displayName,
    city: cinema.city,
    address: "Derech Yitzhak Rabin 10",
    mapUrl: cinema.locationKeys[0],
    latitude: 31.78,
    longitude: 35.2,
    screenings: [],
  });
  mocks.renderBuiltPublicApplication.mockResolvedValue(
    '<div class="ssr-public-content"><h1>Rendered application</h1></div>',
  );
  mocks.getPublicTheaterData.mockResolvedValue(theaterData());
  mocks.getShowtimeRange.mockResolvedValue([]);
  mocks.getMovieShowtimes.mockResolvedValue([]);
});

describe("SEO request handler", () => {
  it.each([
    ["/api/page", "/giveaway", "/"],
    ["/api/localized-page", "/he/giveaway", "/he"],
    ["/api/private-localized-page", "/he/giveaway", "/he"],
  ])("redirects retired links on %s %s to the localized home", async (
    route,
    path,
    target,
  ) => {
    const response = createResponse();
    await seoHandler(createRequest(route, { path }), response);
    expect(response.statusCode).toBe(308);
    expect(response.headers.get("location")).toBe(target);
    expect(mocks.renderBuiltPublicApplication).not.toHaveBeenCalled();
    if (route.includes("private"))
      expect(response.headers.get("cache-control")).toContain("private");
  });

  it.each([
    ["/api/page", "/"],
    ["/api/page", "/movies"],
    ["/api/page", "/soons"],
    ["/api/page", "/showtimes"],
    ["/api/page", "/showtimes/jerusalem"],
    ["/api/page", "/cinematheques"],
    ["/api/localized-page", "/he"],
    ["/api/localized-page", "/he/movies"],
    ["/api/localized-page", "/he/showtimes"],
    ["/api/localized-page", "/he/showtimes/jerusalem"],
  ])("renders %s %s directly with a readable canonical", async (
    route,
    path,
  ) => {
    const response = createResponse();
    await seoHandler(createRequest(route, { path }), response);

    expect(response.statusCode).toBe(200);
    expect(response.headers.get("location")).toBeUndefined();
    expect(mocks.renderBuiltPublicApplication.mock.calls[0]?.[0]).toMatchObject(
      {
        pathname: path,
        language: route === "/api/localized-page" ? "he" : "en",
      },
    );
    expect(response.body).toContain(
      `rel="canonical" href="https://seret.site${path}"`,
    );
    expect(
      [...mocks.publicRouteRecords.values()].map(({ kind }) => kind),
    ).not.toContain("page");
    expect(
      [...mocks.publicRouteRecords.values()].map(({ kind }) => kind),
    ).not.toContain("city");
  });

  it.each([
    ["/api/page", "/index.html", "/"],
    ["/api/localized-page", "/he/index.html", "/he"],
  ])("redirects only the static index alias to %s %s", async (
    route,
    path,
    home,
  ) => {
    const response = createResponse();
    await seoHandler(createRequest(route, { path }), response);
    expect(response.statusCode).toBe(308);
    expect(response.headers.get("location")).toBe(home);
    expect(mocks.publicRouteRecords.size).toBe(0);
  });

  it("serves the readable license path as plain text", async () => {
    const response = createResponse();
    await seoHandler(
      createRequest("/api/page", { path: "/third-party-licenses.txt" }),
      response,
    );
    expect(mocks.preloadPublicRenderer).not.toHaveBeenCalled();
    expect(response.statusCode).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(mocks.publicRouteRecords.size).toBe(0);
  });

  it.each([
    ["/api/page", { path: "/user", linked: "1" }],
    ["/api/private-page", { path: "/user", tab: "tickets" }],
    [
      "/api/localized-page",
      { path: "/he", authError: "1", error: "account_not_linked" },
    ],
    ["/api/localized-page", { path: "/he/reset-password", token: "fixture" }],
  ])("serves account and callback URLs without redirects or caching", async (
    route,
    query,
  ) => {
    const response = createResponse();
    await seoHandler(createRequest(route, query), response);
    expect(response.statusCode).toBe(200);
    expect(response.headers.get("location")).toBeUndefined();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(mocks.publicRouteRecords.size).toBe(0);
  });

  it("renders opaque home callback routes against the home page while preserving callback state", async () => {
    const route = {
      code: "autherr0",
      destinationKey: "page:/:query:authError=1",
      kind: "page" as const,
      destinationId: "/?authError=1",
      payload: {},
    };
    mocks.publicRouteRecords.set(route.destinationKey, route);
    const response = createResponse();

    await seoHandler(
      createRequest("/api/route-code", { code: route.code }),
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(mocks.renderBuiltPublicApplication.mock.calls[0]?.[0]).toMatchObject(
      {
        pathname: `/${route.code}`,
        resolvedRoute: { renderPath: "/?authError=1" },
      },
    );
    expect(mocks.getMovieCatalog).toHaveBeenCalled();
  });

  it("reads homepage featured content before the catalog snapshot pins the pool", async () => {
    const featured = {
      data: {
        lineup: null,
        highlights: [],
        promotions: [],
        ranking: {
          asOf: "2026-11-22",
          localReleaseDates: { "101": "2026-11-20" },
          ticketedUpcomingIds: ["102"],
          revision: "7",
          refreshAt: Date.now() + 14400000,
        },
      },
      error: null,
    };
    mocks.readHomepageFeatured.mockResolvedValue(featured);
    const response = createResponse();

    await seoHandler(
      createRequest("/api/page?path=%2F", { path: "/" }),
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=10800, must-revalidate",
    );
    expect(response.headers.get("vercel-cache-tag")).toBe("public-catalog");
    const mixed = createResponse();
    mocks.readHomepageFeatured.mockResolvedValue({
      ...featured,
      data: {
        ...featured.data,
        ranking: { ...featured.data.ranking, revision: "6" },
      },
    });
    await seoHandler(
      createRequest("/api/page?path=%2F", { path: "/" }),
      mixed as never,
    );
    expect(mixed.headers.get("cache-control")).toBe("no-store");
    expect(mocks.preloadPublicRenderer).toHaveBeenCalledBefore(
      mocks.readHomepageFeatured,
    );
    expect(mocks.readHomepageFeatured).toHaveBeenCalledBefore(
      mocks.withPublicationSnapshot,
    );
    expect(mocks.renderBuiltPublicApplication.mock.calls[0]?.[0]).toMatchObject(
      {
        homepageFeatured: featured,
      },
    );
  });

  it("renders isolated account display state while retaining the anonymous cache path", async () => {
    const readMovieTreatments = vi.fn(async (cookie: string) => [
      {
        tmdbId: sampleMovie.tmdbId,
        title: sampleMovie.title,
        releaseYear: sampleMovie.year,
        treatment: cookie === "one" ? "remove" : "standard",
        hideBackdrop: cookie === "one",
      },
    ]);
    mocks.readProductionPagePreferences.mockImplementation(async (
      cookie: string,
    ) => {
      if (cookie === "invalid") throw new Error("expired");
      return {
        userId: cookie,
        preferences: {
          ratingSources: [],
          location: cookie === "one" ? "Tel Aviv" : "Haifa",
          language: "en",
          siteColor: cookie === "one" ? "#69b0e2" : "#63ae3d",
          hideReReleases: true,
          notificationDelivery: "email",
          showtimePreferences: DEFAULT_SHOWTIME_PREFERENCES,
        },
        readMovieTreatments: () => readMovieTreatments(cookie),
      };
    });
    async function render(cookie?: string) {
      const response = createResponse();
      const request = createRequest(
        cookie ? "/api/private-page" : "/api/page",
        { path: "/" },
      );
      if (cookie) request.headers.cookie = cookie;
      await seoHandler(request, response as never);
      expect(response.statusCode).toBe(200);
      expect(response.headers.get("content-security-policy")).toBe(
        "frame-ancestors 'none'",
      );
      return response;
    }
    const [first, second, anonymous, expired] = await Promise.all([
      render("one"),
      render("two"),
      render(),
      render("invalid"),
    ]);
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    expect(second.headers.get("cache-control")).toBe("private, no-store");
    expect(expired.headers.get("cache-control")).toBe("private, no-store");
    // A failed featured read must not poison the anonymous cache.
    expect(anonymous.headers.get("cache-control")).toBe("no-store");
    expect(anonymous.headers.has("vercel-cache-tag")).toBe(false);
    expect(first.headers.has("vercel-cache-tag")).toBe(false);
    expect(first.body).toContain('data-initial-site-color="#69b0e2"');
    expect(first.body).not.toContain("#63ae3d");
    expect(first.body).toContain('"location":"Tel Aviv"');
    expect(second.body).toContain('"location":"Haifa"');
    expect(first.body).toContain('"treatment":"remove"');
    expect(second.body).toContain('"treatment":"standard"');
    expect(second.body).not.toContain('"treatment":"remove"');
    expect(second.body).toContain('data-initial-site-color="#63ae3d"');
    expect(first.body).toContain('id="kartiseret-display"');
    expect(second.body).toContain('id="kartiseret-display"');
    expect(anonymous.body).not.toContain('id="kartiseret-display"');
    expect(expired.body).not.toContain('id="kartiseret-display"');
    expect(mocks.readProductionPagePreferences).toHaveBeenCalledTimes(3);
    expect(readMovieTreatments).toHaveBeenCalledTimes(2);
  });

  it("limits the public cache lifetime so cached cinema dates expire before rollover", () => {
    const nearRollover = publicCatalogCachePolicy(
      new Date("2026-11-26T22:56:00.000Z"),
    );
    expect(nearRollover).toEqual({
      cacheControl:
        "public, max-age=0, s-maxage=300, stale-while-revalidate=239",
      cacheTag: "public-catalog",
    });

    expect(
      publicCatalogCachePolicy(new Date("2026-03-26T22:56:00.000Z")),
    ).toEqual({
      cacheControl:
        "public, max-age=0, s-maxage=300, stale-while-revalidate=239",
      cacheTag: "public-catalog",
    });

    expect(
      publicCatalogCachePolicy(new Date("2026-11-26T23:04:59.000Z")),
    ).toEqual({ cacheControl: "no-store" });

    expect(
      publicCatalogCachePolicy(
        new Date("2026-11-26T23:04:50.000Z"),
        new Date("2026-11-26T23:05:10.000Z"),
      ),
    ).toEqual({ cacheControl: "no-store" });

    expect(
      publicCatalogCachePolicy(new Date("2026-11-26T23:05:00.000Z")),
    ).toEqual({
      cacheControl:
        "public, max-age=0, s-maxage=300, stale-while-revalidate=300",
      cacheTag: "public-catalog",
    });
  });

  it("allows production crawlers and blocks indexing on Vercel previews", async () => {
    const previousVercelEnvironment = process.env.VERCEL_ENV;
    try {
      process.env.VERCEL_ENV = "production";
      const productionResponse = createResponse();
      await seoHandler(
        createRequest("/api/robots", {}),
        productionResponse as never,
      );

      expect(productionResponse.statusCode).toBe(200);
      expect(productionResponse.headers.get("content-type")).toBe(
        "text/plain; charset=utf-8",
      );
      expect(productionResponse.body).toBe(
        "User-agent: *\nAllow: /\nSitemap: https://seret.site/sitemap.xml\n",
      );

      process.env.VERCEL_ENV = "preview";
      const previewResponse = createResponse();
      await seoHandler(
        createRequest("/api/robots", {}),
        previewResponse as never,
      );
      expect(previewResponse.body).toBe("User-agent: *\nDisallow: /\n");
    } finally {
      if (previousVercelEnvironment === undefined) {
        delete process.env.VERCEL_ENV;
      } else {
        process.env.VERCEL_ENV = previousVercelEnvironment;
      }
    }
  });

  it("serves permanent movie HTML with a short canonical and verified cinema links", async () => {
    const date = getJerusalemCinemaDate();
    mocks.getMovieShowtimes.mockResolvedValue([
      {
        tmdbId: sampleMovie.tmdbId,
        screeningCity: "Jerusalem",
        dateOfShowing: date,
        cinema: "Cinema City",
        showtime: "23:59",
        englishHref: "https://tickets.example.test/showtime",
        hebrewHref: null,
        screeningTech: "2D",
        screeningType: "Regular",
        dubLanguage: null,
      },
    ]);
    const response = createResponse();

    await seoHandler(
      createRequest("/api/movie?routeCode=Ab1", { routeCode: "Ab1" }),
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(mocks.getMovieCatalog).not.toHaveBeenCalled();
    expect(mocks.renderBuiltPublicApplication.mock.calls[0]?.[0]).toMatchObject(
      {
        catalogs: { nowPlaying: undefined, comingSoon: undefined },
        movieDetail: { movie: sampleMovie, mode: "nowPlaying" },
      },
    );
    expect(mocks.getMovieShowtimes).toHaveBeenCalledOnce();
    expect(mocks.getPublicTheaterData).toHaveBeenCalledOnce();
    expect(response.body).toContain('data-ssr="true"');
    expect(response.body).toContain("Rendered application");
    expect(response.body).not.toContain("seo-content");
    expect(mocks.renderBuiltPublicApplication).toHaveBeenCalledOnce();
  });

  it.each([
    ["/api/route-code", { code: "movie000" }],
    ["/api/localized-page", { path: "/he/movie000" }],
  ])("retires plain movie aliases through %s", async (route, query) => {
    mocks.publicRouteRecords.set("movie-code:Ab1", {
      code: "movie000",
      destinationKey: "movie-code:Ab1",
      kind: "movie",
      destinationId: "Ab1",
      payload: {},
    });
    const response = createResponse();

    await seoHandler(createRequest(route, query), response);

    expect(mocks.registryPool).toHaveBeenCalledExactlyOnceWith(
      mocks.readerPool,
    );
    expect(response.statusCode).toBe(404);
    expect(response.headers.get("location")).toBeUndefined();
    expect(mocks.renderBuiltPublicApplication).not.toHaveBeenCalled();
  });

  it("preserves stored share state and points its canonical at the movie", async () => {
    const date = addCalendarDays(getJerusalemCinemaDate(), 2)!;
    const route = {
      code: "share000",
      destinationKey: "share:test",
      kind: "share" as const,
      destinationId: "Ab1",
      payload: { movieCode: "Ab1", city: "Haifa", date, filterMask: 1 },
    };
    mocks.publicRouteRecords.set(route.destinationKey, route);
    const response = createResponse();

    await seoHandler(
      createRequest("/api/route-code", { code: route.code }),
      response,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain(
      'rel="canonical" href="https://seret.site/Ab1"',
    );
    expect(mocks.renderBuiltPublicApplication.mock.calls[0]?.[0]).toMatchObject(
      {
        pathname: "/share000",
        resolvedRoute: { route },
      },
    );
  });

  it("returns 404 for a stored share after its short code is reassigned", async () => {
    const route = {
      code: "share000",
      destinationKey: "share:pinned",
      kind: "share" as const,
      destinationId: "Ab1",
      payload: {
        movieCode: "Ab1",
        tmdbId: "987",
        city: "Haifa",
        date: addCalendarDays(getJerusalemCinemaDate(), 2)!,
        filterMask: 1,
      },
    };
    mocks.publicRouteRecords.set(route.destinationKey, route);
    const response = createResponse();
    await seoHandler(
      createRequest("/api/route-code", { code: route.code }),
      response,
    );
    expect(response.statusCode).toBe(404);
    expect(mocks.renderBuiltPublicApplication).not.toHaveBeenCalled();
  });

  it("renders structured movie shares directly without allocating an opaque route", async () => {
    const date = addCalendarDays(getJerusalemCinemaDate(), 140)!;
    const routeCode = encodeStructuredShowtimeShareCode({
      movieCode: "Ab1",
      city: "Haifa",
      date,
      filterMask: 45120,
    })!;
    const response = createResponse();

    await seoHandler(
      createRequest(`/api/legacy-movie?routeCode=${routeCode}`, {
        routeCode,
      }),
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers.get("location")).toBeUndefined();
    expect(mocks.renderBuiltPublicApplication).toHaveBeenCalledOnce();
    expect(mocks.renderBuiltPublicApplication.mock.calls[0]?.[0]).toMatchObject(
      {
        pathname: `/${routeCode}`,
        targetedMovieShowtimes: {
          city: "Haifa",
          date,
          tmdbId: sampleMovie.tmdbId,
        },
      },
    );
  });

  it("keeps the general showtimes SEO Israel-wide while retaining the Jerusalem UI default", async () => {
    const response = createResponse();

    await seoHandler(
      createRequest("/api/page?path=%2Fshowtimes", { path: "/showtimes" }),
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain(
      "<title>Movie showtimes in Israel — Now Playing | Kartiseret</title>",
    );
    const bootstrap = mocks.renderBuiltPublicApplication.mock.calls[0]?.[0];
    const publicPath = "/showtimes";
    expect(response.body).toContain(
      `<link rel="canonical" href="https://seret.site${publicPath}" />`,
    );
    expect(bootstrap).toMatchObject({
      version: 2,
      pathname: publicPath,
      citySchedule: { national: true, city: "Jerusalem" },
    });
    expect(bootstrap).not.toHaveProperty("catalogs");
    expect(mocks.getMovieCatalog).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "nowPlaying",
    );
    expect(parsePublicPageBootstrap(bootstrap)).toMatchObject({
      showtimeCity: {
        city: "Jerusalem",
        endDate: addCalendarDays(getJerusalemCinemaDate(), 6),
      },
      cityProjection: {
        endDate: addCalendarDays(getJerusalemCinemaDate(), 14),
      },
    });
  });

  it.each([
    ["/movies", "nowPlaying", "comingSoon"],
    ["/soons", "comingSoon", "nowPlaying"],
  ])("prepares only the requested catalog for %s", async (
    path,
    requested,
    omitted,
  ) => {
    const response = createResponse();
    await seoHandler(createRequest("/api/page", { path }), response as never);

    expect(response.statusCode).toBe(200);
    expect(mocks.getMovieCatalog).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      requested,
    );
    expect(mocks.getPublicTheaterData).not.toHaveBeenCalled();
    const bootstrap = mocks.renderBuiltPublicApplication.mock.calls[0]?.[0];
    expect(bootstrap.catalogs[requested]).toBeDefined();
    expect(bootstrap.catalogs[omitted]).toBeUndefined();
  });

  it("checks national eligibility once without fetching other cities' display rows", async () => {
    const date = addCalendarDays(getJerusalemCinemaDate(), 1)!;
    mocks.findShowtimeEligibilityCandidates.mockResolvedValue([
      {
        tmdbId: Number(sampleMovie.tmdbId),
        screeningCity: "Tel Aviv",
        dateOfShowing: date,
        cinema: "Cinema City",
        showtime: "19:30",
        isCinematheque: false,
      },
    ]);
    const response = createResponse();

    await seoHandler(
      createRequest("/api/page", { path: "/showtimes" }),
      response as never,
    );

    expect(response.headers.get("x-robots-tag")).toBe("index, follow");
    expect(mocks.findShowtimeEligibilityCandidates).toHaveBeenCalledTimes(1);
    expect(mocks.getShowtimeRange).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        city: "Jerusalem",
        endDate: addCalendarDays(getJerusalemCinemaDate(), 14),
      }),
    );
    expect(mocks.renderBuiltPublicApplication.mock.calls[0]?.[0]).toMatchObject(
      {
        citySchedule: { city: "Jerusalem", screeningCount: 0, national: true },
      },
    );
  });

  it("restores just the national week without reverting explicit cities", async () => {
    vi.stubEnv("KARTISERET_NATIONAL_BOOTSTRAP", "v1");
    try {
      await seoHandler(
        createRequest("/api/localized-page", { path: "/he/showtimes" }),
        createResponse(),
      );
      await seoHandler(
        createRequest("/api/page", { path: "/showtimes/netanya" }),
        createResponse(),
      );
      expect(
        mocks.renderBuiltPublicApplication.mock.calls[0]?.[0],
      ).toMatchObject({
        version: 1,
        pathname: "/he/showtimes",
        catalogs: {
          nowPlaying: { mode: "nowPlaying" },
          comingSoon: { mode: "comingSoon" },
        },
        showtimeCity: {
          city: "Jerusalem",
          endDate: addCalendarDays(getJerusalemCinemaDate(), 6),
        },
      });
      expect(
        mocks.renderBuiltPublicApplication.mock.calls[1]?.[0],
      ).toMatchObject({ version: 2, citySchedule: { city: "Netanya" } });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("serves city showtimes with local metadata, a self canonical, and seeded listings", async () => {
    const date = addCalendarDays(getJerusalemCinemaDate(), 1)!;
    mocks.getShowtimeRange.mockImplementation(async (_repository, range) =>
      range.city === "Tel Aviv"
        ? [
            {
              tmdbId: sampleMovie.tmdbId,
              screeningCity: "Tel Aviv",
              dateOfShowing: date,
              cinema: "Cinema City",
              showtime: "19:30",
              englishHref: null,
              hebrewHref: null,
              screeningTech: "2D",
              screeningType: "Regular",
              dubLanguage: null,
            },
          ]
        : []);
    const response = createResponse();

    await seoHandler(
      createRequest("/api/page?path=%2Fshowtimes%2Ftel-aviv", {
        path: "/showtimes/tel-aviv",
      }),
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain(
      "<title>Movie showtimes in Tel Aviv — Now Playing | Kartiseret</title>",
    );
    expect(response.headers.get("x-robots-tag")).toBe("index, follow");
    const bootstrap = mocks.renderBuiltPublicApplication.mock.calls[0]?.[0];
    const publicPath = "/showtimes/tel-aviv";
    expect(response.body).toContain(
      `<link rel="canonical" href="https://seret.site${publicPath}" />`,
    );
    expect(bootstrap).toMatchObject({
      version: 2,
      citySchedule: { screeningCount: 1 },
    });
    expect(bootstrap).not.toHaveProperty("catalogs");
    expect(mocks.getMovieCatalog).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      "nowPlaying",
    );
    expect(parsePublicPageBootstrap(bootstrap)).toMatchObject({
      pathname: publicPath,
      showtimeCity: {
        city: "Tel Aviv",
        showtimes: [{ screeningCity: "Tel Aviv" }],
      },
    });
  });

  it("keeps later-only screenings out of week-one indexing", async () => {
    const date = addCalendarDays(getJerusalemCinemaDate(), 7)!;
    mocks.getShowtimeRange.mockResolvedValue([
      {
        tmdbId: sampleMovie.tmdbId,
        screeningCity: "Tel Aviv",
        dateOfShowing: date,
        cinema: "Cinema City",
        showtime: "19:30",
        englishHref: null,
        hebrewHref: null,
        screeningTech: "2D",
        screeningType: "Regular",
        dubLanguage: null,
      },
    ]);
    const response = createResponse();
    await seoHandler(
      createRequest("/api/page", { path: "/showtimes/tel-aviv" }),
      response as never,
    );
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const parsed = parsePublicPageBootstrap(
      mocks.renderBuiltPublicApplication.mock.calls[0]?.[0],
    );
    expect(parsed?.showtimeCity?.showtimes).toEqual([]);
    expect(parsed?.cityProjection?.showtimes).toHaveLength(1);
  });

  it("can restore the original city week and both catalogs independently", async () => {
    vi.stubEnv("KARTISERET_CITY_BOOTSTRAP", "v1");
    try {
      const response = createResponse();
      await seoHandler(
        createRequest("/api/page", { path: "/showtimes/netanya" }),
        response as never,
      );
      expect(response.statusCode).toBe(200);
      expect(
        mocks.renderBuiltPublicApplication.mock.calls[0]?.[0],
      ).toMatchObject({
        version: 1,
        catalogs: {
          nowPlaying: { mode: "nowPlaying" },
          comingSoon: { mode: "comingSoon" },
        },
        showtimeCity: {
          city: "Netanya",
          endDate: addCalendarDays(getJerusalemCinemaDate(), 6),
        },
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("returns valid but empty city views as noindex and rejects unknown city slugs", async () => {
    const emptyResponse = createResponse();
    await seoHandler(
      createRequest("/api/page?path=%2Fshowtimes%2Fhaifa", {
        path: "/showtimes/haifa",
      }),
      emptyResponse as never,
    );

    const invalidResponse = createResponse();
    await seoHandler(
      createRequest("/api/page?path=%2Fshowtimes%2Fnot-a-city", {
        path: "/showtimes/not-a-city",
      }),
      invalidResponse as never,
    );

    expect(emptyResponse.statusCode).toBe(200);
    expect(emptyResponse.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(invalidResponse.statusCode).toBe(404);
  });

  it("renders published screenings without inventing booking links", async () => {
    const date = getJerusalemCinemaDate();
    mocks.getMovieShowtimes.mockResolvedValue([
      {
        tmdbId: sampleMovie.tmdbId,
        screeningCity: "Jerusalem",
        dateOfShowing: date,
        cinema: "Unmapped Cinema",
        showtime: "23:59",
        englishHref: null,
        hebrewHref: null,
        screeningTech: "2D",
        screeningType: "Regular",
        dubLanguage: null,
      },
    ]);
    const response = createResponse();

    await seoHandler(
      createRequest("/api/movie?routeCode=Ab1", { routeCode: "Ab1" }),
      response as never,
    );

    expect(response.statusCode).toBe(200);
    const bootstrap = mocks.renderBuiltPublicApplication.mock.calls[0]?.[0];
    expect(bootstrap?.pathname).toBe("/Ab1");
    expect(bootstrap?.resolvedRoute).toBeUndefined();
    expect(bootstrap?.showtimeCity).toBeUndefined();
    expect(bootstrap?.targetedMovieShowtimes?.showtimes[0]).toMatchObject({
      cinema: "Unmapped Cinema",
      dateOfShowing: date,
      showtime: "23:59",
      englishHref: null,
    });
  });

  it("bootstraps an explicit far-ahead Tel Aviv movie date for direct entry", async () => {
    const today = getJerusalemCinemaDate();
    const date = addCalendarDays(today, 75)!;
    const routeCode = new URL(
      buildMovieShowtimeShareUrl({
        movieCode: "Ab1",
        city: "Tel Aviv",
        date: today,
        filterMask: 45120,
      })!,
    ).pathname.slice(1);
    mocks.getMovieShowtimes.mockResolvedValue([
      {
        tmdbId: sampleMovie.tmdbId,
        screeningCity: "Tel Aviv",
        dateOfShowing: date,
        cinema: "Cinema City",
        showtime: "19:30",
        englishHref: null,
        hebrewHref: null,
        screeningTech: "2D",
        screeningType: "Regular",
        dubLanguage: null,
      },
    ]);
    const redirectResponse = createResponse();

    await seoHandler(
      createRequest(`/api/movie?routeCode=${routeCode}&date=${date}`, {
        routeCode,
        date,
      }),
      redirectResponse,
    );

    expect(redirectResponse.statusCode).toBe(308);
    const location = redirectResponse.headers.get("location");
    expect(location).toMatch(/^\/[a-z0-9]{8}$/);
    expect(mocks.registryPool).toHaveBeenCalledExactlyOnceWith(
      mocks.allocationPool,
    );
    const response = createResponse();
    await seoHandler(
      createRequest("/api/route-code", { code: location!.slice(1) }),
      response,
    );
    expect(mocks.registryPool).toHaveBeenNthCalledWith(2, mocks.readerPool);
    expect(response.statusCode).toBe(200);
    const bootstrap = mocks.renderBuiltPublicApplication.mock.calls[0]?.[0];
    expect(bootstrap?.pathname).toMatch(/^\/[a-z0-9]{8}$/);
    expect(bootstrap?.resolvedRoute).toMatchObject({
      route: {
        kind: "share",
        destinationId: "Ab1",
        payload: { city: "Tel Aviv", date, filterMask: 45120 },
      },
    });
    expect(bootstrap?.resolvedRoute?.renderPath).toContain(`date=${date}`);
    expect(bootstrap?.targetedMovieShowtimes).toMatchObject({
      city: "Tel Aviv",
      date,
      tmdbId: sampleMovie.tmdbId,
    });
  });

  it("serves verified cinema pages with cinematheque screenings and movie shortlinks", async () => {
    const cinemaTheater = CINEMA_IDENTITIES.find(
      (identity) => identity.displayName === "Jerusalem Cinematheque",
    )!;
    const data = {
      ...theaterData(),
      theaters: [
        {
          ...createTheater(),
          chain: "Cinematheque",
          theaterName: cinemaTheater.displayName,
          location: cinemaTheater.locationKeys[0]!,
        },
      ],
    };
    mocks.getPublicTheaterData.mockResolvedValue(data);
    mocks.getCinemaPageData.mockResolvedValue({
      id: cinemaTheater.id,
      displayName: cinemaTheater.displayName,
      city: cinemaTheater.city,
      address: "1 Cinema Street",
      mapUrl: cinemaTheater.locationKeys[0],
      latitude: 31.78,
      longitude: 35.2,
      screenings: [
        {
          movie: sampleMovie,
          screening: {
            tmdbId: sampleMovie.tmdbId,
            screeningCity: "Jerusalem",
            dateOfShowing: addCalendarDays(getJerusalemCinemaDate(), 1)!,
            cinema: "Jerusalem Cinematheque",
            showtime: "20:00",
            englishHref: null,
            hebrewHref: null,
            screeningTech: "35mm",
            screeningType: "Film",
            dubLanguage: null,
          },
        },
      ],
    });
    const response = createResponse();

    await seoHandler(
      createRequest("/api/localized-page", {
        path: "/he/cinemas/jerusalem-cinematheque",
      }),
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(mocks.getPublicTheaterData).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      cinemaTheater.locationKeys,
    );
    expect(mocks.getCinemaPageData).toHaveBeenCalledWith(
      expect.anything(),
      cinemaTheater.id,
      expect.any(Date),
      expect.any(Promise),
    );
    expect(mocks.getMovieCatalog).toHaveBeenCalledTimes(2);
    expect(mocks.renderBuiltPublicApplication.mock.calls[0]?.[0]).toMatchObject(
      {
        pathname: "/he/cinemas/jerusalem-cinematheque",
        cinema: { displayName: cinemaTheater.displayName },
      },
    );
  });

  it("retires old opaque cinema URLs", async () => {
    const route = {
      code: "cinema00",
      destinationKey: `cinema:${cinema.id}`,
      kind: "cinema" as const,
      destinationId: cinema.id,
      payload: {},
    };
    mocks.publicRouteRecords.set(route.destinationKey, route);
    const response = createResponse();

    await seoHandler(
      createRequest("/api/route-code", { code: route.code }),
      response as never,
    );

    expect(response.statusCode).toBe(404);
    expect(response.headers.get("location")).toBeUndefined();
    expect(mocks.renderBuiltPublicApplication).not.toHaveBeenCalled();
  });

  it("publishes cinematheque-only movie codes as public movie links", async () => {
    mocks.getMovieCatalog.mockImplementation(async (_repository, mode) =>
      catalog([], mode));
    mocks.getCinemathequeData.mockResolvedValue({
      movies: [sampleMovie],
      movieCodesStatus: "ready",
      showtimes: [],
    });
    const response = createResponse();

    await seoHandler(
      createRequest("/api/page?path=%2Fcinematheques", {
        path: "/cinematheques",
      }),
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBe("index, follow");
    expect(mocks.renderBuiltPublicApplication.mock.calls[0]?.[0]).toMatchObject(
      { cinematheques: { data: { movies: [sampleMovie] } } },
    );
  });

  it.each(["/cinematheques", "/he/cinematheques"])(
    "skips both commercial collections for %s",
    async (path) => {
      const response = createResponse();
      await seoHandler(
        createRequest(
          path.startsWith("/he/") ? "/api/localized-page" : "/api/page",
          { path },
        ),
        response,
      );
      expect(response.statusCode).toBe(200);
      expect(mocks.getMovieCatalog).not.toHaveBeenCalled();
      expect(
        mocks.renderBuiltPublicApplication.mock.calls[0]?.[0],
      ).toMatchObject({
        version: 2,
        pathname: path,
        program: { movies: [], links: [] },
      });
    },
  );
  it("restores the original program reader and both collections on request", async () => {
    vi.stubEnv("KARTISERET_CINEMATHEQUES_BOOTSTRAP", "v1");
    try {
      const response = createResponse();
      await seoHandler(
        createRequest("/api/page", { path: "/cinematheques" }),
        response,
      );
      expect(mocks.getMovieCatalog).toHaveBeenCalledTimes(2);
      expect(mocks.getCinemathequeLinks).not.toHaveBeenCalled();
      expect(
        mocks.renderBuiltPublicApplication.mock.calls[0]?.[0],
      ).toMatchObject({ version: 1, cinematheques: { data: { movies: [] } } });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("returns uncached 404s for invalid short codes and unknown cinema identities", async () => {
    const invalidMovie = createResponse();
    await seoHandler(
      createRequest("/api/movie?routeCode=%3F%3F", { routeCode: "??" }),
      invalidMovie as never,
    );
    const unknownCinema = createResponse();
    await seoHandler(
      createRequest("/api/cinema?cinemaId=Unknown12345", {
        cinemaId: "Unknown12345",
      }),
      unknownCinema as never,
    );

    expect(invalidMovie.statusCode).toBe(404);
    expect(invalidMovie.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(invalidMovie.headers.get("cache-control")).toBe("no-store");
    expect(unknownCinema.statusCode).toBe(404);
  });

  it("lets obsolete /c cinema URLs fall through to the normal not-found response", async () => {
    const response = createResponse();
    const oldCinemaPath = `/c/${cinema.id}`;

    await seoHandler(
      createRequest("/api/not-found?path=%2Fc%2Fold-cinema", {
        path: oldCinemaPath,
      }),
      response as never,
    );

    expect(response.statusCode).toBe(404);
    expect(response.headers.get("location")).toBeUndefined();
    expect(response.body).toContain("Page not found");
    expect(mocks.getCinemaPageData).not.toHaveBeenCalled();
  });

  it("returns temporary failures without caching when public data is unavailable", async () => {
    mocks.getProductionPublicDataRepository.mockImplementation(() => {
      throw new Error("database unavailable");
    });
    const response = createResponse();

    await seoHandler(
      createRequest("/api/movie?routeCode=Ab1", { routeCode: "Ab1" }),
      response as never,
    );

    expect(response.statusCode).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("builds a fixed-origin sitemap without request-host or encoded selection URLs", async () => {
    mocks.getProductionPublicDataRepository.mockReturnValue({
      findShowtimeEligibilityCandidates:
        mocks.findShowtimeEligibilityCandidates,
      listInactiveMovieCodes: async () => [],
      listActiveCinemathequeMovieCodes: vi.fn().mockResolvedValue(["Cq3"]),
    });
    const date = addCalendarDays(getJerusalemCinemaDate(), 1)!;
    const laterDate = addCalendarDays(getJerusalemCinemaDate(), 20)!;
    mocks.findShowtimeEligibilityCandidates.mockResolvedValue(
      [cinema.city, "Tel Aviv"].map((city) => ({
        tmdbId: Number(sampleMovie.tmdbId),
        screeningCity: city,
        dateOfShowing: city === cinema.city ? date : laterDate,
        cinema: cinema.displayName,
        showtime: "19:30",
        isCinematheque: false,
      })),
    );
    const response = createResponse();
    const request = createRequest("/api/sitemap", {});
    request.headers.host = "attacker.example";

    await seoHandler(request, response as never);

    expect(response.statusCode).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/xml; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("vercel-cache-tag")).toBe(false);
    const urls = [...response.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (match) => match[1],
    );
    expect(urls).toContain("https://seret.site/Ab1");
    expect(urls).toContain("https://seret.site/Cq3");
    expect(mocks.publicRouteRecords.size).toBe(0);
    expect(urls).toEqual(
      expect.arrayContaining([
        "https://seret.site/",
        "https://seret.site/movies",
        "https://seret.site/showtimes",
        "https://seret.site/showtimes/jerusalem",
      ]),
    );
    expect(urls.every((url) => url?.startsWith("https://seret.site/"))).toBe(
      true,
    );
    expect(
      [...mocks.publicRouteRecords.values()].every(
        ({ kind }) => kind !== "page" && kind !== "city",
      ),
    ).toBe(true);
    expect(response.body).not.toContain("/c/");
    expect(response.body).not.toContain("attacker.example");
    expect(response.body).not.toContain("?filter=");
  });

  it("fails closed on partial program data, missing database or snapshot timeout", async () => {
    vi.useFakeTimers();
    try {
      mocks.getCinemathequeData.mockResolvedValueOnce({
        movies: [],
        showtimes: [],
        movieCodesStatus: "partial",
      });
      for (const mode of ["partial", "database", "timeout"]) {
        if (mode === "database")
          mocks.getProductionPublicDataRepository.mockImplementationOnce(() => {
            throw Error("offline");
          });
        if (mode === "timeout")
          mocks.withPublicationSnapshot.mockImplementationOnce(
            () => new Promise(() => {}),
          );
        const response = createResponse();
        const result = seoHandler(
          createRequest("/api/sitemap", {}),
          response as never,
        );
        await vi.advanceTimersByTimeAsync(26000);
        await result;
        expect(response.statusCode, mode).toBe(503);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.body).not.toContain("<urlset");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps robots independent of a database outage", async () => {
    mocks.getProductionPublicDataRepository.mockImplementationOnce(() => {
      throw Error("offline");
    });
    const response = createResponse();
    await seoHandler(createRequest("/api/robots", {}), response as never);
    expect(response.statusCode).toBe(200);
    expect(mocks.getProductionPublicDataRepository).not.toHaveBeenCalled();
  });

  it("returns an uncached sitemap failure when movie code data is incomplete", async () => {
    mocks.getMovieCatalog.mockResolvedValue({
      movies: [],
      movieCodesStatus: "failed",
    });
    const response = createResponse();

    await seoHandler(createRequest("/api/sitemap", {}), response as never);

    expect(response.statusCode).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("uses the permanent short movie URL as encoded-page canonical", async () => {
    const response = createResponse();
    const encodedUrl = buildMovieShowtimeShareUrl({
      movieCode: "Ab1",
      city: "Haifa",
      date: addCalendarDays(getJerusalemCinemaDate(), 2)!,
      filterMask: 1,
    })!;
    const encodedCode = new URL(encodedUrl).pathname.slice(1);

    await seoHandler(
      createRequest(`/api/movie?routeCode=${encodedCode}`, {
        routeCode: encodedCode,
      }),
      response as never,
    );

    expect(mocks.getMovieByPermanentCode).toHaveBeenCalledWith(
      expect.anything(),
      "Ab1",
    );
  });
});

if (process.env.P00_CAPTURE) {
  it("captures the frozen P00 control", async () => {
    const modulePath = "./p00Capture.mjs";
    const { capture } = await import(modulePath);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await capture({
        mocks,
        sampleMovie,
        createTheater,
        createRequest,
        createResponse,
        seoHandler,
        setTime: vi.setSystemTime,
      });
    } finally {
      mocks.template = "";
      vi.useRealTimers();
    }
  }, 90_000);
}

describe("P03 public route decisions", () => {
  it.each([
    ["/api/page", "/movies", 200, "index, follow"],
    ["/api/localized-page", "/he/movies", 200, "index, follow"],
    ["/api/page", "/showtimes/tel-aviv", 200, "noindex, nofollow"],
    ["/api/localized-page", "/he/showtimes/tel-aviv", 200, "noindex, nofollow"],
    ["/api/page", "/showtimes/not-a-city", 404, "noindex"],
    ["/api/not-found", "/c/retired", 404, "noindex, nofollow"],
    ["/api/page", "/user", 200, "noindex, nofollow"],
  ] as const)("checks %s %s with a date and filters", async (
    endpoint,
    path,
    status,
    robots,
  ) => {
    const response = createResponse();
    const query = {
      path,
      date: "2026-12-31",
      filterMask: "1",
      excludeCinemas: "test",
    };
    await seoHandler(
      createRequest(endpoint + "?" + new URLSearchParams(query), query),
      response,
    );
    expect(response.statusCode).toBe(status);
    expect(response.headers.get("location")).toBeUndefined();
    expect(response.headers.get("x-robots-tag")).toBe(robots);
    if (response.headers.get("content-type")?.startsWith("text/plain")) {
      expect(response.body).not.toContain("<meta");
    } else {
      expect(response.body.match(/name="robots"/g)).toHaveLength(1);
      expect(response.body).toContain(`name="robots" content="${robots}"`);
    }
    if (status === 200 && path !== "/user") {
      expect(response.body.match(/rel="canonical"/g)).toHaveLength(1);
      expect(response.body).toContain(
        `rel="canonical" href="https://seret.site${path}"`,
      );
    } else if (status === 404)
      expect(response.body).not.toContain('rel="canonical"');
  });
});
