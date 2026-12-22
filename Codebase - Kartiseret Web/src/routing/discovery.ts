import { getShowtimesCityFromPath, getShowtimesCityPath } from "@kartiseret/contracts/showtime-routes";
import { isIndexableNamedPagePath, isReservedRouteSegment } from "@kartiseret/contracts/public-routes";
import { getCinemaIdentityFromPath, getCinemaPath } from "@kartiseret/contracts/cinema-identities";
import { localizePathname, stripHebrewRoutePrefix } from "../i18n/localeRouting.js";

export function isDiscoveryPath(path: string): boolean {
  const city = getShowtimesCityFromPath(path);
  if (city) return path === getShowtimesCityPath(city);
  const cinema = getCinemaIdentityFromPath(path);
  return (
    isIndexableNamedPagePath(path) ||
    (cinema !== null && getCinemaPath(cinema) === path) ||
    (/^\/[0-9A-Za-z]{3}$/.test(path) && !isReservedRouteSegment(path.slice(1)))
  );
}

export function languagePair(path: string) {
  const logical = stripHebrewRoutePrefix(path);
  if (!isDiscoveryPath(logical)) return [];
  return (["en", "he"] as const).map((language) => ({
    language,
    path: localizePathname(logical, language),
  }));
}
