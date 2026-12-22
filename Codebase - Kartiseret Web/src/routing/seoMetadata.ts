import { getRouteLanguage, localizePathname } from "../i18n/localeRouting";
import { languagePair } from "./discovery";

const SITE_ORIGIN = "https://seret.site";
const OPAQUE_PAGE_PATH = /^\/(?:he\/)?[a-z0-9]{8}$/;
const PERMANENT_MOVIE_PATH = /^\/(?:he\/)?[A-Za-z0-9]{3}$/;

type SeoMetadata = {
  title: string;
  description: string;
  canonicalPath: string;
  openGraphPath?: string;
  imageUrl?: string;
  openGraphLocale?: string;
  robots?: string;
  jsonLd?: unknown;
};

export function safeSeoUrl(value: string | undefined): string | undefined {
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

function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function setMeta(
  selector: string,
  attribute: "name" | "property",
  key: string,
  value: string,
): void {
  let element = document.head.querySelector<HTMLMetaElement>(selector);
  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(attribute, key);
    document.head.append(element);
  }
  element.content = value;
}

function rewriteJsonLdPageUrls(value: unknown, canonicalUrl: string): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => rewriteJsonLdPageUrls(item, canonicalUrl));
  }
  if (value === null || typeof value !== "object") return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (key !== "url" || typeof item !== "string") {
        return [key, rewriteJsonLdPageUrls(item, canonicalUrl)];
      }
      try {
        const url = new URL(item, SITE_ORIGIN);
        return [key, url.origin === SITE_ORIGIN ? canonicalUrl : item];
      } catch {
        return [key, item];
      }
    }),
  );
}

export function setSeoMetadata(metadata: SeoMetadata): void {
  const currentPath =
    typeof window !== "undefined" &&
    OPAQUE_PAGE_PATH.test(window.location.pathname) &&
    !PERMANENT_MOVIE_PATH.test(metadata.canonicalPath)
      ? window.location.pathname
      : null;
  const localizedCanonicalPath =
    typeof window !== "undefined"
      ? localizePathname(
          metadata.canonicalPath,
          getRouteLanguage(window.location.pathname),
        )
      : metadata.canonicalPath;
  const localizedOpenGraphPath = metadata.openGraphPath
    ? typeof window !== "undefined"
      ? localizePathname(
          metadata.openGraphPath,
          getRouteLanguage(window.location.pathname),
        )
      : metadata.openGraphPath
    : localizedCanonicalPath;
  const canonical = new URL(
    currentPath ?? localizedCanonicalPath,
    SITE_ORIGIN,
  ).toString();
  const openGraphUrl = new URL(
    currentPath ?? localizedOpenGraphPath,
    SITE_ORIGIN,
  ).toString();
  const image =
    safeSeoUrl(metadata.imageUrl) ??
    SITE_ORIGIN +
      (metadata.canonicalPath === "/"
        ? "/og/home.jpg"
        : "/logos/kartiseret1.svg");
  const jsonLd =
    currentPath && metadata.jsonLd !== undefined
      ? rewriteJsonLdPageUrls(metadata.jsonLd, canonical)
      : metadata.jsonLd;
  document.title = metadata.title;
  setMeta(
    'meta[name="description"]',
    "name",
    "description",
    metadata.description,
  );
  setMeta(
    'meta[name="robots"]',
    "name",
    "robots",
    window.location.hostname.endsWith(".vercel.app")
      ? "noindex, nofollow"
      : (metadata.robots ?? "index, follow"),
  );
  setMeta('meta[property="og:title"]', "property", "og:title", metadata.title);
  setMeta(
    'meta[property="og:description"]',
    "property",
    "og:description",
    metadata.description,
  );
  setMeta('meta[property="og:image"]', "property", "og:image", image);
  setMeta(
    'meta[property="og:image:secure_url"]',
    "property",
    "og:image:secure_url",
    image,
  );
  setMeta(
    'meta[property="og:image:alt"]',
    "property",
    "og:image:alt",
    metadata.title,
  );
  setMeta('meta[property="og:url"]', "property", "og:url", openGraphUrl);
  if (metadata.openGraphLocale) {
    setMeta(
      'meta[property="og:locale"]',
      "property",
      "og:locale",
      metadata.openGraphLocale,
    );
  } else {
    document.head.querySelector('meta[property="og:locale"]')?.remove();
  }

  setMeta(
    'meta[name="twitter:card"]',
    "name",
    "twitter:card",
    "summary_large_image",
  );
  setMeta(
    'meta[name="twitter:title"]',
    "name",
    "twitter:title",
    metadata.title,
  );
  setMeta(
    'meta[name="twitter:description"]',
    "name",
    "twitter:description",
    metadata.description,
  );
  setMeta('meta[name="twitter:image"]', "name", "twitter:image", image);
  let canonicalElement = document.head.querySelector<HTMLLinkElement>(
    'link[rel="canonical"]',
  );
  if (!canonicalElement) {
    canonicalElement = document.createElement("link");
    canonicalElement.rel = "canonical";
    document.head.append(canonicalElement);
  }
  canonicalElement.href = canonical;
  const eligible =
    !window.location.hostname.endsWith(".vercel.app") &&
    !metadata.robots?.includes("noindex") &&
    !currentPath &&
    window.location.pathname === localizedCanonicalPath;
  document.head
    .querySelectorAll('link[rel="alternate"][hreflang]')
    .forEach((link) => link.remove());
  if (eligible) {
    for (const { language, path } of languagePair(localizedCanonicalPath)) {
      const link = document.createElement("link");
      link.rel = "alternate";
      link.hreflang = language;
      link.href = SITE_ORIGIN + path;
      document.head.append(link);
    }
  }

  const jsonLdElements = [
    ...document.head.querySelectorAll<HTMLScriptElement>(
      'script[type="application/ld+json"]',
    ),
  ];
  let jsonLdElement = jsonLdElements.shift();
  jsonLdElements.forEach((element) => element.remove());
  if (jsonLd === undefined) {
    jsonLdElement?.remove();
  } else {
    if (!jsonLdElement) {
      jsonLdElement = document.createElement("script");
      jsonLdElement.type = "application/ld+json";
      document.head.append(jsonLdElement);
    }
    jsonLdElement.textContent = serializeJsonLd(jsonLd);
  }
}

export function getCurrentRobotsDirectives(): string {
  return (
    document.head.querySelector<HTMLMetaElement>('meta[name="robots"]')
      ?.content ?? "index, follow"
  );
}
