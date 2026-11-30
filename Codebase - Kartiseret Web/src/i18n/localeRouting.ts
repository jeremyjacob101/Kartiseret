import type { AppLanguage } from "@kartiseret/contracts/preferences";

export const HEBREW_ROUTE_PREFIX = "/he";

export function getRouteLanguage(pathname: string): AppLanguage {
  return pathname === HEBREW_ROUTE_PREFIX ||
    pathname.startsWith(`${HEBREW_ROUTE_PREFIX}/`)
    ? "he"
    : "en";
}

export function stripHebrewRoutePrefix(pathname: string): string {
  if (pathname === HEBREW_ROUTE_PREFIX) return "/";
  return pathname.startsWith(`${HEBREW_ROUTE_PREFIX}/`)
    ? pathname.slice(HEBREW_ROUTE_PREFIX.length)
    : pathname;
}

export function getRouteBasename(pathname: string): string | undefined {
  return getRouteLanguage(pathname) === "he" ? HEBREW_ROUTE_PREFIX : undefined;
}

export function localizePathname(
  pathname: string,
  language: AppLanguage,
): string {
  const logicalPath = stripHebrewRoutePrefix(pathname);
  return language === "he"
    ? `${HEBREW_ROUTE_PREFIX}${logicalPath === "/" ? "" : logicalPath}`
    : logicalPath;
}
