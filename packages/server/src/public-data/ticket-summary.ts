import {
  canonicalCinemaName,
  findCinemaIdentityForScreening,
} from "@kartiseret/contracts/cinema-identities";
import {
  addShowtimeCalendarDays,
  createShowtimeInclusionPredicate,
  getShowtimeSortValue,
  getZonedDateTimeParts,
  SHOWTIME_TIME_ZONE,
  SHOWTIME_GRACE_PERIOD_MINUTES,
} from "@kartiseret/contracts/showtime-day";
import {
  buildShowtimeFilterSelections,
  getCanonicalShowtimeMeta,
} from "@kartiseret/contracts/showtime-filters";
import { SHOWTIME_FILTER_OPTIONS } from "@kartiseret/contracts/showtime-links";
import {
  type MovieDiscoveryRequest,
  movieTargetsSchema,
  movieWindowSchema,
  movieChoicesSchema,
  movieScheduleSchema,
  matchingPageSchema,
  bookingPageSchema,
  ticketMatchesDataSchema,
  type TicketMatchesRequest,
  ticketSummaryDataSchema,
  type TicketSummaryData,
  type TicketSummaryRequest,
} from "@kartiseret/contracts/ticket-summary";

import type { TicketAvailabilityShowtime } from "@kartiseret/contracts/public-data";
import type { PublicDataRepository, TicketCandidate } from "./repository.js";
import {
  getMovieDay,
  getShowtimeRange,
  getTicketAvailabilityShowtimes,
  normalizeHttpUrl,
  normalizeLocalTime,
} from "./service.js";

type Filters = TicketSummaryRequest["alert"]["filters"];
type Target = NonNullable<TicketSummaryData["first"]>;

function metadata(
  row: Pick<
    TicketCandidate,
    "screeningTech" | "screeningType" | "dubLanguage" | "showtime"
  >,
  client: TicketSummaryRequest["client"] | "web",
) {
  let tech = row.screeningTech ?? "";
  let kind = row.screeningType ?? "";
  // Swift separates on all punctuation. Android uses the shared token
  // delimiters but detects 3D at a word boundary. Keep their native behavior.
  if (client === "ios") {
    const type = kind.trim().replace(/\s+/g, " ");
    if (!/^(premium|not just cinema)$/i.test(type)) {
      kind = type.replace(/[^\p{L}\p{N}]+/gu, "+");
    }
    const vision = /\binfinity\s+vision\b/i.test(tech);
    tech =
      tech.replace(/[^\p{L}\p{N}]+/gu, "+") +
      (vision ? "+Infinity Vision" : "");
  }
  const meta = getCanonicalShowtimeMeta({
    time: row.showtime ?? "",
    screeningTech: tech,
    screeningType: kind,
    dubLanguage: row.dubLanguage,
  });
  if (client === "android") {
    meta.screenFormatToken = /(?:^|[^\p{L}\p{N}_])3D(?![\p{L}\p{N}_])/iu.test(
      tech,
    )
      ? "3D"
      : "2D";
    // Only the literal named type is special in the Android parser.
    if (
      /^not just cinema$/i.test(kind.trim().replace(/\s+/g, " ")) &&
      !/^not just cinema$/i.test(kind.trim())
    )
      meta.showTypeTokens = [];
  }
  return meta;
}

function filterMatcher(filters: Filters, alert: boolean) {
  const allowed = buildShowtimeFilterSelections(SHOWTIME_FILTER_OPTIONS, {
    version: 3,
    unchecked: filters,
  });
  return (meta: ReturnType<typeof metadata>) =>
    ((alert && !filters.showType.length) ||
      meta.showTypeTokens.some((t) => allowed.showType.has(t))) &&
    allowed.screenFormat.has(meta.screenFormatToken) &&
    meta.screeningTechTokens.some((t) => allowed.screeningTech.has(t)) &&
    ((alert && !filters.dubLanguage.length) ||
      allowed.dubLanguage.has(meta.dubLanguage));
}

