import {
  httpUrlSchema,
  isoDateStringSchema,
  movieCodeSchema,
  nonEmptyTrimmedStringSchema,
  safeParseJson,
  tmdbIdSchema,
} from "./runtime.js";
import { getCinemaDayDate, SHOWTIME_TIME_ZONE } from "./showtime-day.js";
import { CINEMA_IDENTITIES } from "./cinema-identities.js";
import * as z from "zod";

export const URL_ALPHABET =
  "1iljIt23457fkrsvxyzFJLT0689abcdeghnopquABCDEGHKNOPQRSUVXYZmwMW";
export const DATE_CODE_ALPHABET =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export const SHOWTIME_LINK_TIME_ZONE = SHOWTIME_TIME_ZONE;
export const SHOWTIME_LINK_DATE_COUNT = 62;
export const SHOWTIME_FILTER_MASK_WIDTH = 4;
export const SHOWTIME_FILTER_BIT_COUNT = 21;
export const SHOWTIME_FILTER_CAPACITY_BIT_COUNT = 23;
export const CURRENT_CITY_CODE = "1";
export const ALL_FILTERS_SHORTCUT = "j";
export const EDIT_MODE_MARKER = "i";
export const STRUCTURED_SHOWTIME_SHARE_LENGTH = 10;
export const STRUCTURED_SHOWTIME_DATE_ORIGIN = "2026-01-01";
export const STRUCTURED_SHOWTIME_DATE_CAPACITY = 62 ** 2;
export const STRUCTURED_SHOWTIME_FINAL_ALPHABET = URL_ALPHABET.replace("i", "");

const MILLISECONDS_PER_DAY = 86_400_000;
const STRUCTURED_SHOWTIME_DATE_ORIGIN_DAY = Math.floor(
  Date.parse(`${STRUCTURED_SHOWTIME_DATE_ORIGIN}T00:00:00.000Z`) /
    MILLISECONDS_PER_DAY,
);
const STRUCTURED_SHOWTIME_MASK_CAPACITY = 2 ** SHOWTIME_FILTER_BIT_COUNT;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const URL_ALPHABET_INDEX = new Map(
  [...URL_ALPHABET].map((character, index) => [character, index] as const),
);
const DATE_CODE_ALPHABET_INDEX = new Map(
  [...DATE_CODE_ALPHABET].map(
    (character, index) => [character, index] as const,
  ),
);

export const SHOWTIME_FILTER_OPTIONS = Object.freeze({
  showType: Object.freeze([
    "Regular",
    "VIP",
    "VIP Light",
    "Upgrade",
    "Prime",
    "Lounge",
    "Premium",
    "Not Just Cinema",
  ]),
  screeningTech: Object.freeze([
    "Standard",
    "HFR",
    "IMAX",
    "Atmos",
    "ONYX",
    "ScreenX",
    "4DX",
    "Infinity Vision",
  ]),
  screenFormat: Object.freeze(["2D", "3D"]),
  dubLanguage: Object.freeze(["Original", "Hebrew", "French"]),
});

export type ShowtimeFilterGroup = keyof typeof SHOWTIME_FILTER_OPTIONS;

export type EncodedUncheckedFilters = Record<
  ShowtimeFilterGroup,
  readonly string[]
>;

export type PersistedShowtimeFilterState = {
  version: 3;
  unchecked: Record<ShowtimeFilterGroup, string[]>;
};

export type CanonicalShowtimeFilterMetadata = {
  showTypeTokens: readonly string[];
  screenFormatToken: string;
  screeningTechTokens: readonly string[];
  dubLanguage: string;
};

export type CanonicalShowtimeFilterSelections = Record<
  ShowtimeFilterGroup,
  ReadonlySet<string>
>;

type FilterBitAssignment = {
  bit: number;
  group: ShowtimeFilterGroup;
  value: string;
};

