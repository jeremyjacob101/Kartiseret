import { CURRENT_CITY_CODE, decodeDateCode, encodeStructuredShowtimeShareCode, filterMaskFromUnchecked, getExplicitCityCode, parseExcludedCinemaIds, parseMovieRouteCode, resolveCityCode, uncheckedFromFilterMask, type MovieRouteMode } from "@kartiseret/contracts/showtime-links";
import { findMovieByCode, isMovieShowtimeDateCovered, isValidMovieCode, loadShowtimesAroundDate, mergeMovieShowtimeRangeResult, showtimeCityQueryOptions, showtimeRangeQueryOptions, type ShowtimeRange } from "../data/movieCatalog";
import { buildMovieShowtimeSharePath, movieShowtimeShareStateSchema } from "@kartiseret/contracts/showtime-links";
import { useIsHydratingPreferences, useUserPreferencesStore } from "../stores/userPreferencesStore";
import { useMovieDisplayPreferences } from "../contexts/MovieDisplayPreferencesContext";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { applyMovieDisplayPreference } from "../data/movieDisplayPreferences";
import { socialPreviewImageUrl } from "@kartiseret/contracts/social-preview";
import { usePublicationRevision } from "../hooks/usePublicationRevision";
import { usePublicRouteLocation } from "../routing/PublicRouteLocation";
import { type ShowtimeFilterState } from "./showtimes/showtimeFilters";
import type { PublicRoute } from "@kartiseret/contracts/public-routes";
import { usePublicRenderClock } from "../contexts/PublicRenderClock";
import { MovieDetailsContent } from "./scroller/MovieDetailsContent";
import { createPublicShowtimeSharePath } from "../data/publicRoutes";
import { useNavbarCitySelection } from "./maps/navbarCitySelection";
import { isoDateStringSchema } from "@kartiseret/contracts/runtime";
import { safeSeoUrl, setSeoMetadata } from "../routing/seoMetadata";
import { DEFAULT_LOCATION } from "../prefs/definitions/locations";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { localizePathname } from "../i18n/localeRouting";
import { useShallow } from "zustand/react/shallow";
import { shareLink } from "../routing/shareLink";
import { filmSeo } from "../routing/publicSeo";
import { useLocale } from "../i18n/locale";
import "./scroller/MovieScroller.css";
import "./MoviePage.css";

const SHARE_FEEDBACK_DURATION_MS = 2_200;

type MoviePageProps = {
  catalogError: string | null;
  catalogReady: boolean;
  movieCodesReady: boolean;
  focusOnNavigation?: boolean;
  publicRoute?: PublicRoute;
};

type MoviePageStateProps = {
  message: string;
  title: string;
};

type MoviePageQueryState = {
  movieCode: string;
  cityCode: string;
  location: string;
  date: string;
  filterMask: number;
  filterState: ShowtimeFilterState;
  excludedCinemaIds: string[];
  mode: MovieRouteMode;
};

function MoviePageState({ message, title }: MoviePageStateProps) {
  const { t } = useLocale();
  return (
    <section className="movie-page movie-page--state">
      <div className="movie-page-state" role="status">
        <h1>{t(title)}</h1>
        <p>{t(message)}</p>
        <div className="movie-page-state-actions">
          <Link to="/movies">{t("Now playing")}</Link>
          <Link to="/soons">{t("Coming soon")}</Link>
        </div>
      </div>
    </section>
  );
}

function createDefaultFilterState(): ShowtimeFilterState {
  return {
    version: 3,
    unchecked: {
      showType: [],
      screenFormat: [],
      screeningTech: [],
      dubLanguage: [],
    },
  };
}

function copyFilterState(
  state: ShowtimeFilterState | null,
): ShowtimeFilterState {
  return {
    version: 3,
    unchecked: {
      showType: [...(state?.unchecked.showType ?? [])],
      screenFormat: [...(state?.unchecked.screenFormat ?? [])],
      screeningTech: [...(state?.unchecked.screeningTech ?? [])],
      dubLanguage: [...(state?.unchecked.dubLanguage ?? [])],
    },
  };
}