function earlier(a: Target, b: Target, client: TicketSummaryRequest["client"]) {
  if (a.date !== b.date) return a.date < b.date;
  const diff =
    getShowtimeSortValue(a.showtime) - getShowtimeSortValue(b.showtime);
  if (diff !== 0) return diff < 0;
  // Android retains the first row in v1 SQL order for equal minutes.
  return (
    client === "ios" &&
    (a.city === b.city
      ? a.cinema.normalize() < b.cinema.normalize()
      : a.city.normalize() < b.city.normalize())
  );
}

async function candidates(
  repository: PublicDataRepository,
  input: TicketSummaryRequest,
  instant: Date,
): Promise<readonly TicketCandidate[]> {
  if (repository.discoveryRows && input.client === "ios") {
    return repository.discoveryRows(input.tmdbId, input.fromDate, {
      cities: input.alert.cities,
      ...discoveryClock(instant),
    });
  }
  if (repository.ticketCandidates) {
    const today = getZonedDateTimeParts(SHOWTIME_TIME_ZONE, instant).date;
    return repository.ticketCandidates(
      input.tmdbId,
      input.fromDate,
      input.client === "ios"
        ? { cities: input.alert.cities, today }
        : { city: input.selection.city, date: input.selection.date, today },
    );
  }
  // Immutable test repositories can keep using the original ordered read.
  const rows = await getTicketAvailabilityShowtimes(
    repository,
    input.tmdbId,
    input.fromDate,
  );
  return rows.map((row) => ({
    ...row,
    links: [row.englishHref, row.hebrewHref],
  }));
}

function visibleCandidate(
  row: TicketCandidate,
  fromDate: string,
  include: ReturnType<typeof createShowtimeInclusionPredicate>,
) {
  const city = row.screeningCity?.trim(),
    cinema = row.cinema?.trim(),
    date = row.dateOfShowing,
    time = normalizeLocalTime(row.showtime);
  if (
    !city ||
    !cinema ||
    !date ||
    date < fromDate ||
    !time ||
    // normalizeLocalTime leaves malformed strings unchanged. The inclusion
    // predicate reads just the HH:mm prefix, while v1 rejects trailing junk.
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    !include(date, time)
  )
    return null;
  const englishHref = row.links ? normalizeHttpUrl(row.links[0] ?? null) : null,
    hebrewHref = row.links ? normalizeHttpUrl(row.links[1] ?? null) : null;
  if (row.links !== null && !englishHref && !hebrewHref) return null;

  return { city, cinema, date, time, englishHref, hebrewHref };
}

function withLinks(
  item: NonNullable<ReturnType<typeof visibleCandidate>>,
  row: TicketCandidate,
): TicketAvailabilityShowtime {
  const { city, cinema, date, time, englishHref, hebrewHref } = item;
  if (!englishHref && !hebrewHref)
    throw new Error("Missing requested booking links.");
  return {
    screeningCity: city,
    dateOfShowing: date,
    showtime: time,
    cinema,
    englishHref,
    hebrewHref,
    screeningTech: row.screeningTech ?? "",
    screeningType: row.screeningType ?? "",
    dubLanguage: row.dubLanguage,
  };
}