export const SHOWTIME_FILTER_BIT_ASSIGNMENTS: readonly FilterBitAssignment[] =
  Object.freeze(
    (
      [
        { bit: 0, group: "showType", value: "Not Just Cinema" },
        { bit: 1, group: "showType", value: "Premium" },
        { bit: 2, group: "showType", value: "Lounge" },
        { bit: 3, group: "showType", value: "Prime" },
        { bit: 4, group: "showType", value: "Upgrade" },
        { bit: 5, group: "showType", value: "VIP Light" },
        { bit: 6, group: "showType", value: "VIP" },
        { bit: 7, group: "screeningTech", value: "4DX" },
        { bit: 8, group: "screeningTech", value: "ScreenX" },
        { bit: 9, group: "screeningTech", value: "ONYX" },
        { bit: 10, group: "screeningTech", value: "Atmos" },
        { bit: 11, group: "screeningTech", value: "HFR" },
        { bit: 12, group: "screenFormat", value: "3D" },
        { bit: 13, group: "dubLanguage", value: "French" },
        { bit: 14, group: "dubLanguage", value: "Hebrew" },
        { bit: 15, group: "screeningTech", value: "IMAX" },
        { bit: 16, group: "dubLanguage", value: "Original" },
        { bit: 17, group: "screenFormat", value: "2D" },
        { bit: 18, group: "screeningTech", value: "Standard" },
        { bit: 19, group: "showType", value: "Regular" },
        { bit: 20, group: "screeningTech", value: "Infinity Vision" },
      ] satisfies FilterBitAssignment[]
    ).map((assignment) => Object.freeze(assignment)),
  );

export const CITY_BY_CODE = Object.freeze({
  i: "Jerusalem",
  l: "Tel Aviv",
  j: "Glilot",
  I: "Modiin",
  t: "Herziliya",
  "2": "Afula",
  "3": "Ashdod",
  "4": "Ashkelon",
  "5": "Ayalon",
  c: "Bat Yam",
  "7": "Beer Sheva",
  f: "Carmiel",
  k: "Chadera",
  r: "Even Yehuda",
  s: "Givatayim",
  v: "Haifa",
  x: "Kfar Saba",
  y: "Kiryat Bialik",
  z: "Kiryat Ono",
  F: "Nahariya",
  J: "Netanya",
  L: "Omer",
  T: "Petach Tikvah",
  "0": "Raanana",
  "6": "Ramat Hasharon",
  "8": "Rehovot",
  "9": "Rishon Letzion",
  a: "Zichron Yaakov",
  b: "Holon",
});

export const CITY_CODE_BY_NAME: Readonly<Record<string, string>> =
  Object.freeze(
    Object.fromEntries(
      Object.entries(CITY_BY_CODE).map(([code, city]) => [city, code]),
    ),
  );

const movieRouteModeSchema = z.enum(["share", "edit"]);
const supportedFilterMaskSchema = z
  .number()
  .int()
  .min(0)
  .max(2 ** SHOWTIME_FILTER_BIT_COUNT - 1);
const encodedMovieRouteStateSchema = z.object({
  movieCode: movieCodeSchema,
  cityCode: z.string().length(1),
  dateCode: z.string().length(1),
  filterMask: supportedFilterMaskSchema,
  mode: movieRouteModeSchema,
});
export const movieShowtimeShareStateSchema = z.object({
  movieCode: movieCodeSchema,
  tmdbId: tmdbIdSchema.optional(),
  city: nonEmptyTrimmedStringSchema,
  date: isoDateStringSchema,
  filterMask: supportedFilterMaskSchema,
  excludedCinemaIds: z
    .array(
      z
        .string()
        .refine((id) => CINEMA_IDENTITIES.some((cinema) => cinema.id === id)),
    )
    .max(CINEMA_IDENTITIES.length)
    .optional(),
});
const filterValueSchema = z.string();
const movieRouteCodeInputSchema = z.string().max(10);

export type MovieRouteMode = z.infer<typeof movieRouteModeSchema>;

export type ParsedMovieRoute =
  | {
      kind: "plain";
      movieCode: string;
    }
  | {
      kind: "encoded";
      movieCode: string;
      cityCode: string;
      dateCode: string;
      filterMask: number;
      mode: MovieRouteMode;
      usedFilterShortcut: boolean;
    }
  | {
      kind: "structured-share";
      movieCode: string;
      date: string;
      city: string;
      filterMask: number;
    };

export type StructuredShowtimeShare = {
  movieCode: string;
  city: string;
  date: string;
  filterMask: number;
};

