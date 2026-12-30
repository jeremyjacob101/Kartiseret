import { showtimeCityQueryOptions, fixedAppDateString, setAppRenderInstant, loadAdditionalShowtimeDays, movieCatalogQueryKeys, findMovieByCode, type ShowtimeCityData } from "../../src/data/movieCatalog";
import { parsePublicPageBootstrap, seedPublicPageQueries } from "../../src/publicRenderBootstrap";
import { cityArtworkSet, type PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { compactProgramDocument, compactCityDocument } from "../../server/seo/compactCity";
import { queryClient } from "../../src/lib/queryClient";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { sampleMovie } from "../fixtures";

const renderedAt = "2026-11-03T10:00:00.000Z";
const imageSrc = "/api/images/v1/poster/" + "b".repeat(64) + "/342.webp";
const movie = {
  ...sampleMovie,
  imageSrc,
  imageSrcSet: cityArtworkSet(imageSrc),
  hebrewPosterSrcSet: "custom-variant 3x",
};
const second = { ...sampleMovie, tmdbId: "202", movieCode: "B02" };
const inactive = {
  ...sampleMovie,
  tmdbId: "304",
  movieCode: "B03",
  year: 1980,
};
const row = {
  tmdbId: movie.tmdbId,
  screeningCity: "Netanya",
  dateOfShowing: "2026-11-03",
  cinema: "Cinema City",
  showtime: "19:30",
  englishHref: "https://tickets.example.test/order",
  hebrewHref: "https://tickets.example.test/he",
  screeningTech: "2D",
  screeningType: "Regular",
  dubLanguage: null,
};
function page(): PublicPageBootstrap {
  return {
    version: 1,
    publicationRevision: "9",
    renderedAt,
    pathname: "/showtimes/netanya",
    theaters: { cities: [], theaters: [] },
    catalogs: {
      nowPlaying: {
        mode: "nowPlaying",
        publicationRevision: "9",
        movies: [second, inactive, movie],
        movieCodesStatus: "ready",
      },
    },
    showtimeCity: {
      city: "Netanya",
      startDate: "2026-11-03",
      endDate: "2026-11-17",
      showtimes: [
        row,
        {
          ...row,
          tmdbId: "404",
          dateOfShowing: "2026-11-09",
          cinema: "Cinematheque",
        },
        { ...row, tmdbId: "202", dateOfShowing: "2026-11-10" },
        { ...row, tmdbId: "202", dateOfShowing: "2026-11-17" },
      ],
    },
  };
}
const wire = () =>
  JSON.parse(JSON.stringify(compactCityDocument(page()))) as NonNullable<
    ReturnType<typeof compactCityDocument>
  >;
const key = movieCatalogQueryKeys.showtimeCity("Netanya", "9");
describe("compact city schedule", () => {
  it.each(["en", "he"])(
    "round trips %s booking links, rankings, images and program identities",
    (lang) => {
      const input = page();
      if (lang === "he") input.pathname = "/he" + input.pathname;
      const doc = compactCityDocument(input)!;
      expect(doc.language).toBe(lang);
      expect(doc.citySchedule.outsideNowPlaying).toEqual(["404"]);
      expect(doc.citySchedule.movies[1]?.imageSrcSet).toBe(true);
      const result = parsePublicPageBootstrap(JSON.parse(JSON.stringify(doc)))!;
      expect(result.showtimeCity?.endDate).toBe("2026-11-09");
      expect(result.showtimeCity?.showtimes).toEqual(
        input.showtimeCity?.showtimes.slice(0, 2),
      );
      expect(result.cityProjection?.showtimes).toEqual(
        input.showtimeCity?.showtimes.slice(2),
      );
      expect(result.cityProjection?.movies).toEqual([second, movie]);
      expect(result.cityProjection?.otherReleases).toEqual([
        { tmdbId: "304", year: 1980 },
      ]);
      expect(result.catalogs).toEqual({});
      const client = new QueryClient();
      seedPublicPageQueries(client, result);
      expect(
        client.getQueriesData({
          queryKey: movieCatalogQueryKeys.collections(),
        }),
      ).toEqual([]);
      expect(findMovieByCode("Ab1", client)?.movie).toEqual(movie);
      expect(findMovieByCode("B03", client)).toBeNull();
      expect(
        client.getQueryData<ShowtimeCityData>(key)?.broadLoadedDayCount,
      ).toBe(7);
      client.clear();
    },
  );
  it("expands a second-week-only film on idle without fetching catalogs or extending another publication", async () => {
    const before = fixedAppDateString;
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("unexpected request"));
    try {
      setAppRenderInstant(new Date(renderedAt));
      seedPublicPageQueries(queryClient, parsePublicPageBootstrap(wire())!);
      await loadAdditionalShowtimeDays("Netanya", 15);
      const data = queryClient.getQueryData<ShowtimeCityData>(key)!;
      expect(data.broadLoadedDayCount).toBe(15);
      expect(
        data.movieShowtimesByTmdbId["202"]?.[7]?.theaters[0]?.showtimes[0]
          ?.href,
      ).toBe(row.englishHref);
      expect(
        queryClient.getQueryData(
          movieCatalogQueryKeys.showtimeCity("Netanya", "10"),
        ),
      ).toBeUndefined();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
      queryClient.clear();
      setAppRenderInstant(new Date(before + "T10:00:00Z"));
    }
  });
  it("retains empty city coverage and category membership without seeding a partial collection", () => {
    const input = page();
    input.showtimeCity!.showtimes = [];
    const result = parsePublicPageBootstrap(compactCityDocument(input))!;
    expect(result.cityProjection?.movies).toEqual([]);
    expect(result.cityProjection?.otherReleases).toHaveLength(3);
    expect(result.showtimeCity?.showtimes).toEqual([]);
    expect(result.theaters).toEqual(input.theaters);
  });
  it("revalidates a stale city without fetching a catalog at the same revision", async () => {
    const before = fixedAppDateString;
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ data: { showtimes: [row] }, error: null }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "X-Kartiseret-Publication": "9",
            },
          },
        ),
    );
    try {
      setAppRenderInstant(new Date(renderedAt));
      seedPublicPageQueries(queryClient, parsePublicPageBootstrap(wire())!);
      const result = await queryClient.fetchQuery({
        ...showtimeCityQueryOptions("Netanya", "9"),
        staleTime: 0,
        retry: false,
      });
      expect(fetch).toHaveBeenCalledOnce();
      expect(String(fetch.mock.calls[0]?.[0])).toContain("/api/v1/showtimes?");
      expect(result.broadLoadedDayCount).toBe(7);
      expect(result.cityProjection?.movies).toHaveLength(2);
    } finally {
      fetch.mockRestore();
      queryClient.clear();
      setAppRenderInstant(new Date(before + "T10:00:00Z"));
    }
  });
  it("loads a saved national city once alongside its catalog and never mixes film lists", async () => {
    const before = fixedAppDateString;
    const paths: string[] = [];
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (
      input,
    ) => {
      const path = String(input);
      paths.push(path);
      return new Response(
        JSON.stringify({
          data: path.includes("catalog")
            ? page().catalogs.nowPlaying
            : { showtimes: [{ ...row, screeningCity: "Tel Aviv" }] },
          error: null,
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "X-Kartiseret-Publication": "9",
          },
        },
      );
    });
    try {
      setAppRenderInstant(new Date(renderedAt));
      const national = compactCityDocument({
        ...page(),
        pathname: "/showtimes",
      })!;
      seedPublicPageQueries(queryClient, parsePublicPageBootstrap(national)!);
      const result = await queryClient.fetchQuery({
        ...showtimeCityQueryOptions("Tel Aviv", "9", true),
        retry: false,
      });
      expect(result.city).toBe("Tel Aviv");
      expect(result.cityProjection).toBeUndefined();
      expect(result.broadLoadedDayCount).toBe(16);
      await loadAdditionalShowtimeDays("Tel Aviv", 15);
      expect(paths).toHaveLength(2);
      expect(paths).toContain(
        "/api/v1/showtimes?city=Tel+Aviv&startDate=2026-11-03&endDate=2026-11-18",
      );
      expect(paths).toContain("/api/v1/catalog/now-playing");
      expect(
        queryClient.getQueryData<ShowtimeCityData>(key)?.cityProjection?.movies,
      ).toHaveLength(2);
    } finally {
      fetch.mockRestore();
      queryClient.clear();
      setAppRenderInstant(new Date(before + "T10:00:00Z"));
    }
  });
  it("falls back for inconsistent sources", () => {
    const input = page();
    input.showtimeCity!.city = "Tel Aviv";
    expect(compactCityDocument(input)).toBeNull();
    const changed = page();
    changed.catalogs.nowPlaying!.publicationRevision = "8";
    expect(compactCityDocument(changed)).toBeNull();
    const missing = page();
    delete missing.theaters;
    expect(compactCityDocument(missing)).toBeNull();
  });
  it.each(["/showtimes", "/he/showtimes"])(
    "preserves %s with a saved non-default city",
    (pathname) => {
      const doc = compactCityDocument({ ...page(), pathname })!;
      expect(doc.citySchedule.national).toBe(true);
      const parsed = parsePublicPageBootstrap(JSON.parse(JSON.stringify(doc)));
      expect(parsed?.pathname).toBe(pathname);
      expect(parsed?.showtimeCity?.city).toBe("Netanya");
      expect(parsed?.cityProjection?.showtimes).toHaveLength(2);
      expect(
        parsePublicPageBootstrap({ ...doc, pathname: pathname + "/netanya" }),
      ).toBeNull();
      expect(
        parsePublicPageBootstrap({
          ...doc,
          citySchedule: { ...doc.citySchedule, city: "Unknown" },
        }),
      ).toBeNull();
      expect(parsePublicPageBootstrap({ ...wire(), pathname })).toBeNull();
    },
  );
  it("rejects crossed city, window, language, revision, missing references and code collisions", () => {
    type Doc = ReturnType<typeof wire>;
    const corrupt: ((d: Doc) => void)[] = [
      (d) => (d.pathname = "/showtimes/afula"),
      (d) => (d.language = "he"),
      (d) => (d.citySchedule.city = "Jerusalem"),
      (d) => (d.publicationRevision = "10"),
      (d) => d.citySchedule.screeningCount++,
      (d) => (d.citySchedule.startDate = "2026-11-02"),
      (d) => (d.citySchedule.endDate = "2026-11-18"),
      (d) => (d.citySchedule.showtimes[0]![1] = "2026-11-18"),
      (d) => d.citySchedule.movies.pop(),
      (d) => d.citySchedule.outsideNowPlaying.push("101"),
      (d) => (d.citySchedule.movies[0]!.movieCode = "Ab1"),
      (d) => (d.citySchedule.movies[0]!.imageSrcSet = true),
      (d) => (d.citySchedule.otherReleases[0]!.tmdbId = "404"),
    ];
    for (const change of corrupt) {
      const doc = wire();
      change(doc);
      expect(parsePublicPageBootstrap(doc)).toBeNull();
    }
  });
});

