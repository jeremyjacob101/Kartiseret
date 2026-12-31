import { directMovieForCode, adminMovieEditMutationOptions, loadComingSoonMovies, loadNowPlayingMovies, loadShowtimes, movieCollectionQueryOptions, reloadComingSoonMovies, reloadNowPlayingMovies, showtimeCityQueryOptions, type Movie } from "./data/movieCatalog";
import { loadAllShowtimesPageModule, loadCinemaPageModule, loadCinemathequesPageModule, loadMoviePageModule, loadPosterGridPageModule, loadUserPreferencesPageModule } from "./routing/publicRouteModuleLoaders.js";
import { homepageAdminQueryOptions, homepageHighlightMutationOptions, removeHomepageHighlightMutationOptions, homepageFeaturedQueryOptions, type HomepageMovieHighlight } from "./data/homepageFeatured";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type MouseEventHandler, type ReactNode } from "react";
import { filterMoviesByReleaseCategory, getMovieReleaseCategory, MOVIE_RELEASE_CATEGORY_LABELS, type MovieReleaseCategory } from "./domain/movieRelease";
import { cinemathequeQueryOptions, getCinemathequeDateRange, nationwideCinemathequeQueryOptions } from "./data/cinemathequeCatalog";
import { MovieScroller, type MovieScrollerProps, type MovieScrollerJumpRequest } from "./components/scroller/MovieScroller";
import { getPublicRouteRenderPath, isReservedRouteSegment, publicRouteSchema } from "@kartiseret/contracts/public-routes";
import { INTRO_LEADING_CARD_COUNT, INTRO_TARGET_CARD_COUNT } from "./components/scroller/MovieScrollerBase";
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from "react-router";
import { getShowtimesCityFromPath, getShowtimesCityPath } from "@kartiseret/contracts/showtime-routes";
import type { HomepageFeaturedResponse } from "@kartiseret/contracts/homepage-featured";
import { SecureEmailVerificationPage } from "./components/SecureEmailVerificationPage";
import { useMovieDisplayPreferences } from "./contexts/MovieDisplayPreferencesContext";
import { preloadCityLocationPicker } from "./components/maps/loadCityLocationPicker";
import { usePublicRouteComponents } from "./routing/PublicRouteComponentsContext.js";
import { getCinemaIdentityFromPath } from "@kartiseret/contracts/cinema-identities";
import { PublicRouteLocationProvider } from "./routing/PublicRouteLocationProvider";
import { getCurrentRobotsDirectives, setSeoMetadata } from "./routing/seoMetadata";
import { LetterboxdUnsubscribePage } from "./components/LetterboxdUnsubscribePage";
import { HomepageFeaturedCarousel } from "./components/HomepageFeaturedCarousel";
import { resolveLegacyEmailActionPath } from "./routing/legacyEmailActionRoute";
import { ReleaseCategorySwitcher } from "./components/ReleaseCategorySwitcher";
import type { ApplicationIdentity } from "@kartiseret/contracts/private-data";
import { applyMovieDisplayPreferences } from "./data/movieDisplayPreferences";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { backdropPreloader } from "./components/scroller/backdropPreloader";
import { prefersReducedMotion } from "./prefs/accessibilityPreferences";
import { useUserPreferencesStore } from "./stores/userPreferencesStore";
import { usePublicationRevision } from "./hooks/usePublicationRevision";
import { indexUpcomingCinemathequeCities } from "./data/cinematheques";
import { usePublicRenderInstant } from "./contexts/PublicRenderClock";
import { type MovieSearchResult } from "./components/MovieSearchMenu";
import { BottomBar, CookieNotice } from "./components/bars/BottomBar";
import { MoviePosterArtwork } from "./components/MoviePosterArtwork";
import { siteInformationPages } from "./routing/siteInformation";
import { movieCodeSchema } from "@kartiseret/contracts/runtime";
import { publicCinemaKey } from "./data/publicationRevision";
import { FilmTitleLinks } from "./components/FilmTitleLinks";
import { adminStatusQueryOptions } from "./data/adminStatus";
import { isFreshScheduleRoute } from "./data/publicRoutes";
import { useDeviceStore } from "./device/useDeviceType";
import { localizePathname } from "./i18n/localeRouting";
import { PASSWORD_RESET_PATH } from "./lib/authRoutes";
import { useShallow } from "zustand/react/shallow";
import { getApiResponse } from "./data/apiClient";
import { Navbar } from "./components/bars/Navbar";
import { listingSeo } from "./routing/publicSeo";
import { useLocale } from "./i18n/locale";
import { z } from "zod";
import "./index.css";

const SCROLLER_CARD_WIDTH = 220;
const SCROLLER_CARD_HEIGHT = 330;
const SCROLLER_GAP = 22;
const SCROLLER_MAX_WIDTH = 1100;
const SCROLLER_SLOT_MIN_HEIGHT = 420;
const publicRouteResponseSchema = z.object({
  data: z.object({
    route: publicRouteSchema,
    renderPath: z.string().min(1).max(2048),
  }),
  error: z.null(),
});
const MOBILE_SCROLLER_CARD_WIDTH = 160;
const MOBILE_SCROLLER_CARD_HEIGHT = 240;
const MOBILE_SCROLLER_GAP = 18;
const MOBILE_SCROLLER_SLOT_MIN_HEIGHT = 300;
const FIXED_APP_PATHS = new Set([
  "/giveaway",
  "/",
  "/movies",
  "/showtimes",
  "/cinematheques",
  "/soons",
  "/user",
  ...siteInformationPages.map(({ path }) => path),
  PASSWORD_RESET_PATH,
  "/confirm-account-deletion",
  "/unsubscribe/letterboxd",
]);
const SiteInformation = lazy(
  () => import("./components/legal/SiteInformation"),
);
const PasswordResetPage = lazy(() =>
  import("./components/PasswordResetPage").then(({ PasswordResetPage }) => ({
    default: PasswordResetPage,
  })));
const DeleteAccountConfirmationPage = lazy(() =>
  import("./components/DeleteAccountConfirmationPage").then(({
    DeleteAccountConfirmationPage,
  }) => ({
    default: DeleteAccountConfirmationPage,
  })));

const CinemaPage = lazy(async () => {
  const module = await loadCinemaPageModule();
  return { default: module.CinemaPage };
});

const UserPreferencesPage = lazy(async () => {
  const module = await loadUserPreferencesPageModule();
  return { default: module.UserPreferencesPage };
});

const PosterGridPage = lazy(async () => {
  const module = await loadPosterGridPageModule();
  return { default: module.PosterGridPage };
});

const AllShowtimesPage = lazy(async () => {
  const module = await loadAllShowtimesPageModule();
  return { default: module.AllShowtimesPage };
});

const CinemathequesPage = lazy(async () => {
  const module = await loadCinemathequesPageModule();
  return { default: module.CinemathequesPage };
});

const MoviePage = lazy(async () => {
  const module = await loadMoviePageModule();
  return { default: module.MoviePage };
});

type MovieSearchMode = "nowPlaying" | "comingSoon";
type CatalogPageView = "grid" | "scroller";

type CatalogMovieJumpRequest = MovieScrollerJumpRequest & {
  mode: MovieSearchMode;
};

function subscribeToHydrationState() {
  return () => {};
}

function getClientHydrationState() {
  return true;
}

function getServerHydrationState() {
  return false;
}

function useClientMounted() {
  return useSyncExternalStore(
    subscribeToHydrationState,
    getClientHydrationState,
    getServerHydrationState,
  );
}