export type EncodedMovieRouteState = z.input<
  typeof encodedMovieRouteStateSchema
>;

export type MovieShowtimeShareState = z.input<
  typeof movieShowtimeShareStateSchema
>;

export const persistedShowtimeFilterInputSchema = z
  .object({
    version: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    unchecked: z
      .object({
        showType: z.unknown().optional(),
        screeningTech: z.unknown().optional(),
        screenFormat: z.unknown().optional(),
        dubLanguage: z.unknown().optional(),
      })
      .optional()
      .default({}),
  })
  .passthrough();
type PersistedShowtimeFilterInput = z.output<
  typeof persistedShowtimeFilterInputSchema
>;
type ValidatedEncodedMovieRouteState = z.output<
  typeof encodedMovieRouteStateSchema
>;

function normalizeFilterValue(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function normalizeUniqueFilterList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return [
    ...new Set(
      value
        .flatMap((entry) => {
          const result = filterValueSchema.safeParse(entry);
          return result.success ? [result.data] : [];
        })
        .map(normalizeFilterValue)
        .filter(Boolean),
    ),
  ].sort((left, right) => left.localeCompare(right));
}

function normalizePersistedShowtimeFilterState(
  candidate: PersistedShowtimeFilterInput,
): PersistedShowtimeFilterState {
  const unchecked = candidate.unchecked;
  const rawScreeningTech = normalizeUniqueFilterList(unchecked?.screeningTech);
  const screenFormat =
    candidate.version === 1
      ? rawScreeningTech.filter((entry) => entry === "2D" || entry === "3D")
      : normalizeUniqueFilterList(unchecked?.screenFormat);

  return {
    version: 3,
    unchecked: {
      showType: normalizeUniqueFilterList(unchecked?.showType),
      screeningTech:
        candidate.version === 1
          ? rawScreeningTech.filter((entry) => entry !== "2D" && entry !== "3D")
          : rawScreeningTech,
      screenFormat,
      dubLanguage: normalizeUniqueFilterList(unchecked?.dubLanguage),
    },
  };
}

export function migrateShowtimeFilterState(
  value: unknown,
): PersistedShowtimeFilterState | null {
  const result = persistedShowtimeFilterInputSchema.safeParse(value);
  return result.success
    ? normalizePersistedShowtimeFilterState(result.data)
    : null;
}

export function migrateShowtimeFilterJson(
  rawValue: string,
): PersistedShowtimeFilterState | null {
  const parsed = safeParseJson(rawValue, persistedShowtimeFilterInputSchema);
  return parsed ? normalizePersistedShowtimeFilterState(parsed) : null;
}

export function isCanonicalShowtimeFilterMatch(
  metadata: CanonicalShowtimeFilterMetadata,
  selections: CanonicalShowtimeFilterSelections,
): boolean {
  return (
    metadata.showTypeTokens.length > 0 &&
    metadata.showTypeTokens.some((token) => selections.showType.has(token)) &&
    selections.screenFormat.has(metadata.screenFormatToken) &&
    metadata.screeningTechTokens.length > 0 &&
    metadata.screeningTechTokens.some((token) =>
      selections.screeningTech.has(token),
    ) &&
    selections.dubLanguage.has(metadata.dubLanguage)
  );
}

function parseIsoDateParts(dateString: string): {
  day: number;
  month: number;
  year: number;
} | null {
  if (!isoDateStringSchema.safeParse(dateString).success) {
    return null;
  }

  const match = ISO_DATE_PATTERN.exec(dateString);

  if (!match) {
    return null;
  }

  const year = Number.parseInt(match[1] ?? "", 10);
  const month = Number.parseInt(match[2] ?? "", 10);
  const day = Number.parseInt(match[3] ?? "", 10);
  const timestamp = Date.UTC(year, month - 1, day);
  const date = new Date(timestamp);

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return { day, month, year };
}