describe("cinematheque program", () => {
  const local = { ...second, movieCode: undefined };
  const data = {
    movies: [movie, local, inactive],
    movieCodesStatus: "ready" as const,
    showtimes: [
      row,
      { ...row, tmdbId: local.tmdbId },
      { ...row, tmdbId: inactive.tmdbId, dateOfShowing: "2027-01-03" },
    ],
  };
  const input: PublicPageBootstrap = {
    ...page(),
    catalogs: {},
    showtimeCity: undefined,
    pathname: "/cinematheques",
    cinematheques: { city: "Netanya", publicationRevision: "9", data },
  };
  const links = [
    {
      mode: "comingSoon" as const,
      movie: { ...movie, title: "Commercial edition" },
    },
  ];
  it.each(["/cinematheques", "/he/cinematheques"])(
    "round trips %s, including late, program-only and uncoded films",
    (pathname) => {
      const doc = compactProgramDocument({ ...input, pathname }, links)!;
      expect(doc.program.movies[0]?.imageSrcSet).toBe(true);
      const result = parsePublicPageBootstrap(JSON.parse(JSON.stringify(doc)))!;
      expect(result.cinematheques).toEqual(input.cinematheques);
      expect(result.catalogs).toEqual({});
      const client = new QueryClient();
      seedPublicPageQueries(client, result);
      expect(
        client.getQueriesData({
          queryKey: movieCatalogQueryKeys.collections(),
        }),
      ).toEqual([]);
      expect(findMovieByCode("Ab1", client)).toEqual(links[0]);
      expect(findMovieByCode("B03", client)).toBeNull();
      client.clear();
    },
  );
  it("rejects stale or incomplete program data and inconsistent commercial links", () => {
    const doc = compactProgramDocument(input, links)!;
    const p = doc.program;
    for (const change of [
      { publicationRevision: "8" },
      { screeningCount: 1 },
      { movies: p.movies.slice(1) },
      { movies: [...p.movies, ...p.movies] },
      { links: [...p.links, ...p.links] },
      {
        links: [
          { mode: "nowPlaying", movie: { ...movie, tmdbId: inactive.tmdbId } },
        ],
      },
      { movieCodesStatus: "failed" },
      {
        showtimes: p.showtimes.map(([id, , ...rest]) => [
          id,
          "2026-10-30",
          ...rest,
        ]),
      },
    ]) {
      expect(
        parsePublicPageBootstrap({ ...doc, program: { ...p, ...change } }),
      ).toBeNull();
    }
    for (const change of [
      { language: "he" },
      { pathname: "/showtimes" },
      { catalogs: {} },
    ])
      expect(parsePublicPageBootstrap({ ...doc, ...change })).toBeNull();
    expect(
      compactProgramDocument(
        {
          ...input,
          cinematheques: { ...input.cinematheques!, city: "Jerusalem" },
        },
        links,
      ),
    ).toBeNull();
  });
  it("keeps empty and failed-code programs readable without inventing links", () => {
    for (const movies of [[], [local]]) {
      const failed = {
        movies,
        movieCodesStatus: "failed" as const,
        showtimes: movies.map((m) => ({ ...row, tmdbId: m.tmdbId })),
      };
      const doc = compactProgramDocument(
        { ...input, cinematheques: { ...input.cinematheques!, data: failed } },
        [],
      );
      expect(parsePublicPageBootstrap(doc)?.cinematheques?.data).toEqual(
        failed,
      );
    }
  });
});