function ClientMounted({ children }: { children: ReactNode }) {
  return useClientMounted() ? children : null;
}

function isPotentialStandaloneMoviePath(pathname: string): boolean {
  if (FIXED_APP_PATHS.has(pathname)) {
    return false;
  }

  const segment = pathname.startsWith("/") ? pathname.slice(1) : pathname;

  return (
    !segment.includes("/") &&
    movieCodeSchema.safeParse(segment.slice(0, 3)).success
  );
}

type CatalogRouteProps = {
  catalogMovieJumpRequest: CatalogMovieJumpRequest | null;
  cardHeight: number;
  cardWidth: number;
  gap: number;
  jumpMode: MovieSearchMode;
  movies: readonly Movie[];
  onExitDetail: () => void;
  onPosterSelect: (tmdbId: string) => void;
  isAdmin: boolean;
  view: CatalogPageView;
  onAdminSaveEdit: (payload: {
    mode: MovieSearchMode;
    currentTmdbId: string;
    selectedTmdbId: string;
    selectedTitle?: string | null;
    selectedYear?: number | null;
    selectedPosterUrl?: string | null;
    isManualEntry: boolean;
  }) => Promise<void>;
  onRefreshRequested: (mode: MovieSearchMode) => Promise<void>;
  releaseCategory: MovieReleaseCategory;
  onReleaseCategoryChange: (category: MovieReleaseCategory) => void;
  showReleaseCategorySwitcher?: boolean;
  returningMovies?: readonly Movie[];
  scrollerSlotMinHeight: number;
  homepageHighlights?: readonly HomepageMovieHighlight[];
  onAdminSaveHomepageHighlight?: (
    highlight: HomepageMovieHighlight,
  ) => Promise<void>;
  onAdminRemoveHomepageHighlight?: (tmdbId: string) => Promise<void>;
};

type HomeRouteProps = {
  shelfPosition?: (
    row: "now" | "soon" | "returning",
  ) => MovieScrollerProps["shelfPosition"];
  catalogError: string | null;
  cardHeight: number;
  cardWidth: number;
  comingSoonReady: boolean;
  comingSoonMovies: readonly Movie[];
  gap: number;
  nowPlayingReady: boolean;
  nowPlayingMovies: readonly Movie[];
  nowPlayingReReleaseMovies: readonly Movie[];
  hideReReleases?: boolean;
  scrollerSlotMinHeight: number;
  isAdmin?: boolean;
  userId?: string | null;
  homepageFeaturedConfig?: HomepageFeaturedResponse["data"];
  homepageHighlights?: readonly HomepageMovieHighlight[];
  onAdminSaveHomepageHighlight?: (
    highlight: HomepageMovieHighlight,
  ) => Promise<void>;
  onAdminRemoveHomepageHighlight?: (tmdbId: string) => Promise<void>;
};

function CatalogErrorNote({ message }: { message: string | null }) {
  const { t } = useLocale();
  if (!message) {
    return null;
  }

  return (
    <p className="app-inline-note" role="status">
      {t(message)}
    </p>
  );
}

function NotFoundRoute() {
  const { t } = useLocale();
  useEffect(() => {
    setSeoMetadata({
      title: `${t("Page not found")} | Kartiseret`,
      description: t("This page is not available."),
      canonicalPath: window.location.pathname,
      robots: "noindex, nofollow",
    });
  }, [t]);

  return (
    <section className="page-panel">
      <h1>{t("Page not found")}</h1>
      <p>{t("This page is not available.")}</p>
      <Link to="/">{t("Return to Kartiseret")}</Link>
    </section>
  );
}

export function CatalogRoute({
  catalogMovieJumpRequest,
  cardHeight,
  cardWidth,
  gap,
  jumpMode,
  movies,
  onExitDetail,
  onPosterSelect,
  isAdmin,
  view,
  onAdminSaveEdit,
  onRefreshRequested,
  releaseCategory,
  onReleaseCategoryChange,
  showReleaseCategorySwitcher = true,
  returningMovies,
  scrollerSlotMinHeight,
  homepageHighlights = [],
  onAdminSaveHomepageHighlight = async () => undefined,
  onAdminRemoveHomepageHighlight = async () => undefined,
}: CatalogRouteProps) {
  const { t } = useLocale();
  const routeLabel = t(
    jumpMode === "nowPlaying" ? "Now Playing" : "Coming Soon",
  );
  const pageHeading = t(
    jumpMode === "nowPlaying"
      ? "Now Playing in Israel"
      : "Coming Soon in Israel",
  );
  const releaseLabel = t(MOVIE_RELEASE_CATEGORY_LABELS[releaseCategory]);
  const catalogRef = useRef<HTMLElement>(null);
  const lastPosterId = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (view !== "grid" || !lastPosterId.current) return;

    const movieId = lastPosterId.current;
    const catalog = catalogRef.current;
    const poster = catalog?.querySelector<HTMLElement>(
      `[data-catalog-poster="${movieId}"]`,
    );
    if (document.activeElement === document.body) {
      (poster ?? catalog)?.focus({ preventScroll: true });
    }
    lastPosterId.current = null;
  }, [view]);
  const emptyMessage =
    releaseCategory === "reReleases"
      ? t("No movies are currently back in theaters.")
      : t("No new releases are currently available.");
  const catalogContent =
    movies.length === 0 ? (
      <p className="catalog-empty-state" role="status">
        {emptyMessage}
      </p>
    ) : view === "grid" ? (
      <PosterGridRoute
        title={`${routeLabel} ${releaseLabel}`}
        movies={movies}
        onPosterSelect={(movie) => {
          lastPosterId.current = movie.tmdbId;
          onPosterSelect(movie.tmdbId);
        }}
        isAdmin={isAdmin}
        onAdminSaveEdit={async (payload) => {
          await onAdminSaveEdit({ mode: jumpMode, ...payload });
        }}
        onRefreshRequested={async () => {
          await onRefreshRequested(jumpMode);
        }}
        homepageHighlights={homepageHighlights}
        onAdminSaveHomepageHighlight={onAdminSaveHomepageHighlight}
        onAdminRemoveHomepageHighlight={onAdminRemoveHomepageHighlight}
      />
    ) : (
      <div
        className="scroller-slot"
        style={{ minHeight: scrollerSlotMinHeight }}
      >
        <ClientMounted>
          <MovieScroller
            mode={jumpMode}
            movieItems={movies}
            jumpRequest={
              catalogMovieJumpRequest?.mode === jumpMode
                ? catalogMovieJumpRequest
                : null
            }
            jumpOpenMode="detail"
            onExitDetail={onExitDetail}
            cardWidth={cardWidth}
            cardHeight={cardHeight}
            gap={gap}
            maxWidth={SCROLLER_MAX_WIDTH}
          />
        </ClientMounted>
      </div>
    );

  return (
    <section
      ref={catalogRef}
      tabIndex={-1}
      className="catalog-browser-page"
      aria-label={routeLabel}
    >
      <div className="catalog-page-header">
        <div>
          <h1 className="section-kicker">{pageHeading}</h1>
          <h2 className="section-title">{releaseLabel}</h2>
        </div>
        {showReleaseCategorySwitcher ? (
          <ReleaseCategorySwitcher
            category={releaseCategory}
            onChange={onReleaseCategoryChange}
            routeLabel={routeLabel}
          />
        ) : null}
      </div>
      {catalogContent}
      {showReleaseCategorySwitcher &&
      releaseCategory === "newReleases" &&
      returningMovies ? (
        <FilmTitleLinks
          movies={returningMovies}
          label={t(MOVIE_RELEASE_CATEGORY_LABELS.reReleases)}
        />
      ) : null}
    </section>
  );
}

