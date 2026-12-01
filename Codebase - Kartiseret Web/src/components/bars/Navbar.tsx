import { useEffect, useState, type MouseEventHandler } from "react";
import { Clock8, Film, SlidersHorizontal } from "lucide-react";
import { useLocation } from "react-router";
import "./Navbar.css";
import { MovieSearchMenu, type MovieSearchCollection, type MovieSearchResult } from "../MovieSearchMenu";
import { usePublicRoutePaths } from "../../routing/PublicRoutePathsContext";
import { useUserPreferencesStore } from "../../stores/userPreferencesStore";
import { PublicRouteLink } from "../../routing/PublicRouteLink";
import { TheaterMapDialog } from "../maps/TheaterMapDialog";
import { useLocale } from "../../i18n/locale";
import { UserMenu } from "../UserMenu";

function QuickPreferences() {
  const { language, setLanguage, t, cityName } = useLocale();
  const location = useUserPreferencesStore(
    (state) => state.preferences.location,
  );
  const allLocations = useUserPreferencesStore((state) => state.allLocations);
  const user = useUserPreferencesStore((state) => state.user);
  const syncing = useUserPreferencesStore((state) => state.syncing);
  const saveLocation = useUserPreferencesStore((state) => state.saveLocation);

  return (
    <details className="navbar-quick-preferences">
      <summary
        className="navbar-quick-preferences-trigger"
        aria-label={t("Language and city settings")}
        title={t("Language and city settings")}
      >
        <SlidersHorizontal size={19} aria-hidden="true" />
      </summary>
      <div
        className="navbar-quick-preferences-panel"
        role="group"
        aria-label={t("Set preferred city and language")}
      >
        <label>
          <span>{t("Language")}</span>
          <select
            value={language}
            disabled={syncing}
            onChange={(event) => {
              void setLanguage(
                event.currentTarget.value === "he" ? "he" : "en",
              );
            }}
          >
            <option value="en">{t("English")}</option>
            <option value="he">{t("Hebrew")}</option>
          </select>
        </label>
        <label>
          <span>{t("Preferred city")}</span>
          <select
            value={location}
            disabled={syncing}
            onChange={(event) => void saveLocation(event.currentTarget.value)}
          >
            {allLocations.map((city) => (
              <option key={city} value={city}>
                {cityName(city)}
              </option>
            ))}
          </select>
        </label>
        <p>
          {t(
            user
              ? "Your language preference is saved to your account."
              : "Your preferences are saved on this device.",
          )}
        </p>
      </div>
    </details>
  );
}

const NAVBAR_INTRO_DURATION_MS = 760;
type NavbarActionsProps = {
  catalogReady: boolean;
  searchLoading: boolean;
  cinemathequeUnavailable: boolean;
  searchCollections: readonly MovieSearchCollection[];
  onSearchOpen: () => void;
  onSelectResult: (result: MovieSearchResult) => void;
};

export type NavbarProps = {
  catalogReady: boolean;
  searchLoading?: boolean;
  cinemathequeUnavailable?: boolean;
  searchCollections: readonly MovieSearchCollection[];
  onHomeClick: () => void;
  onMoviesNavClick: MouseEventHandler<HTMLAnchorElement>;
  onSearchOpen: () => void;
  onSelectResult: (result: MovieSearchResult) => void;
  onSoonsNavClick: MouseEventHandler<HTMLAnchorElement>;
};

function NavbarActions({
  catalogReady,
  searchLoading,
  cinemathequeUnavailable,
  searchCollections,
  onSearchOpen,
  onSelectResult,
}: NavbarActionsProps) {
  return (
    <div className="navbar-actions">
      <div>
        <MovieSearchMenu
          collections={searchCollections}
          loading={!catalogReady || searchLoading}
          cinemathequeUnavailable={cinemathequeUnavailable}
          onOpen={onSearchOpen}
          onSelectResult={onSelectResult}
        />
      </div>
      <div>
        <TheaterMapDialog />
      </div>
      <QuickPreferences />
      <div>
        <UserMenu />
      </div>
    </div>
  );
}