export async function getTicketSummary(
  repository: PublicDataRepository,
  input: TicketSummaryRequest,
  instant = new Date(),
): Promise<TicketSummaryData> {
  const include = createShowtimeInclusionPredicate(instant);
  const requested = new Set(input.alert.cities);
  const coveredCities = new Set<string>();
  const alertMatches = filterMatcher(input.alert.filters, true);
  const selection = input.client === "android" ? input.selection : null;
  const matches = selection ? filterMatcher(selection.filters, false) : null;
  const excluded = new Set(selection?.excludedCinemaIds);
  const lastChoice = addShowtimeCalendarDays(input.fromDate, 179);
  const choices = new Map<string, string>();
  const showtimes: TicketAvailabilityShowtime[] = [];
  const cache = new Map<string, ReturnType<typeof metadata>>();
  let first: Target | null = null;
  const exclusions = new Map<string, boolean>();

  // Do not take a SQL LIMIT. Visibility, bookings, filters and per-city
  // coverage must be resolved before choosing a result.
  for (const row of await candidates(repository, input, instant)) {
    const item = visibleCandidate(row, input.fromDate, include);
    if (!item) continue;
    const { city, cinema, date, time } = item;
    if (selection && city === selection.city && date === selection.date) {
      // Android merges these with the independent schedule before applying
      // display preferences. Preserve duplicates and both booking languages.
      showtimes.push(withLinks(item, row));
    }
    const key = JSON.stringify([
      row.screeningType,
      row.screeningTech,
      row.dubLanguage,
    ]);
    let meta = cache.get(key);
    if (!meta) {
      meta = metadata(row, input.client);
      cache.set(key, meta);
    }
    if (requested.has(city) && alertMatches(meta)) {
      coveredCities.add(city);
      const target = { city, date, showtime: time, cinema };
      if (!first || earlier(target, first, input.client)) first = target;
    }
    // The Android date picker alone has a 180-day window. Alert coverage
    // above is intentionally unbounded. Preserve insertion order for ties.
    if (
      !selection ||
      !matches ||
      !lastChoice ||
      date > lastChoice ||
      !matches(meta)
    )
      continue;
    if (excluded.size) {
      const identity = JSON.stringify([city, cinema]);
      if (!exclusions.has(identity))
        exclusions.set(
          identity,
          excluded.has(findCinemaIdentityForScreening(city, cinema)?.id ?? ""),
        );
      if (exclusions.get(identity)) continue;
    }
    if (city === selection.city) {
      if (date > selection.date && !choices.has(city)) choices.set(city, date);
    } else if (!choices.has(city) || date === selection.date)
      choices.set(city, date);
  }
  const covered =
    input.alert.notificationMode === "first_per_city"
      ? (input.client === "ios" || requested.size > 0) &&
        coveredCities.size === requested.size
      : coveredCities.size > 0;
  return ticketSummaryDataSchema.parse({
    version: 2,
    covered,
    first: covered ? first : null,
    showtimes,
    alternatives: Array.from(choices, ([city, date]) => ({ city, date })),
  });
}

// The saved-alert dialog needs actual links for each matching row. Walk
// ordered database chunks in the same snapshot. Offset counts candidates,
// including rejected rows, independent of the number of matches returned.
export async function getTicketMatches(
  repository: PublicDataRepository,
  input: TicketMatchesRequest,
  instant = new Date(),
) {
  return ticketMatchesDataSchema.parse(
    await readMatches(repository, input, instant, 50),
  );
}

async function readMatches(
  repository: PublicDataRepository,
  input: Omit<TicketMatchesRequest, "alert"> & {
    alert: Pick<TicketMatchesRequest["alert"], "cities" | "filters">;
  },
  instant: Date,
  size: number,
) {
  if (!repository.ticketCandidates)
    throw new Error("Missing ticket match reader.");
  const matches = filterMatcher(input.alert.filters, true);
  const include = createShowtimeInclusionPredicate(instant);
  const cities = new Set(input.alert.cities);
  const showtimes: TicketAvailabilityShowtime[] = [];
  let offset = input.offset;
  let limit = size + 1;
  while (cities.size) {
    const before = showtimes.length;
    const rows = await repository.ticketCandidates(
      input.tmdbId,
      input.fromDate,
      { cities: [...cities], page: { offset, limit } },
    );
    for (const row of rows) {
      const item = visibleCandidate(row, input.fromDate, include);
      if (item && cities.has(item.city) && matches(metadata(row, "android"))) {
        if (showtimes.length === size)
          return {
            version: 2,
            showtimes,
            nextOffset: offset,
          };
        showtimes.push(withLinks(item, row));
      }
      offset++;
    }
    if (rows.length < limit) break;
    // Dense pages fetch one extra match, not a second page worth of links.
    // Grow the batch only when a filter rejects an entire chunk.
    limit =
      before === showtimes.length
        ? Math.min(256, limit * 2)
        : Math.max(16, size + 1 - showtimes.length);
  }
  return {
    version: 2,
    showtimes,
    nextOffset: null,
  };
}