// WebKit can redownload the same poster if another server-rendered copy
// is lazy. Give every copy of an opening variant the same loading mode.
function openingVariant(movie: Movie, hebrew: boolean) {
  const localized = hebrew && movie.hebrewPosterSrc?.trim();
  return [
    localized || movie.imageSrc?.trim(),
    (localized ? movie.hebrewPosterSrcSet : movie.imageSrcSet)?.trim(),
  ] as const;
}
type OpeningPosters = ReadonlyMap<string, string | undefined>;

function HomePosterRow({
  openingPosters,
  row,
  movies,
  prioritize = false,
}: {
  openingPosters: OpeningPosters;
  row: React.RefObject<HTMLUListElement | null>;
  movies: readonly Movie[];
  prioritize?: boolean;
}) {
  const { language, movieTitle } = useLocale();

  return (
    <ul ref={row} className="home-poster-row">
      {movies.map((movie, index) => {
        const [src, srcSet] = openingVariant(movie, language === "he");
        const opening =
          src && openingPosters.has(src) && openingPosters.get(src) === srcSet;
        const card = (
          <>
            {src ? (
              <MoviePosterArtwork
                title={movie.title}
                imageSrc={movie.imageSrc}
                imageSrcSet={movie.imageSrcSet}
                hebrewPosterSrc={movie.hebrewPosterSrc}
                hebrewPosterSrcSet={movie.hebrewPosterSrcSet}
                imageSizes="(max-width: 699px) 160px, 220px"
                width={220}
                height={330}
                alt=""
                loading={opening ? "eager" : "lazy"}
                fetchPriority={prioritize && index === 0 ? "high" : undefined}
              />
            ) : (
              <span className="home-poster-placeholder" />
            )}
            <span className="home-poster-title">{movieTitle(movie)}</span>
          </>
        );
        return (
          <li key={movie.tmdbId}>
            {movie.movieCode ? (
              <a href={localizePathname(`/${movie.movieCode}`, language)}>
                {card}
              </a>
            ) : (
              card
            )}
          </li>
        );
      })}
    </ul>
  );
}

function HomeScroller({
  openingPosters,
  movieItems,
  prioritize,
  ...props
}: MovieScrollerProps & {
  openingPosters: OpeningPosters;
  movieItems: readonly Movie[];
  prioritize?: boolean;
}) {
  const row = useRef<HTMLUListElement>(null);
  const [ready, setReady] = useState(false);
  const mounted = useClientMounted();
  const [showLinks, setShowLinks] = useState(!mounted);
  const onIntroReady = useCallback(() => setReady(true), []);

  // Preserve the actual server links through decode and hydration. If someone
  // is already using one, let the browser finish the gesture or move focus.
  useLayoutEffect(() => {
    const list = row.current;
    if (!ready || !list) return;
    const handOff = () => {
      if (!list.matches(":focus-within, :active")) setShowLinks(false);
    };
    let frame = 0;
    const afterInput = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(handOff);
    };
    handOff();
    list.addEventListener("focusout", afterInput);
    window.addEventListener("pointerup", afterInput);
    window.addEventListener("pointercancel", afterInput);
    return () => {
      cancelAnimationFrame(frame);
      list.removeEventListener("focusout", afterInput);
      window.removeEventListener("pointerup", afterInput);
      window.removeEventListener("pointercancel", afterInput);
    };
  }, [ready, showLinks]);

  return (
    <>
      {showLinks && (
        <HomePosterRow
          openingPosters={openingPosters}
          row={row}
          movies={movieItems}
          prioritize={prioritize}
        />
      )}
      {mounted && (
        <div className="home-scroller-mount" inert={showLinks}>
          <MovieScroller
            {...props}
            movieItems={movieItems}
            showScrollArrows
            findableTitles
            maxWidth={SCROLLER_MAX_WIDTH}
            onIntroReady={showLinks ? onIntroReady : undefined}
          />
        </div>
      )}
    </>
  );
}