export function Navbar({
  catalogReady,
  searchLoading = false,
  cinemathequeUnavailable = false,
  searchCollections,
  onHomeClick,
  onMoviesNavClick,
  onSearchOpen,
  onSelectResult,
  onSoonsNavClick,
}: NavbarProps) {
  const { language, t } = useLocale();
  const { pathname: currentPath } = useLocation();
  const routePaths = usePublicRoutePaths();
  const isCurrentRoute = (path: string) =>
    currentPath === path || currentPath === routePaths[path];
  const isShowtimesRoute =
    isCurrentRoute("/showtimes") ||
    Object.entries(routePaths).some(
      ([path, code]) => path.startsWith("/showtimes/") && code === currentPath,
    );
  const [showNavbarIntro, setShowNavbarIntro] = useState(true);

  useEffect(() => {
    const introTimeout = window.setTimeout(() => {
      setShowNavbarIntro(false);
    }, NAVBAR_INTRO_DURATION_MS);

    return () => {
      window.clearTimeout(introTimeout);
    };
  }, []);

  return (
    <div className="navbar-shell">
      <header className={`navbar${showNavbarIntro ? " is-intro" : ""}`}>
        <div className="navbar-intro-mark" aria-hidden="true">
          {language === "he" ? (
            <span
              className="brand-hebrew-initial brand-hebrew-initial--intro"
              dir="rtl"
            >
              כ
            </span>
          ) : (
            <span className="brand-mark brand-mark--intro" />
          )}
        </div>
        <div className="navbar-content">
          <button
            type="button"
            className="brand brand-button"
            aria-label={t("Go to top of home page")}
            onClick={onHomeClick}
          >
            {language === "he" ? (
              <span
                className="brand-text brand-text--hebrew"
                aria-hidden="true"
                lang="he"
                dir="rtl"
              >
                <span className="brand-hebrew-initial">כ</span>רטיסרט
              </span>
            ) : (
              <>
                <span
                  className="brand-mark brand-mark--lockup"
                  aria-hidden="true"
                />
                <span className="brand-text" aria-hidden="true">
                  ARTISERET
                </span>
              </>
            )}
            <span className="visually-hidden">{t("Kartiseret")}</span>
          </button>
          <nav className="topnav" aria-label={t("Primary")}>
            <PublicRouteLink
              to="/movies"
              className={`topnav-link topnav-button${
                isCurrentRoute("/movies") ? " topnav-link--active" : ""
              }`}
              onClick={onMoviesNavClick}
            >
              <Film className="topnav-icon" aria-hidden="true" />
              <span className="topnav-label">{t("Now Playing")}</span>
            </PublicRouteLink>
            <PublicRouteLink
              to="/soons"
              className={`topnav-link topnav-button${
                isCurrentRoute("/soons") ? " topnav-link--active" : ""
              }`}
              onClick={onSoonsNavClick}
            >
              <span
                className="topnav-icon topnav-icon--soon"
                aria-hidden="true"
              />
              <span className="topnav-label">{t("Coming Soon")}</span>
            </PublicRouteLink>
            <PublicRouteLink
              to="/showtimes"
              className={`topnav-link topnav-button${
                isShowtimesRoute ? " topnav-link--active" : ""
              }`}
            >
              <Clock8 className="topnav-icon" aria-hidden="true" />
              <span className="topnav-label">{t("All Showtimes")}</span>
            </PublicRouteLink>
          </nav>
          <NavbarActions
            catalogReady={catalogReady}
            searchLoading={searchLoading}
            cinemathequeUnavailable={cinemathequeUnavailable}
            searchCollections={searchCollections}
            onSearchOpen={onSearchOpen}
            onSelectResult={onSelectResult}
          />
        </div>
      </header>
    </div>
  );
}
