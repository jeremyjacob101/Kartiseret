import { parsePublicPageBootstrap, seedPublicPageQueries } from "../../src/publicRenderBootstrap";
import { cityArtworkSet, type PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { injectRenderedApplication } from "../../server/seo/renderHtml";
import { compactBrowseDocument } from "../../server/seo/compactCity";
import { movieCatalogQueryKeys } from "../../src/data/movieCatalog";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { sampleMovie } from "../fixtures";

const imageSrc = "/api/images/v1/poster/" + "a".repeat(64) + "/342.webp";
const backdropSrc =
  "https://img.seret.site/artwork/v1/backdrop/" + "b".repeat(64) + "/780.webp";
const movie = {
  ...sampleMovie,
  hebrewTitle: "סרט",
  imageSrc,
  imageSrcSet: cityArtworkSet(imageSrc),
  hebrewPosterSrc: imageSrc,
  hebrewPosterSrcSet: "custom.webp 700w",
  backdropSrc,
  backdropSrcSet: cityArtworkSet(backdropSrc),
};

function fixture(pathname = "/"): PublicPageBootstrap {
  const collection = (mode: "nowPlaying" | "comingSoon") => ({
    mode,
    publicationRevision: "42",
    movieCodesStatus: "ready" as const,
    movies: [movie, { ...sampleMovie, tmdbId: "202", movieCode: "XX1" }],
  });
  return {
    version: 1,
    language: pathname.startsWith("/he") ? "he" : "en",
    pathname,
    renderedAt: "2026-12-31T08:00:00Z",
    publicationRevision: "42",
    catalogs: {
      nowPlaying: pathname.endsWith("/soons")
        ? undefined
        : collection("nowPlaying"),
      comingSoon: pathname.endsWith("/movies")
        ? undefined
        : collection("comingSoon"),
    },
  };
}

describe("browse bootstrap", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("packs at HTML assembly, keeps private scripts separate and escapes titles", () => {
    const page = structuredClone(fixture("/movies"));
    page.catalogs.nowPlaying!.movies[0]!.title = "</script> & שלום";
    const html = injectRenderedApplication(
      '<html><body><div id="root"></div></body></html>',
      "<main>SSR</main>",
      page,
    );
    const script = html.match(
      /id="kartiseret-bootstrap"[^>]*>(.*?)<\/script>/s,
    )![1]!;
    expect(script).not.toMatch(/[<>&]/);
    expect(JSON.parse(script).version).toBe(2);
    expect(parsePublicPageBootstrap(JSON.parse(script))?.catalogs).toEqual(
      page.catalogs,
    );
    expect(html).not.toContain("kartiseret-display");
    expect(html).toContain("<main>SSR</main>");
  });

  it.each(["/", "/he", "/movies", "/he/movies", "/soons", "/he/soons"])(
    "exactly restores ordered v1 coverage on %s",
    (path) => {
      const page = fixture(path);
      const original = JSON.stringify(page);
      const compact = compactBrowseDocument(page)!;
      const wire = JSON.stringify(compact);
      expect(wire.length).toBeLessThan(original.length);
      expect(wire).toContain('"imageSrcSet":true');
      expect(wire).toContain('"backdropSrcSet":true');
      expect(wire).toContain("custom.webp 700w");
      expect(JSON.stringify(page)).toBe(original);
      const restored = parsePublicPageBootstrap(JSON.parse(wire))!;
      expect(restored).toEqual({
        ...parsePublicPageBootstrap(JSON.parse(original)),
        version: 2,
      });
      const client = new QueryClient();
      seedPublicPageQueries(client, restored);
      for (const mode of ["nowPlaying", "comingSoon"] as const) {
        const cached = client.getQueryData(
          movieCatalogQueryKeys.collection(mode),
        );
        if (page.catalogs[mode])
          expect(cached).toMatchObject(page.catalogs[mode]!);
        else expect(cached).toBeUndefined();
      }
      client.clear();
    },
  );

  it("rejects mixed, partial, duplicate, misrouted or unreconstructable catalogs", () => {
    const doc = compactBrowseDocument(fixture())!;
    const catalog = doc.browse.nowPlaying!;
    const first = catalog.movies[0]!;
    for (const bad of [
      { language: "he" },
      { pathname: "/movies" },
      { pathname: "/Q01" },
      { catalogs: {} },
      { publicationRevision: "43" },
      { browse: { nowPlaying: catalog } },
      ...[
        { count: 1 },
        { mode: "comingSoon" },
        { movies: [first, first] },
        { movies: [{ ...first, imageSrc: "other" }, catalog.movies[1]] },
        { movies: [{ ...first, imageSrcSet: false }, catalog.movies[1]] },
      ].map((change) => ({
        browse: { ...doc.browse, nowPlaying: { ...catalog, ...change } },
      })),
    ])
      expect(parsePublicPageBootstrap({ ...doc, ...bad })).toBeNull();
  });

  it("keeps v1 for private language overrides, other routes, incomplete or ineligible catalogs and rollback", () => {
    const page = fixture();
    expect(compactBrowseDocument({ ...page, language: "he" })).toBeNull();
    expect(compactBrowseDocument(fixture("/abcd1234"))).toBeNull();
    expect(
      compactBrowseDocument({
        ...page,
        catalogs: { nowPlaying: page.catalogs.nowPlaying },
      }),
    ).toBeNull();
    const plain = fixture("/movies");
    plain.catalogs.nowPlaying!.movies = [sampleMovie];
    expect(compactBrowseDocument(plain)).toBeNull();
    const before = compactBrowseDocument(page);
    vi.stubEnv("KARTISERET_BROWSE_BOOTSTRAP", "v1");
    expect(compactBrowseDocument(page)).toBeNull();
    expect(parsePublicPageBootstrap(before)?.version).toBe(2);
    expect(parsePublicPageBootstrap(page)?.version).toBe(1);
  });
});
