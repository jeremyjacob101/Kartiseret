import { publicPageDocumentSchema, type CompactCinemaBootstrap } from "@kartiseret/contracts/public-render";
import { parsePublicPageBootstrap, seedPublicPageQueries } from "../../src/publicRenderBootstrap";
import { publicCinemaKey, publicPagePublicationKey } from "../../src/data/publicationRevision";
import { getCinemaIdentityFromPath } from "@kartiseret/contracts/cinema-identities";
import { movieCatalogQueryKeys } from "../../src/data/movieCatalog";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { sampleMovie } from "../fixtures";

const pathname = "/cinemas/cinema-city-jerusalem";
const venue = getCinemaIdentityFromPath(pathname)!;
const renderedAt = "2026-11-03T10:00:00.000Z";
const screening = {
  tmdbId: sampleMovie.tmdbId,
  screeningCity: venue.city,
  dateOfShowing: "2026-11-03",
  cinema: "Cinema City",
  showtime: "19:30",
  englishHref: "https://tickets.example.test/booking",
  hebrewHref: "https://tickets.example.test/he",
  screeningTech: "2D",
  screeningType: "Accessible",
  dubLanguage: "Hebrew",
};

function fixture(): CompactCinemaBootstrap {
  return {
    version: 2,
    pathname,
    language: "en",
    renderedAt,
    publicationRevision: "7",
    coverage: {
      films: "full",
      ranking: "nowPlaying",
      screenings: "cinema",
      screeningCount: 3,
    },
    films: {
      publicationRevision: "7",
      byId: {
        "101": { movie: { ...sampleMovie }, rank: 12 },
        "202": {
          movie: {
            ...sampleMovie,
            tmdbId: "202",
            movieCode: "Cd2",
            title: "סרט & Film",
          },
          rank: 0,
        },
      },
    },
    cinema: {
      publicationRevision: "7",
      id: venue.id,
      city: venue.city,
      displayName: venue.displayName,
      address: "1 Cinema Street",
      latitude: 31.78,
      longitude: 35.2,
      mapUrl: venue.locationKeys[0]!,
      screenings: [
        screening,
        { ...screening, tmdbId: "202", englishHref: null },
        { ...screening, screeningTech: "3D" },
      ],
    },
  };
}

