import { APP_TIME_ZONE, getNextShowtimePrefetchDayCount, INITIAL_SHOWTIME_WINDOW_DAY_COUNT, loadInitialMovieShowtimes, loadAdditionalShowtimeDays, loadShowtimesAroundDate, selectMovieShowtimeDays, showtimeCityQueryOptions, SHOWTIME_PREFETCH_CHUNK_DAY_COUNT, SHOWTIME_WINDOW_DAY_COUNT, type Movie, type MovieShowtimeDay } from "../../data/movieCatalog";
import { buildShowtimeFilterSelections, filterTheatersBySelections, getShowtimeFilterOptions, updateShowtimeFilterState, type ShowtimeFilterOptions, type ShowtimeFilterSelections, type ShowtimeFilterState } from "../showtimes/showtimeFilters";
import { Component, createRef, type ComponentPropsWithoutRef, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from "react";
import { cinemaIdForLocation, findCinemaIdentityForScreening, getCinemaIdentitiesForCity } from "@kartiseret/contracts/cinema-identities";
import { ApiRequestError, isUnsupportedRead, getPublicationResponse } from "../../data/apiClient";
import { getDubBadge, getScreeningTypeBadgeLabel } from "../showtimes/showtimeUtils";
import { useShowtimeViewPreferences } from "../showtimes/useShowtimeViewPreferences";
import { ALL_LOCATIONS, type AppLocation } from "../../prefs/definitions/locations";
import { refreshPublicationCollections } from "../../data/publicationRevision";
import { usePublicationRevision } from "../../hooks/usePublicationRevision";
import { useUserPreferencesStore } from "../../stores/userPreferencesStore";
import { type RatingSource } from "../../prefs/definitions/ratingSources";
import { theaterDataQueryOptions, type City } from "../../data/theaters";
import { getShowtimeBookingLink } from "../../data/showtimeBookingLink";
import { usePublicRenderClock } from "../../contexts/PublicRenderClock";
import { Clock8, ExternalLink, MapPin, MoveRight } from "lucide-react";
import { getShowtimeTechLabel } from "../showtimes/showtimeTechLabels";
import { addCalendarDays } from "@kartiseret/contracts/showtime-links";
import { recordWalletShowtimeClick } from "../../data/walletTickets";
import { ShowtimeFilterMenu } from "../showtimes/ShowtimeFilterMenu";
import { recordTicketLinkClick } from "../../data/ticketLinkClicks";
import { ShowtimesCityLink } from "../../routing/ShowtimesCityLink";
import { ShowtimeDayPicker } from "../showtimes/ShowtimeDayPicker";
import { CinemaRouteLink } from "../../routing/CinemaRouteLink";
import { MovieTrailerModal } from "../showtimes/ShowtimeShared";
import { ShowtimeBadges } from "../showtimes/ShowtimeBadges";
import { TheaterMapDialog } from "../maps/TheaterMapDialog";
import { getTheaterTheme } from "../showtimes/theaterTheme";
import { MoviePosterArtwork } from "../MoviePosterArtwork";
import { TicketAlertControl } from "./TicketAlertControl";
import { useShallow } from "zustand/react/shallow";
import { useQuery } from "@tanstack/react-query";
import { useLocale } from "../../i18n/locale";
import { Link } from "react-router";
import { z } from "zod";

const RT_CRITIC_FRESH_MIN_SCORE = 60;
const RT_CRITIC_CERTIFIED_FRESH_MIN_SCORE = 75;
const RT_CRITIC_CERTIFIED_FRESH_MIN_REVIEWS = 80;
const RT_AUDIENCE_POSITIVE_MIN_SCORE = 60;
const RT_AUDIENCE_HOT_MIN_SCORE = 90;
const RT_AUDIENCE_HOT_MIN_VERIFIED_RATINGS = 500;
const YOUTUBE_KEY_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const EMPTY_SHOWTIME_DAYS: readonly MovieShowtimeDay[] = Object.freeze([]);
const EMPTY_CITIES: readonly City[] = Object.freeze([]);

type MovieDetailsContentProps = {
  movie: Movie;
  titleId: string;
  titleAs?: "h1" | "h2";
  posterRef?: Ref<HTMLImageElement>;
  posterClassName?: string;
  eyebrow?: string;
  variant?: MovieDetailsVariant | "retained";
  preferredShowtimeDate?: string | null;
  onPreferredShowtimeDateChange?: (date: string) => void;
  reserveDayPicker?: boolean;
  showtimeRequestsEnabled?: boolean;
  targetShowtimeQueries?: boolean;
  exactDateShowtimeQueries?: boolean;
  onExactShowtimeDatePreviewChange?: (date: string) => void;
  locationOverride?: AppLocation;
  onLocationOverrideChange?: (
    location: AppLocation,
    showingDate?: string,
  ) => Promise<boolean>;
  showtimeFilterStateOverride?: ShowtimeFilterState;
  onShowtimeFilterStateOverrideChange?: (state: ShowtimeFilterState) => void;
  excludedCinemaIdsOverride?: readonly string[];
  onExcludedCinemaIdsOverrideChange?: (ids: readonly string[]) => void;
  onShowEverything?: () => void;
  onRestoreShowtimeDefaults?: () => void;
  showtimeDateLoading?: boolean;
  onRetryShowtimeDate?: () => void;
  showtimeDateError?: string | null;
  showtimeDateWindowStart?: string | null;
  onShareShowtimes?: (selection: MovieDetailsShareSelection) => void;
  shareFeedback?: string | null;
};

export type MovieDetailsVariant = "nowPlaying" | "comingSoon";

export type MovieDetailsShareSelection = {
  date: string;
  location: AppLocation;
  filterState: ShowtimeFilterState | null;
  excludedCinemaIds: readonly string[];
};

type MetricDisplay = {
  key: RatingSource;
  value: string;
  ariaLabel: string;
  logoSrc: string;
  href?: string;
  linkAriaLabel?: string;
  logoClassName?: string;
};

type NearbyCityChoice = {
  name: string;
  targetDate: string;
};

function formatRuntime(runtime: number): string {
  const hours = Math.floor(runtime / 60);
  const minutes = runtime % 60;

  if (hours === 0) {
    return `${minutes}m`;
  }

  return `${hours}h ${minutes}m`;
}

function getMovieInfoParts(movie: Movie): string[] {
  const parts: string[] = [];

  if (movie.year > 0) {
    parts.push(String(movie.year));
  }

  if (movie.runtime > 0) {
    parts.push(formatRuntime(movie.runtime));
  }

  return parts;
}

function parseLocalDate(dateString: string): Date {
  const [year, month, day] = dateString
    .split("-")
    .map((value) => Number.parseInt(value, 10));

  if (!year || !month || !day) {
    return new Date(dateString);
  }

  return new Date(year, month - 1, day);
}

function parseShowtimeDate(dateString: string): Date {
  const [year, month, day] = dateString
    .split("-")
    .map((value) => Number.parseInt(value, 10));

  if (!year || !month || !day) {
    return new Date(dateString);
  }

  // Noon UTC keeps the Israel calendar date stable across viewer timezones.
  return new Date(Date.UTC(year, month - 1, day, 12));
}

function getShowtimeDateLabel(
  dateString: string,
  todayString: string,
  language: "en" | "he" = "en",
): string {
  const showDate = parseShowtimeDate(dateString);
  const today = parseShowtimeDate(todayString);
  const dayOffset = Math.round(
    (showDate.getTime() - today.getTime()) / (24 * 60 * 60 * 1000),
  );

  if (dayOffset === 0) {
    return language === "he" ? "היום" : "Today";
  }

  if (dayOffset === 1) {
    return language === "he" ? "מחר" : "Tomorrow";
  }

  return new Intl.DateTimeFormat(language === "he" ? "he-IL" : "en-US", {
    timeZone: APP_TIME_ZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(showDate);
}

function formatReleaseDate(dateString: string, language: "en" | "he"): string {
  const releaseDate = parseLocalDate(dateString);

  return Number.isNaN(releaseDate.getTime())
    ? dateString
    : new Intl.DateTimeFormat(language === "he" ? "he-IL" : "en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      }).format(releaseDate);
}

function extractYouTubeVideoKey(
  value: string | null | undefined,
): string | null {
  const normalizedValue = value?.trim();

  if (!normalizedValue) {
    return null;
  }

  if (YOUTUBE_KEY_PATTERN.test(normalizedValue)) {
    return normalizedValue;
  }

  const matchedKey = normalizedValue.match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([A-Za-z0-9_-]{11})/,
  )?.[1];

  return matchedKey && YOUTUBE_KEY_PATTERN.test(matchedKey) ? matchedKey : null;
}

function getTrailerEmbedUrl(
  trailerValue: string | null | undefined,
): string | null {
  const videoKey = extractYouTubeVideoKey(trailerValue);

  if (!videoKey) {
    return null;
  }

  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoKey)}?rel=0&modestbranding=1&playsinline=1`;
}

function isAbsoluteUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function toPathUrl(
  baseUrl: string,
  value: string | null | undefined,
): string | null {
  const normalizedValue = value?.trim();

  if (!normalizedValue) {
    return null;
  }

  if (isAbsoluteUrl(normalizedValue)) {
    return normalizedValue;
  }

  return `${baseUrl}/${normalizedValue.replace(/^\/+/, "")}`;
}

function getImdbUrl(movie: Movie): string | null {
  const imdbId = movie.imdbId?.trim();

  if (!imdbId) {
    return null;
  }

  if (isAbsoluteUrl(imdbId)) {
    return imdbId;
  }

  return `https://www.imdb.com/title/${imdbId.replace(/^\/+|\/+$/g, "")}/`;
}

function getRottenTomatoesUrl(movie: Movie): string | null {
  return toPathUrl("https://www.rottentomatoes.com", movie.rtId);
}

function getLetterboxdUrl(movie: Movie): string | null {
  return toPathUrl("https://letterboxd.com", movie.lbId);
}

function getTmdbUrl(movie: Movie): string {
  const tmdbId = movie.tmdbId.trim();

  if (isAbsoluteUrl(tmdbId)) {
    return tmdbId;
  }

  return `https://www.themoviedb.org/movie/${encodeURIComponent(tmdbId)}`;
}

function hasRating(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function formatPercent(value: number | null | undefined): string {
  return hasRating(value) ? `${Math.round(value)}%` : "—";
}

function formatDecimalRating(value: number | null | undefined): string {
  return hasRating(value) ? value.toFixed(1) : "—";
}

function formatTmdbRating(value: number | null | undefined): string {
  return hasRating(value) ? Number(value.toFixed(1)).toString() : "—";
}

// RT's full "hot" badges also depend on fields this app does not store
// (for example Top Critics / verified-release buckets), so we use the
// available score plus conservative theatrical vote thresholds here.
function getCriticBadge(
  score: number | null,
  votes: number | null,
): { src: string; description: string } | null {
  if (!hasRating(score)) {
    return null;
  }

  if (
    score >= RT_CRITIC_CERTIFIED_FRESH_MIN_SCORE &&
    (votes ?? 0) >= RT_CRITIC_CERTIFIED_FRESH_MIN_REVIEWS
  ) {
    return {
      src: "/logos/rtCriticHot.svg",
      description: "Certified Fresh",
    };
  }

  return score >= RT_CRITIC_FRESH_MIN_SCORE
    ? {
        src: "/logos/rtCriticGood.svg",
        description: "Fresh",
      }
    : {
        src: "/logos/rtCriticBad.webp",
        description: "Rotten",
      };
}

function getAudienceBadge(
  score: number | null,
  votes: number | null,
): { src: string; description: string } | null {
  if (!hasRating(score)) {
    return null;
  }

  if (
    score >= RT_AUDIENCE_HOT_MIN_SCORE &&
    (votes ?? 0) >= RT_AUDIENCE_HOT_MIN_VERIFIED_RATINGS
  ) {
    return {
      src: "/logos/rtAudienceHot.svg",
      description: "Verified Hot",
    };
  }

  return score >= RT_AUDIENCE_POSITIVE_MIN_SCORE
    ? {
        src: "/logos/rtAudienceGood.svg",
        description: "Full Popcorn Bucket",
      }
    : {
        src: "/logos/rtAudienceBad.svg",
        description: "Spilled Popcorn Bucket",
      };
}

function getMetricDisplay(
  movie: Movie,
  source: RatingSource,
  criticBadge: { src: string; description: string } | null,
  audienceBadge: { src: string; description: string } | null,
  translate: (text: string) => string,
  title: string,
): MetricDisplay {
  switch (source) {
    case "imdbRating":
      return {
        key: "imdbRating",
        value: formatDecimalRating(movie.imdbRating),
        ariaLabel: hasRating(movie.imdbRating)
          ? `${translate("IMDb rating")} ${movie.imdbRating.toFixed(1)}`
          : translate("IMDb rating unavailable"),
        logoSrc: "/logos/imdb.svg",
        href: getImdbUrl(movie) ?? undefined,
        linkAriaLabel: `${translate("Open")} ${title} ${translate("on IMDb")}`,
        logoClassName: "details-metric-logo details-metric-logo--imdb",
      };
    case "rtAudienceRating": {
      const logoSrc = audienceBadge?.src ?? "/logos/rtAudienceGood.svg";
      const logoClassName =
        logoSrc === "/logos/rtAudienceBad.svg"
          ? "details-metric-logo details-metric-logo--rt-audience-bad"
          : logoSrc === "/logos/rtAudienceHot.svg"
            ? "details-metric-logo details-metric-logo--rt-audience-hot"
            : "details-metric-logo details-metric-logo--rt-audience-good";

      return {
        key: "rtAudienceRating",
        value: formatPercent(movie.rtAudienceRating),
        ariaLabel: audienceBadge
          ? `${translate("Rotten Tomatoes audience score")} ${formatPercent(movie.rtAudienceRating)}, ${translate(audienceBadge.description)}`
          : translate("Rotten Tomatoes audience score unavailable"),
        logoSrc,
        href: getRottenTomatoesUrl(movie) ?? undefined,
        linkAriaLabel: `${translate("Open")} ${title} ${translate("on Rotten Tomatoes")}`,
        logoClassName,
      };
    }
    case "rtCriticRating": {
      const logoSrc = criticBadge?.src ?? "/logos/rtCriticGood.svg";
      const logoClassName =
        logoSrc === "/logos/rtCriticBad.webp"
          ? "details-metric-logo details-metric-logo--rt-critic-bad"
          : logoSrc === "/logos/rtCriticHot.svg"
            ? "details-metric-logo details-metric-logo--rt-critic-hot"
            : "details-metric-logo details-metric-logo--rt-critic-good";

      return {
        key: "rtCriticRating",
        value: formatPercent(movie.rtCriticRating),
        ariaLabel: criticBadge
          ? `${translate("Rotten Tomatoes critic score")} ${formatPercent(movie.rtCriticRating)}, ${translate(criticBadge.description)}`
          : translate("Rotten Tomatoes critic score unavailable"),
        logoSrc,
        href: getRottenTomatoesUrl(movie) ?? undefined,
        linkAriaLabel: `${translate("Open")} ${title} ${translate("on Rotten Tomatoes")}`,
        logoClassName,
      };
    }
    case "lbRating":
      return {
        key: "lbRating",
        value: formatDecimalRating(movie.lbRating),
        ariaLabel: hasRating(movie.lbRating)
          ? `${translate("Letterboxd rating")} ${movie.lbRating.toFixed(1)}`
          : translate("Letterboxd rating unavailable"),
        logoSrc: "/logos/letterboxd.svg",
        href: getLetterboxdUrl(movie) ?? undefined,
        linkAriaLabel: `${translate("Open")} ${title} ${translate("on Letterboxd")}`,
        logoClassName: "details-metric-logo details-metric-logo--letterboxd",
      };
    case "tmdbRating":
      return {
        key: "tmdbRating",
        value: formatTmdbRating(movie.tmdbRating),
        ariaLabel: hasRating(movie.tmdbRating)
          ? `${translate("TMDB rating")} ${formatTmdbRating(movie.tmdbRating)}`
          : translate("TMDB rating unavailable"),
        logoSrc: "/logos/tmdb.svg",
        href: getTmdbUrl(movie),
        linkAriaLabel: `${translate("Open")} ${title} ${translate("on TMDB")}`,
        logoClassName: "details-metric-logo details-metric-logo--tmdb",
      };
    default: {
      const neverSource: never = source;
      throw new Error(`Unsupported rating source: ${String(neverSource)}`);
    }
  }
}

function getMetricDisplays(
  movie: Movie,
  selectedSources: readonly RatingSource[],
  translate: (text: string) => string,
  title: string,
): MetricDisplay[] {
  const criticBadge = getCriticBadge(movie.rtCriticRating, movie.rtCriticVotes);
  const audienceBadge = getAudienceBadge(
    movie.rtAudienceRating,
    movie.rtAudienceVotes,
  );

  return selectedSources.map((source) =>
    getMetricDisplay(
      movie,
      source,
      criticBadge,
      audienceBadge,
      translate,
      title,
    ));
}

function getShowtimeTargetDate(
  showtimeDays: readonly MovieShowtimeDay[],
  preferredShowtimeDate: string | null | undefined,
): string | null {
  if (showtimeDays.length === 0) {
    return null;
  }

  if (
    preferredShowtimeDate &&
    showtimeDays.some((day) => day.date === preferredShowtimeDate)
  ) {
    return preferredShowtimeDate;
  }

  return showtimeDays[0]?.date ?? null;
}

function getFirstShowtimeDate(
  showtimeDays: readonly MovieShowtimeDay[],
): string | null {
  return showtimeDays.find((day) => day.theaters.length > 0)?.date ?? null;
}

function getOrderedNearbyCityNames(
  currentLocation: string,
  cityByName: ReadonlyMap<string, City>,
  availableCityNames: readonly string[],
): string[] {
  const availableCitySet = new Set(
    availableCityNames.filter((cityName) => cityName !== currentLocation),
  );
  const neighboringCityNames =
    cityByName
      .get(currentLocation)
      ?.neighboringCities.filter((cityName) =>
        availableCitySet.has(cityName)) ?? [];
  const fallbackCityNames = availableCityNames.filter(
    (cityName) => cityName !== currentLocation,
  );

  return neighboringCityNames.length > 0
    ? [...new Set(neighboringCityNames)]
    : [...new Set(fallbackCityNames)];
}

function cloneShowtimeDays(
  showtimeDays: readonly MovieShowtimeDay[],
): MovieShowtimeDay[] {
  return showtimeDays.map((day) => ({
    date: day.date,
    theaters: day.theaters.map((theater) => ({
      theater: theater.theater,
      showtimes: theater.showtimes.map((showtime) => ({
        time: showtime.time,
        href: showtime.href,
        hebrewHref: showtime.hebrewHref,
        screeningTech: showtime.screeningTech,
        screeningType: showtime.screeningType,
        dubLanguage: showtime.dubLanguage,
      })),
    })),
  }));
}

type ShowtimeSectionProps = ComponentPropsWithoutRef<"div"> & {
  movieId: string;
};

// Read the rendered schedule immediately before React replaces it.
// Keep only its height while preferences load, never the old booking controls.
class ShowtimeSection extends Component<ShowtimeSectionProps> {
  private readonly section = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(previous: ShowtimeSectionProps) {
    if (!this.props.role || previous.movieId !== this.props.movieId)
      return null;

    const section = this.section.current;
    if (!section || section.style.minHeight) return null;

    // Empty schedules can exceed the default reservation when the nearby
    // actions wrap. Keep their measured height through loading and Retry.
    const removingSchedule =
      !previous.role &&
      section.querySelector(".details-time-grid, .details-empty-actions");
    const removingSpacer =
      previous.role === "status" &&
      this.props.role === "alert" &&
      section.querySelector(".details-day-picker-reserve");
    return removingSchedule || removingSpacer
      ? section.getBoundingClientRect().height
      : null;
  }

  componentDidUpdate(
    previous: ShowtimeSectionProps,
    _state: unknown,
    height: number | null,
  ) {
    const section = this.section.current;
    if (!section) return;
    if (height !== null) {
      section.style.minHeight = `${height}px`;
    } else if (
      previous.role &&
      (!this.props.role || previous.movieId !== this.props.movieId)
    ) {
      section.style.removeProperty("min-height");
    }
  }

  render() {
    const { movieId: _movieId, ...props } = this.props;
    return <div {...props} ref={this.section} />;
  }
}

export function MovieDetailsContent({
  movie,
  titleId,
  titleAs: TitleElement = "h2",
  posterRef,
  posterClassName = "details-poster",
  eyebrow = "Now playing",
  variant = "nowPlaying",
  preferredShowtimeDate = null,
  onPreferredShowtimeDateChange,
  reserveDayPicker = false,
  showtimeRequestsEnabled = true,
  targetShowtimeQueries = false,
  exactDateShowtimeQueries = false,
  onExactShowtimeDatePreviewChange,
  locationOverride,
  onLocationOverrideChange,
  showtimeFilterStateOverride,
  onShowtimeFilterStateOverrideChange,
  excludedCinemaIdsOverride,
  onExcludedCinemaIdsOverrideChange,
  onShowEverything,
  onRestoreShowtimeDefaults,
  showtimeDateLoading = false,
  onRetryShowtimeDate,
  showtimeDateError = null,
  showtimeDateWindowStart = null,
  onShareShowtimes,
  shareFeedback = null,
}: MovieDetailsContentProps) {
  const { cityName, movieTitle, t, language } = useLocale();
  const localizedMovieTitle = movieTitle(movie);
  const { cinemaDate, include } = usePublicRenderClock();
  const publicationRevision = usePublicationRevision();
  const {
    location: savedLocation,
    screeningFilters: viewScreeningFilters,
    excludedCinemaIds: viewExcludedCinemaIds,
    ready: showtimePreferencesReady,
    loadError: showtimePreferencesLoadError,
    retry: retryShowtimePreferences,
    setLocation: setLocationPreference,
    setScreeningFilters: setViewScreeningFilters,
    setExcludedCinemaIds: setViewExcludedCinemaIds,
    restoreDefaults: restoreViewShowtimeDefaults,
  } = useShowtimeViewPreferences(`movie:${movie.tmdbId}`);
  const { sources, userId } = useUserPreferencesStore(
    useShallow((state) => ({
      sources: state.preferences.ratingSources,
      userId: state.user?.id ?? null,
    })),
  );
  const location = locationOverride ?? savedLocation;
  const updateLocation = useCallback(
    async (nextLocation: AppLocation, showingDate?: string) => {
      // Apply the route's date and filters before a preference change can
      // cause the original shared URL to be read again.
      if (locationOverride !== undefined) {
        const accepted = showingDate
          ? await onLocationOverrideChange?.(nextLocation, showingDate)
          : await onLocationOverrideChange?.(nextLocation);
        if (!accepted) return false;
      }
      return setLocationPreference(nextLocation);
    },
    [locationOverride, onLocationOverrideChange, setLocationPreference],
  );
  const { data: showtimeCityData } = useQuery({
    ...showtimeCityQueryOptions(location, publicationRevision),
    enabled: false,
  });
  const showtimesReady =
    (showtimeCityData?.broadReady ?? false) ||
    (targetShowtimeQueries &&
      Boolean(
        showtimeCityData?.targetedFetchedDatesByTmdbId[movie.tmdbId]?.length,
      ));
  const { data: theaterData } = useQuery({
    ...theaterDataQueryOptions(),
    enabled: variant === "nowPlaying",
  });
  const cities = theaterData?.cities ?? EMPTY_CITIES;
  const verifiedCinemaIds = useMemo(
    () =>
      new Set(
        (theaterData?.theaters ?? [])
          .map((theater) => cinemaIdForLocation(theater.location))
          .filter((id): id is string => id !== null),
      ),
    [theaterData?.theaters],
  );
  const trailerTriggerRef = useRef<HTMLButtonElement>(null);
  const [openTrailerModalId, setOpenTrailerModalId] = useState<string | null>(
    null,
  );
  const [pendingNearbyCity, setPendingNearbyCity] = useState<string | null>(
    null,
  );
  const previousShowtimeLocationRef = useRef(location);
  const requestedShowtimePrefetchRef = useRef<string | null>(null);
  const infoParts = getMovieInfoParts(movie);
  if (
    variant === "retained" &&
    movie.year &&
    movie.originalRelease?.startsWith(String(movie.year) + "-")
  )
    infoParts.shift();
  const metaParts =
    movie.genres.length > 0
      ? [...infoParts, movie.genres.map((genre) => t(genre)).join(", ")]
      : infoParts;
  const releaseDateLabel =
    variant === "comingSoon" && movie.releaseDate
      ? formatReleaseDate(movie.releaseDate, language)
      : null;
  const hasComingSoonShowtimes = useMemo(() => {
    if (variant !== "comingSoon") {
      return false;
    }

    return selectMovieShowtimeDays(
      showtimeCityData,
      movie.tmdbId,
      include,
    ).some((day) => day.theaters.length > 0);
  }, [movie.tmdbId, showtimeCityData, variant, include]);
  const shouldRenderShowtimes =
    variant !== "retained" &&
    (variant === "nowPlaying" ||
      hasComingSoonShowtimes ||
      (exactDateShowtimeQueries && Boolean(preferredShowtimeDate)));
  const showtimeDays = useMemo(() => {
    if (!shouldRenderShowtimes) {
      return EMPTY_SHOWTIME_DAYS;
    }

    const loadedShowtimeDays = cloneShowtimeDays(
      selectMovieShowtimeDays(showtimeCityData, movie.tmdbId, include),
    );

    if (!exactDateShowtimeQueries || !showtimeDateWindowStart) {
      return loadedShowtimeDays;
    }

    const windowEnd = addCalendarDays(
      showtimeDateWindowStart,
      SHOWTIME_WINDOW_DAY_COUNT - 1,
    );

    if (!windowEnd) {
      return loadedShowtimeDays;
    }

    const loadedDaysByDate = new Map(
      loadedShowtimeDays
        .filter(
          (day) => day.date >= showtimeDateWindowStart && day.date <= windowEnd,
        )
        .map((day) => [day.date, day] as const),
    );
    const visibleDays: MovieShowtimeDay[] = [];

    for (
      let dayOffset = 0;
      dayOffset < SHOWTIME_WINDOW_DAY_COUNT;
      dayOffset += 1
    ) {
      const date = addCalendarDays(showtimeDateWindowStart, dayOffset);

      if (!date) {
        break;
      }

      visibleDays.push(loadedDaysByDate.get(date) ?? { date, theaters: [] });
    }

    return visibleDays;
  }, [
    include,
    exactDateShowtimeQueries,
    movie.tmdbId,
    showtimeDateWindowStart,
    showtimeCityData,
    shouldRenderShowtimes,
  ]);
  const metrics =
    variant !== "comingSoon"
      ? getMetricDisplays(
          movie,
          variant === "retained"
            ? sources.filter((source) => hasRating(movie[source]))
            : sources,
          t,
          localizedMovieTitle,
        )
      : [];
  const trailerEmbedUrl = getTrailerEmbedUrl(movie.trailerKey);
  const trailerModalId = `${variant}:${movie.tmdbId}`;
  const targetShowtimeDate = getShowtimeTargetDate(
    showtimeDays,
    preferredShowtimeDate,
  );
  const cityByName = useMemo(
    () => new Map(cities.map((city) => [city.name, city] as const)),
    [cities],
  );
  const hasLoadedShowtimeWindow =
    shouldRenderShowtimes &&
    (variant === "comingSoon" || exactDateShowtimeQueries || showtimesReady) &&
    showtimeDays.length > 0;
  const hasLoadedCompleteShowtimeWindow =
    !exactDateShowtimeQueries &&
    (!targetShowtimeQueries ||
      (showtimeCityData?.targetedLoadedDayCountByTmdbId[movie.tmdbId] ?? 0) >=
        SHOWTIME_WINDOW_DAY_COUNT) &&
    hasLoadedShowtimeWindow &&
    showtimeDays.length >= SHOWTIME_WINDOW_DAY_COUNT;
  const firstCityShowtimeDate = hasLoadedShowtimeWindow
    ? getFirstShowtimeDate(showtimeDays)
    : null;
  const hasAnyShowtimesInSelectedCity = firstCityShowtimeDate !== null;
  const hasTodayShowtimes =
    hasLoadedShowtimeWindow && showtimeDays[0]?.theaters.length > 0;
  const shouldShowCityUnavailableState =
    hasLoadedCompleteShowtimeWindow && !hasAnyShowtimesInSelectedCity;
  const shouldShowSkipToShowingDayButton =
    hasLoadedShowtimeWindow &&
    !hasTodayShowtimes &&
    firstCityShowtimeDate !== null &&
    firstCityShowtimeDate !== cinemaDate;
  const effectiveVisibleShowtimeDate = targetShowtimeDate;
  const selectedShowtimeDay =
    showtimeDays.find((day) => day.date === effectiveVisibleShowtimeDate) ??
    showtimeDays[0] ??
    null;
  const showtimeFilterState =
    showtimeFilterStateOverride ?? viewScreeningFilters;
  const excludedCinemaIdList =
    excludedCinemaIdsOverride ?? viewExcludedCinemaIds;
  const excludedCinemaIds = useMemo(
    () => new Set(excludedCinemaIdList),
    [excludedCinemaIdList],
  );
  const allLoadedTheaters = useMemo(
    () => showtimeDays.flatMap((day) => day.theaters),
    [showtimeDays],
  );
  const showtimeFilterOptions = useMemo<ShowtimeFilterOptions>(
    () => getShowtimeFilterOptions(allLoadedTheaters),
    [allLoadedTheaters],
  );
  const showtimeFilterSelections = useMemo<ShowtimeFilterSelections>(
    () =>
      buildShowtimeFilterSelections(showtimeFilterOptions, showtimeFilterState),
    [showtimeFilterOptions, showtimeFilterState],
  );
  const filteredSelectedShowtimeDay = useMemo(
    () =>
      selectedShowtimeDay
        ? {
            ...selectedShowtimeDay,
            theaters: filterTheatersBySelections(
              selectedShowtimeDay.theaters,
              showtimeFilterSelections,
              {
                screeningCity: location,
                excludedCinemaIds: [...excludedCinemaIds],
              },
            ),
          }
        : null,
    [
      selectedShowtimeDay,
      showtimeFilterSelections,
      location,
      excludedCinemaIds,
    ],
  );
  const hasFilteredOutAllSelectedShowtimes =
    selectedShowtimeDay !== null &&
    selectedShowtimeDay.theaters.length > 0 &&
    filteredSelectedShowtimeDay !== null &&
    filteredSelectedShowtimeDay.theaters.length === 0;
  const handleShowtimeFilterToggle = useCallback(
    (group: keyof ShowtimeFilterOptions, value: string) => {
      const nextSelections: Record<keyof ShowtimeFilterOptions, Set<string>> = {
        showType: new Set(showtimeFilterSelections.showType),
        screenFormat: new Set(showtimeFilterSelections.screenFormat),
        screeningTech: new Set(showtimeFilterSelections.screeningTech),
        dubLanguage: new Set(showtimeFilterSelections.dubLanguage),
      };
      const groupSet = nextSelections[group];
      const checked = groupSet.has(value);

      if (checked) {
        groupSet.delete(value);
      } else {
        groupSet.add(value);
      }

      const nextState = updateShowtimeFilterState(
        showtimeFilterState,
        showtimeFilterOptions,
        nextSelections,
      );
      if (showtimeFilterStateOverride !== undefined) {
        onShowtimeFilterStateOverrideChange?.(nextState);
      } else {
        setViewScreeningFilters(nextState);
      }
    },
    [
      onShowtimeFilterStateOverrideChange,
      showtimeFilterStateOverride,
      showtimeFilterOptions,
      showtimeFilterSelections,
      showtimeFilterState,
      setViewScreeningFilters,
    ],
  );
  const handleShowtimeFilterGroupToggle = useCallback(
    (group: keyof ShowtimeFilterOptions) => {
      const groupOptions = showtimeFilterOptions[group];
      const currentSelected = showtimeFilterSelections[group];
      const areAllSelected =
        groupOptions.length > 0 &&
        groupOptions.every((value) => currentSelected.has(value));
      const nextSelections: Record<keyof ShowtimeFilterOptions, Set<string>> = {
        showType: new Set(showtimeFilterSelections.showType),
        screenFormat: new Set(showtimeFilterSelections.screenFormat),
        screeningTech: new Set(showtimeFilterSelections.screeningTech),
        dubLanguage: new Set(showtimeFilterSelections.dubLanguage),
      };

      nextSelections[group] = areAllSelected
        ? new Set()
        : new Set(groupOptions);

      const nextState = updateShowtimeFilterState(
        showtimeFilterState,
        showtimeFilterOptions,
        nextSelections,
      );
      if (showtimeFilterStateOverride !== undefined) {
        onShowtimeFilterStateOverrideChange?.(nextState);
      } else {
        setViewScreeningFilters(nextState);
      }
    },
    [
      onShowtimeFilterStateOverrideChange,
      showtimeFilterStateOverride,
      showtimeFilterOptions,
      showtimeFilterSelections,
      showtimeFilterState,
      setViewScreeningFilters,
    ],
  );
  const handleCinemaToggle = useCallback(
    (cinemaId: string) => {
      const current = excludedCinemaIdsOverride ?? viewExcludedCinemaIds;
      const next = current.includes(cinemaId)
        ? current.filter((id) => id !== cinemaId)
        : [...current, cinemaId];
      if (excludedCinemaIdsOverride !== undefined) {
        onExcludedCinemaIdsOverrideChange?.(next);
      } else {
        setViewExcludedCinemaIds(next);
      }
    },
    [
      excludedCinemaIdsOverride,
      onExcludedCinemaIdsOverrideChange,
      viewExcludedCinemaIds,
      setViewExcludedCinemaIds,
    ],
  );
  const handleCinemaGroupToggle = useCallback(() => {
    const cityCinemaIds = getCinemaIdentitiesForCity(location).map(
      ({ id }) => id,
    );
    const current = excludedCinemaIdsOverride ?? viewExcludedCinemaIds;
    const excluded = new Set(current);
    const allIncluded = cityCinemaIds.every((id) => !excluded.has(id));
    const next = allIncluded
      ? [...new Set([...current, ...cityCinemaIds])]
      : current.filter((id) => !cityCinemaIds.includes(id));
    if (excludedCinemaIdsOverride !== undefined) {
      onExcludedCinemaIdsOverrideChange?.(next);
    } else {
      setViewExcludedCinemaIds(next);
    }
  }, [
    excludedCinemaIdsOverride,
    location,
    onExcludedCinemaIdsOverrideChange,
    viewExcludedCinemaIds,
    setViewExcludedCinemaIds,
  ]);
  const handleShowEverything = useCallback(() => {
    if (onShowEverything) {
      onShowEverything();
      return;
    }
    if (showtimeFilterStateOverride !== undefined) {
      onShowtimeFilterStateOverrideChange?.({
        version: 3,
        unchecked: {
          showType: [],
          screenFormat: [],
          screeningTech: [],
          dubLanguage: [],
        },
      });
    } else {
      setViewScreeningFilters({
        version: 3,
        unchecked: {
          showType: [],
          screenFormat: [],
          screeningTech: [],
          dubLanguage: [],
        },
      });
    }
    if (excludedCinemaIdsOverride !== undefined) {
      onExcludedCinemaIdsOverrideChange?.([]);
    } else {
      setViewExcludedCinemaIds([]);
    }
  }, [
    excludedCinemaIdsOverride,
    onExcludedCinemaIdsOverrideChange,
    onShowEverything,
    onShowtimeFilterStateOverrideChange,
    showtimeFilterStateOverride,
    setViewExcludedCinemaIds,
    setViewScreeningFilters,
  ]);
  const restoreShowtimeDefaults =
    onRestoreShowtimeDefaults ?? restoreViewShowtimeDefaults;
  const effectiveSelectedShowtimeDay =
    filteredSelectedShowtimeDay ?? selectedShowtimeDay;
  const shouldShowTodayReturnButton =
    shouldShowSkipToShowingDayButton &&
    effectiveVisibleShowtimeDate !== null &&
    effectiveVisibleShowtimeDate !== cinemaDate &&
    effectiveVisibleShowtimeDate >= firstCityShowtimeDate;
  const showtimeJumpTargetDate = shouldShowTodayReturnButton
    ? cinemaDate
    : firstCityShowtimeDate;
  const showtimeJumpButtonLabel = shouldShowTodayReturnButton
    ? t("BACK TO TODAY")
    : t("Skip to showing day");
  const shouldShowDayPicker =
    hasLoadedShowtimeWindow &&
    showtimeDays.length > 0 &&
    !shouldShowCityUnavailableState;
  const date = effectiveSelectedShowtimeDay?.date ?? cinemaDate;
  const needsNearby =
    showtimeRequestsEnabled &&
    shouldRenderShowtimes &&
    hasLoadedShowtimeWindow &&
    !showtimeDateLoading &&
    !showtimeDateError &&
    (shouldShowCityUnavailableState ||
      effectiveSelectedShowtimeDay?.theaters.length === 0);
  const options = {
    id: movie.tmdbId,
    date,
    exclude: [...excludedCinemaIds],
    ...Object.fromEntries(
      Object.entries(showtimeFilterSelections).map(([key, values]) => [
        key,
        [...values],
      ]),
    ),
  };
  const nearby = useQuery({
    queryKey: ["nearby", publicationRevision, location, cinemaDate, options],
    enabled: needsNearby,
    queryFn: async ({ signal }) => {
      const path = "/api/v1/showtimes/nearby";
      const schema = z.object({
        data: z.record(z.string(), z.string().date()),
        error: z.null(),
      });
      try {
        return (
          await getPublicationResponse(
            path,
            schema,
            signal,
            publicationRevision,
            options,
          )
        ).response.data;
      } catch (error) {
        if (
          error instanceof ApiRequestError &&
          error.code === "publication_changed"
        )
          await refreshPublicationCollections();
        if (!isUnsupportedRead(error)) throw error;
        signal.throwIfAborted();
        return (
          await getPublicationResponse(
            path + "?options=" + encodeURIComponent(JSON.stringify(options)),
            schema,
            signal,
            publicationRevision,
          )
        ).response.data;
      }
    },
    staleTime: 60000,
    refetchInterval: 60000,
  });
  const nearbyCityChoices: NearbyCityChoice[] =
    needsNearby && nearby.data
      ? getOrderedNearbyCityNames(
          location,
          cityByName,
          ALL_LOCATIONS.filter((city) => Boolean(nearby.data[city])),
        ).map((name) => ({ name, targetDate: nearby.data[name]! }))
      : [];
  const isTrailerModalOpen =
    Boolean(trailerEmbedUrl) && openTrailerModalId === trailerModalId;
  const hasTrailerLaunch = variant !== "comingSoon" && Boolean(trailerEmbedUrl);
  const counts =
    variant === "retained"
      ? {
          imdbRating: movie.imdbVotes,
          tmdbRating: movie.tmdbVotes,
          lbRating: movie.lbVotes,
          rtCriticRating: movie.rtCriticVotes,
          rtAudienceRating: movie.rtAudienceVotes,
        }
      : null;
  const hasMetrics = metrics.length > 0;
  const renderMetricsRow = (className?: string) => {
    if (variant === "comingSoon" || (!hasTrailerLaunch && !hasMetrics)) {
      return null;
    }

    return (
      <div
        className={["details-metrics-row", className].filter(Boolean).join(" ")}
      >
        {hasTrailerLaunch ? (
          <button
            type="button"
            className="details-trailer-launch details-trailer-launch--metrics"
            aria-label={`${t("Watch")} ${localizedMovieTitle} ${t("trailer")}`}
            onClick={(event) => {
              trailerTriggerRef.current = event.currentTarget;
              setOpenTrailerModalId(trailerModalId);
            }}
          >
            <img
              src="/logos/youtube.svg"
              alt=""
              className="details-trailer-launch-logo"
              width={28}
              height={20}
              decoding="async"
            />
          </button>
        ) : null}

        {hasTrailerLaunch && hasMetrics ? (
          <span className="details-metrics-divider" aria-hidden="true" />
        ) : null}

        {hasMetrics ? (
          <div className="details-metrics">
            {metrics.map((metric) => (
              <div key={metric.key} className="details-metric">
                <div className="details-metric-marker">
                  {metric.href ? (
                    <a
                      href={metric.href}
                      target="_blank"
                      rel="noreferrer"
                      className="details-metric-link"
                      aria-label={metric.linkAriaLabel}
                    >
                      <img
                        src={metric.logoSrc}
                        alt=""
                        className={metric.logoClassName}
                        decoding="async"
                      />
                    </a>
                  ) : (
                    <img
                      src={metric.logoSrc}
                      alt=""
                      className={metric.logoClassName}
                      decoding="async"
                    />
                  )}
                </div>
                <strong>
                  <span className="visually-hidden">{metric.ariaLabel}</span>
                  <span aria-hidden="true">{metric.value}</span>
                </strong>
                {counts?.[metric.key] ? (
                  <small
                    className="retained-votes"
                    title={String(counts[metric.key])}
                  >
                    <span className="visually-hidden">
                      {language === "he" ? "מספר דירוגים" : "Ratings"}{" "}
                    </span>
                    {new Intl.NumberFormat("en", {
                      notation: "compact",
                      maximumFractionDigits: 1,
                    }).format(counts[metric.key]!)}
                  </small>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  const renderNoShowtimesState = (
    title: string,
    offerFilterReset = false,
    retry?: () => void,
  ) => (
    <div className="details-empty-state" aria-label={t(title)}>
      <div className="details-empty-state-panel">
        {showtimeDateLoading ? (
          <div role="status" className="details-empty-state-title">
            {t(title)}
          </div>
        ) : (
          <p className="details-empty-state-title">{t(title)}</p>
        )}

        <div className="details-empty-actions">
          {offerFilterReset ? (
            <>
              <button
                type="button"
                className="details-empty-city-button"
                onClick={handleShowEverything}
              >
                {t("Show everything")}
              </button>
              <Link to="/user" className="details-empty-city-button">
                {t("Change saved preferences")}
              </Link>
            </>
          ) : null}
          <ShowtimesCityLink city={location} className="details-empty-link">
            <span className="details-empty-link-copy">
              <Clock8
                size={16}
                strokeWidth={2.1}
                className="details-empty-link-icon"
                aria-hidden="true"
              />
              <span>
                {t("See all showtimes in")} {cityName(location)}
              </span>
            </span>
            <MoveRight
              size={16}
              strokeWidth={2.2}
              className="details-empty-link-arrow"
              aria-hidden="true"
            />
          </ShowtimesCityLink>

          {needsNearby && (
            <div
              className="details-empty-nearby"
              aria-busy={pendingNearbyCity ? "true" : undefined}
            >
              <p className="details-empty-link-heading">
                {t("See where")} {localizedMovieTitle}{" "}
                {t("is playing near you")}
              </p>

              {nearby.isPending ? (
                <span>{t("Loading showtimes…")}</span>
              ) : nearby.isError ? (
                <button type="button" onClick={() => void nearby.refetch()}>
                  {language === "he" ? "נסו שוב" : "Retry"}
                </button>
              ) : nearbyCityChoices.length > 0 ? (
                <div
                  className="details-empty-city-list"
                  aria-label={`${t("Cities where")} ${localizedMovieTitle} ${t("is playing")}`}
                >
                  {nearbyCityChoices.map((city) => (
                    <button
                      key={city.name}
                      type="button"
                      className="details-empty-city-button"
                      disabled={pendingNearbyCity !== null}
                      onClick={() => {
                        void handleNearbyCityClick(city.name, city.targetDate);
                      }}
                    >
                      <MapPin
                        size={14}
                        strokeWidth={2.2}
                        className="details-empty-city-icon"
                        aria-hidden="true"
                      />
                      <span>
                        {pendingNearbyCity === city.name
                          ? `${t("Switching to")} ${cityName(city.name)}...`
                          : cityName(city.name) +
                            (city.targetDate === date
                              ? ""
                              : " · " +
                                getShowtimeDateLabel(
                                  city.targetDate,
                                  cinemaDate,
                                  language,
                                ))}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="details-empty-note">
                  {t("No scheduled showtimes in the current window.")}
                </p>
              )}
            </div>
          )}
        </div>
        {retry ? (
          <button
            className="details-empty-city-button"
            type="button"
            onClick={retry}
          >
            {t("Retry")}
          </button>
        ) : null}
      </div>
    </div>
  );

  const scrollRailToDate = useCallback(
    (date: string) => {
      if (!showtimeDays.some((day) => day.date === date)) {
        return;
      }

      onPreferredShowtimeDateChange?.(date);
    },
    [onPreferredShowtimeDateChange, showtimeDays],
  );

  const handleShowtimePreviewDateChange = useCallback(
    (date: string) => {
      if (
        !showtimeRequestsEnabled ||
        (variant !== "nowPlaying" && !exactDateShowtimeQueries)
      ) {
        return;
      }

      if (exactDateShowtimeQueries) {
        onExactShowtimeDatePreviewChange?.(date);
        return;
      }

      const previewDayIndex = showtimeDays.findIndex(
        (day) => day.date === date,
      );
      const nextDayCount = getNextShowtimePrefetchDayCount(
        showtimeDays.length,
        previewDayIndex,
      );

      if (nextDayCount === null) {
        return;
      }

      const requestKey = `${location}:${movie.tmdbId}:${nextDayCount}`;

      if (requestedShowtimePrefetchRef.current === requestKey) {
        return;
      }

      requestedShowtimePrefetchRef.current = requestKey;
      void loadAdditionalShowtimeDays(
        location,
        nextDayCount,
        targetShowtimeQueries ? movie.tmdbId : undefined,
      ).catch(() => {
        if (requestedShowtimePrefetchRef.current === requestKey) {
          requestedShowtimePrefetchRef.current = null;
        }
      });
    },
    [
      exactDateShowtimeQueries,
      location,
      movie.tmdbId,
      onExactShowtimeDatePreviewChange,
      showtimeDays,
      showtimeRequestsEnabled,
      targetShowtimeQueries,
      variant,
    ],
  );

  const handleShowtimeJumpClick = useCallback(() => {
    if (!showtimeJumpTargetDate) {
      return;
    }

    scrollRailToDate(showtimeJumpTargetDate);
  }, [scrollRailToDate, showtimeJumpTargetDate]);

  const handleNearbyCityClick = useCallback(
    async (cityName: string, nextShowtimeDate: string) => {
      const previousDate =
        effectiveVisibleShowtimeDate ?? targetShowtimeDate ?? cinemaDate;

      setPendingNearbyCity(cityName);
      // Routed movies commit both fields together. Only the scroller
      // maintains an independent date without a location override.
      if (locationOverride === undefined)
        onPreferredShowtimeDateChange?.(nextShowtimeDate);

      let didSave: boolean;

      try {
        didSave = await updateLocation(cityName, nextShowtimeDate);
      } catch {
        didSave = false;
      } finally {
        setPendingNearbyCity((current) =>
          current === cityName ? null : current);
      }

      if (!didSave) {
        onPreferredShowtimeDateChange?.(previousDate);
      }
    },
    [
      effectiveVisibleShowtimeDate,
      cinemaDate,
      locationOverride,
      onPreferredShowtimeDateChange,
      targetShowtimeDate,
      updateLocation,
    ],
  );

  useEffect(() => {
    if (
      !showtimeRequestsEnabled ||
      !targetShowtimeQueries ||
      showtimeDateLoading ||
      showtimeDateError
    )
      return;

    void loadInitialMovieShowtimes(
      location,
      movie.tmdbId,
      preferredShowtimeDate ?? cinemaDate,
    ).catch((error: unknown) => {
      console.error("Could not load the movie's showtime window.", error);
    });
  }, [
    cinemaDate,
    location,
    movie.tmdbId,
    publicationRevision,
    preferredShowtimeDate,
    showtimeDateLoading,
    showtimeDateError,
    showtimeRequestsEnabled,
    targetShowtimeQueries,
  ]);

  useEffect(() => {
    if (
      !showtimeRequestsEnabled ||
      variant !== "nowPlaying" ||
      exactDateShowtimeQueries ||
      targetShowtimeQueries
    ) {
      return;
    }

    if (previousShowtimeLocationRef.current === location) {
      return;
    }

    previousShowtimeLocationRef.current = location;
    void loadShowtimesAroundDate(
      location,
      preferredShowtimeDate ?? cinemaDate,
    ).catch((error: unknown) => {
      console.error("Could not load showtimes for the selected city.", error);
    });
  }, [
    cinemaDate,
    location,
    movie.tmdbId,
    preferredShowtimeDate,
    exactDateShowtimeQueries,
    showtimeRequestsEnabled,
    targetShowtimeQueries,
    variant,
  ]);

  useEffect(() => {
    if (
      !showtimeRequestsEnabled ||
      variant !== "nowPlaying" ||
      exactDateShowtimeQueries ||
      targetShowtimeQueries ||
      !showtimesReady ||
      showtimeDays.length === 0 ||
      showtimeDays.length > INITIAL_SHOWTIME_WINDOW_DAY_COUNT
    ) {
      return;
    }

    let timeoutId: number | null = null;
    let idleId: number | null = null;
    const windowWithIdleCallbacks = window as Window & {
      cancelIdleCallback?: (handle: number) => void;
      requestIdleCallback?: (
        callback: IdleRequestCallback,
        options?: IdleRequestOptions,
      ) => number;
    };
    const nextDayCount = Math.min(
      SHOWTIME_PREFETCH_CHUNK_DAY_COUNT,
      SHOWTIME_WINDOW_DAY_COUNT,
    );
    const requestMoreDays = () => {
      void loadAdditionalShowtimeDays(location, nextDayCount).catch(() => {});
    };

    if (typeof windowWithIdleCallbacks.requestIdleCallback === "function") {
      idleId = windowWithIdleCallbacks.requestIdleCallback(
        () => {
          requestMoreDays();
        },
        { timeout: 1800 },
      );
    } else {
      timeoutId = window.setTimeout(() => {
        requestMoreDays();
      }, 700);
    }

    return () => {
      if (
        idleId !== null &&
        typeof windowWithIdleCallbacks.cancelIdleCallback === "function"
      ) {
        windowWithIdleCallbacks.cancelIdleCallback(idleId);
      }

      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [
    location,
    movie.tmdbId,
    exactDateShowtimeQueries,
    showtimeDays.length,
    showtimesReady,
    showtimeRequestsEnabled,
    targetShowtimeQueries,
    variant,
  ]);

  // Keep the same responsive rows through hydration and the preference
  // check without creating interactive controls or starting date queries.
  const dayPickerReservation =
    !showtimePreferencesLoadError &&
    ((reserveDayPicker && !shouldShowDayPicker) ||
      (!showtimePreferencesReady && TitleElement === "h1")) ? (
      <div className="details-day-picker-reserve">
        <div className="details-day-picker-shell" aria-hidden="true">
          <div className="showtime-day-picker-shell" />
          <span className="details-day-picker-city city-map-trigger theater-map-trigger--labeled">
            <span className="theater-map-trigger-icon" />
          </span>
          <div className="details-day-picker-actions">
            <span className="details-share-trigger" />
          </div>
        </div>
      </div>
    ) : null;

  const trailerModal = (
    <MovieTrailerModal
      movieTitle={localizedMovieTitle}
      embedUrl={trailerEmbedUrl}
      isOpen={isTrailerModalOpen}
      triggerRef={trailerTriggerRef}
      onClose={() => setOpenTrailerModalId(null)}
    />
  );

  return (
    <>
      <div className="details-hero">
        <div className="details-media-column">
          {movie.imageSrc ? (
            <div className="details-poster-shell">
              <MoviePosterArtwork
                ref={posterRef}
                title={localizedMovieTitle}
                tmdbId={movie.tmdbId}
                hebrewPosterSrc={movie.hebrewPosterSrc}
                hebrewPosterSrcSet={movie.hebrewPosterSrcSet}
                imageSrc={movie.imageSrc}
                imageSrcSet={movie.imageSrcSet}
                imageSizes="(max-width: 700px) 30vw, 216px"
                alt={localizedMovieTitle}
                className={posterClassName}
                draggable={false}
              />
            </div>
          ) : null}
        </div>

        <div className="details-copy">
          <p className="details-eyebrow">{t(eyebrow)}</p>
          <TitleElement id={titleId} className="details-title" tabIndex={-1}>
            {localizedMovieTitle}
          </TitleElement>
          {variant === "retained" && movie.originalRelease ? (
            <p className="details-release-date">
              {language === "he" ? "תאריך יציאה מקורי" : "Original release"} ·{" "}
              {formatReleaseDate(movie.originalRelease, language)}
            </p>
          ) : null}
          {metaParts.length > 0 ? (
            <div className="details-subtitle details-subtitle--meta-row">
              {metaParts.map((part) => (
                <span
                  key={`${movie.tmdbId}-meta-${part}`}
                  className="details-subtitle-item"
                >
                  {part}
                </span>
              ))}
            </div>
          ) : null}

          {releaseDateLabel ? (
            <p className="details-release-date">
              {t("Release date")}: {releaseDateLabel}
            </p>
          ) : null}

          {variant === "comingSoon" ? (
            <TicketAlertControl movie={movie} />
          ) : null}

          {renderMetricsRow("details-metrics-row--copy")}
        </div>

        {renderMetricsRow("details-metrics-row--mobile")}
      </div>

      {shouldRenderShowtimes ? (
        !showtimePreferencesReady ? (
          <ShowtimeSection
            movieId={movie.tmdbId}
            className={
              effectiveSelectedShowtimeDay?.theaters.length
                ? "details-showtimes"
                : "details-showtimes details-showtimes--pending-empty"
            }
            role={showtimePreferencesLoadError ? "alert" : "status"}
          >
            {dayPickerReservation}
            <p>
              {showtimePreferencesLoadError
                ? t("Your showtime preferences could not be loaded.")
                : t("Loading your showtime preferences…")}
            </p>
            {showtimePreferencesLoadError ? (
              <button type="button" onClick={retryShowtimePreferences}>
                {t("Retry")}
              </button>
            ) : null}
          </ShowtimeSection>
        ) : (
          <ShowtimeSection
            movieId={movie.tmdbId}
            className="details-showtimes"
            data-movie-scroller-swipe-ignore="true"
          >
            {shouldShowDayPicker ? (
              <div className="details-day-picker-shell">
                <TheaterMapDialog
                  className="details-day-picker-city city-map-trigger"
                  triggerLabel={cityName(location)}
                  locationOverride={location}
                  onLocationOverrideChange={updateLocation}
                />
                <ShowtimeDayPicker
                  ariaLabel={`${t("Choose showtime day for")} ${localizedMovieTitle}`}
                  dates={showtimeDays.map((day) => day.date)}
                  selectedDate={effectiveVisibleShowtimeDate}
                  disabledBeforeDate={showtimeDateWindowStart ?? cinemaDate}
                  trailingPlaceholderCount={
                    exactDateShowtimeQueries
                      ? 0
                      : Math.min(
                          showtimeDays.length <
                            SHOWTIME_PREFETCH_CHUNK_DAY_COUNT
                            ? SHOWTIME_PREFETCH_CHUNK_DAY_COUNT -
                                showtimeDays.length
                            : SHOWTIME_PREFETCH_CHUNK_DAY_COUNT,
                          SHOWTIME_WINDOW_DAY_COUNT - showtimeDays.length,
                        )
                  }
                  onPreviewDateChange={handleShowtimePreviewDateChange}
                  onSelect={(date) => {
                    scrollRailToDate(date);
                  }}
                />
                <div className="details-day-picker-actions">
                  <ShowtimeFilterMenu
                    className="details-day-picker-filter"
                    options={showtimeFilterOptions}
                    selections={showtimeFilterSelections}
                    onToggleOption={handleShowtimeFilterToggle}
                    onToggleGroup={handleShowtimeFilterGroupToggle}
                    cinemas={getCinemaIdentitiesForCity(location)}
                    excludedCinemaIds={excludedCinemaIds}
                    onToggleCinema={handleCinemaToggle}
                    onToggleCinemaGroup={handleCinemaGroupToggle}
                    onShowEverything={handleShowEverything}
                    onRestoreDefaults={restoreShowtimeDefaults}
                  />
                  {onShareShowtimes ? (
                    <div className="details-share-shell">
                      <button
                        type="button"
                        className="details-share-trigger"
                        aria-label={t("Share these showtimes")}
                        title={t("Share these showtimes")}
                        onClick={() => {
                          if (effectiveVisibleShowtimeDate) {
                            onShareShowtimes({
                              date: effectiveVisibleShowtimeDate,
                              location,
                              filterState: showtimeFilterState,
                              excludedCinemaIds: [...excludedCinemaIds],
                            });
                          }
                        }}
                      >
                        <ExternalLink
                          size={20}
                          strokeWidth={2.75}
                          className="app-accent-icon"
                          aria-hidden="true"
                        />
                      </button>
                      <span
                        className={`details-share-feedback${shareFeedback ? " is-visible" : ""}`}
                        role="status"
                        aria-live="polite"
                      >
                        {shareFeedback ?? ""}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              dayPickerReservation
            )}

            {exactDateShowtimeQueries &&
            showtimeDateLoading &&
            !effectiveSelectedShowtimeDay ? (
              renderNoShowtimesState(t("Loading showtimes…"))
            ) : shouldShowCityUnavailableState ? (
              renderNoShowtimesState(
                `${t("Movie not playing in")} ${cityName(location)}`,
              )
            ) : (
              <div
                className="details-rail"
                aria-label={`${localizedMovieTitle} ${t("showtimes in")} ${cityName(location)}`}
              >
                {effectiveSelectedShowtimeDay ? (
                  <article
                    className="details-day-panel"
                    data-showtime-date={effectiveSelectedShowtimeDay.date}
                    key={effectiveSelectedShowtimeDay.date}
                  >
                    <>
                      {shouldShowSkipToShowingDayButton ? (
                        <div className="details-day-header">
                          <button
                            type="button"
                            className="details-day-jump-button"
                            onClick={handleShowtimeJumpClick}
                          >
                            {showtimeJumpButtonLabel}
                          </button>
                        </div>
                      ) : null}

                      {showtimeDateLoading ? (
                        renderNoShowtimesState(t("Loading showtimes…"))
                      ) : showtimeDateError ? (
                        renderNoShowtimesState(
                          showtimeDateError,
                          false,
                          onRetryShowtimeDate,
                        )
                      ) : effectiveSelectedShowtimeDay.theaters.length === 0 ? (
                        renderNoShowtimesState(
                          hasFilteredOutAllSelectedShowtimes
                            ? `${t("No showtimes match current filters on")} ${getShowtimeDateLabel(effectiveSelectedShowtimeDay.date, cinemaDate, language)} ${t("in")} ${cityName(location)}`
                            : `${t("No showtimes on")} ${getShowtimeDateLabel(effectiveSelectedShowtimeDay.date, cinemaDate, language)} ${t("in")} ${cityName(location)}`,
                          hasFilteredOutAllSelectedShowtimes,
                        )
                      ) : (
                        <div className="details-theaters">
                          {effectiveSelectedShowtimeDay.theaters.map((
                            theater,
                            theaterIndex,
                          ) => {
                            const colors = getTheaterTheme(
                              theater.theater,
                              theaterIndex,
                              location,
                            );
                            const cinemaIdentity =
                              findCinemaIdentityForScreening(
                                location,
                                theater.theater,
                              );
                            const cinemaLinkIsCurrent =
                              cinemaIdentity !== null &&
                              verifiedCinemaIds.has(cinemaIdentity.id);

                            return (
                              <section
                                className="details-theater"
                                key={theater.theater}
                              >
                                <div className="details-theater-name">
                                  <span
                                    className="details-theater-dot"
                                    style={{
                                      backgroundColor: colors.accent,
                                      boxShadow: `0 0 18px ${colors.glow}`,
                                    }}
                                  />
                                  {cinemaLinkIsCurrent ? (
                                    <CinemaRouteLink
                                      className="details-cinema-link"
                                      cinemaId={cinemaIdentity.id}
                                    >
                                      {t(cinemaIdentity.displayName)}
                                    </CinemaRouteLink>
                                  ) : (
                                    <span>{t(theater.theater)}</span>
                                  )}
                                </div>

                                <div className="details-time-grid">
                                  {theater.showtimes.map((showtime) => {
                                    const showtimeTech = getShowtimeTechLabel(
                                      showtime.screeningTech,
                                    );
                                    const badge = getDubBadge(
                                      showtime.dubLanguage,
                                    );
                                    const dub = badge && {
                                      ...badge,
                                      label: t(badge.label),
                                    };
                                    const type = getScreeningTypeBadgeLabel(
                                      showtime.screeningType,
                                    );
                                    const screeningType = type && t(type);
                                    const showtimeSlotClassName = [
                                      "details-showtime-slot",
                                      showtimeTech
                                        ? "details-showtime-slot--with-tech"
                                        : null,
                                      dub
                                        ? "details-showtime-slot--with-flag"
                                        : null,
                                    ]
                                      .filter(Boolean)
                                      .join(" ");
                                    const href = getShowtimeBookingLink(
                                      showtime,
                                      language,
                                    );
                                    const showtimeCardClassName = [
                                      "details-showtime-card",
                                      href
                                        ? "details-showtime-card--link"
                                        : null,
                                    ]
                                      .filter(Boolean)
                                      .join(" ");
                                    const showtimePillClassName = [
                                      "details-time-pill",
                                      colors.pillClassName,
                                    ]
                                      .filter(Boolean)
                                      .join(" ");
                                    const showtimeCardStyle =
                                      colors.pillClassName
                                        ? undefined
                                        : ({
                                            "--details-showtime-pill-background":
                                              colors.pillBackground ??
                                              `linear-gradient(180deg, color-mix(in srgb, ${colors.accent} 88%, white 12%), color-mix(in srgb, ${colors.accent} 72%, black 28%))`,
                                          } as CSSProperties);
                                    const showtimeLabel = [
                                      `${t("Open")} ${localizedMovieTitle} ${showtime.time} ${t("showtime at")} ${t(theater.theater)}`,
                                      showtimeTech ? t(showtimeTech) : null,
                                      screeningType,
                                      dub?.label,
                                    ]
                                      .filter(Boolean)
                                      .join(", ");
                                    const key = [
                                      theater.theater,
                                      effectiveSelectedShowtimeDay.date,
                                      showtime.time,
                                      showtime.screeningTech,
                                      showtime.screeningType,
                                      showtime.dubLanguage ?? "original",
                                    ].join("-");
                                    const showtimeCard = href ? (
                                      <a
                                        href={href}
                                        target="_blank"
                                        rel="noreferrer"
                                        onClick={() => {
                                          const time = showtime.time.match(
                                            /^([01]\d|2[0-3]):[0-5]\d/,
                                          )?.[0];
                                          recordTicketLinkClick({
                                            tmdbId: movie.tmdbId,
                                            title: movie.title,
                                            city: location,
                                            cinema: theater.theater,
                                            screeningDate:
                                              effectiveSelectedShowtimeDay.date,
                                            screeningTime:
                                              time ?? showtime.time,
                                            screeningTech:
                                              showtime.screeningTech,
                                            screeningType:
                                              showtime.screeningType,
                                            dubLanguage: showtime.dubLanguage,
                                          });
                                          if (!time) return;
                                          recordWalletShowtimeClick(userId, {
                                            tmdbId: movie.tmdbId,
                                            title: movie.title,
                                            city: location,
                                            cinema: theater.theater,
                                            screeningDate:
                                              effectiveSelectedShowtimeDay.date,
                                            screeningTime: time,
                                          });
                                        }}
                                        className={showtimeCardClassName}
                                        aria-label={showtimeLabel}
                                      >
                                        {showtimeTech ? (
                                          <span
                                            className="details-showtime-tech"
                                            aria-hidden="true"
                                          >
                                            {t(showtimeTech)}
                                          </span>
                                        ) : null}

                                        <div className="details-time-card-shell">
                                          <span
                                            className={showtimePillClassName}
                                            style={showtimeCardStyle}
                                          >
                                            <ShowtimeBadges
                                              dub={dub}
                                              screeningType={screeningType}
                                            />
                                            <span className="details-time-pill-label">
                                              {showtime.time}
                                            </span>
                                          </span>
                                        </div>
                                      </a>
                                    ) : (
                                      <span
                                        className={showtimeCardClassName}
                                        aria-label={showtimeLabel}
                                      >
                                        {showtimeTech ? (
                                          <span
                                            className="details-showtime-tech"
                                            aria-hidden="true"
                                          >
                                            {t(showtimeTech)}
                                          </span>
                                        ) : null}

                                        <div className="details-time-card-shell">
                                          <span
                                            className={showtimePillClassName}
                                            style={showtimeCardStyle}
                                          >
                                            <ShowtimeBadges
                                              dub={dub}
                                              screeningType={screeningType}
                                            />
                                            <span className="details-time-pill-label">
                                              {showtime.time}
                                            </span>
                                          </span>
                                        </div>
                                      </span>
                                    );

                                    return (
                                      <div
                                        key={key}
                                        className={showtimeSlotClassName}
                                      >
                                        {showtimeCard}
                                      </div>
                                    );
                                  })}
                                </div>
                              </section>
                            );
                          })}
                        </div>
                      )}
                    </>
                  </article>
                ) : null}
              </div>
            )}
          </ShowtimeSection>
        )
      ) : variant === "retained" ? null : (
        <section
          className="details-showtimes details-showtimes--trailer"
          data-movie-scroller-swipe-ignore="true"
          aria-label={`${localizedMovieTitle} ${t("trailer")}`}
        >
          {trailerEmbedUrl ? (
            <div className="details-trailer-shell">
              <div className="details-trailer-frame">
                <iframe
                  src={trailerEmbedUrl}
                  title={`${localizedMovieTitle} ${t("official trailer")}`}
                  loading="lazy"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              </div>
            </div>
          ) : (
            <p className="details-showtime-empty">
              {t("Trailer not available yet.")}
            </p>
          )}
        </section>
      )}
      {trailerModal}
    </>
  );
}