function formatUtcCalendarDate(date: Date): string {
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

export function addCalendarDays(
  dateString: string,
  dayOffset: number,
): string | null {
  const parts = parseIsoDateParts(dateString);

  if (!parts || !Number.isInteger(dayOffset)) {
    return null;
  }

  return formatUtcCalendarDate(
    new Date(Date.UTC(parts.year, parts.month - 1, parts.day + dayOffset)),
  );
}

export type TargetedShowtimePrefetchRange = {
  startDate: string;
  endDate: string;
};

type TargetedShowtimePrefetchRangeOptions = {
  previewDate: string;
  windowStartDate: string;
  windowEndDate: string;
  chunkDayCount: number;
  triggerDayCount: number;
  isDateCovered: (date: string) => boolean;
};

export function getTargetedShowtimePrefetchRange({
  previewDate,
  windowStartDate,
  windowEndDate,
  chunkDayCount,
  triggerDayCount,
  isDateCovered,
}: TargetedShowtimePrefetchRangeOptions): TargetedShowtimePrefetchRange | null {
  if (
    previewDate < windowStartDate ||
    previewDate > windowEndDate ||
    chunkDayCount <= 0 ||
    triggerDayCount <= 0 ||
    triggerDayCount > chunkDayCount ||
    !isDateCovered(previewDate)
  ) {
    return null;
  }

  let firstUncoveredDate = previewDate;
  let coveredDateCount = 0;

  while (
    firstUncoveredDate <= windowEndDate &&
    isDateCovered(firstUncoveredDate)
  ) {
    coveredDateCount += 1;
    const nextDate = addCalendarDays(firstUncoveredDate, 1);

    if (!nextDate) {
      return null;
    }

    firstUncoveredDate = nextDate;
  }

  const prefetchRemainingDayThreshold = chunkDayCount - triggerDayCount + 1;

  if (
    firstUncoveredDate > windowEndDate ||
    coveredDateCount > prefetchRemainingDayThreshold
  ) {
    return null;
  }

  const requestedEndDate = addCalendarDays(
    firstUncoveredDate,
    chunkDayCount - 1,
  );

  return {
    startDate: firstUncoveredDate,
    endDate:
      requestedEndDate && requestedEndDate < windowEndDate
        ? requestedEndDate
        : windowEndDate,
  };
}

export function getCalendarDateInTimeZone(
  timeZone: string,
  instant: Date = new Date(),
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  const dateString = `${year}-${month}-${day}`;

  return parseIsoDateParts(dateString)
    ? dateString
    : formatUtcCalendarDate(instant);
}

export function getJerusalemCalendarDate(instant: Date = new Date()): string {
  return getCalendarDateInTimeZone(SHOWTIME_LINK_TIME_ZONE, instant);
}

export function getJerusalemCinemaDate(instant: Date = new Date()): string {
  return getCinemaDayDate(instant, SHOWTIME_LINK_TIME_ZONE);
}

export function encodeDateCode(dateString: string): string | null {
  const parts = parseIsoDateParts(dateString);

  if (!parts) {
    return null;
  }

  const epochDay = Math.floor(
    Date.UTC(parts.year, parts.month - 1, parts.day) / MILLISECONDS_PER_DAY,
  );
  const alphabetIndex =
    ((epochDay % DATE_CODE_ALPHABET.length) + DATE_CODE_ALPHABET.length) %
    DATE_CODE_ALPHABET.length;

  return DATE_CODE_ALPHABET[alphabetIndex] ?? null;
}

export function decodeDateCode(code: string, today: string): string | null {
  if (!DATE_CODE_ALPHABET_INDEX.has(code) || !parseIsoDateParts(today)) {
    return null;
  }

  for (let offset = 0; offset < SHOWTIME_LINK_DATE_COUNT; offset += 1) {
    const candidate = addCalendarDays(today, offset);

    if (candidate && encodeDateCode(candidate) === code) {
      return candidate;
    }
  }

  return null;
}

export function isDateInShowtimeLinkWindow(
  dateString: string,
  today: string,
): boolean {
  const lastDate = addCalendarDays(today, SHOWTIME_LINK_DATE_COUNT - 1);

  return Boolean(
    parseIsoDateParts(dateString) &&
    parseIsoDateParts(today) &&
    lastDate &&
    dateString >= today &&
    dateString <= lastDate,
  );
}

export function encodeBase62Fixed(value: number, width: number): string | null {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    !Number.isSafeInteger(width) ||
    width <= 0 ||
    value >= URL_ALPHABET.length ** width
  ) {
    return null;
  }

  let remaining = value;
  const digits = Array.from({ length: width }, () => URL_ALPHABET[0] ?? "");

  for (let index = width - 1; index >= 0; index -= 1) {
    digits[index] = URL_ALPHABET[remaining % URL_ALPHABET.length] ?? "";
    remaining = Math.floor(remaining / URL_ALPHABET.length);
  }

  return digits.join("");
}

