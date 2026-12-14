import { setSeoMetadata } from "../../src/routing/seoMetadata";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => {
  window.history.replaceState({}, "", "/");
  document.head.innerHTML = "";
});

describe("client SEO metadata", () => {
  it("keeps canonical, social, and structured page URLs on the opaque code", () => {
    window.history.replaceState({}, "", "/abcd1234");
    setSeoMetadata({
      title: "Cinema | Kartiseret",
      description: "Cinema showtimes.",
      canonicalPath: "/cinemas/cinema-city-jerusalem",
      openGraphPath: "/cinemas/cinema-city-jerusalem",
      jsonLd: {
        "@type": "MovieTheater",
        url: "https://seret.site/cinemas/cinema-city-jerusalem",
        relatedLink: { url: "/showtimes/jerusalem" },
        source: { url: "https://example.com/movie" },
      },
    });

    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://seret.site/abcd1234",
    );
    expect(document.querySelector('meta[property="og:url"]')).toHaveAttribute(
      "content",
      "https://seret.site/abcd1234",
    );
    expect(
      JSON.parse(
        document.querySelector('script[type="application/ld+json"]')
          ?.textContent ?? "null",
      ),
    ).toEqual({
      "@type": "MovieTheater",
      url: "https://seret.site/abcd1234",
      relatedLink: { url: "https://seret.site/abcd1234" },
      source: { url: "https://example.com/movie" },
    });
  });

  it.each(["/abcd1234", "/D01ABcd123", "/he/abcd1234"])(
    "keeps the permanent movie canonical at %s",
    (path) => {
      window.history.replaceState({}, "", path);
      setSeoMetadata({
        title: "Movie | Kartiseret",
        description: "Movie showtimes.",
        canonicalPath: "/D01",
        openGraphPath: path,
      });

      const prefix = path.startsWith("/he/") ? "/he" : "";
      expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute(
        "href",
        `https://seret.site${prefix}/D01`,
      );
      expect(document.querySelector('meta[property="og:url"]')).toHaveAttribute(
        "content",
        `https://seret.site${path}`,
      );
    },
  );

  it("preserves the logical canonical on non-code pages before redirect", () => {
    window.history.replaceState({}, "", "/privacy");
    setSeoMetadata({
      title: "Privacy | Kartiseret",
      description: "Privacy information.",
      canonicalPath: "/privacy",
    });

    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://seret.site/privacy",
    );
  });
});
