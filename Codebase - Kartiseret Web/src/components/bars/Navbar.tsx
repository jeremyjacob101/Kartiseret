import { useEffect, useRef, useState, type MouseEventHandler } from "react";
import { Clock8, Film, Settings } from "lucide-react";
import { Link } from "react-router";
import "./Navbar.css";
import { MovieSearchMenu, type MovieSearchCollection, type MovieSearchResult } from "../MovieSearchMenu";
import { useUserPreferencesStore } from "../../stores/userPreferencesStore";
import { usePublicRouteLocation } from "../../routing/PublicRouteLocation";
import { TheaterMapDialog } from "../maps/TheaterMapDialog";
import { requestAuthMenuOpen } from "../../lib/authMenu";
import { useLocale } from "../../i18n/locale";
import { UserMenu } from "../UserMenu";

function QuickPreferences() {
  const { language, setLanguage, t, cityName } = useLocale();
  const location = useUserPreferencesStore(
    (state) => state.preferences.location,
  );
  const allLocations = useUserPreferencesStore((state) => state.allLocations);
  const syncing = useUserPreferencesStore((state) => state.syncing);
  const saveLocation = useUserPreferencesStore((state) => state.saveLocation);

  const detailsRef = useRef<HTMLDetailsElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      const details = detailsRef.current;
      if (
        details?.open &&
        event.target instanceof Node &&
        !details.contains(event.target)
      )
        details.open = false;
    }

    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  return (
    <details
      className="navbar-quick-preferences"
      ref={detailsRef}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        event.currentTarget.open = false;
        summaryRef.current?.focus();
      }}
    >
      <summary
        ref={summaryRef}
        className="navbar-quick-preferences-trigger"
        aria-label={t("Language and city settings")}
        title={t("Language and city settings")}
      >
        <Settings
          size={20}
          strokeWidth={2.75}
          className="app-accent-icon"
          aria-hidden="true"
        />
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
        <button
          type="button"
          className="navbar-quick-preferences-sign-in"
          aria-haspopup="dialog"
          onClick={() => {
            if (detailsRef.current) detailsRef.current.open = false;
            summaryRef.current?.focus();
            requestAuthMenuOpen();
          }}
        >
          {t("Sign up or log in")}
        </button>
        <p>{t("Your preferences are saved on this device.")}</p>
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
  const isSignedIn = useUserPreferencesStore((state) => Boolean(state.user));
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
      <div>
        {isSignedIn ? null : <QuickPreferences />}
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
  const { pathname: currentPath } = usePublicRouteLocation();
  const isCurrentRoute = (path: string) => currentPath === path;
  const isShowtimesRoute =
    isCurrentRoute("/showtimes") || currentPath.startsWith("/showtimes/");
  const [showNavbarIntro, setShowNavbarIntro] = useState(true);

  useEffect(() => {
    const introTimeout = window.setTimeout(() => {
      setShowNavbarIntro(false);
    }, NAVBAR_INTRO_DURATION_MS);

    return () => {
      window.clearTimeout(introTimeout);
    };
  }, []);

  const brandContent = (
    <>
      {language === "he" ? (
        <span
          className="brand-text brand-text--hebrew"
          aria-hidden="true"
          lang="he"
          dir="rtl"
        >
          <span className="brand-hebrew-initial">
            <span className="visually-hidden">כ</span>
          </span>
          <span className="brand-hebrew-lettering">
            <span className="visually-hidden">רטיסרט</span>
          </span>
        </span>
      ) : (
        <>
          <span className="brand-mark brand-mark--lockup" aria-hidden="true" />
          <span className="brand-text" aria-hidden="true">
            ARTISERET
          </span>
        </>
      )}
      <span className="visually-hidden">{t("Kartiseret")}</span>
    </>
  );

  return (
    <div className="navbar-shell">
      <header className={`navbar${showNavbarIntro ? " is-intro" : ""}`}>
        <div className="navbar-intro-mark" aria-hidden="true">
          {language === "he" ? (
            <span className="brand-hebrew-initial brand-hebrew-initial--intro" />
          ) : (
            <span className="brand-mark brand-mark--intro" />
          )}
        </div>
        <div className="navbar-content">
          {isCurrentRoute("/") ? (
            <button
              type="button"
              className="brand brand-button"
              aria-label={t("Go to top of home page")}
              onClick={onHomeClick}
            >
              {brandContent}
            </button>
          ) : (
            <Link to="/" className="brand brand-button" aria-label={t("Home")}>
              {brandContent}
            </Link>
          )}
          <nav className="topnav" aria-label={t("Primary")}>
            <Link
              to="/movies"
              aria-current={isCurrentRoute("/movies") ? "page" : undefined}
              className={`topnav-link topnav-button${
                isCurrentRoute("/movies") ? " topnav-link--active" : ""
              }`}
              onClick={onMoviesNavClick}
            >
              <Film className="topnav-icon" aria-hidden="true" />
              <span className="topnav-label">{t("Now Playing")}</span>
            </Link>
            <Link
              to="/soons"
              aria-current={isCurrentRoute("/soons") ? "page" : undefined}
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
            </Link>
            <Link
              to="/showtimes"
              aria-current={
                isCurrentRoute("/showtimes")
                  ? "page"
                  : isShowtimesRoute
                    ? "location"
                    : undefined
              }
              className={`topnav-link topnav-button${
                isShowtimesRoute ? " topnav-link--active" : ""
              }`}
            >
              <Clock8 className="topnav-icon" aria-hidden="true" />
              <span className="topnav-label">{t("All Showtimes")}</span>
            </Link>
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
