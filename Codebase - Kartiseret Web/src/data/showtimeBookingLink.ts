import type { AppLanguage } from "@kartiseret/contracts/preferences";
import type { ShowtimeEntry } from "./movieCatalog";

export function getShowtimeBookingLink(
  { href, hebrewHref }: Pick<ShowtimeEntry, "href" | "hebrewHref">,
  language: AppLanguage,
): string | null {
  return (language === "he" ? hebrewHref || href : href || hebrewHref) || null;
}