// Only factor an identical, bounded directory prefix. No URL parsing,
// normalization or resolution during packing or reconstruction.
function packLinks(column: (string | null)[]) {
  const links = column.filter((link) => link !== null);
  if (links.length < 4) return "";
  const first = links[0]!;
  let end = Math.min(first.length, 256);
  for (const link of links) {
    let i = 0;
    while (i < end && link[i] === first[i]) i++;
    end = i;
  }
  const prefix = first.slice(0, end).split(/[?#]/, 1)[0]!;
  const directory = prefix.slice(0, prefix.lastIndexOf("/") + 1);
  if (!/^https?:\/\/[^/]+\//i.test(directory)) return "";
  for (const [i, link] of column.entries()) {
    if (link !== null) column[i] = link.slice(directory.length);
  }
  return directory;
}

export function discoveryClock(instant: Date) {
  const { date, hour, minute } = getZonedDateTimeParts(
    SHOWTIME_TIME_ZONE,
    instant,
  );
  return {
    civilDate: date,
    minute: hour * 60 + minute - SHOWTIME_GRACE_PERIOD_MINUTES,
  };
}

export async function discoverMovie(
  repository: PublicDataRepository,
  input: MovieDiscoveryRequest,
  instant = new Date(),
) {
  const { tmdbId, fromDate } = input;
  if (input.kind === "window") {
    if (!repository.nextMovieDate)
      throw new Error("Missing movie window reader");
    const start = addShowtimeCalendarDays(fromDate, 7);
    const end = addShowtimeCalendarDays(fromDate, 179);
    if (!start || !end) throw new Error("Invalid movie window");
    const first = await repository.nextMovieDate(
      tmdbId,
      input.city,
      start,
      end,
    );
    const through = first
      ? [addShowtimeCalendarDays(first, 6) ?? end, end].sort()[0]!
      : end;
    const showtimes = first
      ? await getShowtimeRange(repository, {
          tmdbId,
          city: input.city,
          startDate: first,
          endDate: through,
        })
      : [];
    return movieWindowSchema.parse({ version: 2, through, showtimes });
  }
  if (input.kind === "schedule") {
    const schedule = movieScheduleSchema.parse({
      version: 2,
      ...(await getMovieDay(
        repository,
        tmdbId,
        input.city,
        input.date,
        fromDate,
        input.commercialOnly,
      )),
    });
    if (!input.ifEmpty || input.commercialOnly) return schedule;
    // Keep the complete day reusable across preference changes. A visible
    // programme or an unlinked row is enough to suppress discovery.
    const include = createShowtimeInclusionPredicate(instant);
    const allowed = filterMatcher(input.ifEmpty.filters, false);
    const excluded = new Set(input.ifEmpty.excludedCinemaIds);
    const visible = (row: TicketAvailabilityShowtime) =>
      row.screeningCity === input.city &&
      row.dateOfShowing === input.date &&
      include(row.dateOfShowing, row.showtime) &&
      allowed(metadata(row, "android")) &&
      (!excluded.size ||
        !excluded.has(
          findCinemaIdentityForScreening(row.screeningCity, row.cinema)?.id ??
            "",
        ));
    if (schedule.showtimes.some(visible) || schedule.supplement.some(visible))
      return schedule;
    const { alternatives } = await readAlternatives(
      repository,
      {
        kind: "alternatives",
        client: "android",
        tmdbId,
        fromDate,
        city: input.city,
        date: input.date,
        ...input.ifEmpty,
      },
      instant,
    );
    return { ...schedule, alternatives };
  }
  if (input.kind === "matches" || input.kind === "bookings") {
    const batch = input.kind === "bookings" ? input.batch : undefined;
    const page = await readMatches(
      repository,
      input.kind === "matches"
        ? input
        : { tmdbId, fromDate, offset: input.offset, alert: input },
      instant,
      input.offset ? (batch ?? 200) : 50,
    );
    // Preserve row order and both links. Constant columns need one value.
    const columns = (
      [
        "screeningCity",
        "dateOfShowing",
        "cinema",
        "showtime",
        "englishHref",
        "hebrewHref",
        "screeningTech",
        "screeningType",
        "dubLanguage",
      ] as const
    ).map((key) => {
      const column = page.showtimes.map((x) => x[key]);
      return column.every((value) => value === column[0])
        ? column.slice(0, 1)
        : column;
    });
    const result = {
      version: 2,
      count: page.showtimes.length,
      columns,
      nextOffset: page.nextOffset,
    };
    if (input.kind === "matches") return matchingPageSchema.parse(result);
    const prefixes = [packLinks(columns[4]!), packLinks(columns[5]!)];
    return bookingPageSchema.parse(
      prefixes.some(Boolean) ? { ...result, prefixes } : result,
    );
  }
  if (input.kind === "alternatives")
    return readAlternatives(repository, input, instant);
  if (!repository.discoveryRows) throw new Error("Missing discovery reader");
  const rows = await repository.discoveryRows(tmdbId, fromDate, {
    cities: input.alert.cities,
    ...discoveryClock(instant),
  });
  const include = createShowtimeInclusionPredicate(instant);
  const matches = filterMatcher(input.alert.filters, true);
  const byCity = new Map<string, Target>();
  for (const row of rows) {
    const x = visibleCandidate(row, fromDate, include);
    if (
      !x ||
      !input.alert.cities.includes(x.city) ||
      !matches(metadata(row, input.client))
    )
      continue;
    const target = {
      city: x.city,
      date: x.date,
      showtime: x.time,
      cinema: x.cinema,
    };
    const prior = byCity.get(x.city);
    if (!prior || earlier(target, prior, "android")) {
      // Preserve the winning row's position in the stable v1 tie order.
      byCity.delete(x.city);
      byCity.set(x.city, target);
    }
  }
  const targets = [...byCity.values()]
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        getShowtimeSortValue(a.showtime) - getShowtimeSortValue(b.showtime),
    )
    .map(({ city, date, showtime }) => ({ city, date, showtime }));
  return movieTargetsSchema.parse({ version: 2, targets });
}

async function readAlternatives(
  repository: PublicDataRepository,
  input: Extract<MovieDiscoveryRequest, { kind: "alternatives" }>,
  instant: Date,
) {
  if (!repository.discoveryRows) throw new Error("Missing discovery reader");
  const { tmdbId, fromDate } = input;
  const rows = await repository.discoveryRows(tmdbId, fromDate, {
    city: input.city,
    date: input.date,
    schedules: input.client === "ios",
    ...discoveryClock(instant),
  });
  const include = createShowtimeInclusionPredicate(instant);
  const choices = new Map<string, string>();
  const excluded = new Set(input.excludedCinemaIds);
  const allowed = filterMatcher(input.filters, false);
  const last = addShowtimeCalendarDays(fromDate, 179);
  for (const row of rows) {
    const x = visibleCandidate(row, fromDate, include);
    if (!x || !last || x.date > last || !allowed(metadata(row, input.client)))
      continue;
    const city = x.city;
    if (input.client === "ios" && city !== row.screeningCity) continue;
    const cinema =
      input.client === "ios" ? canonicalCinemaName(x.cinema) : x.cinema;
    if (
      excluded.size &&
      excluded.has(findCinemaIdentityForScreening(city, cinema)?.id ?? "")
    )
      continue;
    if (city === input.city && x.date <= input.date) continue;
    if (!choices.has(city) || x.date === input.date) choices.set(city, x.date);
  }
  return movieChoicesSchema.parse({
    version: 2,
    alternatives: Array.from(choices, ([city, date]) => ({ city, date })),
  });
}