export function decodeBase62(value: string): number | null {
  if (!value) {
    return null;
  }

  let decoded = 0;

  for (const character of value) {
    const digit = URL_ALPHABET_INDEX.get(character);

    if (digit === undefined) {
      return null;
    }

    decoded = decoded * URL_ALPHABET.length + digit;
  }

  return Number.isSafeInteger(decoded) ? decoded : null;
}

export function encodeStructuredShowtimeShareCode(
  state: StructuredShowtimeShare,
): string | null {
  const movieResult = movieCodeSchema.safeParse(state.movieCode);
  const cityCode = getExplicitCityCode(state.city);
  const dateParts = parseIsoDateParts(state.date);
  const filterMask = state.filterMask;

  if (
    !movieResult.success ||
    !cityCode ||
    !dateParts ||
    !Number.isSafeInteger(filterMask) ||
    filterMask < 0 ||
    filterMask >= STRUCTURED_SHOWTIME_MASK_CAPACITY
  ) {
    return null;
  }

  const cityIndex = URL_ALPHABET_INDEX.get(cityCode);
  if (cityIndex === undefined) return null;

  const day = Math.floor(
    Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day) /
      MILLISECONDS_PER_DAY,
  );
  const dateOffset = day - STRUCTURED_SHOWTIME_DATE_ORIGIN_DAY;
  if (dateOffset < 0 || dateOffset >= STRUCTURED_SHOWTIME_DATE_CAPACITY) {
    return null;
  }

  // Layout: 3 movie chars, 2 days since the fixed origin, then a 5-char
  // mixed-radix field for the city index and all 21 showtime-filter bits.
  const packedSettings =
    cityIndex * STRUCTURED_SHOWTIME_MASK_CAPACITY + filterMask;
  // The final digit has 61 values because lowercase "i" stays reserved for
  // the older edit-route marker. Four full base62 digits plus that digit
  // provide enough combinations for every supported city and filter mask.
  const settingsPrefix = Math.floor(packedSettings / 61);
  const settingsSuffix = packedSettings % 61;
  const dateCode = encodeBase62Fixed(dateOffset, 2);
  const settingsCode = encodeBase62Fixed(settingsPrefix, 4);
  const settingsFinalCharacter =
    STRUCTURED_SHOWTIME_FINAL_ALPHABET[settingsSuffix];

  if (!dateCode || !settingsCode || !settingsFinalCharacter) return null;

  return `${state.movieCode}${dateCode}${settingsCode}${settingsFinalCharacter}`;
}

export function decodeStructuredShowtimeShareCode(
  value: string,
): Extract<ParsedMovieRoute, { kind: "structured-share" }> | null {
  if (
    value.length !== STRUCTURED_SHOWTIME_SHARE_LENGTH ||
    value.endsWith(EDIT_MODE_MARKER)
  ) {
    return null;
  }

  const movieCode = value.slice(0, 3);
  if (!movieCodeSchema.safeParse(movieCode).success) return null;

  const dateOffset = decodeBase62(value.slice(3, 5));
  const settingsPrefix = decodeBase62(value.slice(5, 9));
  const settingsSuffix = STRUCTURED_SHOWTIME_FINAL_ALPHABET.indexOf(
    value[9] ?? "",
  );
  if (
    dateOffset === null ||
    dateOffset >= STRUCTURED_SHOWTIME_DATE_CAPACITY ||
    settingsPrefix === null ||
    settingsSuffix < 0
  ) {
    return null;
  }

  const packedSettings = settingsPrefix * 61 + settingsSuffix;
  const cityIndex = Math.floor(
    packedSettings / STRUCTURED_SHOWTIME_MASK_CAPACITY,
  );
  const filterMask = packedSettings % STRUCTURED_SHOWTIME_MASK_CAPACITY;
  const cityCode = URL_ALPHABET[cityIndex];
  const city = cityCode
    ? CITY_BY_CODE[cityCode as keyof typeof CITY_BY_CODE]
    : null;
  const date = formatUtcCalendarDate(
    new Date(
      (STRUCTURED_SHOWTIME_DATE_ORIGIN_DAY + dateOffset) * MILLISECONDS_PER_DAY,
    ),
  );

  return city
    ? { kind: "structured-share", movieCode, date, city, filterMask }
    : null;
}