function createFilterStateFromMask(mask: number): ShowtimeFilterState | null {
  const unchecked = uncheckedFromFilterMask(mask);

  return unchecked
    ? {
        version: 3,
        unchecked: {
          showType: [...unchecked.showType],
          screenFormat: [...unchecked.screenFormat],
          screeningTech: [...unchecked.screeningTech],
          dubLanguage: [...unchecked.dubLanguage],
        },
      }
    : null;
}

function areQueryStatesEqual(
  left: MoviePageQueryState | null,
  right: MoviePageQueryState,
): boolean {
  return Boolean(
    left &&
    left.movieCode === right.movieCode &&
    left.cityCode === right.cityCode &&
    left.location === right.location &&
    left.date === right.date &&
    left.filterMask === right.filterMask &&
    left.excludedCinemaIds.length === right.excludedCinemaIds.length &&
    left.excludedCinemaIds.every(
      (id, index) => id === right.excludedCinemaIds[index],
    ) &&
    left.mode === right.mode,
  );
}

function useJerusalemToday(): string {
  return usePublicRenderClock().cinemaDate;
}

function createInitialEncodedQueryState(
  routeCode: string,
  today: string,
  preferenceLocation: string,
  search: string,
  preserveDate: boolean,
): MoviePageQueryState | null {
  const parsedRoute = parseMovieRouteCode(routeCode);
  if (
    !parsedRoute ||
    (parsedRoute.kind !== "encoded" &&
      parsedRoute.kind !== "structured-share") ||
    (parsedRoute.kind === "encoded" && parsedRoute.mode !== "share")
  )
    return null;
  if (parsedRoute.kind === "structured-share") {
    const filterState = createFilterStateFromMask(parsedRoute.filterMask);
    const cityCode = getExplicitCityCode(parsedRoute.city);
    if (!filterState || !cityCode) return null;
    return {
      movieCode: parsedRoute.movieCode,
      cityCode,
      location: parsedRoute.city,
      date: parsedRoute.date,
      filterMask: parsedRoute.filterMask,
      filterState,
      excludedCinemaIds: [],
      mode: "share",
    };
  }
  const requestedDate = isoDateStringSchema.safeParse(
    new URLSearchParams(search).get("date"),
  );
  const date = requestedDate.success
    ? !preserveDate && requestedDate.data < today
      ? today
      : requestedDate.data
    : decodeDateCode(parsedRoute.dateCode, today);
  const location = resolveCityCode(
    parsedRoute.cityCode,
    preferenceLocation || DEFAULT_LOCATION,
  );
  const filterState = createFilterStateFromMask(parsedRoute.filterMask);
  if (!date || !location || !filterState) return null;
  return {
    movieCode: parsedRoute.movieCode,
    cityCode: parsedRoute.cityCode,
    location,
    date,
    filterMask: parsedRoute.filterMask,
    filterState,
    excludedCinemaIds: parseExcludedCinemaIds(search),
    mode: parsedRoute.mode,
  };
}

