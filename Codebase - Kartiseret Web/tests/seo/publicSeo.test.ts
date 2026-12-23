import { CINEMA_IDENTITIES, getCinemaPath } from "@kartiseret/contracts/cinema-identities";
import { cinemaSeo, filmSeo, listingSeo } from "../../src/routing/publicSeo";
import { buildPreviewDescription } from "../../server/og/previewHtml";
import { translateHebrewText } from "../../src/i18n/hebrewDictionary";
import type { PreviewData } from "../../server/og/previewData";
import { injectSeoPage } from "../../server/seo/renderHtml";
import { describe, expect, it } from "vitest";
import { sampleMovie } from "../fixtures";

describe("public film identity", () => {
  it.each(["en", "he"] as const)(
    "uses one localized identity across releases in %s",
    (language) => {
      const m = {
        ...sampleMovie,
        hebrewTitle: "קרח",
        releaseDate: "2027-04-02",
      };
      const current = filmSeo(m, false, language);
      const future = filmSeo(m, true, language);
      const unknown = filmSeo({ ...m, releaseDate: undefined }, true, language);
      const retained = filmSeo(
        { ...m, noCurrentShowtimes: true },
        false,
        language,
      );
      expect(
        new Set([current, future, unknown, retained].map((x) => x.description))
          .size,
      ).toBe(4);
      expect(retained.jsonLd).toMatchObject({
        "@type": "Movie",
        description: retained.description,
        alternateName: language === "he" ? m.title : "קרח",
      });
      expect(retained.jsonLd).not.toHaveProperty("offers");
      expect(future.description).toContain(m.releaseDate);
      expect(retained.description).toContain(
        language === "en" ? "No current" : "אין הקרנות",
      );
      const listing = listingSeo("/movies", language, [
        m,
        { ...m, movieCode: undefined },
      ]);
      expect(listing.jsonLd).toMatchObject({
        itemListElement: [
          { name: current.jsonLd.name, url: current.jsonLd.url },
        ],
      });
      expect(current.jsonLd.url).toBe(
        "https://seret.site" + (language === "he" ? "/he" : "") + "/Ab1",
      );
    },
  );
  it("keeps a hostile title inside one script", () => {
    const m = {
      ...sampleMovie,
      title: '<\/script><script>alert(1)<\/script> & "Ice"',
    };
    const html = injectSeoPage(
      "<html><head><!-- SEO_META_START --><!-- SEO_META_END --></head></html>",
      filmSeo(m, false, "en"),
    );
    expect(html).not.toContain("<script>alert");
    expect(
      JSON.parse(html.match(/application\/ld\+json">(.*?)<\/script>/s)![1])
        .name,
    ).toBe(m.title);
  });
  it("avoids availability promises on social cards", () => {
    const base = {
      title: "Film",
      theaters: [],
      city: "Haifa",
      dateLabel: "Today",
    } as unknown as PreviewData;
    expect(buildPreviewDescription(base)).toContain("No listed");
    expect(buildPreviewDescription({ ...base, archived: true })).toBe(
      "No current showtimes.",
    );
    expect(buildPreviewDescription({ ...base, isComingSoon: true })).toContain(
      "not been confirmed",
    );
  });
});

it.each(CINEMA_IDENTITIES)("matches the Hebrew heading for $displayName", (
  venue,
) => {
  const { title, description, jsonLd } = cinemaSeo(
    {
      ...venue,
      address: "",
      latitude: 32,
      longitude: 35,
      mapUrl: "https://example.org",
      screenings: [],
    },
    getCinemaPath(venue),
    "he",
  );
  const name = translateHebrewText(venue.displayName);
  expect(title).toContain(name);
  expect(description).toContain(name);
  expect(jsonLd.name).toBe(name);
  expect(jsonLd.address.addressLocality).toBe(translateHebrewText(venue.city));
});

describe("language alternatives", () => {
  it.each(["/", "/showtimes/haifa", "/cinemas/tel-aviv-cinematheque", "/Ab1"])(
    "pairs %s reciprocally",
    (path) => {
      const he = "/he" + (path === "/" ? "" : path);
      for (const canonicalPath of [path, he]) {
        const markup = injectSeoPage(
          "<!-- SEO_META_START --><!-- SEO_META_END -->",
          { title: "Film", description: "Film", canonicalPath },
        );
        const head = new DOMParser().parseFromString(markup, "text/html").head;
        expect(
          Array.from(head.querySelectorAll<HTMLLinkElement>("link[hreflang]"), (
            x,
          ) => [x.hreflang, x.href]),
        ).toEqual([
          ["en", "https://seret.site" + path],
          ["he", "https://seret.site" + he],
        ]);
      }
    },
  );
  it.each([
    { canonicalPath: "/user" },
    { canonicalPath: "/Ab1", openGraphPath: "/share000" },
    { canonicalPath: "/movies", noindex: true },
    { canonicalPath: "/showtimes/Haifa" },
    { canonicalPath: "/bad-code" },
  ])("excludes $canonicalPath", (page) => {
    expect(
      injectSeoPage("<!-- SEO_META_START --><!-- SEO_META_END -->", {
        title: "Test",
        description: "Test",
        ...page,
      }),
    ).not.toContain("hreflang");
  });
  it("uses the local release field and distinguishes a film year from the release date", () => {
    const film = { ...sampleMovie, year: 1984, releaseDate: "2027-02-01" };
    expect(filmSeo(film, true, "en").title).toContain(
      "(1984) — Release date in Israel",
    );
    expect(filmSeo(film, true, "he").description).toContain("2027-02-01");
    expect(
      filmSeo({ ...film, releaseDate: undefined }, true, "en").title,
    ).not.toContain("Release date");
    expect(
      filmSeo({ ...film, noCurrentShowtimes: true }, false, "en").title,
    ).not.toContain("showtimes");
    expect(listingSeo("/", "he").jsonLd).toMatchObject({
      "@graph": [
        { url: "https://seret.site/he" },
        { url: "https://seret.site/he" },
      ],
    });
  });
});