export function isSupportedFilterMask(mask: number): boolean {
  return (
    Number.isSafeInteger(mask) &&
    mask >= 0 &&
    mask < 2 ** SHOWTIME_FILTER_BIT_COUNT
  );
}

export function encodeFilterMask(mask: number): string | null {
  return isSupportedFilterMask(mask)
    ? encodeBase62Fixed(mask, SHOWTIME_FILTER_MASK_WIDTH)
    : null;
}

export function decodeFilterMask(value: string): number | null {
  if (value.length !== SHOWTIME_FILTER_MASK_WIDTH) {
    return null;
  }

  const mask = decodeBase62(value);
  return mask !== null && isSupportedFilterMask(mask) ? mask : null;
}

export function filterMaskFromUnchecked(
  unchecked: EncodedUncheckedFilters,
): number {
  const uncheckedSets: Record<ShowtimeFilterGroup, ReadonlySet<string>> = {
    showType: new Set(unchecked.showType),
    screeningTech: new Set(unchecked.screeningTech),
    screenFormat: new Set(unchecked.screenFormat),
    dubLanguage: new Set(unchecked.dubLanguage),
  };
  let mask = 0;

  for (const assignment of SHOWTIME_FILTER_BIT_ASSIGNMENTS) {
    if (uncheckedSets[assignment.group].has(assignment.value)) {
      mask += 2 ** assignment.bit;
    }
  }

  return mask;
}

export function uncheckedFromFilterMask(
  mask: number,
): EncodedUncheckedFilters | null {
  if (!isSupportedFilterMask(mask)) {
    return null;
  }

  const unchecked: Record<ShowtimeFilterGroup, string[]> = {
    showType: [],
    screeningTech: [],
    screenFormat: [],
    dubLanguage: [],
  };

  for (const assignment of SHOWTIME_FILTER_BIT_ASSIGNMENTS) {
    if ((mask & (2 ** assignment.bit)) !== 0) {
      unchecked[assignment.group].push(assignment.value);
    }
  }

  return unchecked;
}

export function parseMovieRouteCode(value: string): ParsedMovieRoute | null {
  const routeCodeResult = movieRouteCodeInputSchema.safeParse(value);

  if (!routeCodeResult.success) {
    return null;
  }

  const routeCode = routeCodeResult.data;

  if (routeCode.length === STRUCTURED_SHOWTIME_SHARE_LENGTH) {
    const structuredShare = decodeStructuredShowtimeShareCode(routeCode);
    if (structuredShare) return structuredShare;
  }

  if (routeCode.length === 3) {
    return movieCodeSchema.safeParse(routeCode).success
      ? { kind: "plain", movieCode: value }
      : null;
  }

  if (![6, 7, 9, 10].includes(routeCode.length)) {
    return null;
  }

  const movieCode = routeCode.slice(0, 3);
  const cityCode = routeCode[3] ?? "";
  const dateCode = routeCode[4] ?? "";

  if (
    !movieCodeSchema.safeParse(movieCode).success ||
    (cityCode !== CURRENT_CITY_CODE && !(cityCode in CITY_BY_CODE)) ||
    !DATE_CODE_ALPHABET_INDEX.has(dateCode)
  ) {
    return null;
  }

  const usesShortcut = routeCode.length === 6 || routeCode.length === 7;
  const mode: MovieRouteMode =
    routeCode.length === 7 || routeCode.length === 10 ? "edit" : "share";

  if (usesShortcut) {
    if (
      routeCode[5] !== ALL_FILTERS_SHORTCUT ||
      (mode === "edit" && routeCode[6] !== EDIT_MODE_MARKER)
    ) {
      return null;
    }

    return {
      kind: "encoded",
      movieCode,
      cityCode,
      dateCode,
      filterMask: 0,
      mode,
      usedFilterShortcut: true,
    };
  }

  if (mode === "edit" && routeCode[9] !== EDIT_MODE_MARKER) {
    return null;
  }

  const filterMask = decodeFilterMask(routeCode.slice(5, 9));

  return filterMask === null
    ? null
    : {
        kind: "encoded",
        movieCode,
        cityCode,
        dateCode,
        filterMask,
        mode,
        usedFilterShortcut: false,
      };
}