export function MoviePage({
  catalogError,
  catalogReady,
  movieCodesReady,
  focusOnNavigation = false,
  publicRoute,
}: MoviePageProps) {
  const { cityName, language, movieTitle, t } = useLocale();
  const publicationRevision = usePublicationRevision();
  const queryClient = useQueryClient();
  const displayPreferences = useMovieDisplayPreferences();
  const { movieCode: routeCode = "" } = useParams();
  const routeLocation = usePublicRouteLocation();
  const focusedMovie = useRef<string | null>(null);
  const shareRoute =
    publicRoute?.kind === "share"
      ? movieShowtimeShareStateSchema.safeParse(publicRoute.payload)
      : null;
  const routeSearch = shareRoute?.success
    ? `?${new URLSearchParams({
        date: shareRoute.data.date,
        ...(shareRoute.data.excludedCinemaIds?.length
          ? {
              excludeCinemas: [...new Set(shareRoute.data.excludedCinemaIds)]
                .sort()
                .join(","),
            }
          : {}),
      })}`
    : routeLocation.search;
  const navigate = useNavigate();
  const {
    waitingForStore,
    location: preferenceLocation,
    showtimePreferences,
  } = useUserPreferencesStore(
    useShallow((state) => ({
      waitingForStore:
        (state.loading || state.loadError) && !state.documentDisplay,
      location: state.preferences.location,
      showtimePreferences: state.preferences.showtimePreferences,
    })),
  );
  // The server snapshot is ready to render, but its default city can be
  // different from the guest or account selection after hydration.
  const preferencesPending = useIsHydratingPreferences() || waitingForStore;
  const today = useJerusalemToday();
  const todayRef = useRef(today);
  const candidateMovieCode =
    publicRoute && ["movie", "share"].includes(publicRoute.kind)
      ? publicRoute.destinationId
      : routeCode.slice(0, 3);
  const hasValidMovieCode = isValidMovieCode(candidateMovieCode);
  const catalogRouteMatch =
    catalogReady && movieCodesReady && hasValidMovieCode
      ? findMovieByCode(candidateMovieCode, queryClient)
      : null;
  const catalogMovie = catalogRouteMatch?.movie;
  const routePreference = catalogRouteMatch
    ? displayPreferences.preferencesById.get(catalogRouteMatch.movie.tmdbId)
    : undefined;
  const isRemovedByPreference = routePreference?.treatment === "remove";
  const displayedMovie = catalogRouteMatch
    ? applyMovieDisplayPreference(
        catalogRouteMatch.movie,
        displayPreferences.preferencesById,
      )
    : null;
  const routeMatch =
    catalogRouteMatch && displayedMovie
      ? { ...catalogRouteMatch, movie: displayedMovie }
      : null;
  const routeMovie = routeMatch?.movie ?? null;
  const routeCatalogMode = routeMatch?.mode ?? null;
  const detailTitleId = routeMovie
    ? `movie-page-title-${routeMovie.movieCode ?? routeMovie.tmdbId}`
    : null;

  useLayoutEffect(() => {
    if (
      !focusOnNavigation ||
      !detailTitleId ||
      focusedMovie.current === detailTitleId
    )
      return;
    if (document.activeElement !== document.body) return;

    const title = document.getElementById(detailTitleId);
    if (title) {
      title.focus();
      focusedMovie.current = detailTitleId;
    }
  }, [detailTitleId, focusOnNavigation]);
  const [queryState, setQueryState] = useState<MoviePageQueryState | null>(() =>
    createInitialEncodedQueryState(
      routeCode,
      today,
      preferenceLocation || DEFAULT_LOCATION,
      routeLocation.search,
      publicRoute?.kind === "share",
    ));
  const routeIsEncodedSelection = [
    "plain",
    "encoded",
    "structured-share",
  ].includes(parseMovieRouteCode(routeCode)?.kind ?? "");
  const activeQueryState =
    !routeMovie?.noCurrentShowtimes &&
    routeIsEncodedSelection &&
    (routeCatalogMode === "nowPlaying" || routeCatalogMode === "comingSoon") &&
    queryState?.movieCode === candidateMovieCode
      ? queryState
      : null;
  const showtimeMovieId = routeMovie?.noCurrentShowtimes
    ? undefined
    : routeMovie?.tmdbId;
  // An explicit share is complete on first render. A current-city link
  // must also wait for the route state to catch up with the live store.
  const selectionReady =
    activeQueryState !== null &&
    (activeQueryState.cityCode !== CURRENT_CITY_CODE ||
      (!preferencesPending &&
        activeQueryState.location === preferenceLocation));
  const showtimeCity = selectionReady ? activeQueryState.location : undefined;
  const showtimeDay = activeQueryState?.date;
  const activeShowtimeRange =
    showtimeCity && showtimeDay && showtimeMovieId
      ? {
          city: showtimeCity,
          startDate: showtimeDay,
          endDate: showtimeDay,
          tmdbId: showtimeMovieId,
          publicationRevision,
        }
      : null;
  const { data: activeShowtimeCityData } = useQuery({
    ...showtimeCityQueryOptions(
      activeShowtimeRange?.city ?? preferenceLocation ?? DEFAULT_LOCATION,
      publicationRevision,
    ),
    enabled: false,
  });
  const isActiveShowtimeDateLoaded = activeShowtimeRange
    ? isMovieShowtimeDateCovered(
        activeShowtimeCityData,
        activeShowtimeRange.tmdbId,
        activeShowtimeRange.startDate,
        today,
      )
    : false;
  const exactShowtimeRange =
    activeShowtimeRange ??
    ({
      city: DEFAULT_LOCATION,
      startDate: today,
      endDate: today,
      tmdbId: "__inactive__",
      publicationRevision,
    } satisfies ShowtimeRange & { tmdbId: string });
  const exactShowtimeQuery = useQuery({
    ...showtimeRangeQueryOptions(exactShowtimeRange),
    enabled: Boolean(activeShowtimeRange) && !isActiveShowtimeDateLoaded,
  });
  const queryStateRef = useRef<MoviePageQueryState | null>(queryState);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const shareFeedbackTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    todayRef.current = today;
  }, [today]);

  // Saving a city can publish the new preference before the router commits
  // the replacement URL. Do not reapply the outgoing entry's date or filters.
  const replacingCityFrom = useRef<string | null>(null);
  const replaceRouteForState = useCallback(
    (state: MoviePageQueryState, cityChanged = false) => {
      if (!cityChanged && (publicRoute || state.excludedCinemaIds.length > 0))
        return;

      const selection = {
        movieCode: state.movieCode,
        city: state.location,
        date: state.date,
        filterMask: state.filterMask,
      };
      const nextRouteCode = encodeStructuredShowtimeShareCode(selection);
      const nextLocation =
        state.excludedCinemaIds.length > 0
          ? buildMovieShowtimeSharePath({
              ...selection,
              excludedCinemaIds: state.excludedCinemaIds,
            })
          : nextRouteCode && `/${nextRouteCode}`;
      if (
        nextLocation &&
        nextLocation !== `${routeLocation.pathname}${routeLocation.search}`
      ) {
        if (cityChanged) replacingCityFrom.current = routeLocation.key;
        navigate(nextLocation, { replace: true });
      }
    },
    [
      navigate,
      publicRoute,
      routeLocation.key,
      routeLocation.pathname,
      routeLocation.search,
    ],
  );

  const commitQueryState = useCallback(
    (nextState: MoviePageQueryState, updateRoute = true) => {
      queryStateRef.current = nextState;
      setQueryState((currentState) =>
        areQueryStatesEqual(currentState, nextState)
          ? currentState
          : nextState);

      if (updateRoute) {
        replaceRouteForState(nextState);
      }
    },
    [replaceRouteForState, setQueryState],
  );

  useEffect(() => {
    if (
      !catalogReady ||
      !movieCodesReady ||
      catalogError ||
      preferencesPending
    ) {
      return;
    }

    if (
      !hasValidMovieCode ||
      !routeMovie ||
      routeMovie.noCurrentShowtimes ||
      !routeCatalogMode
    ) {
      return;
    }

    if (replacingCityFrom.current === routeLocation.key) return;
    replacingCityFrom.current = null;

    const parsedRoute = parseMovieRouteCode(routeCode);

    if (!parsedRoute || parsedRoute.movieCode !== candidateMovieCode) {
      navigate(`/${candidateMovieCode}`, { replace: true });
      return;
    }

    const currentToday = todayRef.current;

    if (parsedRoute.kind === "plain") {
      if (routeLocation.search) {
        navigate(routeLocation.pathname, { replace: true });
      }
      const filterState = copyFilterState(showtimePreferences.screeningFilters);
      const nextState: MoviePageQueryState = {
        movieCode: candidateMovieCode,
        cityCode: CURRENT_CITY_CODE,
        location: preferenceLocation || DEFAULT_LOCATION,
        date: currentToday,
        filterMask: filterMaskFromUnchecked(filterState.unchecked),
        filterState,
        excludedCinemaIds: [...showtimePreferences.excludedCinemaIds],
        mode: "edit",
      };

      commitQueryState(nextState, nextState.location !== DEFAULT_LOCATION);
      return;
    }

    if (parsedRoute.kind === "structured-share") {
      if (routeLocation.search) {
        navigate(routeLocation.pathname, { replace: true });
      }
      const cityCode = getExplicitCityCode(parsedRoute.city);
      const filterState = createFilterStateFromMask(parsedRoute.filterMask);
      if (!cityCode || !filterState) {
        navigate(`/${candidateMovieCode}`, { replace: true });
        return;
      }
      const nextState: MoviePageQueryState = {
        movieCode: candidateMovieCode,
        cityCode,
        location: parsedRoute.city,
        date: parsedRoute.date,
        filterMask: parsedRoute.filterMask,
        filterState,
        excludedCinemaIds: [],
        mode: "share",
      };
      commitQueryState(nextState, false);
      return;
    }

    const requestedDate = isoDateStringSchema.safeParse(
      new URLSearchParams(routeSearch).get("date"),
    );
    const decodedDate = requestedDate.success
      ? publicRoute?.kind !== "share" && requestedDate.data < currentToday
        ? currentToday
        : requestedDate.data
      : decodeDateCode(parsedRoute.dateCode, currentToday);
    const decodedLocation = resolveCityCode(
      parsedRoute.cityCode,
      preferenceLocation || DEFAULT_LOCATION,
    );
    if (!decodedDate || !decodedLocation) {
      navigate(`/${candidateMovieCode}`, { replace: true });
      return;
    }

    let nextState: MoviePageQueryState;
    if (parsedRoute.mode === "share") {
      const filterState = createFilterStateFromMask(parsedRoute.filterMask);
      if (!filterState) {
        navigate(`/${candidateMovieCode}`, { replace: true });
        return;
      }
      nextState = {
        movieCode: candidateMovieCode,
        cityCode: parsedRoute.cityCode,
        location: decodedLocation,
        date: decodedDate,
        filterMask: parsedRoute.filterMask,
        filterState,
        excludedCinemaIds: parseExcludedCinemaIds(routeSearch),
        mode: "share",
      };
    } else {
      const existingState = queryStateRef.current;
      if (
        existingState?.movieCode === candidateMovieCode &&
        existingState.mode === "edit"
      ) {
        nextState = {
          ...existingState,
          cityCode: parsedRoute.cityCode,
          location: decodedLocation,
          date: decodedDate,
        };
      } else {
        const filterState = copyFilterState(
          showtimePreferences.screeningFilters,
        );
        const location = preferenceLocation || DEFAULT_LOCATION;
        nextState = {
          movieCode: candidateMovieCode,
          cityCode: getExplicitCityCode(location) ?? CURRENT_CITY_CODE,
          location,
          date: currentToday,
          filterMask: filterMaskFromUnchecked(filterState.unchecked),
          filterState,
          excludedCinemaIds: [...showtimePreferences.excludedCinemaIds],
          mode: "edit",
        };
      }
    }

    if (areQueryStatesEqual(queryStateRef.current, nextState)) return;

    commitQueryState(nextState);
  }, [
    candidateMovieCode,
    catalogError,
    catalogReady,
    routeSearch,
    commitQueryState,
    hasValidMovieCode,
    navigate,
    movieCodesReady,
    preferenceLocation,
    showtimePreferences,
    preferencesPending,
    publicRoute?.kind,
    routeCode,
    routeLocation.key,
    routeLocation.search,
    routeLocation.pathname,
    routeCatalogMode,
    routeMovie,
  ]);

  useEffect(() => {
    const currentState = queryStateRef.current;

    if (
      !currentState ||
      currentState.mode !== "edit" ||
      currentState.date >= today
    ) {
      return;
    }

    commitQueryState({
      ...currentState,
      date: today,
    });
  }, [commitQueryState, today]);

  useLayoutEffect(() => {
    if (routeMovie?.movieCode) {
      const safeMovieImageUrl = safeSeoUrl(routeMovie.imageSrc);
      setSeoMetadata({
        ...filmSeo(
          routeMovie,
          routeCatalogMode === "comingSoon",
          language,
          safeMovieImageUrl,
        ),
        ...(routeMatch?.selection?.path === window.location.pathname &&
        routeMatch.selection.language === language
          ? { description: routeMatch.selection.description }
          : {}),
        openGraphPath: window.location.pathname,
        imageUrl:
          (routeMovie.socialPreviewFingerprint
            ? socialPreviewImageUrl(
                window.location.origin,
                routeMovie.socialPreviewFingerprint,
              )
            : null) ?? safeMovieImageUrl,
      });
      return;
    }
    if (catalogReady && movieCodesReady) {
      setSeoMetadata({
        title: "Movie not found | Kartiseret",
        description: "This movie page is not available.",
        canonicalPath: window.location.pathname,
        robots: "noindex, nofollow",
      });
    }
  }, [
    language,
    routeMatch?.selection,
    candidateMovieCode,
    catalogReady,
    cityName,
    exactShowtimeQuery.isSuccess,
    isActiveShowtimeDateLoaded,
    movieCodesReady,
    movieTitle,
    publicRoute?.code,
    queryState,
    routeCode,
    routeLocation.pathname,
    routeLocation.search,
    routeCatalogMode,
    routeMovie,
    t,
  ]);

  useEffect(() => {
    if (
      !showtimeCity ||
      !showtimeDay ||
      !showtimeMovieId ||
      !catalogMovie ||
      !exactShowtimeQuery.data
    )
      return;
    mergeMovieShowtimeRangeResult(
      catalogMovie,
      {
        city: showtimeCity,
        startDate: showtimeDay,
        endDate: showtimeDay,
        tmdbId: showtimeMovieId,
        publicationRevision,
      },
      exactShowtimeQuery.data,
    );
  }, [
    exactShowtimeQuery.data,
    publicationRevision,
    catalogMovie,
    showtimeCity,
    showtimeDay,
    showtimeMovieId,
  ]);

  useEffect(
    () => () => {
      if (shareFeedbackTimeoutRef.current !== null) {
        window.clearTimeout(shareFeedbackTimeoutRef.current);
      }
    },
    [],
  );

  const showShareFeedback = useCallback((message: string) => {
    if (shareFeedbackTimeoutRef.current !== null) {
      window.clearTimeout(shareFeedbackTimeoutRef.current);
    }

    setShareFeedback(message);
    shareFeedbackTimeoutRef.current = window.setTimeout(() => {
      setShareFeedback(null);
      shareFeedbackTimeoutRef.current = null;
    }, SHARE_FEEDBACK_DURATION_MS);
  }, []);

  const handlePreferredShowtimeDateChange = useCallback(
    (date: string) => {
      const currentState = queryStateRef.current;

      if (!currentState || date < todayRef.current) {
        return;
      }

      commitQueryState({
        ...currentState,
        date,
      });
    },
    [commitQueryState],
  );

  const handleLocationOverrideChange = useCallback(
    async (location: string, showingDate?: string) => {
      const currentState = queryStateRef.current;
      const cityCode = getExplicitCityCode(location);

      if (!currentState || !cityCode) {
        return false;
      }

      const nextState: MoviePageQueryState = {
        ...currentState,
        cityCode,
        location,
        date:
          showingDate && showingDate >= todayRef.current
            ? showingDate
            : currentState.date,
      };
      commitQueryState(nextState, false);
      replaceRouteForState(nextState, true);
      return true;
    },
    [commitQueryState, replaceRouteForState],
  );
  useNavbarCitySelection((location) => {
    if (activeQueryState && location !== queryStateRef.current?.location) {
      void handleLocationOverrideChange(location);
    }
  });

  const handleShowtimeFilterStateChange = useCallback(
    (filterState: ShowtimeFilterState) => {
      const currentState = queryStateRef.current;

      if (!currentState) {
        return;
      }

      const copiedFilterState = copyFilterState(filterState);
      const nextState: MoviePageQueryState = {
        ...currentState,
        filterMask: filterMaskFromUnchecked(copiedFilterState.unchecked),
        filterState: copiedFilterState,
      };
      commitQueryState(nextState);
    },
    [commitQueryState],
  );

  const handleExcludedCinemaIdsChange = useCallback(
    (excludedCinemaIds: readonly string[]) => {
      const currentState = queryStateRef.current;
      if (!currentState) return;
      commitQueryState({
        ...currentState,
        excludedCinemaIds: [...new Set(excludedCinemaIds)].sort((a, b) =>
          a.localeCompare(b)),
      });
    },
    [commitQueryState],
  );

  const handleShowEverything = useCallback(() => {
    const currentState = queryStateRef.current;
    if (!currentState) return;
    const filterState = createDefaultFilterState();
    commitQueryState({
      ...currentState,
      filterMask: 0,
      filterState,
      excludedCinemaIds: [],
    });
  }, [commitQueryState]);

  const handleRestoreShowtimeDefaults = useCallback(() => {
    const currentState = queryStateRef.current;
    if (!currentState) return;
    const filterState = copyFilterState(showtimePreferences.screeningFilters);
    const location = preferenceLocation || DEFAULT_LOCATION;
    commitQueryState({
      ...currentState,
      cityCode: getExplicitCityCode(location) ?? CURRENT_CITY_CODE,
      location,
      filterMask: filterMaskFromUnchecked(filterState.unchecked),
      filterState,
      excludedCinemaIds: [...showtimePreferences.excludedCinemaIds],
    });
  }, [commitQueryState, preferenceLocation, showtimePreferences]);

  const handleShowtimeDatePreviewChange = (date: string) => {
    const currentState = queryStateRef.current;
    const tmdbId =
      routeCatalogMode === "nowPlaying" || routeCatalogMode === "comingSoon"
        ? routeMovie?.tmdbId
        : null;

    if (!currentState || !tmdbId) {
      return;
    }

    void loadShowtimesAroundDate(currentState.location, date, tmdbId).catch((
      error: unknown,
    ) => {
      console.error(
        "Failed to extend movie-page showtimes around the selected date.",
        error,
      );
    });
  };

  const handleShareShowtimes = async () => {
    const currentState = queryStateRef.current;

    if (!currentState || !routeMovie) {
      return;
    }

    let url: string;
    try {
      const path = await createPublicShowtimeSharePath({
        movieCode: currentState.movieCode,
        tmdbId: routeMovie.tmdbId,
        city: currentState.location,
        date: currentState.date,
        filterMask: currentState.filterMask,
        excludedCinemaIds: currentState.excludedCinemaIds,
      });
      url = new URL(localizePathname(path, language), window.location.origin)
        .href;
    } catch {
      showShareFeedback(t("Unable to share this selection"));
      return;
    }

    const result = await shareLink({
      title: `${movieTitle(routeMovie)} ${t("showtimes")}`,
      text: `${movieTitle(routeMovie)} ${t("showtimes on Kartiseret")}`,
      url,
    });

    if (result === "shared") {
      showShareFeedback(t("Shared"));
    } else if (result === "copied") {
      showShareFeedback(t("Link copied"));
    } else if (result === "failed") {
      showShareFeedback(t("Could not copy link"));
    }
  };

  if (catalogError) {
    return <MoviePageState title="Movie unavailable" message={catalogError} />;
  }

  if (!catalogReady || !movieCodesReady) {
    return (
      <MoviePageState
        title="Loading movie"
        message="Getting the latest movie details…"
      />
    );
  }

  if (isRemovedByPreference) {
    return (
      <MoviePageState
        title="Movie unavailable"
        message="This movie is hidden by your display preferences."
      />
    );
  }

  if (!routeMatch) {
    return (
      <MoviePageState
        title="Movie not found"
        message="This movie is not currently listed."
      />
    );
  }

  const { movie, mode } = routeMatch;
  const titleId = detailTitleId!;
  const activeShowtimeError =
    activeShowtimeRange && !isActiveShowtimeDateLoaded
      ? exactShowtimeQuery.error
      : null;

  return (
    <section className="movie-page" aria-labelledby={titleId}>
      <article
        className="movie-page-card movie-scroller-detail-card"
        data-retained={movie.noCurrentShowtimes || undefined}
      >
        {movie.backdropSrc ? (
          <div
            className="movie-scroller-detail-backdrop-shell"
            aria-hidden="true"
          >
            <img
              src={movie.backdropSrc}
              srcSet={movie.backdropSrcSet}
              sizes={movie.backdropSrcSet ? "100vw" : undefined}
              alt=""
              className="movie-scroller-detail-backdrop"
              decoding="async"
              loading="eager"
            />
          </div>
        ) : null}

        <div className="movie-scroller-detail-sheen" aria-hidden="true" />

        <div className="movie-page-content movie-scroller-detail-content">
          <MovieDetailsContent
            movie={movie}
            titleId={titleId}
            titleAs="h1"
            eyebrow={
              movie.noCurrentShowtimes
                ? language === "he"
                  ? "אין הקרנות כרגע בישראל"
                  : "No current showtimes in Israel"
                : mode === "comingSoon" && !movie.releaseDate
                  ? language === "he"
                    ? "טרם נקבע מועד יציאה בישראל"
                    : "Israeli release date unconfirmed"
                  : t(mode === "nowPlaying" ? "Now playing" : "Coming soon")
            }
            variant={movie.noCurrentShowtimes ? "retained" : mode}
            preferredShowtimeDate={activeQueryState?.date ?? null}
            onPreferredShowtimeDateChange={
              activeQueryState ? handlePreferredShowtimeDateChange : undefined
            }
            reserveDayPicker={
              mode === "nowPlaying" &&
              routeIsEncodedSelection &&
              !activeQueryState
            }
            showtimeRequestsEnabled={selectionReady}
            targetShowtimeQueries={Boolean(activeQueryState)}
            exactDateShowtimeQueries={
              activeQueryState !== null &&
              !(
                routeCatalogMode === "comingSoon" &&
                activeQueryState.mode === "edit"
              )
            }
            onExactShowtimeDatePreviewChange={
              activeQueryState ? handleShowtimeDatePreviewChange : undefined
            }
            locationOverride={activeQueryState?.location}
            onLocationOverrideChange={
              activeQueryState ? handleLocationOverrideChange : undefined
            }
            showtimeFilterStateOverride={activeQueryState?.filterState}
            onShowtimeFilterStateOverrideChange={
              activeQueryState ? handleShowtimeFilterStateChange : undefined
            }
            excludedCinemaIdsOverride={activeQueryState?.excludedCinemaIds}
            onExcludedCinemaIdsOverrideChange={
              activeQueryState ? handleExcludedCinemaIdsChange : undefined
            }
            onShowEverything={
              activeQueryState ? handleShowEverything : undefined
            }
            onRestoreShowtimeDefaults={
              activeQueryState ? handleRestoreShowtimeDefaults : undefined
            }
            showtimeDateLoading={
              Boolean(activeShowtimeRange) &&
              !isActiveShowtimeDateLoaded &&
              exactShowtimeQuery.isFetching
            }
            onRetryShowtimeDate={
              activeShowtimeRange && !isActiveShowtimeDateLoaded
                ? () => void exactShowtimeQuery.refetch()
                : undefined
            }
            showtimeDateError={
              activeShowtimeError instanceof Error
                ? activeShowtimeError.message
                : activeShowtimeError
                  ? t("Could not load showtimes for this date.")
                  : null
            }
            showtimeDateWindowStart={today}
            onShareShowtimes={
              activeQueryState ? handleShareShowtimes : undefined
            }
            shareFeedback={shareFeedback}
            posterClassName="details-poster is-visible"
          />
        </div>
      </article>
    </section>
  );
}
