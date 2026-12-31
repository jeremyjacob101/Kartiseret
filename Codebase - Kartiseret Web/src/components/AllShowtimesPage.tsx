import { getNextShowtimePrefetchDayCount, loadAdditionalShowtimeDays, loadShowtimesAroundDate, movieCollectionQueryOptions, selectBroadMovieShowtimeDays, selectMovies, showtimeCityQueryOptions, SHOWTIME_PREFETCH_CHUNK_DAY_COUNT, SHOWTIME_WINDOW_DAY_COUNT, type Movie, type ShowtimeCityData, type ShowtimeEntry, type TheaterShowtimes } from "../data/movieCatalog";
import { buildShowtimeFilterSelections, filterTheatersBySelections, getShowtimeFilterOptions, updateShowtimeFilterState, type ShowtimeFilterOptions, type ShowtimeFilterSelections } from "./showtimes/showtimeFilters";
import { getMovieReleaseCategory, filterMoviesByReleaseCategory, MOVIE_RELEASE_CATEGORY_LABELS, type MovieReleaseCategory } from "../domain/movieRelease";
import { getNearbyCityChoices, getShowtimeDateLabel, getShowtimeTargetDate, getTrailerEmbedUrl } from "./showtimes/showtimeUtils";
import { applyMovieDisplayPreferences, orderMoviesByCatalog } from "../data/movieDisplayPreferences";
import { useMovieDisplayPreferences } from "../contexts/MovieDisplayPreferencesContext";
import { ALL_LOCATIONS, type AppLocation } from "../prefs/definitions/locations";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePublicationRevision } from "../hooks/usePublicationRevision";
import { useUserPreferencesStore } from "../stores/userPreferencesStore";
import { usePublicRenderClock } from "../contexts/PublicRenderClock";
import { ShowtimeFilterMenu } from "./showtimes/ShowtimeFilterMenu";
import { ReleaseCategorySwitcher } from "./ReleaseCategorySwitcher";
import { useNavbarCitySelection } from "./maps/navbarCitySelection";
import { isCinemathequeTheaterName } from "../data/cinematheques";
import { ShowtimesMovieRow } from "./showtimes/ShowtimesMovieRow";
import { ShowtimeDayPicker } from "./showtimes/ShowtimeDayPicker";
import { MovieTrailerModal } from "./showtimes/ShowtimeShared";
import { usePosterWindow } from "./scroller/usePosterWindow";
import { useQueries, useQuery } from "@tanstack/react-query";
import { theaterDataQueryOptions } from "../data/theaters";
import { TheaterMapDialog } from "./maps/TheaterMapDialog";
import { useShallow } from "zustand/react/shallow";
import { FilmTitleLinks } from "./FilmTitleLinks";
import "./AllShowtimesPage.css";
import { CINEMA_IDENTITIES, cinemaIdForLocation, getCinemaIdentitiesForCity } from "@kartiseret/contracts/cinema-identities";
import { getShowtimesCityFromPath, getShowtimesCityPath } from "@kartiseret/contracts/showtime-routes";
import { useShowtimeViewPreferences } from "./showtimes/useShowtimeViewPreferences";
import { type PublicCinemaPageData } from "@kartiseret/contracts/public-data";
import { usePublicRouteLocation } from "../routing/PublicRouteLocation";
import { addCalendarDays } from "@kartiseret/contracts/showtime-links";
import { normalizeLocation } from "../prefs/definitions/locations";
import { ShowtimesCityLink } from "../routing/ShowtimesCityLink";
import { CinemaRouteLink } from "../routing/CinemaRouteLink";
import { ArrowRight, Landmark, MapPin } from "lucide-react";
import { CinemaMapDialog } from "./maps/CinemaMapDialog";
import { Link, useNavigate } from "react-router";
import { useLocale } from "../i18n/locale";

type ShowtimesDayPanel = {
  date: string;
  movies: Array<{
    movie: Movie;
    theaters: readonly TheaterShowtimes[];
  }>;
};

type NearbyCityChoice = {
  name: string;
};

