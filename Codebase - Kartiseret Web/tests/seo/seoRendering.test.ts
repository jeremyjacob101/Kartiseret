import { buildSitemapXml, injectRenderedApplication, injectSeoPage, safeHttpUrl, xmlEscape } from "../../server/seo/renderHtml.js";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("SEO HTML rendering", () => {
  it("keeps only the DNS hint for the TMDB image origin in the page shell", () => {
    const template = readFileSync(
      new URL("../../index.html", import.meta.url),
      "utf8",
    );
    const html = injectRenderedApplication(template, "<main>Home</main>", {
      version: 1,
      pathname: "/",
    });
    const tmdbHints = html.match(
      /<link\b[^>]*href="https:\/\/image\.tmdb\.org"[^>]*>/g,
    );
    expect(tmdbHints).toEqual([
      '<link rel="dns-prefetch" href="https://image.tmdb.org" />',
    ]);
  });

  it("writes one fixed-origin canonical and safely serializes metadata and JSON-LD", () => {
    const html = injectSeoPage(
      "<html><head><!-- SEO_META_START --><!-- SEO_META_END --></head><body><!-- SEO_CONTENT_START --><!-- SEO_CONTENT_END --></body></html>",
      {
        title: "A <movie>",
        description: 'A "short" description',
        canonicalPath: "/Ab3",
        jsonLd: { name: "</script><script>alert(1)</script>" },
      },
    );

    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html).toContain('href="https://seret.site/Ab3"');
    expect(html).toContain("A &lt;movie&gt;");
    expect(html).toContain("\\u003c/script\\u003e");
    expect(html).not.toContain("seo-content");
    expect(html).not.toContain("<noscript>");
  });

  it("injects the actual rendered app into the single root and safely serializes bootstrap data", () => {
    const html = injectRenderedApplication(
      '<html><head></head><body><div id="root"></div></body></html>',
      "<main><h1>Movie</h1></main>",
      {
        version: 1,
        pathname: "/Ab3",
        title: "</script><script>alert(1)</script>",
      },
      [
        "https://image.tmdb.org/t/p/w342/poster.jpg?size=1&lang=en",
        "https://image.tmdb.org/t/p/w342/poster.jpg?size=1&lang=en",
        "javascript:alert(1)",
        "https://images.example.test/t/p/w342/poster.jpg",
        "https://image.tmdb.org/t/p/original/poster.jpg",
      ],
    );

    expect(html).toContain(
      '<div id="root" data-ssr="true"><main><h1>Movie</h1></main></div>',
    );
    expect(html).toContain("\\u003c/script\\u003e");
    expect(html.match(/id="root"/g)).toHaveLength(1);
    expect(html).toContain('id="kartiseret-bootstrap" type="application/json"');
    expect(html.match(/rel="preload" as="image"/g)).toHaveLength(1);
    expect(html).toContain(
      'href="https://image.tmdb.org/t/p/w342/poster.jpg?size=1&amp;lang=en" fetchpriority="high"',
    );
    expect(html).not.toContain("javascript:alert");
    expect(html).not.toContain("images.example.test");
  });

  it("rejects unsupported or incomplete documents and escapes public script delimiters and line separators", () => {
    const template = '<html><body><div id="root"></div></body></html>';
    for (const version of [undefined, 2, 3]) {
      expect(() =>
        injectRenderedApplication(template, "", { version })).toThrow(/v1/);
    }
    const data = {
      version: 1,
      title: "שלום </script><script>bad()</script> & $&\u2028\u2029",
    };
    const html = injectRenderedApplication(template, "", data);
    const encoded = html.match(
      /id="kartiseret-bootstrap"[^>]*>(.*?)<\/script>/s,
    )![1]!;
    expect(encoded).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(encoded)).toEqual(data);
  });

  it("sets Hebrew document language and direction on localized renders", () => {
    const html = injectRenderedApplication(
      '<html lang="en"><head></head><body><div id="root"></div></body></html>',
      "<main><h1>שלום</h1></main>",
      { version: 1, pathname: "/he/home0000", language: "he" },
    );

    expect(html).toContain('<html lang="he" dir="rtl"');
    expect(html).toContain("<h1>שלום</h1>");
  });

  it("marks opaque homepage responses before the early motion bootstrap runs", () => {
    const html = injectRenderedApplication(
      '<html><head></head><body><div id="root"></div></body></html>',
      "<main>Home</main>",
      {
        version: 1,
        pathname: "/home0000",
        resolvedRoute: { renderPath: "/" },
      },
    );

    expect(html).toContain('<html data-home-intro-route="true">');
  });

  it("preserves replacement tokens in database-derived metadata, markup, and bootstrap values", () => {
    const replacementTokens = "$&|$`|$'";
    const withMetadata = injectSeoPage(
      "<html><head><!-- SEO_META_START --><!-- SEO_META_END --></head><body></body></html>",
      {
        title: replacementTokens,
        description: replacementTokens,
        canonicalPath: "/Ab3",
      },
    );
    const html = injectRenderedApplication(
      `<html><head></head><body><div id="root"></div></body></html>`,
      `<main><h1>${replacementTokens}</h1></main>`,
      { version: 1, pathname: "/Ab3", title: replacementTokens },
    );

    expect(withMetadata).toContain("<title>$&amp;|$`|$&#039;</title>");
    expect(withMetadata).toContain('content="$&amp;|$`|$&#039;"');
    expect(html).toContain(`<h1>${replacementTokens}</h1>`);
    expect(html).toContain('"title":"$\\u0026|$`|$\'"');
  });

  it("builds a deduplicated XML sitemap and rejects noncanonical URL variants", () => {
    const xml = buildSitemapXml(["/", "/showtimes/jerusalem", "/Ab3", "/Ab3"]);
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml.match(/<loc>/g)).toHaveLength(6);
    expect(xml).toContain("<loc>https://seret.site/he</loc>");
    expect(xml).toContain("<loc>https://seret.site/he/Ab3</loc>");
    expect(xml).toContain(
      "<loc>https://seret.site/he/showtimes/jerusalem</loc>",
    );
    expect(xml).toContain("https://seret.site/Ab3");
    expect(() => buildSitemapXml(["/Ab3?date=today"])).toThrow(/canonical/);
    expect(xml).toContain("https://seret.site/showtimes/jerusalem");
    expect(() => buildSitemapXml(["/movie000"])).toThrow(/canonical/);
    expect(() => buildSitemapXml(["/user"])).toThrow(/canonical/);
    expect(() => buildSitemapXml(["/showtimes/unknown"])).toThrow(/canonical/);
    expect(() => xmlEscape("A & B")).not.toContain("A & B");
    expect(xmlEscape("A & B")).toBe("A &amp; B");
  });

  it("allows only HTTP image URLs in metadata", () => {
    const html = injectSeoPage(
      "<html><head><!-- SEO_META_START --><!-- SEO_META_END --></head><body><!-- SEO_CONTENT_START --><!-- SEO_CONTENT_END --></body></html>",
      {
        title: "Movie",
        description: "Movie details",
        canonicalPath: "/Ab3",
        imageUrl: "javascript:alert(1)",
      },
    );

    expect(safeHttpUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeHttpUrl("https://images.example.test/poster.jpg")).toBe(
      "https://images.example.test/poster.jpg",
    );
    expect(html).toContain(
      'property="og:image" content="https://seret.site/logos/kartiseret1.svg"',
    );
    expect(html).not.toContain("javascript:");
  });

  it("uses the static homepage preview as the default share image", () => {
    const html = injectSeoPage(
      "<html><head><!-- SEO_META_START --><!-- SEO_META_END --></head><body><!-- SEO_CONTENT_START --><!-- SEO_CONTENT_END --></body></html>",
      {
        title: "Kartiseret",
        description: "Movie showtimes",
        canonicalPath: "/",
      },
    );

    expect(html).toContain(
      'property="og:image" content="https://seret.site/og/home.jpg"',
    );
    expect(html).toContain(
      'name="twitter:image" content="https://seret.site/og/home.jpg"',
    );
  });

  it("uses the homepage preview for the Hebrew homepage too", () => {
    const html = injectSeoPage(
      "<html><head><!-- SEO_META_START --><!-- SEO_META_END --></head><body><!-- SEO_CONTENT_START --><!-- SEO_CONTENT_END --></body></html>",
      {
        title: "סרטרט",
        description: "הקרנות סרטים",
        canonicalPath: "/he",
      },
    );

    expect(html).toContain(
      'property="og:image" content="https://seret.site/og/home.jpg"',
    );
  });
});
