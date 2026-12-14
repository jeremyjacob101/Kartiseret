import { PublicRouteLocationProvider } from "../../src/routing/PublicRouteLocationProvider";
import { PublicRoutePathsProvider } from "../../src/routing/PublicRoutePathsProvider";
import { useUserPreferencesStore } from "../../src/stores/userPreferencesStore";
import { filterMoviesByReleaseCategory } from "../../src/domain/movieRelease";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AllShowtimesPage } from "../../src/components/AllShowtimesPage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import * as movieCatalog from "../../src/data/movieCatalog";
import { sampleMovie, sampleShowtimes } from "../fixtures";
import type { Movie } from "../../src/data/movieCatalog";
import { MemoryRouter, useLocation } from "react-router";
import { CatalogRoute, HomeRoute } from "../../src/App";
import userEvent from "@testing-library/user-event";
import * as theaters from "../../src/data/theaters";
import type { ReactNode } from "react";

const publicRoutePaths = {
  "/showtimes": "/showtim1",
  "/showtimes/tel-aviv": "/telaviv1",
};

vi.mock("../../src/components/scroller/MovieScroller", () => ({
  MovieScroller: ({
    movieItems,
    mode,
  }: {
    movieItems: readonly { tmdbId: string; title: string }[];
    mode: string;
  }) => (
    <div data-testid={"movie-scroller-" + mode}>
      {movieItems.map((movie) => (
        <span key={movie.tmdbId}>{movie.title}</span>
      ))}
    </div>
  ),
}));

vi.mock("../../src/components/maps/TheaterMapDialog", () => ({
  TheaterMapDialog: ({
    triggerLabel,
    onLocationOverrideChange,
  }: {
    triggerLabel: string;
    onLocationOverrideChange?: (location: string) => Promise<boolean>;
  }) => (
    <button
      type="button"
      onClick={() => void onLocationOverrideChange?.("Tel Aviv")}
    >
      {triggerLabel}
    </button>
  ),
}));

vi.mock("../../src/components/showtimes/ShowtimeDayPicker", () => ({
  ShowtimeDayPicker: () => <div data-testid="showtime-day-picker" />,
}));

vi.mock("../../src/components/showtimes/ShowtimeFilterMenu", () => ({
  ShowtimeFilterMenu: ({
    onRestoreDefaults,
  }: {
    onRestoreDefaults: () => void;
  }) => (
    <div data-testid="showtime-filter-menu">
      <button onClick={onRestoreDefaults}>Restore defaults</button>
    </div>
  ),
}));

vi.mock("../../src/components/showtimes/ShowtimesMovieRow", () => ({
  ShowtimesMovieRow: ({ movie }: { movie: { title: string } }) => (
    <div data-testid="showtimes-movie-row">{movie.title}</div>
  ),
}));

vi.mock("../../src/components/showtimes/ShowtimeShared", () => ({
  MovieTrailerModal: () => null,
}));

function makeMovie(tmdbId: string, title: string, year: number): Movie {
  return { ...sampleMovie, tmdbId, title, year };
}

function makeShowtimeData(movies: readonly Movie[]) {
  const date = movieCatalog.fixedAppDateString;
  return {
    city: movieCatalog.defaultCity,
    broadFetchedDates: [date],
    broadLoadedDayCount: 1,
    broadReady: true,
    broadVisibleDayCount: 1,
    movieShowtimesByTmdbId: Object.fromEntries(
      movies.map((movie) => [
        movie.tmdbId,
        [{ date, theaters: sampleShowtimes }],
      ]),
    ),
    rowsByKey: {},
    targetedFetchedDatesByTmdbId: {},
    targetedLoadedDayCountByTmdbId: {},
    visibleDayCount: 1,
  } as movieCatalog.ShowtimeCityData;
}

function installShowtimesQueryFixtures(movies: readonly Movie[]) {
  const showtimeData = makeShowtimeData(movies);
  vi.spyOn(movieCatalog, "movieCollectionQueryOptions").mockImplementation(
    () =>
      ({
        queryKey: ["release-category-test", "movies"],
        queryFn: async () => ({
          mode: "nowPlaying",
          movies,
          moviesByCode: {},
          movieCodesStatus: "ready",
        }),
      }) as never,
  );
  vi.spyOn(movieCatalog, "showtimeCityQueryOptions").mockImplementation(
    (city) =>
      ({
        queryKey: ["release-category-test", "showtimes", city],
        queryFn: async () => showtimeData,
      }) as never,
  );
  vi.spyOn(theaters, "theaterDataQueryOptions").mockReturnValue({
    queryKey: ["release-category-test", "theaters"],
    queryFn: async () => ({ theaters: [], cities: [] }),
  } as never);
}

function CurrentRoutePath() {
  return <output aria-label="Current route">{useLocation().pathname}</output>;
}