function encodeValidatedMovieRouteCode(
  parsedState: ValidatedEncodedMovieRouteState,
): string | null {
  if (
    (parsedState.cityCode !== CURRENT_CITY_CODE &&
      !(parsedState.cityCode in CITY_BY_CODE)) ||
    !DATE_CODE_ALPHABET_INDEX.has(parsedState.dateCode)
  ) {
    return null;
  }

  const filterCode =
    parsedState.filterMask === 0
      ? ALL_FILTERS_SHORTCUT
      : encodeFilterMask(parsedState.filterMask);

  if (!filterCode) {
    return null;
  }

  return [
    parsedState.movieCode,
    parsedState.cityCode,
    parsedState.dateCode,
    filterCode,
    parsedState.mode === "edit" ? EDIT_MODE_MARKER : "",
  ].join("");
}

export function encodeMovieRouteCode(
  state: EncodedMovieRouteState,
): string | null {
  const stateResult = encodedMovieRouteStateSchema.safeParse(state);
  return stateResult.success
    ? encodeValidatedMovieRouteCode(stateResult.data)
    : null;
}

function buildValidatedMovieShowtimeSharePath(
  parsedState: z.output<typeof movieShowtimeShareStateSchema>,
): string | null {
  const cityCode = getExplicitCityCode(parsedState.city);
  const dateCode = encodeDateCode(parsedState.date);

  if (!cityCode || !dateCode) {
    return null;
  }

  const routeCode = encodeValidatedMovieRouteCode({
    movieCode: parsedState.movieCode,
    cityCode,
    dateCode,
    filterMask: parsedState.filterMask,
    mode: "share",
  });

  if (!routeCode) return null;

  const query = new URLSearchParams({ date: parsedState.date });
  const excludedCinemaIds = [
    ...new Set(parsedState.excludedCinemaIds ?? []),
  ].sort((left, right) => left.localeCompare(right));
  if (excludedCinemaIds.length > 0) {
    query.set("excludeCinemas", excludedCinemaIds.join(","));
  }
  return `/${routeCode}?${query.toString()}`;
}

export function parseExcludedCinemaIds(search: string): string[] {
  const raw = new URLSearchParams(search).get("excludeCinemas");
  if (!raw || raw.length > 2_000) return [];
  return [
    ...new Set(
      raw
        .split(",")
        .filter((id) => CINEMA_IDENTITIES.some((cinema) => cinema.id === id)),
    ),
  ].sort((left, right) => left.localeCompare(right));
}

export function buildMovieShowtimeSharePath(
  state: MovieShowtimeShareState,
): string | null {
  const result = movieShowtimeShareStateSchema.safeParse(state);
  return result.success
    ? buildValidatedMovieShowtimeSharePath(result.data)
    : null;
}

export function buildMovieShowtimeShareUrl(
  state: MovieShowtimeShareState,
  siteOrigin = "https://seret.site",
): string | null {
  const stateResult = movieShowtimeShareStateSchema.safeParse(state);
  const originResult = httpUrlSchema.safeParse(siteOrigin);

  if (!stateResult.success || !originResult.success) {
    return null;
  }

  const path = buildValidatedMovieShowtimeSharePath(stateResult.data);
  return path ? `${new URL(originResult.data).origin}${path}` : null;
}

export function resolveCityCode(
  cityCode: string,
  currentCity: string,
): string | null {
  if (cityCode === CURRENT_CITY_CODE) {
    return currentCity;
  }

  return CITY_BY_CODE[cityCode as keyof typeof CITY_BY_CODE] ?? null;
}

export function getExplicitCityCode(city: string): string | null {
  return CITY_CODE_BY_NAME[city] ?? null;
}
