import type { PrivatePageDisplay, PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { isDiscoveryPath, languagePair } from "../../src/routing/discovery.js";
import { getSiteColorVariables } from "../../src/prefs/siteColorVariables.js";
import { stripHebrewRoutePrefix } from "../../src/i18n/localeRouting.js";
import { appLanguageSchema } from "@kartiseret/contracts/preferences";
import { compactBrowseDocument } from "./compactCity.js";
import { isCompactDocument } from "./compactCinema.js";

export const SITE_ORIGIN = "https://seret.site";

export function getRequestOrigin(
  headers: Record<string, string | string[] | undefined>,
): string {
  const firstHeader = (value: string | string[] | undefined) =>
    (Array.isArray(value) ? value[0] : value)?.split(",", 1)[0]?.trim() ?? "";
  const host = (
    firstHeader(headers["x-forwarded-host"]) || firstHeader(headers.host)
  ).toLowerCase();
  const isLocalHost = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(host);
  const isKnownSiteHost = host === "seret.site" || host === "www.seret.site";
  const isVercelHost = /^[a-z0-9-]+\.vercel\.app$/.test(host);
  if (!isLocalHost && !isKnownSiteHost && !isVercelHost) return SITE_ORIGIN;
  const protocol = firstHeader(headers["x-forwarded-proto"]).toLowerCase();
  if (isLocalHost) return `http://${host}`;
  return `${protocol === "http" && !isVercelHost ? "http" : "https"}://${host}`;
}

export function safeHttpUrl(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  try {
    const url = new URL(value, SITE_ORIGIN);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

export type SeoPage = {
  title: string;
  description: string;
  canonicalPath: string;
  openGraphPath?: string;
  imageUrl?: string;
  imageAlt?: string;
  openGraphLocale?: string;
  jsonLd?: unknown;
  noindex?: boolean;
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

export function injectSeoPage(html: string, page: SeoPage): string {
  const canonical = new URL(page.canonicalPath, SITE_ORIGIN).toString();
  const openGraphUrl = new URL(
    page.openGraphPath ?? page.canonicalPath,
    SITE_ORIGIN,
  ).toString();
  const imageUrl =
    safeHttpUrl(page.imageUrl) ??
    `${SITE_ORIGIN}${stripHebrewRoutePrefix(page.canonicalPath) === "/" ? "/og/home.jpg" : "/logos/kartiseret1.svg"}`;
  const jsonLd =
    page.jsonLd === undefined
      ? ""
      : `<script type="application/ld+json">${escapeJsonLd(page.jsonLd)}</script>`;
  const alternates =
    page.noindex || openGraphUrl !== canonical
      ? ""
      : languagePair(page.canonicalPath)
          .map(
            ({ language, path }) =>
              `<link rel="alternate" hreflang="${language}" href="${SITE_ORIGIN}${escapeHtml(path)}" />`,
          )
          .join("\n");
  const metadata = `<!-- SEO_META_START -->
<title>${escapeHtml(page.title)}</title>
<meta name="description" content="${escapeHtml(page.description)}" />
<link rel="canonical" href="${escapeHtml(canonical)}" />
${alternates}
<meta name="robots" content="${page.noindex ? "noindex, nofollow" : "index, follow"}" />
<meta property="og:title" content="${escapeHtml(page.title)}" />
<meta property="og:description" content="${escapeHtml(page.description)}" />
<meta property="og:image" content="${escapeHtml(imageUrl)}" />
<meta property="og:image:secure_url" content="${escapeHtml(imageUrl)}" />
<meta property="og:image:alt" content="${escapeHtml(page.imageAlt ?? page.title)}" />
<meta property="og:url" content="${escapeHtml(openGraphUrl)}" />
${page.openGraphLocale ? `<meta property="og:locale" content="${escapeHtml(page.openGraphLocale)}" />` : ""}
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Kartiseret" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeHtml(page.title)}" />
<meta name="twitter:description" content="${escapeHtml(page.description)}" />
<meta name="twitter:image" content="${escapeHtml(imageUrl)}" />
${jsonLd}
<!-- SEO_META_END -->`;
  return html
    .replace(
      /<!-- SEO_META_START -->[\s\S]*?<!-- SEO_META_END -->/,
      () => metadata,
    )
    .replace(/<!-- SEO_CONTENT_START -->[\s\S]*?<!-- SEO_CONTENT_END -->/, "");
}

export function injectRenderedApplication(
  html: string,
  markup: string,
  bootstrap: unknown,
  initialImagePreloadUrls: readonly string[] = [],
  display?: PrivatePageDisplay,
): string {
  const rootPattern = /<div\s+id=["']root["'][^>]*>\s*<\/div>/;
  if (!rootPattern.test(html)) {
    throw new Error("The built HTML does not contain an empty React root.");
  }
  const root = `<div id="root" data-ssr="true">${markup}</div>`;
  if (
    !bootstrap ||
    typeof bootstrap !== "object" ||
    !("version" in bootstrap) ||
    (bootstrap.version !== 1 && !isCompactDocument(bootstrap))
  )
    throw new Error(
      "Expected a v1 public document or validated v2 cinema, city, program or browsing document.",
    );
  // The handler has already parsed the v1 catalogs and rendered the full
  // page. Encode only the script payload here, without another schema walk
  // over every movie. Externally supplied v2 documents still validate above.
  const compact =
    bootstrap.version === 1 &&
    "catalogs" in bootstrap &&
    "pathname" in bootstrap &&
    typeof bootstrap.pathname === "string"
      ? compactBrowseDocument(bootstrap as PublicPageBootstrap)
      : null;
  const bootstrapJson = escapeJsonLd(compact ?? bootstrap);
  const preloadTags = [...new Set(initialImagePreloadUrls)]
    .flatMap((value) => {
      const safeUrl = safeHttpUrl(value);
      if (!safeUrl) return [];
      const url = new URL(safeUrl);
      if (
        url.origin !== "https://image.tmdb.org" ||
        !url.pathname.startsWith("/t/p/w342/")
      ) {
        return [];
      }
      return [
        `<link rel="preload" as="image" href="${escapeHtml(url.toString())}" fetchpriority="high" />`,
      ];
    })
    .join("");
  const scripts = `<script id="kartiseret-bootstrap" type="application/json">${bootstrapJson}</script><script>try{window.__KARTISERET_BOOTSTRAP__=JSON.parse(document.getElementById("kartiseret-bootstrap").textContent||"null")}catch{window.__KARTISERET_BOOTSTRAP__=null}</script>`;
  const displayScript = display
    ? `<script id="kartiseret-display" type="application/json">${escapeJsonLd(display)}</script>`
    : "";
  const siteColor = display?.preferences.siteColor;
  const parsedLanguage = appLanguageSchema.safeParse(
    display?.preferences.language ?? bootstrapRecordLanguage(bootstrap),
  );
  const language = parsedLanguage.success ? parsedLanguage.data : "en";
  const languageHtml = html.replace(/<html\b[^>]*\blang=["'][^"']*["'][^>]*>/, (
    tag,
  ) =>
    tag
      .replace(/\blang=["'][^"']*["']/, `lang="${language}"`)
      .replace(/\sdir=["'][^"']*["']/, "")
      .replace(/>$/, ` dir="${language === "he" ? "rtl" : "ltr"}">`));
  const themedHtml =
    siteColor && /^#[0-9a-f]{6}$/.test(siteColor)
      ? languageHtml.replace(
          /<html\b/,
          `<html data-initial-site-color="${siteColor}" style="--main-app-color:${siteColor};${Object.entries(
            getSiteColorVariables(siteColor),
          )
            .map(([name, value]) => `${name}:${value}`)
            .join(";")}"`,
        )
      : languageHtml;
  const bootstrapRecord =
    typeof bootstrap === "object" && bootstrap !== null
      ? (bootstrap as {
          pathname?: unknown;
          resolvedRoute?: { renderPath?: unknown };
        })
      : null;
  const homeIntroHtml =
    (typeof bootstrapRecord?.pathname === "string" &&
      stripHebrewRoutePrefix(bootstrapRecord.pathname) === "/") ||
    bootstrapRecord?.resolvedRoute?.renderPath === "/"
      ? themedHtml.replace(/<html\b/, '<html data-home-intro-route="true"')
      : themedHtml;
  return homeIntroHtml
    .replace(rootPattern, () => root)
    .replace("</head>", () => `${preloadTags}</head>`)
    .replace(/<!-- SEO_CONTENT_START -->[\s\S]*?<!-- SEO_CONTENT_END -->/, "")
    .replace("</body>", () => `${scripts}${displayScript}</body>`);
}

function bootstrapRecordLanguage(bootstrap: unknown): unknown {
  if (typeof bootstrap !== "object" || bootstrap === null) return undefined;
  return (bootstrap as { language?: unknown }).language;
}

export function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function buildSitemapXml(paths: readonly string[]): string {
  const entries = [...new Set(paths)].flatMap((path) => {
    const url = new URL(path, SITE_ORIGIN);
    if (
      url.origin !== SITE_ORIGIN ||
      url.search ||
      url.hash ||
      !isDiscoveryPath(path)
    ) {
      throw new Error("Sitemap paths must be canonical same-site paths.");
    }
    return languagePair(path).map(
      ({ path: localized }) =>
        `  <url><loc>${xmlEscape(SITE_ORIGIN + localized)}</loc></url>`,
    );
  });
  if (entries.length > 50_000) {
    throw new Error("Sitemap exceeds the URL count limit.");
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;
}