function OpaqueShowtimesRoute({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const renderPath =
    Object.entries(publicRoutePaths).find(
      ([, opaquePath]) => opaquePath === pathname,
    )?.[0] ?? null;
  return (
    <PublicRoutePathsProvider paths={publicRoutePaths}>
      <PublicRouteLocationProvider renderPath={renderPath}>
        {children}
      </PublicRouteLocationProvider>
    </PublicRoutePathsProvider>
  );
}

function renderAllShowtimes(initialEntry = "/showtimes") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <OpaqueShowtimesRoute>
            <AllShowtimesPage />
            <CurrentRoutePath />
          </OpaqueShowtimesRoute>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

const emptyAdminSave = async () => {};
const emptyRefresh = async () => {};

describe("release category surfaces", () => {
  beforeEach(() => {
    // Keep same-day evening fixtures upcoming regardless of the CI clock.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(movieCatalog.fixedAppDateString + "T09:00:00Z"));
    useUserPreferencesStore.setState(
      {
        ...useUserPreferencesStore.getInitialState(),
        loading: false,
        loadError: false,
        user: null,
      },
      true,
    );
  });

  it.each([
    ["Jerusalem", true],
    ["Afula", false],
  ] as const)("shows the Cinematheque shortcut by venue availability in %s", (
    location,
    visible,
  ) => {
    useUserPreferencesStore.setState((state) => ({
      preferences: { ...state.preferences, location },
    }));
    renderAllShowtimes();
    const shortcut = screen.queryByRole("link", {
      name: "Cinematheque showtimes",
    });
    expect(Boolean(shortcut)).toBe(visible);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    useUserPreferencesStore.setState((state) => ({
      preferences: { ...state.preferences, hideReReleases: false },
    }));
  });

  it("shows the home page's third Back in Theaters scroller", () => {
    const newMovie = makeMovie(
      "current",
      "Current release",
      new Date().getFullYear(),
    );
    const comingSoonMovie = makeMovie(
      "upcoming",
      "Upcoming release",
      new Date().getFullYear(),
    );
    const reRelease = makeMovie("classic", "Classic re-release", 2000);

    render(
      <HomeRoute
        catalogError={null}
        cardHeight={240}
        cardWidth={160}
        comingSoonReady
        comingSoonMovies={[comingSoonMovie]}
        gap={18}
        nowPlayingReady
        nowPlayingMovies={[newMovie]}
        nowPlayingReReleaseMovies={[reRelease]}
        scrollerSlotMinHeight={300}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "New Releases" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Coming Soon" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Back in Theaters" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Current release")).toBeInTheDocument();
    expect(screen.getByText("Upcoming release")).toBeInTheDocument();
    expect(screen.getByText("Classic re-release")).toBeInTheDocument();
    expect(screen.getAllByTestId("movie-scroller-nowPlaying")).toHaveLength(2);
  });

  it.each([
    ["Now Playing", "nowPlaying"],
    ["Coming Soon", "comingSoon"],
  ] as const)("offers release category switching on %s", async (
    routeLabel,
    jumpMode,
  ) => {
    const user = userEvent.setup();
    const onReleaseCategoryChange = vi.fn();
    render(
      <CatalogRoute
        catalogMovieJumpRequest={null}
        cardHeight={330}
        cardWidth={220}
        gap={22}
        jumpMode={jumpMode}
        movies={[makeMovie("test", "Movie", 2026)]}
        onExitDetail={vi.fn()}
        onPosterSelect={vi.fn()}
        isAdmin={false}
        view="scroller"
        onAdminSaveEdit={emptyAdminSave}
        onRefreshRequested={emptyRefresh}
        releaseCategory="newReleases"
        onReleaseCategoryChange={onReleaseCategoryChange}
        scrollerSlotMinHeight={420}
      />,
    );

    expect(
      screen.getByRole("group", {
        name: routeLabel + " release category",
      }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back in Theaters" }));
    expect(onReleaseCategoryChange).toHaveBeenCalledWith("reReleases");
  });

  it.each([
    ["Now Playing", "nowPlaying"],
    ["Coming Soon", "comingSoon"],
  ] as const)("hides the Back in Theaters selector on %s when disabled", (
    routeLabel,
    jumpMode,
  ) => {
    render(
      <CatalogRoute
        catalogMovieJumpRequest={null}
        cardHeight={330}
        cardWidth={220}
        gap={22}
        jumpMode={jumpMode}
        movies={[makeMovie("new", "New movie", 2026)]}
        onExitDetail={vi.fn()}
        onPosterSelect={vi.fn()}
        isAdmin={false}
        view="scroller"
        onAdminSaveEdit={emptyAdminSave}
        onRefreshRequested={emptyRefresh}
        releaseCategory="newReleases"
        onReleaseCategoryChange={vi.fn()}
        showReleaseCategorySwitcher={false}
        scrollerSlotMinHeight={420}
      />,
    );

    expect(
      screen.queryByRole("group", {
        name: routeLabel + " release category",
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("New movie")).toBeInTheDocument();
  });

  it("filters All Showtimes rows when changing release category", async () => {
    const user = userEvent.setup();
    const currentYear = new Date().getFullYear();
    const newMovie = makeMovie(
      "new-movie",
      "New release in showtimes",
      currentYear,
    );
    const reRelease = makeMovie(
      "old-movie",
      "Re-release in showtimes",
      currentYear - 3,
    );
    installShowtimesQueryFixtures([newMovie, reRelease]);
    const { queryClient } = renderAllShowtimes();

    expect(
      await screen.findByText("New release in showtimes"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Re-release in showtimes"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back in Theaters" }));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Back in Theaters" }),
      ).toBeInTheDocument();
      expect(screen.getByText("Re-release in showtimes")).toBeInTheDocument();
    });
    expect(
      screen.queryByText("New release in showtimes"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("showtime-day-picker")).toBeInTheDocument();
    queryClient.clear();
  });

  it("keeps public showtimes visible while preferences load and after they fail", async () => {
    const movie = makeMovie(
      "public",
      "Public screening",
      new Date().getFullYear(),
    );
    installShowtimesQueryFixtures([movie]);
    useUserPreferencesStore.setState({ loading: true });
    const { queryClient } = renderAllShowtimes();

    expect(await screen.findByText("Public screening")).toBeVisible();
    expect(
      screen.getByText("Loading your showtime preferences…"),
    ).toBeVisible();

    act(() =>
      useUserPreferencesStore.setState({
        loading: false,
        loadError: true,
        error: "Preferences unavailable",
      }));
    expect(screen.getByText("Public screening")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    queryClient.clear();
  });

  it("updates the city URL and saves the city preference", async () => {
    const user = userEvent.setup();
    const currentRelease = makeMovie(
      "current",
      "Current release",
      new Date().getFullYear(),
    );
    installShowtimesQueryFixtures([currentRelease]);
    renderAllShowtimes();

    await user.click(await screen.findByRole("button", { name: "Jerusalem" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Current route")).toHaveTextContent(
        "/showtimes/tel-aviv",
      ));
    expect(useUserPreferencesStore.getState().preferences.location).toBe(
      "Tel Aviv",
    );
  });

  it("restores the saved city when resetting a city route to defaults", async () => {
    installShowtimesQueryFixtures([
      makeMovie("current", "Current release", new Date().getFullYear()),
    ]);
    const { queryClient } = renderAllShowtimes("/showtimes/tel-aviv");
    await userEvent.click(
      await screen.findByRole("button", { name: "Restore defaults" }),
    );
    expect(screen.getByLabelText("Current route")).toHaveTextContent(
      /^\/showtimes$/,
    );
    expect(
      await screen.findByRole("button", { name: "Jerusalem" }),
    ).toBeInTheDocument();
    expect(useUserPreferencesStore.getState().preferences.location).toBe(
      "Jerusalem",
    );
    queryClient.clear();
  });

  it("hides Back in Theaters from All Showtimes when the user preference is enabled", async () => {
    const currentYear = new Date().getFullYear();
    const newMovie = makeMovie("new-movie", "Visible new movie", currentYear);
    const reRelease = makeMovie(
      "old-movie",
      "Hidden classic movie",
      currentYear - 3,
    );
    installShowtimesQueryFixtures([newMovie, reRelease]);
    useUserPreferencesStore.setState((state) => ({
      preferences: { ...state.preferences, hideReReleases: true },
    }));
    const { queryClient } = renderAllShowtimes();

    expect(await screen.findByText("Visible new movie")).toBeInTheDocument();
    expect(screen.queryByText("Hidden classic movie")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "All Showtimes release category" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "New Releases" }),
    ).toBeInTheDocument();
    queryClient.clear();
  });

  it("shows a category-specific empty state in All Showtimes", async () => {
    const user = userEvent.setup();
    const onlyNewMovie = makeMovie(
      "new-only",
      "Only new release",
      new Date().getFullYear(),
    );
    installShowtimesQueryFixtures([onlyNewMovie]);
    const { queryClient } = renderAllShowtimes();

    expect(await screen.findByText("Only new release")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back in Theaters" }));

    expect(
      await screen.findByText(
        "No movies are currently back in theaters in Jerusalem.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("showtime-day-picker")).not.toBeInTheDocument();
    queryClient.clear();
  });

  it("uses the shared classifier for both catalog lists and their showtime list", () => {
    const currentYear = new Date().getFullYear();
    const newMovie = makeMovie("current", "Current", currentYear);
    const reRelease = makeMovie("old", "Old", currentYear - 3);
    const unknown = makeMovie("unknown", "Unknown", 0);
    const nowPlaying = [newMovie, reRelease, unknown];
    const comingSoon = [reRelease, newMovie];

    expect(filterMoviesByReleaseCategory(nowPlaying, "newReleases")).toEqual([
      newMovie,
      unknown,
    ]);
    expect(filterMoviesByReleaseCategory(comingSoon, "reReleases")).toEqual([
      reRelease,
    ]);
    expect(
      filterMoviesByReleaseCategory(nowPlaying, "reReleases").map(
        (movie) => movie.tmdbId,
      ),
    ).toEqual(["old"]);
  });
});