export function AllShowtimesPage({
  cinema,
}: {
  cinema?: PublicCinemaPageData & { catalogOrder?: readonly Movie[] };
}) {
  const { cityName, language, t } = useLocale();
  const { cinemaDate, include } = usePublicRenderClock();
  const routeLocation = usePublicRouteLocation();
  const navigate = useNavigate();
  const routeCity = getShowtimesCityFromPath(routeLocation.pathname);
  const publicationRevision = usePublicationRevision();
  const displayPreferences = useMovieDisplayPreferences();
  const { sources, hideReReleases } = useUserPreferencesStore(
    useShallow((state) => ({
      sources: state.preferences.ratingSources,
      hideReReleases: state.preferences.hideReReleases,
    })),
  );
  const viewPreferences = useShowtimeViewPreferences(
    cinema ? `cinema:${cinema.id}` : "all-showtimes",
  );
  const {
    screeningFilters: showtimeFilterState,
    excludedCinemaIds: showtimeExcludedCinemaIds,
    ready: showtimePreferencesReady,
    loadError: showtimePreferencesLoadError,
    retry: retryShowtimePreferences,
    setScreeningFilters,
    setExcludedCinemaIds,
    setLocation,
    showEverything,
    restoreDefaults,
  } = viewPreferences;
  const requestedLocation = cinema
    ? normalizeLocation(cinema.city)
    : (routeCity ?? viewPreferences.location);
  const showtimeCities = useMemo(
    () =>
      cinema ? [] : [...new Set<string>([...ALL_LOCATIONS, requestedLocation])],
    [cinema, requestedLocation],
  );
  const showtimeCityQueries = useQueries({
    queries: showtimeCities.map((city) => ({
      ...showtimeCityQueryOptions(
        city,
        publicationRevision,
        routeLocation.pathname === "/showtimes",
      ),
      enabled: city === requestedLocation,
    })),
  });
  const showtimeDataByCity = useMemo(
    () =>
      new Map<string, ShowtimeCityData>(
        showtimeCities.flatMap((city, index) => {
          const data = showtimeCityQueries[index]?.data as
            ShowtimeCityData | undefined;

          return data ? [[city, data] as const] : [];
        }),
      ),
    [showtimeCities, showtimeCityQueries],
  );
  const [lastReadyLocation, setLastReadyLocation] = useState(requestedLocation);
  const requestedCityReady =
    showtimeDataByCity.get(requestedLocation)?.broadReady;
  if (requestedCityReady && requestedLocation !== lastReadyLocation) {
    setLastReadyLocation(requestedLocation);
  }
  const location =
    !cinema &&
    !routeCity &&
    !requestedCityReady &&
    showtimeDataByCity.get(lastReadyLocation)?.broadReady
      ? lastReadyLocation
      : requestedLocation;
  const selectedCityShowtimeData = showtimeDataByCity.get(location);
  const projection = selectedCityShowtimeData?.cityProjection;
  const { data: fullMovies } = useQuery({
    ...movieCollectionQueryOptions("nowPlaying"),
    enabled: cinema?.catalogOrder === undefined && !projection,
    select: selectMovies,
  });
  const rawNowPlayingMovies = useMemo(
    () => fullMovies ?? projection?.movies ?? [],
    [fullMovies, projection?.movies],
  );
  const cinemaMovies = useMemo(
    () =>
      cinema
        ? [
            ...new Map(
              cinema.screenings.map(({ movie }) => [movie.tmdbId, movie]),
            ).values(),
          ]
        : [],
    [cinema],
  );
  const displayFilteredNowPlayingMovies = useMemo(
    () =>
      applyMovieDisplayPreferences(
        cinema
          ? orderMoviesByCatalog(
              cinemaMovies,
              cinema.catalogOrder ?? rawNowPlayingMovies,
            )
          : rawNowPlayingMovies,
        displayPreferences.preferencesById,
      ),
    [
      cinema,
      cinemaMovies,
      displayPreferences.preferencesById,
      rawNowPlayingMovies,
    ],
  );
  const [releaseCategory, setReleaseCategory] =
    useState<MovieReleaseCategory>("newReleases");
  const displayReleaseCategory = hideReReleases
    ? "newReleases"
    : releaseCategory;
  const nowPlayingMovies = useMemo(
    () =>
      filterMoviesByReleaseCategory(
        displayFilteredNowPlayingMovies,
        displayReleaseCategory,
      ),
    [displayFilteredNowPlayingMovies, displayReleaseCategory],
  );
  const { data: theaterData } = useQuery(theaterDataQueryOptions());
  const verifiedCinemaIds = useMemo(
    () =>
      new Set(
        (theaterData?.theaters ?? [])
          .map((theater) => cinemaIdForLocation(theater.location))
          .filter((id): id is string => id !== null),
      ),
    [theaterData?.theaters],
  );
  const cities = useMemo(
    () => theaterData?.cities ?? [],
    [theaterData?.cities],
  );
  const [selectedShowtimeDate, setSelectedShowtimeDate] = useState<
    string | null
  >(cinemaDate);
  const selectedShowtimeDateForToday =
    selectedShowtimeDate && selectedShowtimeDate >= cinemaDate
      ? selectedShowtimeDate
      : cinemaDate;
  const trailerTriggerRef = useRef<HTMLButtonElement>(null);
  const [openTrailerMovieId, setOpenTrailerMovieId] = useState<string | null>(
    null,
  );
  const previousShowtimeLocationRef = useRef(location);
  const requestedShowtimePrefetchRef = useRef<string | null>(null);
  const handleReleaseCategoryChange = useCallback((
    category: MovieReleaseCategory,
  ) => {
    setReleaseCategory(category);
    setOpenTrailerMovieId(null);
  }, []);
  // A category can exist nationally even if this city has no screenings.
  // Account for hidden titles before deciding whether to show the picker.
  const hasCategory =
    nowPlayingMovies.length > 0 ||
    (!fullMovies &&
      !!projection?.otherReleases.some(
        (movie) =>
          getMovieReleaseCategory(movie) === displayReleaseCategory &&
          displayPreferences.preferencesById.get(movie.tmdbId)?.treatment !==
            "remove",
      ));
  const dayPanels = useMemo<ShowtimesDayPanel[]>(() => {
    if (nowPlayingMovies.length === 0) {
      return hasCategory
        ? (selectedCityShowtimeData?.broadFetchedDates ?? []).map((date) => ({
            date,
            movies: [],
          }))
        : [];
    }

    if (cinema) {
      const selectedMovieIds = new Set(
        nowPlayingMovies.map(({ tmdbId }) => tmdbId),
      );
      const moviesByDate = new Map<
        string,
        Map<string, { movie: Movie; entries: ShowtimeEntry[] }>
      >();
      for (const { movie, screening } of cinema.screenings) {
        if (
          !selectedMovieIds.has(movie.tmdbId) ||
          !include(screening.dateOfShowing, screening.showtime)
        )
          continue;
        let movies = moviesByDate.get(screening.dateOfShowing);
        if (!movies) {
          movies = new Map();
          moviesByDate.set(screening.dateOfShowing, movies);
        }
        let dayMovie = movies.get(movie.tmdbId);
        if (!dayMovie) {
          dayMovie = { movie, entries: [] };
          movies.set(movie.tmdbId, dayMovie);
        }
        const entry: ShowtimeEntry = {
          time: screening.showtime.trim().slice(0, 5),
          href: screening.englishHref,
          hebrewHref: screening.hebrewHref,
          screeningTech: screening.screeningTech,
          screeningType: screening.screeningType,
          dubLanguage: screening.dubLanguage,
        };
        const existing = dayMovie.entries.find(
          (candidate) =>
            candidate.time === entry.time &&
            candidate.screeningTech === entry.screeningTech &&
            candidate.screeningType === entry.screeningType &&
            candidate.dubLanguage === entry.dubLanguage,
        );
        if (existing) {
          existing.href ??= entry.href;
          existing.hebrewHref ??= entry.hebrewHref ?? null;
        } else {
          dayMovie.entries.push(entry);
        }
      }
      const dateRange: string[] = [];
      for (let offset = 0; offset < SHOWTIME_WINDOW_DAY_COUNT; offset += 1) {
        const date = addCalendarDays(cinemaDate, offset);
        if (!date) break;
        dateRange.push(date);
      }
      return dateRange.map((date) => ({
        date,
        movies: nowPlayingMovies.flatMap((movie) => {
          const dayMovie = moviesByDate.get(date)?.get(movie.tmdbId);
          return dayMovie
            ? [
                {
                  movie,
                  theaters: [
                    {
                      theater: cinema.displayName,
                      showtimes: [...dayMovie.entries].sort((left, right) =>
                        left.time.localeCompare(right.time)),
                    },
                  ],
                },
              ]
            : [];
        }),
      }));
    }

    const showtimeDaysByMovieId = new Map(
      nowPlayingMovies.map((movie) => [
        movie.tmdbId,
        selectBroadMovieShowtimeDays(
          selectedCityShowtimeData,
          movie.tmdbId,
          include,
        ),
      ]),
    );
    const referenceDays =
      showtimeDaysByMovieId.get(nowPlayingMovies[0].tmdbId) ?? [];

    return referenceDays.map((day, index) => ({
      date: day.date,
      movies: nowPlayingMovies.flatMap((movie) => {
        const movieDay = showtimeDaysByMovieId.get(movie.tmdbId)?.[index];

        return movieDay && movieDay.theaters.length > 0
          ? [{ movie, theaters: movieDay.theaters }]
          : [];
      }),
    }));
  }, [
    cinema,
    cinemaDate,
    include,
    nowPlayingMovies,
    selectedCityShowtimeData,
    hasCategory,
  ]);
  const resolvedShowtimeDate = getShowtimeTargetDate(
    dayPanels,
    selectedShowtimeDateForToday,
  );
  const selectedDayPanel = useMemo(
    () =>
      dayPanels.find((day) => day.date === resolvedShowtimeDate) ??
      dayPanels[0] ??
      null,
    [dayPanels, resolvedShowtimeDate],
  );
  const excludedCinemaIds = useMemo(
    () => new Set(showtimeExcludedCinemaIds),
    [showtimeExcludedCinemaIds],
  );
  const allLoadedTheaters = useMemo(
    () =>
      dayPanels.flatMap((day) =>
        day.movies.flatMap(({ theaters }) => theaters)),
    [dayPanels],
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
  const filteredSelectedDayPanel = useMemo(
    () =>
      selectedDayPanel
        ? {
            ...selectedDayPanel,
            movies: selectedDayPanel.movies.flatMap(({ movie, theaters }) => {
              const filteredTheaters = filterTheatersBySelections(
                theaters,
                showtimeFilterSelections,
                cinema
                  ? undefined
                  : {
                      screeningCity: location,
                      excludedCinemaIds: showtimeExcludedCinemaIds,
                    },
              );

              return filteredTheaters.length > 0
                ? [{ movie, theaters: filteredTheaters }]
                : [];
            }),
          }
        : null,
    [
      selectedDayPanel,
      showtimeFilterSelections,
      location,
      showtimeExcludedCinemaIds,
      cinema,
    ],
  );
  const hasFilteredOutAllSelectedDayMovies =
    selectedDayPanel !== null &&
    selectedDayPanel.movies.length > 0 &&
    filteredSelectedDayPanel !== null &&
    filteredSelectedDayPanel.movies.length === 0;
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
      setScreeningFilters(nextState);
    },
    [
      showtimeFilterOptions,
      showtimeFilterSelections,
      showtimeFilterState,
      setScreeningFilters,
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
      setScreeningFilters(nextState);
    },
    [
      showtimeFilterOptions,
      showtimeFilterSelections,
      showtimeFilterState,
      setScreeningFilters,
    ],
  );
  const handleCinemaToggle = useCallback(
    (cinemaId: string) => {
      const next = excludedCinemaIds.has(cinemaId)
        ? showtimeExcludedCinemaIds.filter((id) => id !== cinemaId)
        : [...showtimeExcludedCinemaIds, cinemaId];
      setExcludedCinemaIds(next);
    },
    [excludedCinemaIds, showtimeExcludedCinemaIds, setExcludedCinemaIds],
  );
  const handleCinemaGroupToggle = useCallback(() => {
    const cityCinemaIds = getCinemaIdentitiesForCity(location).map(
      ({ id }) => id,
    );
    const allIncluded = cityCinemaIds.every((id) => !excludedCinemaIds.has(id));
    const next = allIncluded
      ? [...new Set([...showtimeExcludedCinemaIds, ...cityCinemaIds])]
      : showtimeExcludedCinemaIds.filter((id) => !cityCinemaIds.includes(id));
    setExcludedCinemaIds(next);
  }, [
    excludedCinemaIds,
    location,
    showtimeExcludedCinemaIds,
    setExcludedCinemaIds,
  ]);
  const handleLocationOverrideChange = useCallback(
    async (nextLocation: AppLocation) => {
      if (!(await setLocation(nextLocation))) return false;
      navigate(getShowtimesCityPath(nextLocation));
      return true;
    },
    [navigate, setLocation],
  );
  useNavbarCitySelection((nextLocation) => {
    if (!cinema && routeCity && nextLocation !== routeCity) {
      navigate(getShowtimesCityPath(nextLocation));
    }
  });
  const handleRestoreDefaults = useCallback(() => {
    restoreDefaults();
    if (!cinema && routeCity) {
      navigate("/showtimes");
    }
  }, [cinema, navigate, restoreDefaults, routeCity]);
  const effectiveSelectedDayPanel =
    filteredSelectedDayPanel ?? selectedDayPanel;
  const postersRef = useRef<HTMLDivElement>(null);
  usePosterWindow(postersRef, effectiveSelectedDayPanel);
  const venueTitles = useMemo(() => {
    if (!cinema) return [];
    const live = new Set(
      cinema.screenings
        .filter(({ screening }) =>
          include(screening.dateOfShowing, screening.showtime))
        .map(({ movie }) => movie.tmdbId),
    );
    const titles = displayFilteredNowPlayingMovies.filter((movie) =>
      live.has(movie.tmdbId));
    const later = (cinema.futureFilms ?? []).filter(
      (movie) =>
        displayPreferences.preferencesById.get(movie.tmdbId)?.treatment !==
        "remove",
    );
    const all = [...titles, ...later];
    return hideReReleases
      ? filterMoviesByReleaseCategory(all, "newReleases")
      : all;
  }, [
    cinema,
    displayPreferences.preferencesById,
    include,
    hideReReleases,
    displayFilteredNowPlayingMovies,
  ]);
  const openTrailerMovie = useMemo(
    () =>
      openTrailerMovieId
        ? nowPlayingMovies.find((movie) => movie.tmdbId === openTrailerMovieId)
        : null,
    [nowPlayingMovies, openTrailerMovieId],
  );
  const openTrailerEmbedUrl = getTrailerEmbedUrl(openTrailerMovie?.trailerKey);
  const cityByName = useMemo(
    () => new Map(cities.map((city) => [city.name, city] as const)),
    [cities],
  );
  const nearbyCityChoices = useMemo<NearbyCityChoice[]>(() => {
    if (cinema || !selectedDayPanel || cities.length === 0) {
      return [];
    }

    return getNearbyCityChoices(
      cities,
      cityByName.get(location)?.neighboringCities ?? [],
      location,
      (cityName) => {
        const cityData = showtimeDataByCity.get(cityName);
        if (!cityData) return false;
        return nowPlayingMovies.some((movie) =>
          selectBroadMovieShowtimeDays(cityData, movie.tmdbId, include).some(
            (day) =>
              day.date === selectedDayPanel.date && day.theaters.length > 0,
          ));
      },
    );
  }, [
    cities,
    cityByName,
    cinema,
    include,
    location,
    nowPlayingMovies,
    selectedDayPanel,
    showtimeDataByCity,
  ]);

  const handleNearbyCityClick = useCallback(
    (cityName: string) => {
      void handleLocationOverrideChange(cityName);
    },
    [handleLocationOverrideChange],
  );

  const handleShowtimePreviewDateChange = useCallback(
    (date: string) => {
      if (cinema) return;
      const previewDayIndex = dayPanels.findIndex((day) => day.date === date);
      const nextDayCount = getNextShowtimePrefetchDayCount(
        dayPanels.length,
        previewDayIndex,
      );

      if (nextDayCount === null) {
        return;
      }

      const requestKey = `${location}:${nextDayCount}`;

      if (requestedShowtimePrefetchRef.current === requestKey) {
        return;
      }

      requestedShowtimePrefetchRef.current = requestKey;
      void loadAdditionalShowtimeDays(location, nextDayCount).catch(() => {
        if (requestedShowtimePrefetchRef.current === requestKey) {
          requestedShowtimePrefetchRef.current = null;
        }
      });
    },
    [cinema, dayPanels, location],
  );

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  useEffect(() => {
    if (cinema || previousShowtimeLocationRef.current === location) {
      return;
    }

    previousShowtimeLocationRef.current = location;
    void loadShowtimesAroundDate(location, selectedShowtimeDateForToday).catch((
      error: unknown,
    ) => {
      console.error("Could not load showtimes for the selected city.", error);
    });
  }, [cinema, location, selectedShowtimeDateForToday]);

  useEffect(() => {
    // The server-rendered week is shorter than the first prefetch chunk.
    if (
      cinema ||
      dayPanels.length === 0 ||
      dayPanels.length >= SHOWTIME_PREFETCH_CHUNK_DAY_COUNT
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
  }, [cinema, dayPanels.length, location]);

  const hasCinematheque =
    !cinema &&
    getCinemaIdentitiesForCity(location).some((venue) =>
      venue.cinemaNameKeys.some(isCinemathequeTheaterName));
  const cinemaCityLink = cinema ? (
    <ShowtimesCityLink className="cinema-showtimes-city-link" city={location}>
      <span>
        {t("All {city} showtimes", { city: cityName(location) })}&nbsp;
        <ArrowRight size={17} aria-hidden="true" />
      </span>
    </ShowtimesCityLink>
  ) : null;
  const cinemathequeLink = hasCinematheque ? (
    <Link
      to="/cinematheques"
      className="showtime-filter-trigger"
      aria-label={t("Cinematheque showtimes")}
      title={t("Cinematheque showtimes")}
    >
      <Landmark
        size={20}
        strokeWidth={2.75}
        className="app-accent-icon"
        aria-hidden="true"
      />
    </Link>
  ) : null;

  return (
    <section
      className={`all-showtimes-page${cinema ? " cinema-showtimes-page" : ""}`}
      aria-label={
        cinema
          ? `${t(cinema.displayName)} ${t("showtimes")}`
          : t("All Showtimes")
      }
    >
      {!showtimePreferencesReady ? (
        <p
          className={
            showtimePreferencesLoadError ? "app-inline-note" : "visually-hidden"
          }
          role={showtimePreferencesLoadError ? "alert" : "status"}
        >
          {showtimePreferencesLoadError
            ? t("Your showtime preferences could not be loaded.")
            : t("Loading your showtime preferences…")}
          {showtimePreferencesLoadError ? (
            <button type="button" onClick={retryShowtimePreferences}>
              {t("Retry")}
            </button>
          ) : null}
        </p>
      ) : null}
      <header className="catalog-page-header">
        {cinema ? (
          <div className="cinema-showtimes-context">
            <p className="section-kicker">
              {t("Cinema")} · {cityName(cinema.city)}
            </p>
            <h1 className="section-title">{t(cinema.displayName)}</h1>
            <CinemaMapDialog key={cinema.id} cinema={cinema} />
          </div>
        ) : (
          <div>
            <h1 className="section-kicker">
              {routeCity
                ? `${t("Movie showtimes in")} ${cityName(routeCity)}`
                : t("All Showtimes in Israel")}
            </h1>
            <h2 className="section-title">
              {t(MOVIE_RELEASE_CATEGORY_LABELS[displayReleaseCategory])}
              {routeCity ? ` ${t("in")} ${cityName(routeCity)}` : ""}
            </h2>
          </div>
        )}
        {hideReReleases ? null : (
          <ReleaseCategorySwitcher
            category={displayReleaseCategory}
            onChange={handleReleaseCategoryChange}
            routeLabel={t("All Showtimes")}
          />
        )}
        {!hasCategory ? cinemathequeLink : null}
      </header>

      {hasCategory ? (
        <>
          <div
            className="details-showtimes all-showtimes-day-picker-shell"
            aria-label={t("Showtime day picker")}
          >
            {cinemaCityLink ?? (
              <TheaterMapDialog
                className="all-showtimes-page-city city-map-trigger"
                triggerLabel={cityName(location)}
                locationOverride={location}
                onLocationOverrideChange={handleLocationOverrideChange}
              />
            )}
            <ShowtimeDayPicker
              className="all-showtimes-day-picker-scroll"
              ariaLabel={t("Choose showtime day")}
              dates={dayPanels.map((day) => day.date)}
              selectedDate={resolvedShowtimeDate}
              disabledBeforeDate={cinemaDate}
              trailingPlaceholderCount={
                cinema
                  ? 0
                  : Math.min(
                      dayPanels.length < SHOWTIME_PREFETCH_CHUNK_DAY_COUNT
                        ? SHOWTIME_PREFETCH_CHUNK_DAY_COUNT - dayPanels.length
                        : SHOWTIME_PREFETCH_CHUNK_DAY_COUNT,
                      SHOWTIME_WINDOW_DAY_COUNT - dayPanels.length,
                    )
              }
              onPreviewDateChange={handleShowtimePreviewDateChange}
              onSelect={(date) => {
                setSelectedShowtimeDate(date);
              }}
            />
            <div className="all-showtimes-day-picker-actions">
              {cinemathequeLink}
              <ShowtimeFilterMenu
                options={showtimeFilterOptions}
                selections={showtimeFilterSelections}
                onToggleOption={handleShowtimeFilterToggle}
                onToggleGroup={handleShowtimeFilterGroupToggle}
                cinemas={cinema ? [] : getCinemaIdentitiesForCity(location)}
                excludedCinemaIds={cinema ? new Set() : excludedCinemaIds}
                onToggleCinema={cinema ? undefined : handleCinemaToggle}
                onToggleCinemaGroup={
                  cinema ? undefined : handleCinemaGroupToggle
                }
                onShowEverything={showEverything}
                onRestoreDefaults={handleRestoreDefaults}
              />
            </div>
          </div>

          <section
            className="details-showtimes all-showtimes-browser"
            aria-label={
              cinema
                ? `${t("All showtimes at")} ${t(cinema.displayName)}`
                : `${t("All showtimes in")} ${cityName(location)}`
            }
          >
            {effectiveSelectedDayPanel ? (
              <article
                className="details-day-panel all-showtimes-day-panel"
                data-showtime-date={effectiveSelectedDayPanel.date}
              >
                {effectiveSelectedDayPanel.movies.length === 0 ? (
                  <div
                    className="details-empty-state all-showtimes-empty-state"
                    aria-label={
                      hasFilteredOutAllSelectedDayMovies
                        ? cinema
                          ? `${t("No showtimes match current filters at")} ${t(cinema.displayName)} ${t("on")} ${getShowtimeDateLabel(effectiveSelectedDayPanel.date, cinemaDate, language)}`
                          : `${t("No showtimes match current filters in")} ${cityName(location)} ${t("on")} ${getShowtimeDateLabel(effectiveSelectedDayPanel.date, cinemaDate, language)}`
                        : cinema
                          ? `${t("No showtimes on")} ${getShowtimeDateLabel(effectiveSelectedDayPanel.date, cinemaDate, language)} ${t("at")} ${t(cinema.displayName)}`
                          : `${t("No showtimes on")} ${getShowtimeDateLabel(effectiveSelectedDayPanel.date, cinemaDate, language)} ${t("in")} ${cityName(location)}`
                    }
                  >
                    <div className="details-empty-state-panel">
                      <p className="details-empty-state-title">
                        {hasFilteredOutAllSelectedDayMovies
                          ? cinema
                            ? `${t("No showtimes at")} ${t(cinema.displayName)} ${t("match the active filters")}`
                            : language === "he"
                              ? `${t("No showtimes in")} ${cityName(location)} ${t("match the active filters")}`
                              : `No ${location} showtimes match the active filters`
                          : cinema
                            ? `${t("No showtimes on this day at")} ${t(cinema.displayName)}`
                            : `${t("No showtimes on this day in")} ${cityName(location)}`}
                      </p>

                      {!cinema && (
                        <div className="details-empty-actions all-showtimes-empty-actions">
                          {hasFilteredOutAllSelectedDayMovies ? (
                            <div className="details-empty-nearby">
                              <button
                                type="button"
                                className="details-empty-city-button"
                                onClick={showEverything}
                              >
                                {t("Show everything")}
                              </button>
                              <Link
                                to="/user"
                                className="details-empty-city-button"
                              >
                                {t("Change saved preferences")}
                              </Link>
                            </div>
                          ) : null}
                          <div className="details-empty-nearby all-showtimes-empty-nearby">
                            <p className="details-empty-link-heading">
                              {hasFilteredOutAllSelectedDayMovies
                                ? t("Try nearby city showtimes")
                                : t("See showtimes in a nearby city")}
                            </p>

                            {nearbyCityChoices.length > 0 ? (
                              <div
                                className="details-empty-city-list"
                                aria-label={`${t("Nearby cities with showtimes on")} ${getShowtimeDateLabel(effectiveSelectedDayPanel.date, cinemaDate, language)}`}
                              >
                                {nearbyCityChoices.map((city) => (
                                  <button
                                    key={city.name}
                                    type="button"
                                    className="details-empty-city-button"
                                    onClick={() => {
                                      handleNearbyCityClick(city.name);
                                    }}
                                  >
                                    <MapPin
                                      size={14}
                                      strokeWidth={2.2}
                                      className="details-empty-city-icon"
                                      aria-hidden="true"
                                    />
                                    <span>{cityName(city.name)}</span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <p className="details-empty-note">
                                {t(
                                  "No nearby cities have showtimes on this day.",
                                )}
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div ref={postersRef} className="all-showtimes-movie-list">
                    {effectiveSelectedDayPanel.movies.map((
                      { movie, theaters },
                      index,
                    ) => (
                      <ShowtimesMovieRow
                        key={`${effectiveSelectedDayPanel.date}-${movie.tmdbId}`}
                        movie={movie}
                        prioritizePoster={index === 0}
                        theaters={theaters}
                        compactTheaterNames={Boolean(cinema)}
                        city={location}
                        verifiedCinemaIds={
                          cinema ? undefined : verifiedCinemaIds
                        }
                        screeningDate={effectiveSelectedDayPanel.date}
                        sources={sources}
                        onOpenTrailer={(movieId, trigger) => {
                          trailerTriggerRef.current = trigger;
                          setOpenTrailerMovieId(movieId);
                        }}
                      />
                    ))}
                  </div>
                )}
              </article>
            ) : (
              <article
                className="details-day-panel all-showtimes-day-panel"
                data-showtime-date={cinemaDate}
              >
                <p className="details-day-empty">{t("No showtimes listed.")}</p>
              </article>
            )}
          </section>
        </>
      ) : (
        <section className="details-showtimes all-showtimes-empty-category">
          <p className="details-day-empty" role="status">
            {displayReleaseCategory === "reReleases"
              ? t("No movies are currently back in theaters")
              : `${t("No")} ${t(MOVIE_RELEASE_CATEGORY_LABELS.newReleases).toLowerCase()} ${t("with showtimes are currently available")}`}{" "}
            {cinema
              ? `${t("at")} ${t(cinema.displayName)}`
              : `${t("in")} ${cityName(location)}`}
            .
          </p>
          {cinemaCityLink}
        </section>
      )}

      {cinema ? (
        <FilmTitleLinks
          movies={venueTitles}
          label={
            language === "he"
              ? "כל הסרטים בקולנוע זה"
              : "All films at this cinema"
          }
        />
      ) : null}
      {!cinema ? (
        <nav
          className="all-showtimes-local-links"
          aria-label={t("Browse local showtimes")}
        >
          <details>
            <summary>{t("Browse showtimes by city in Israel")}</summary>
            <ul className="all-showtimes-city-links">
              {ALL_LOCATIONS.map((city) => (
                <li key={city}>
                  <ShowtimesCityLink city={city}>
                    {t("Movie showtimes in")} {cityName(city)}
                  </ShowtimesCityLink>
                </li>
              ))}
            </ul>
          </details>
          {verifiedCinemaIds.size > 0 ? (
            <details>
              <summary>
                {routeCity ? (
                  <>
                    {t("Browse cinemas in")} {cityName(location)}
                  </>
                ) : (
                  t("Browse cinemas in Israel")
                )}
              </summary>
              <ul className="all-showtimes-city-links">
                {(routeCity
                  ? getCinemaIdentitiesForCity(location)
                  : CINEMA_IDENTITIES
                )
                  .filter((identity) => verifiedCinemaIds.has(identity.id))
                  .map((identity) => (
                    <li key={identity.id}>
                      <CinemaRouteLink cinemaId={identity.id}>
                        {t(identity.displayName)} {t("showtimes")}
                      </CinemaRouteLink>
                    </li>
                  ))}
              </ul>
            </details>
          ) : null}
        </nav>
      ) : null}

      <MovieTrailerModal
        movieTitle={openTrailerMovie?.title ?? ""}
        embedUrl={openTrailerEmbedUrl}
        isOpen={Boolean(openTrailerMovie && openTrailerEmbedUrl)}
        triggerRef={trailerTriggerRef}
        onClose={() => {
          setOpenTrailerMovieId(null);
        }}
      />
    </section>
  );
}