describe("versioned public documents", () => {
  it.each(["en", "he"] as const)(
    "reconstructs the %s cinema without seeding global catalogs",
    (language) => {
      const wire = fixture();
      wire.language = language;
      if (language === "he") wire.pathname = "/he" + pathname;
      const decoded = parsePublicPageBootstrap(
        JSON.parse(JSON.stringify(wire)),
      );
      expect(decoded).toMatchObject({
        language,
        pathname: wire.pathname,
        renderedAt,
        publicationRevision: "7",
        catalogs: {},
      });
      const cinema = decoded!.cinema!;
      expect(cinema.screenings.map((pair) => pair.screening)).toEqual(
        wire.cinema.screenings,
      );
      expect(cinema.screenings.map((pair) => pair.movie.tmdbId)).toEqual([
        "101",
        "202",
        "101",
      ]);
      expect(cinema.screenings[0]!.movie).toBe(cinema.screenings[2]!.movie);
      expect(cinema.catalogOrder?.map((movie) => movie.tmdbId)).toEqual([
        "202",
        "101",
      ]);
      const client = new QueryClient();
      seedPublicPageQueries(client, decoded!);
      expect(client.getQueryData(publicCinemaKey(venue.id, "7"))).toEqual(
        cinema,
      );
      expect(
        client.getQueryState(publicCinemaKey(venue.id, "7"))?.dataUpdatedAt,
      ).toBe(Date.parse(renderedAt));
      expect(client.getQueryData(publicPagePublicationKey)).toBe("7");
      for (const mode of ["nowPlaying", "comingSoon"] as const)
        expect(
          client.getQueryData(movieCatalogQueryKeys.collection(mode)),
        ).toBeUndefined();
      client.clear();
    },
  );

  it("keeps unranked films, repeats and discovery-only films separate", () => {
    const wire = fixture();
    wire.films.byId["101"]!.rank = null;
    wire.cinema.screenings[2] = screening;
    wire.cinema.futureFilms = [
      { tmdbId: "333", movieCode: "Ef3", title: "Later", year: 2027 },
    ];
    const cinema = parsePublicPageBootstrap(wire)!.cinema!;
    expect(cinema.catalogOrder?.map((movie) => movie.tmdbId)).toEqual(["202"]);
    expect(cinema.screenings).toHaveLength(3);
    expect(cinema.futureFilms).toEqual(wire.cinema.futureFilms);
    wire.films.byId = {};
    wire.cinema.screenings = [];
    wire.coverage.screeningCount = 0;
    expect(parsePublicPageBootstrap(wire)?.cinema?.screenings).toEqual([]);
  });

  it("rejects invalid documents before seeding anything", () => {
    const wire = fixture();
    const { films, cinema, coverage } = wire;
    const first = films.byId["101"]!;
    for (const bad of [
      null,
      {},
      { version: 3 },
      { ...wire, version: 1 },
      { ...wire, version: "2" },
      { ...wire, display: { accountKey: "private" } },
      { ...wire, catalogs: {} },
      { ...wire, renderedAt: "invalid" },
      { ...wire, language: undefined },
      { ...wire, language: "he" },
      { ...wire, pathname: "/movies" },
      { ...wire, coverage: undefined },
      { ...wire, coverage: { ...coverage, films: "summary" } },
      { ...wire, publicationRevision: "08" },
      { ...wire, films: { ...films, publicationRevision: "8" } },
      ...[
        { id: "wrong" },
        { city: "Haifa" },
        { publicationRevision: "8" },
        { screenings: [] },
        { screenings: undefined },
        { futureFilms: [{ tmdbId: "101", title: "Other", year: 2027 }] },
        {
          futureFilms: [
            { tmdbId: "303", title: "Other", year: 2027, movieCode: "Ab1" },
          ],
        },
      ].map((change) => ({ ...wire, cinema: { ...cinema, ...change } })),
      ...[
        { tmdbId: "999" },
        { tmdbId: "0101" },
        { tmdbId: 101 },
        { tmdbId: "__proto__" },
        { cinema: "Another" },
        { screeningCity: "Haifa" },
        { dateOfShowing: "2026-12-09" },
        { englishHref: "javascript:alert(1)" },
      ].map((change) => ({
        ...wire,
        cinema: {
          ...cinema,
          screenings: [
            { ...screening, ...change },
            ...cinema.screenings.slice(1),
          ],
        },
      })),
      ...[
        { rank: 0 },
        { rank: -1 },
        { rank: 0.5 },
        { rank: undefined },
        ...[
          { tmdbId: "202" },
          { tmdbId: "0101" },
          { movieCode: "Cd2" },
          { title: undefined },
          { preferences: {} },
        ].map((change) => ({ movie: { ...sampleMovie, ...change } })),
      ].map((change) => ({
        ...wire,
        films: {
          ...films,
          byId: { ...films.byId, "101": { ...first, ...change } },
        },
      })),
      ...["0", "0101", "constructor", "__proto__", "2147483648", "303"].map((
        key,
      ) => ({
        ...wire,
        films: {
          ...films,
          byId: {
            ...films.byId,
            [key]: {
              movie: { ...sampleMovie, tmdbId: key, movieCode: undefined },
              rank: null,
            },
          },
        },
      })),
    ]) {
      expect(
        publicPageDocumentSchema.safeParse(bad).success,
        JSON.stringify(bad),
      ).toBe(false);
      expect(parsePublicPageBootstrap(bad)).toBeNull();
    }
  });

  it("honors v1 coverage and publication without accepting crossed identities", () => {
    const catalog = {
      mode: "nowPlaying",
      movies: [sampleMovie],
      movieCodesStatus: "ready",
      publicationRevision: "7",
    };
    const v1 = {
      version: 1,
      pathname: "/movies",
      renderedAt,
      publicationRevision: "7",
      catalogs: { nowPlaying: catalog },
    };
    expect(parsePublicPageBootstrap(v1)).toEqual(v1);
    expect(parsePublicPageBootstrap({ ...v1, catalogs: {} })).toBeNull();
    expect(
      parsePublicPageBootstrap({
        ...v1,
        catalogs: { nowPlaying: { ...catalog, publicationRevision: "6" } },
      }),
    ).toBeNull();
    expect(
      parsePublicPageBootstrap({ ...v1, catalogs: { comingSoon: catalog } }),
    ).toBeNull();
    expect(
      parsePublicPageBootstrap({
        ...v1,
        cinematheques: {
          city: "Jerusalem",
          publicationRevision: "8",
          data: { movies: [], movieCodesStatus: "ready", showtimes: [] },
        },
      }),
    ).toBeNull();
    expect(
      parsePublicPageBootstrap({
        ...v1,
        cinema: {
          ...fixture().cinema,
          screenings: [
            { movie: sampleMovie, screening: { ...screening, tmdbId: "202" } },
          ],
        },
      }),
    ).toBeNull();
    expect(
      parsePublicPageBootstrap({
        ...v1,
        pathname: "/Ab1",
        movieDetail: { movie: sampleMovie, mode: "nowPlaying" },
        targetedMovieShowtimes: {
          city: venue.city,
          tmdbId: "202",
          date: screening.dateOfShowing,
          showtimes: [],
        },
      }),
    ).toBeNull();
  });
});