export function HomeRoute({
  shelfPosition,
  catalogError,
  cardHeight,
  cardWidth,
  comingSoonReady,
  comingSoonMovies,
  gap,
  nowPlayingReady,
  nowPlayingMovies,
  nowPlayingReReleaseMovies,
  hideReReleases = false,
  scrollerSlotMinHeight,
  isAdmin = false,
  userId = null,
  homepageFeaturedConfig,
  homepageHighlights = [],
  onAdminSaveHomepageHighlight = async () => undefined,
  onAdminRemoveHomepageHighlight = async () => undefined,
}: HomeRouteProps) {
  const { t, language } = useLocale();
  const openingPosters = useMemo(() => {
    const variants = new Map<string, string | undefined>();
    if (nowPlayingReady) {
      // Include the leading loop card as well as the start of the row.
      const first = nowPlayingMovies.slice(
        0,
        INTRO_TARGET_CARD_COUNT - INTRO_LEADING_CARD_COUNT,
      );
      for (const movie of first.concat(
        nowPlayingMovies.slice(-INTRO_LEADING_CARD_COUNT),
      )) {
        const [src, srcSet] = openingVariant(movie, language === "he");
        if (src) variants.set(src, srcSet);
      }
    }
    return variants;
  }, [language, nowPlayingMovies, nowPlayingReady]);
  const skipLateIntro =
    typeof document !== "undefined" &&
    document.documentElement.dataset.homeIntro === "fallback";
  return (
    <section className="scroller-panel" aria-label={t("Movie releases")}>
      <CatalogErrorNote message={catalogError} />
      <HomepageFeaturedCarousel
        config={homepageFeaturedConfig}
        nowPlayingMovies={nowPlayingMovies}
        comingSoonMovies={comingSoonMovies}
        isAdmin={isAdmin}
        userId={userId}
        homepageHighlights={homepageHighlights}
        onAdminSaveHomepageHighlight={onAdminSaveHomepageHighlight}
        onAdminRemoveHomepageHighlight={onAdminRemoveHomepageHighlight}
      />
      <div className="section-heading">
        <p className="section-kicker">{t("Now Playing")}</p>
        <h1 className="section-title">{t("New Releases")}</h1>
      </div>
      <div
        className="scroller-slot"
        style={{ minHeight: scrollerSlotMinHeight }}
      >
        {nowPlayingReady && nowPlayingMovies.length > 0 ? (
          <HomeScroller
            openingPosters={openingPosters}
            shelfPosition={shelfPosition?.("now")}
            prioritize
            skipIntro={skipLateIntro}
            mode="nowPlaying"
            movieItems={nowPlayingMovies}
            cardWidth={cardWidth}
            cardHeight={cardHeight}
            gap={gap}
          />
        ) : nowPlayingReady ? (
          <p className="app-inline-note" role="status">
            {t("No new releases are currently available.")}
          </p>
        ) : null}
      </div>
      <div className="section-heading">
        <p className="section-kicker">{t("To Be Released")}</p>
        <h2 className="section-title">{t("Coming Soon")}</h2>
      </div>
      <div
        className="scroller-slot"
        style={{ minHeight: scrollerSlotMinHeight }}
      >
        {comingSoonReady && comingSoonMovies.length > 0 ? (
          <HomeScroller
            openingPosters={openingPosters}
            shelfPosition={shelfPosition?.("soon")}
            skipIntro={skipLateIntro}
            mode="comingSoon"
            movieItems={comingSoonMovies}
            cardWidth={cardWidth}
            cardHeight={cardHeight}
            gap={gap}
          />
        ) : comingSoonReady ? (
          <p className="app-inline-note" role="status">
            {t("No new releases are currently available.")}
          </p>
        ) : null}
      </div>
      {hideReReleases ? null : (
        <>
          <div className="section-heading">
            <p className="section-kicker">{t("Now Playing")}</p>
            <h2 className="section-title">
              {t(MOVIE_RELEASE_CATEGORY_LABELS.reReleases)}
            </h2>
          </div>
          <div
            className="scroller-slot"
            style={{ minHeight: scrollerSlotMinHeight }}
          >
            {nowPlayingReady && nowPlayingReReleaseMovies.length > 0 ? (
              <HomeScroller
                openingPosters={openingPosters}
                shelfPosition={shelfPosition?.("returning")}
                skipIntro={skipLateIntro}
                mode="nowPlaying"
                movieItems={nowPlayingReReleaseMovies}
                cardWidth={cardWidth}
                cardHeight={cardHeight}
                gap={gap}
              />
            ) : nowPlayingReady ? (
              <p className="app-inline-note" role="status">
                {t("No movies are currently back in theaters.")}
              </p>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

function PosterGridRoute(props: ComponentProps<typeof PosterGridPage>) {
  const { posterGridPage: StaticGrid } = usePublicRouteComponents();
  if (StaticGrid) return <StaticGrid {...props} />;
  return (
    <Suspense fallback={null}>
      <PosterGridPage {...props} />
    </Suspense>
  );
}

function MovieRoute(props: ComponentProps<typeof MoviePage>) {
  const { moviePage: StaticMoviePage } = usePublicRouteComponents();
  // Keep the initial film inside main so the footer never paints ahead of it.
  if (StaticMoviePage) return <StaticMoviePage {...props} />;
  return (
    <Suspense fallback={null}>
      <MoviePage {...props} />
    </Suspense>
  );
}

function ShowtimesRoute({ catalogError }: { catalogError: string | null }) {
  const routeLocation = useLocation();
  const { allShowtimesPage: StaticAllShowtimesPage } =
    usePublicRouteComponents();
  if (
    routeLocation.pathname.startsWith("/showtimes/") &&
    !getShowtimesCityFromPath(routeLocation.pathname)
  ) {
    return <NotFoundRoute />;
  }

  return (
    <section className="page-panel">
      <CatalogErrorNote message={catalogError} />
      {StaticAllShowtimesPage ? (
        <StaticAllShowtimesPage />
      ) : (
        <Suspense fallback={null}>
          <AllShowtimesPage />
        </Suspense>
      )}
    </section>
  );
}

function UserRoute({
  user,
  loading,
}: {
  user: ApplicationIdentity | null;
  loading: boolean;
}) {
  const { t } = useLocale();
  if (!user && loading)
    return (
      <section className="page-panel">
        <p role="status">{t("Loading your account…")}</p>
      </section>
    );
  if (!user) return <Navigate to="/" replace />;

  return (
    <section className="page-panel">
      <Suspense fallback={null}>
        <UserPreferencesPage />
      </Suspense>
    </section>
  );
}

export function App() {
  const location = useLocation();
  if (
    location.pathname === "/unsubscribe/letterboxd" ||
    location.pathname === "/confirm-account-deletion"
  ) {
    const currentOpaqueActionPath = resolveLegacyEmailActionPath(
      location.pathname,
      location.hash,
    );
    return currentOpaqueActionPath ? (
      <Navigate to={currentOpaqueActionPath} replace />
    ) : (
      <Navigate to="/" replace />
    );
  }
  const unsubscribeMatch = /^\/u([A-Za-z0-9_-]{43})$/.exec(location.pathname);
  if (unsubscribeMatch?.[1]) {
    return <LetterboxdUnsubscribePage token={unsubscribeMatch[1]} />;
  }
  const verificationMatch = /^\/e([A-Za-z0-9._-]{24,4094})$/.exec(
    location.pathname,
  );
  if (verificationMatch?.[1]) {
    return <SecureEmailVerificationPage token={verificationMatch[1]} />;
  }
  const resetMatch = /^\/r([A-Za-z0-9_-]{16,256})$/.exec(location.pathname);
  if (resetMatch?.[1]) {
    return (
      <main className="page-panel">
        <Suspense fallback={null}>
          <PasswordResetPage resetToken={resetMatch[1]} />
        </Suspense>
      </main>
    );
  }
  const deletionMatch = /^\/d([A-Za-z0-9_-]{16,256})$/.exec(location.pathname);
  if (deletionMatch?.[1]) {
    return (
      <main className="page-panel">
        <Suspense fallback={null}>
          <DeleteAccountConfirmationPage confirmationToken={deletionMatch[1]} />
        </Suspense>
      </main>
    );
  }
  return <MainApplication />;
}

function MainApplication() {
  const { language, cityName, t } = useLocale();
  const {
    cinemaPage: StaticCinemaPage,
    cinemathequesPage: StaticCinemathequesPage,
  } = usePublicRouteComponents();
  const publicationRevision = usePublicationRevision();
  const displayPreferences = useMovieDisplayPreferences();
  const routeLocation = useLocation();
  const navigationType = useNavigationType();
  const navigate = useNavigate();
  const isMobile = useDeviceStore((state) => state.isMobile);
  const { user, loading, selectedCity, hideReReleases } =
    useUserPreferencesStore(
      useShallow((state) => ({
        user: state.user,
        loading: state.loading,
        selectedCity: state.preferences.location,
        hideReReleases: state.preferences.hideReReleases,
      })),
    );
  // Restore only this history entry, and never carry a private selection
  // across an account change. Keep a bounded set of IDs in memory only.
  const [shelfHistory] = useState(() => new Map<string, string>());
  useLayoutEffect(() => {
    shelfHistory.clear();
  }, [shelfHistory, user?.id]);
  const shelfPosition = (row: string) => {
    const key = [user?.id, routeLocation.key, row].join(":");
    return {
      read: () => shelfHistory.get(key),
      save: (id: string) => {
        shelfHistory.set(key, id);
        if (shelfHistory.size > 24)
          shelfHistory.delete(shelfHistory.keys().next().value!);
      },
    };
  };
  const routeCodeMatch = /^\/([a-z0-9]{8})$/.exec(routeLocation.pathname);
  const candidateCode = routeCodeMatch?.[1];
  const routeCode =
    candidateCode && !isReservedRouteSegment(candidateCode)
      ? candidateCode
      : null;
  const mounted = useClientMounted();
  const routeQuery = useQuery({
    queryKey: ["public-route", routeCode],
    queryFn: async () => {
      if (!routeCode) throw new Error("The page code is missing.");
      const response = await getApiResponse(
        `/api/v1/public-routes/${routeCode}`,
        publicRouteResponseSchema,
      );
      const renderPath = getPublicRouteRenderPath(response.data.route);
      if (!renderPath)
        throw new Error("The page code has an invalid destination.");
      return { route: response.data.route, renderPath };
    },
    enabled: Boolean(routeCode),
    // Only reuse a fresh SSR mapping during hydration. Later visits revalidate normally.
    refetchOnMount: ({ state }) =>
      mounted ||
      state.isInvalidated ||
      !isFreshScheduleRoute(state.data?.route, state.dataUpdatedAt),
  });
  const effectiveRoute = routeQuery.data?.renderPath;
  const effectivePathname =
    effectiveRoute?.split("?", 1)[0] ?? routeLocation.pathname;
  const pathname = effectivePathname;

  useLayoutEffect(() => {
    if (routeLocation.state?.focusMainContent) {
      document.getElementById("main-content")?.focus();
    }
  }, [routeLocation.key, routeLocation.state]);
  const informationPage = siteInformationPages.find(
    ({ path }) => path === pathname,
  );
  const generalShowtimesRobots = useRef(
    pathname === "/showtimes" && typeof document !== "undefined"
      ? getCurrentRobotsDirectives()
      : "index, follow",
  );
  const routeShowtimesCity = getShowtimesCityFromPath(pathname);
  const isShowtimesPage =
    pathname === "/showtimes" || routeShowtimesCity !== null;
  const showtimesDataCity = routeShowtimesCity ?? selectedCity;
  const [cinemathequeSearchEnabled, setCinemathequeSearchEnabled] =
    useState(false);
  const { data: isAdmin = false } = useQuery({
    ...adminStatusQueryOptions(user?.id ?? null),
    enabled: Boolean(user),
  });
  const { data: homepageFeaturedResponse } = useQuery({
    ...homepageFeaturedQueryOptions(),
    enabled: pathname === "/",
  });
  const queryClient = useQueryClient();
  const adminHomepageQuery = useQuery({
    ...homepageAdminQueryOptions(isAdmin ? (user?.id ?? null) : null),
    enabled: isAdmin && ["/", "/movies", "/soons"].includes(pathname),
  });
  const saveHomepageHighlight = useMutation(
    homepageHighlightMutationOptions(user?.id ?? "", queryClient),
  );
  const removeHomepageHighlight = useMutation(
    removeHomepageHighlightMutationOptions(user?.id ?? "", queryClient),
  );
  const homepageHighlights = adminHomepageQuery.data?.data.highlights ?? [];
  const saveHomepageHighlightFromUi = useCallback(
    async (highlight: HomepageMovieHighlight) => {
      await saveHomepageHighlight.mutateAsync(highlight);
    },
    [saveHomepageHighlight],
  );
  const removeHomepageHighlightFromUi = useCallback(
    async (tmdbId: string) => {
      await removeHomepageHighlight.mutateAsync(tmdbId);
    },
    [removeHomepageHighlight],
  );
  const directMovie = isPotentialStandaloneMoviePath(pathname)
    ? directMovieForCode(pathname.slice(1, 4), queryClient)
    : null;
  const directMovieReady = directMovie !== null;
  // Only a validated v2 document supplies a venue-local order, including [].
  // Never seed a partial film list under a global collection key.
  const venue = getCinemaIdentityFromPath(pathname);
  const compactCinemaReady =
    !!venue &&
    queryClient.getQueryData<{ catalogOrder?: readonly Movie[] }>(
      publicCinemaKey(venue.id, publicationRevision),
    )?.catalogOrder !== undefined;
  const showtimeCityQuery = useQuery({
    ...showtimeCityQueryOptions(
      showtimesDataCity,
      publicationRevision,
      pathname === "/showtimes",
    ),
    enabled: isShowtimesPage,
  });
  // On the national page the city query obtains Now Playing when switching
  // to an unseeded location. Coming Soon is only needed for search.
  const compactCityReady =
    pathname === "/showtimes" ||
    (!!routeShowtimesCity && !!showtimeCityQuery.data?.cityProjection);
  // The page owns the fetch. Observe its result to fall back to the
  // existing collections if a previous deployment serves the city API.
  const onProgram = pathname === "/cinematheques";
  const program = useQuery({
    ...cinemathequeQueryOptions(selectedCity, publicationRevision),
    enabled: false,
    subscribed: onProgram,
  });
  const compactProgramReady =
    onProgram && (!program.data || program.data.compactProgram);
  const deferCatalog =
    directMovieReady ||
    compactCinemaReady ||
    compactCityReady ||
    !!compactProgramReady;
  const shouldLoadCatalog =
    pathname !== "/user" &&
    !informationPage &&
    pathname !== PASSWORD_RESET_PATH &&
    (!deferCatalog || cinemathequeSearchEnabled);
  const nowPlayingQuery = useQuery({
    ...movieCollectionQueryOptions("nowPlaying", pathname === "/"),
    enabled:
      shouldLoadCatalog && (pathname !== "/soons" || cinemathequeSearchEnabled),
  });
  const comingSoonQuery = useQuery({
    ...movieCollectionQueryOptions("comingSoon", pathname === "/"),
    enabled:
      shouldLoadCatalog &&
      (pathname !== "/movies" || cinemathequeSearchEnabled),
  });
  const cinemathequeSearchQuery = useQuery({
    ...nationwideCinemathequeQueryOptions(
      getCinemathequeDateRange().endDate,
      publicationRevision,
    ),
    enabled: cinemathequeSearchEnabled,
  });
  const { mutateAsync: saveAdminMovieEdit } = useMutation(
    adminMovieEditMutationOptions(),
  );
  const nowPlayingMovies = useMemo(
    () =>
      applyMovieDisplayPreferences(
        nowPlayingQuery.data?.movies ?? [],
        displayPreferences.preferencesById,
      ),
    [displayPreferences.preferencesById, nowPlayingQuery.data?.movies],
  );
  const comingSoonMovies = useMemo(
    () =>
      applyMovieDisplayPreferences(
        comingSoonQuery.data?.movies ?? [],
        displayPreferences.preferencesById,
      ),
    [comingSoonQuery.data?.movies, displayPreferences.preferencesById],
  );
  const nowPlayingNewReleaseMovies = useMemo(
    () => filterMoviesByReleaseCategory(nowPlayingMovies, "newReleases"),
    [nowPlayingMovies],
  );
  const nowPlayingReReleaseMovies = useMemo(
    () => filterMoviesByReleaseCategory(nowPlayingMovies, "reReleases"),
    [nowPlayingMovies],
  );
  const comingSoonNewReleaseMovies = useMemo(
    () => filterMoviesByReleaseCategory(comingSoonMovies, "newReleases"),
    [comingSoonMovies],
  );
  const comingSoonReReleaseMovies = useMemo(
    () => filterMoviesByReleaseCategory(comingSoonMovies, "reReleases"),
    [comingSoonMovies],
  );
  const nowPlayingReady = nowPlayingQuery.data !== undefined;
  const comingSoonReady = comingSoonQuery.data !== undefined;
  const catalogReady = nowPlayingReady && comingSoonReady;
  const movieCodesReady =
    catalogReady &&
    nowPlayingQuery.data?.movieCodesStatus === "ready" &&
    comingSoonQuery.data?.movieCodesStatus === "ready";
  const showtimesReady = showtimeCityQuery.data?.broadReady ?? false;
  const catalogQueryError =
    (nowPlayingQuery.data === undefined ? nowPlayingQuery.error : null) ??
    (comingSoonQuery.data === undefined ? comingSoonQuery.error : null) ??
    (isShowtimesPage && showtimeCityQuery.data === undefined
      ? showtimeCityQuery.error
      : null);
  const catalogError = catalogQueryError
    ? catalogQueryError instanceof Error
      ? catalogQueryError.message
      : "Failed to load movie data."
    : null;
  const [catalogMovieJumpRequest, setCatalogMovieJumpRequest] =
    useState<CatalogMovieJumpRequest | null>(null);
  const [moviesPageView, setMoviesPageView] = useState<CatalogPageView>("grid");
  const [soonsPageView, setSoonsPageView] = useState<CatalogPageView>("grid");
  const [moviesReleaseCategory, setMoviesReleaseCategory] =
    useState<MovieReleaseCategory>("newReleases");
  const [soonsReleaseCategory, setSoonsReleaseCategory] =
    useState<MovieReleaseCategory>("newReleases");
  const moviesDisplayReleaseCategory = hideReReleases
    ? "newReleases"
    : moviesReleaseCategory;
  const soonsDisplayReleaseCategory = hideReReleases
    ? "newReleases"
    : soonsReleaseCategory;
  const moviesPageMovies =
    moviesDisplayReleaseCategory === "reReleases"
      ? nowPlayingReReleaseMovies
      : nowPlayingNewReleaseMovies;
  const soonsPageMovies =
    soonsDisplayReleaseCategory === "reReleases"
      ? comingSoonReReleaseMovies
      : comingSoonNewReleaseMovies;
  const nonCriticalPreloadStartedRef = useRef(false);
  const scrollerCardWidth = isMobile
    ? MOBILE_SCROLLER_CARD_WIDTH
    : SCROLLER_CARD_WIDTH;
  const scrollerCardHeight = isMobile
    ? MOBILE_SCROLLER_CARD_HEIGHT
    : SCROLLER_CARD_HEIGHT;
  const scrollerGap = isMobile ? MOBILE_SCROLLER_GAP : SCROLLER_GAP;
  const scrollerSlotMinHeight = isMobile
    ? MOBILE_SCROLLER_SLOT_MIN_HEIGHT
    : SCROLLER_SLOT_MIN_HEIGHT;

  useLayoutEffect(() => {
    if (pathname === "/") {
      setSeoMetadata(listingSeo("/", language));
      return;
    }
    if (pathname === "/movies" || pathname === "/soons") {
      const isSoon = pathname === "/soons";
      const listingCodeStatus = isSoon
        ? comingSoonQuery.data?.movieCodesStatus
        : nowPlayingQuery.data?.movieCodesStatus;
      const catalogMovies = isSoon
        ? (comingSoonQuery.data?.movies ?? [])
        : (nowPlayingQuery.data?.movies ?? []);
      const hasPublicMovies = catalogMovies.some((movie) => movie.movieCode);
      setSeoMetadata({
        ...listingSeo(pathname, language, catalogMovies),
        robots:
          listingCodeStatus === "ready"
            ? hasPublicMovies
              ? "index, follow"
              : "noindex, nofollow"
            : getCurrentRobotsDirectives(),
      });
      return;
    }
    if (isShowtimesPage) {
      const hasPublicShowtimes = Object.entries(
        showtimeCityQuery.data?.movieShowtimesByTmdbId ?? {},
      ).some(
        ([tmdbId, days]) =>
          (
            nowPlayingQuery.data?.movies ??
            showtimeCityQuery.data?.cityProjection?.movies ??
            []
          ).some((movie) => movie.tmdbId === tmdbId && movie.movieCode) &&
          days.some((day) => day.theaters.length > 0),
      );
      setSeoMetadata({
        ...listingSeo(
          routeShowtimesCity
            ? getShowtimesCityPath(routeShowtimesCity)
            : "/showtimes",
          language,
        ),
        robots: routeShowtimesCity
          ? showtimesReady
            ? hasPublicShowtimes
              ? "index, follow"
              : "noindex, nofollow"
            : getCurrentRobotsDirectives()
          : generalShowtimesRobots.current,
      });
      return;
    }
    if (informationPage) {
      setSeoMetadata({
        title: `${t("title" in informationPage ? informationPage.title : informationPage.label)} | Kartiseret`,
        description:
          language === "he"
            ? "מידע על כרטיסרט, תמיכה ופרטי האתר."
            : "Kartiseret support and site information.",
        canonicalPath: pathname,
        robots: "noindex, nofollow",
      });
      return;
    }
    if (pathname === "/user" || pathname === PASSWORD_RESET_PATH) {
      setSeoMetadata({
        title:
          pathname === "/user"
            ? "Account | Kartiseret"
            : "Reset password | Kartiseret",
        description: "Kartiseret account information.",
        canonicalPath: pathname,
        robots: "noindex, nofollow",
      });
    }
  }, [
    comingSoonQuery.data?.movies,
    comingSoonQuery.data?.movieCodesStatus,
    informationPage,
    language,
    cityName,
    nowPlayingQuery.data?.movies,
    nowPlayingQuery.data?.movieCodesStatus,
    pathname,
    selectedCity,
    isShowtimesPage,
    routeLocation.pathname,
    routeShowtimesCity,
    showtimeCityQuery.data,
    showtimesReady,
    t,
  ]);

  useEffect(() => {
    if (
      pathname !== "/" ||
      !nowPlayingReady ||
      !comingSoonReady ||
      nonCriticalPreloadStartedRef.current
    ) {
      return;
    }

    let cancelPosterWait: (() => void) | undefined;
    let timeoutId: number | null = null;
    let idleId: number | null = null;
    const windowWithIdleCallbacks = window as Window & {
      cancelIdleCallback?: (handle: number) => void;
      requestIdleCallback?: (
        callback: IdleRequestCallback,
        options?: IdleRequestOptions,
      ) => number;
    };
    const preloadNonCriticalExperience = () => {
      cancelPosterWait = backdropPreloader.afterCriticalPosters(() => {
        nonCriticalPreloadStartedRef.current = true;
        preloadCityLocationPicker();
        void Promise.allSettled([
          loadUserPreferencesPageModule(),
          loadPosterGridPageModule(),
        ]);
      });
    };

    if (typeof windowWithIdleCallbacks.requestIdleCallback === "function") {
      idleId = windowWithIdleCallbacks.requestIdleCallback(
        () => {
          preloadNonCriticalExperience();
        },
        { timeout: 900 },
      );
    } else {
      timeoutId = window.setTimeout(() => {
        preloadNonCriticalExperience();
      }, 180);
    }

    return () => {
      cancelPosterWait?.();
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
  }, [comingSoonReady, nowPlayingReady, pathname]);

  useEffect(() => {
    if (
      // Only these surfaces expose a poster that opens inline showtimes.
      !["/", "/movies", "/soons"].includes(pathname) ||
      !nowPlayingReady ||
      !comingSoonReady ||
      showtimesReady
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
    const requestShowtimes = () => {
      void loadShowtimes(showtimesDataCity).catch(() => {});
    };

    if (typeof windowWithIdleCallbacks.requestIdleCallback === "function") {
      idleId = windowWithIdleCallbacks.requestIdleCallback(
        () => {
          requestShowtimes();
        },
        { timeout: 1500 },
      );
    } else {
      timeoutId = window.setTimeout(() => {
        requestShowtimes();
      }, 500);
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
    comingSoonReady,
    nowPlayingReady,
    pathname,
    showtimesDataCity,
    showtimesReady,
  ]);

  useEffect(() => {
    if (!showtimesReady || pathname !== "/") {
      return;
    }

    let cancelPosterWait: (() => void) | undefined;
    let timeoutId: number | null = null;
    let idleId: number | null = null;
    const windowWithIdleCallbacks = window as Window & {
      cancelIdleCallback?: (handle: number) => void;
      requestIdleCallback?: (
        callback: IdleRequestCallback,
        options?: IdleRequestOptions,
      ) => number;
    };
    const runPreload = () => {
      cancelPosterWait = backdropPreloader.afterCriticalPosters(() => {
        void loadAllShowtimesPageModule();
      });
    };

    if (typeof windowWithIdleCallbacks.requestIdleCallback === "function") {
      idleId = windowWithIdleCallbacks.requestIdleCallback(
        () => {
          runPreload();
        },
        { timeout: 1200 },
      );
    } else {
      timeoutId = window.setTimeout(() => {
        runPreload();
      }, 300);
    }

    return () => {
      cancelPosterWait?.();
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
  }, [pathname, showtimesReady]);

  const handleCatalogLoadRequest = useCallback(() => {
    void Promise.all([loadNowPlayingMovies(), loadComingSoonMovies()]).catch((
      error: unknown,
    ) => {
      console.error("Failed to load movie catalog.", error);
    });
  }, []);

  const handleSearchOpen = useCallback(() => {
    handleCatalogLoadRequest();
    setCinemathequeSearchEnabled(true);
  }, [handleCatalogLoadRequest]);

  const handleAdminSaveEdit = useCallback(
    async (payload: {
      mode: MovieSearchMode;
      currentTmdbId: string;
      selectedTmdbId: string;
      selectedTitle?: string | null;
      selectedYear?: number | null;
      selectedPosterUrl?: string | null;
      isManualEntry: boolean;
    }) => {
      await saveAdminMovieEdit(payload);
    },
    [saveAdminMovieEdit],
  );

  const handleAdminRefreshRequested = useCallback(async (
    mode: MovieSearchMode,
  ) => {
    if (mode === "nowPlaying") {
      await reloadNowPlayingMovies();
      return;
    }

    await reloadComingSoonMovies();
  }, []);

  const handleReleaseCategoryChange = useCallback((
    mode: MovieSearchMode,
    category: MovieReleaseCategory,
  ) => {
    setCatalogMovieJumpRequest(null);

    if (mode === "nowPlaying") {
      setMoviesReleaseCategory(category);
      setMoviesPageView("grid");
      return;
    }

    setSoonsReleaseCategory(category);
    setSoonsPageView("grid");
  }, []);

  const resetCatalogPage = useCallback((mode: MovieSearchMode) => {
    if (mode === "nowPlaying") {
      setMoviesPageView("grid");
      setMoviesReleaseCategory("newReleases");
    } else {
      setSoonsPageView("grid");
      setSoonsReleaseCategory("newReleases");
    }

    setCatalogMovieJumpRequest(null);
  }, []);

  const openCatalogMovie = useCallback(
    (mode: MovieSearchMode, tmdbId: string) => {
      handleCatalogLoadRequest();

      setCatalogMovieJumpRequest({
        tmdbId,
        mode,
        nonce: Date.now(),
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });

      if (mode === "nowPlaying") {
        setMoviesPageView("scroller");
      } else {
        setSoonsPageView("scroller");
      }
    },
    [handleCatalogLoadRequest],
  );

  const searchInstant = usePublicRenderInstant();
  const cinemathequeSearchCities = useMemo(
    () =>
      indexUpcomingCinemathequeCities(
        cinemathequeSearchQuery.data?.showtimes ?? [],
        searchInstant,
      ),
    [cinemathequeSearchQuery.data?.showtimes, searchInstant],
  );

  const handleMovieSearchSelect = useCallback(
    (result: MovieSearchResult) => {
      if (result.mode === "cinematheque") {
        const cities = cinemathequeSearchCities.get(result.tmdbId);
        if (cities?.length) {
          navigate("/cinematheques", {
            state: { cinemathequeJump: { tmdbId: result.tmdbId, cities } },
          });
        }
        return;
      }
      if (result.movieCode) {
        navigate(`/${result.movieCode}`);
        return;
      }

      handleReleaseCategoryChange(
        result.mode,
        getMovieReleaseCategory({ year: result.year }),
      );
      openCatalogMovie(result.mode, result.tmdbId);

      const targetPath = result.mode === "nowPlaying" ? "/movies" : "/soons";

      if (pathname !== targetPath) {
        navigate(targetPath);
      }
    },
    [
      cinemathequeSearchCities,
      handleReleaseCategoryChange,
      navigate,
      openCatalogMovie,
      pathname,
    ],
  );

  const handleMoviesNavClick = useCallback<
    MouseEventHandler<HTMLAnchorElement>
  >(
    (event) => {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        event.button !== 0
      ) {
        return;
      }
      resetCatalogPage("nowPlaying");
    },
    [resetCatalogPage],
  );

  const handleSoonsNavClick = useCallback<MouseEventHandler<HTMLAnchorElement>>(
    (event) => {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        event.button !== 0
      ) {
        return;
      }
      resetCatalogPage("comingSoon");
    },
    [resetCatalogPage],
  );

  const handleHomeClick = useCallback(() => {
    if (pathname !== "/") {
      navigate("/");
    }

    window.requestAnimationFrame(() => {
      const behavior = prefersReducedMotion() ? "auto" : "smooth";

      window.scrollTo({ top: 0, behavior });
    });
  }, [navigate, pathname]);

  // A known title can be selected while the full search library is loading.
  // Never write the partial result into a collection or bypass display rules.
  const directSearchMovies =
    !catalogReady && directMovie && !directMovie.movie.noCurrentShowtimes
      ? applyMovieDisplayPreferences(
          [directMovie.movie],
          displayPreferences.preferencesById,
        )
      : [];
  const searchCollections = [
    {
      mode: "nowPlaying" as const,
      label: "Now Playing",
      movies: nowPlayingReady
        ? nowPlayingMovies
        : directMovie?.mode === "nowPlaying"
          ? directSearchMovies
          : [],
    },
    {
      mode: "comingSoon" as const,
      label: "Coming Soon",
      movies: comingSoonReady
        ? comingSoonMovies
        : directMovie?.mode === "comingSoon"
          ? directSearchMovies
          : [],
    },
    {
      mode: "cinematheque" as const,
      label: "Cinematheque",
      movies:
        cinemathequeSearchQuery.data?.movies.filter((movie) =>
          cinemathequeSearchCities.has(movie.tmdbId)) ?? [],
    },
  ];

  return (
    <PublicRouteLocationProvider
      renderPath={routeQuery.data?.renderPath ?? null}
    >
      <div className="app-shell">
        <a
          className="skip-to-content"
          href="#main-content"
          onClick={(event) => {
            const main = document.getElementById("main-content");
            if (!main) return;

            event.preventDefault();
            main.focus();
            main.scrollIntoView({ block: "start" });
          }}
        >
          {t("Skip to main content")}
        </a>
        <Navbar
          catalogReady={catalogReady}
          searchLoading={
            cinemathequeSearchEnabled && cinemathequeSearchQuery.isFetching
          }
          cinemathequeUnavailable={
            cinemathequeSearchEnabled && cinemathequeSearchQuery.isError
          }
          searchCollections={searchCollections}
          onHomeClick={handleHomeClick}
          onMoviesNavClick={handleMoviesNavClick}
          onSearchIntent={
            deferCatalog && !catalogReady ? handleCatalogLoadRequest : undefined
          }
          onSearchOpen={handleSearchOpen}
          onSelectResult={handleMovieSearchSelect}
          onSoonsNavClick={handleSoonsNavClick}
        />

        <main id="main-content" tabIndex={-1} className="app-main">
          <Routes
            location={
              routeCode
                ? (routeQuery.data?.renderPath ??
                  (routeQuery.isError
                    ? "/__route-not-found"
                    : "/__route-loading"))
                : routeLocation
            }
          >
            <Route
              path="/__route-loading"
              element={
                <p className="app-inline-note" role="status">
                  {t("Loading page…")}
                </p>
              }
            />
            <Route path="/giveaway" element={<Navigate to="/" replace />} />
            <Route path="/__route-not-found" element={<NotFoundRoute />} />
            <Route
              path="/"
              element={
                <HomeRoute
                  shelfPosition={shelfPosition}
                  catalogError={catalogError}
                  cardHeight={scrollerCardHeight}
                  cardWidth={scrollerCardWidth}
                  comingSoonReady={comingSoonReady}
                  comingSoonMovies={comingSoonNewReleaseMovies}
                  gap={scrollerGap}
                  nowPlayingReady={nowPlayingReady}
                  nowPlayingMovies={nowPlayingNewReleaseMovies}
                  nowPlayingReReleaseMovies={nowPlayingReReleaseMovies}
                  hideReReleases={hideReReleases}
                  scrollerSlotMinHeight={scrollerSlotMinHeight}
                  isAdmin={isAdmin}
                  userId={user?.id ?? null}
                  homepageFeaturedConfig={homepageFeaturedResponse?.data}
                  homepageHighlights={homepageHighlights}
                  onAdminSaveHomepageHighlight={saveHomepageHighlightFromUi}
                  onAdminRemoveHomepageHighlight={removeHomepageHighlightFromUi}
                />
              }
            />
            <Route
              path="/movies"
              element={
                <section className="page-panel">
                  <CatalogErrorNote message={catalogError} />
                  {nowPlayingReady &&
                  nowPlayingQuery.data?.movieCodesStatus === "ready" ? (
                    <CatalogRoute
                      catalogMovieJumpRequest={catalogMovieJumpRequest}
                      cardHeight={scrollerCardHeight}
                      cardWidth={scrollerCardWidth}
                      gap={scrollerGap}
                      jumpMode="nowPlaying"
                      movies={moviesPageMovies}
                      returningMovies={nowPlayingReReleaseMovies}
                      onExitDetail={() => {
                        resetCatalogPage("nowPlaying");
                      }}
                      onPosterSelect={(tmdbId) => {
                        openCatalogMovie("nowPlaying", tmdbId);
                      }}
                      isAdmin={isAdmin}
                      view={moviesPageView}
                      onAdminSaveEdit={handleAdminSaveEdit}
                      onRefreshRequested={handleAdminRefreshRequested}
                      releaseCategory={moviesDisplayReleaseCategory}
                      onReleaseCategoryChange={(category) => {
                        handleReleaseCategoryChange("nowPlaying", category);
                      }}
                      showReleaseCategorySwitcher={!hideReReleases}
                      scrollerSlotMinHeight={scrollerSlotMinHeight}
                      homepageHighlights={homepageHighlights}
                      onAdminSaveHomepageHighlight={saveHomepageHighlightFromUi}
                      onAdminRemoveHomepageHighlight={
                        removeHomepageHighlightFromUi
                      }
                    />
                  ) : nowPlayingReady ? (
                    <p className="app-inline-note" role="status">
                      Movie links are temporarily unavailable.
                    </p>
                  ) : null}
                </section>
              }
            />
            <Route
              path="/showtimes"
              element={<ShowtimesRoute catalogError={catalogError} />}
            />
            <Route
              path="/showtimes/:citySlug"
              element={<ShowtimesRoute catalogError={catalogError} />}
            />
            <Route
              path="/cinematheques"
              element={
                <section className="page-panel">
                  <CatalogErrorNote message={catalogError} />
                  {StaticCinemathequesPage ? (
                    <StaticCinemathequesPage />
                  ) : (
                    <Suspense fallback={null}>
                      <CinemathequesPage />
                    </Suspense>
                  )}
                </section>
              }
            />
            <Route
              path="/soons"
              element={
                <section className="page-panel">
                  <CatalogErrorNote message={catalogError} />
                  {comingSoonReady &&
                  comingSoonQuery.data?.movieCodesStatus === "ready" ? (
                    <CatalogRoute
                      catalogMovieJumpRequest={catalogMovieJumpRequest}
                      cardHeight={scrollerCardHeight}
                      cardWidth={scrollerCardWidth}
                      gap={scrollerGap}
                      jumpMode="comingSoon"
                      movies={soonsPageMovies}
                      returningMovies={comingSoonReReleaseMovies}
                      onExitDetail={() => {
                        resetCatalogPage("comingSoon");
                      }}
                      onPosterSelect={(tmdbId) => {
                        openCatalogMovie("comingSoon", tmdbId);
                      }}
                      isAdmin={isAdmin}
                      view={soonsPageView}
                      onAdminSaveEdit={handleAdminSaveEdit}
                      onRefreshRequested={handleAdminRefreshRequested}
                      releaseCategory={soonsDisplayReleaseCategory}
                      onReleaseCategoryChange={(category) => {
                        handleReleaseCategoryChange("comingSoon", category);
                      }}
                      showReleaseCategorySwitcher={!hideReReleases}
                      scrollerSlotMinHeight={scrollerSlotMinHeight}
                      homepageHighlights={homepageHighlights}
                      onAdminSaveHomepageHighlight={saveHomepageHighlightFromUi}
                      onAdminRemoveHomepageHighlight={
                        removeHomepageHighlightFromUi
                      }
                    />
                  ) : comingSoonReady ? (
                    <p className="app-inline-note" role="status">
                      Movie links are temporarily unavailable.
                    </p>
                  ) : null}
                </section>
              }
            />
            <Route
              path="/user"
              element={<UserRoute user={user} loading={loading} />}
            />
            <Route
              path={PASSWORD_RESET_PATH}
              element={
                <section className="page-panel">
                  <Suspense fallback={null}>
                    <PasswordResetPage />
                  </Suspense>
                </section>
              }
            />
            <Route
              path="/confirm-account-deletion"
              element={
                <section className="page-panel">
                  <Suspense fallback={null}>
                    <DeleteAccountConfirmationPage />
                  </Suspense>
                </section>
              }
            />
            {siteInformationPages.map((page) => (
              <Route
                key={page.path}
                path={page.path}
                element={
                  <Suspense fallback={null}>
                    <SiteInformation page={page} />
                  </Suspense>
                }
              />
            ))}
            <Route
              path="/cinemas/:cinemaSlug"
              element={
                StaticCinemaPage ? (
                  <StaticCinemaPage />
                ) : (
                  <Suspense
                    fallback={
                      <section className="page-panel" aria-busy="true" />
                    }
                  >
                    <CinemaPage />
                  </Suspense>
                )
              }
            />
            <Route
              path="/__cinema/:cinemaId"
              element={
                StaticCinemaPage ? (
                  <StaticCinemaPage />
                ) : (
                  <Suspense
                    fallback={
                      <section className="page-panel" aria-busy="true" />
                    }
                  >
                    <CinemaPage />
                  </Suspense>
                )
              }
            />
            <Route
              path="/:movieCode"
              element={
                <MovieRoute
                  catalogError={catalogError}
                  catalogReady={directMovieReady || catalogReady}
                  movieCodesReady={directMovieReady || movieCodesReady}
                  focusOnNavigation={navigationType === "PUSH"}
                  publicRoute={routeQuery.data?.route}
                />
              }
            />
            <Route path="*" element={<NotFoundRoute />} />
          </Routes>
        </main>

        <BottomBar />
        <CookieNotice />
      </div>
    </PublicRouteLocationProvider>
  );
}
