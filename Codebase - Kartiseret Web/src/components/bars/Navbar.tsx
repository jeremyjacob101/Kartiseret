import { useEffect, useRef, useState, type MouseEventHandler } from "react";
import { Clock8, Film, Accessibility } from "lucide-react";
import { languagePair } from "../../routing/discovery";
import { Link, useLocation } from "react-router";
import "./Navbar.css";
import { MovieSearchMenu, type MovieSearchCollection, type MovieSearchResult } from "../MovieSearchMenu";
import { useUserPreferencesStore } from "../../stores/userPreferencesStore";
import { usePublicRouteLocation } from "../../routing/PublicRouteLocation";
import { useReducedMotion } from "../../prefs/accessibilityPreferences";
import { notifyNavbarCitySelection } from "../maps/navbarCitySelection";
import { AccessibilityPreferences } from "../AccessibilityPreferences";
import { supportEmail } from "../../routing/siteInformation";
import { TheaterMapDialog } from "../maps/TheaterMapDialog";
import { useLocale } from "../../i18n/locale";
import { UserMenu } from "../UserMenu";

function QuickPreferences() {
  const { language, setLanguage, t } = useLocale();
  const location = useLocation();
  const other = languagePair(location.pathname).find(
    (pair) => pair.language !== language,
  );
  const syncing = useUserPreferencesStore((state) => state.syncing);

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
        aria-label={t("Language and accessibility settings")}
        title={t("Language and accessibility settings")}
      >
        <Accessibility
          size={20}
          strokeWidth={2.75}
          className="app-accent-icon"
          aria-hidden="true"
        />
      </summary>
      <div
        className="navbar-quick-preferences-panel"
        role="group"
        aria-label={t("Language and accessibility settings")}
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
        {other && !syncing ? (
          <a
            className="navbar-language-link"
            href={other.path}
            lang={other.language}
            dir={other.language === "he" ? "rtl" : "ltr"}
            onClick={(event) => {
              if (
                event.button ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                event.metaKey
              )
                return;
              event.preventDefault();
              void setLanguage(other.language);
            }}
          >
            {other.language === "he" ? "לצפייה בעברית" : "View in English"}
          </a>
        ) : null}
        <AccessibilityPreferences />
        <Link
          to="/accessibility"
          onClick={() => {
            if (detailsRef.current) detailsRef.current.open = false;
          }}
        >
          {t("Accessibility statement")}
        </Link>
        <a
          href={`mailto:${supportEmail}?subject=${encodeURIComponent("Kartiseret · Accessibility")}`}
        >
          {t("Report an accessibility issue")}
        </a>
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
  onSearchIntent?: () => void;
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
  onSearchIntent?: () => void;
  onSearchOpen: () => void;
  onSelectResult: (result: MovieSearchResult) => void;
  onSoonsNavClick: MouseEventHandler<HTMLAnchorElement>;
};

function NavbarActions({
  catalogReady,
  searchLoading,
  cinemathequeUnavailable,
  searchCollections,
  onSearchIntent,
  onSearchOpen,
  onSelectResult,
}: NavbarActionsProps) {
  return (
    <div className="navbar-actions">
      <div onPointerEnter={onSearchIntent} onFocus={onSearchIntent}>
        <MovieSearchMenu
          collections={searchCollections}
          loading={!catalogReady || searchLoading}
          cinemathequeUnavailable={cinemathequeUnavailable}
          onOpen={onSearchOpen}
          onSelectResult={onSelectResult}
        />
      </div>
      <div>
        <TheaterMapDialog
          onPreferenceLocationChange={notifyNavbarCitySelection}
        />
      </div>
      <QuickPreferences />
      <UserMenu />
    </div>
  );
}

function TopnavLabel({ children }: { children: string }) {
  return (
    <span className="topnav-label">
      <span className="topnav-label-regular">{children}</span>
      <span className="topnav-label-bold" aria-hidden="true">
        {children}
      </span>
    </span>
  );
}

export function Navbar({
  catalogReady,
  searchLoading = false,
  cinemathequeUnavailable = false,
  searchCollections,
  onHomeClick,
  onMoviesNavClick,
  onSearchIntent,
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
  const reduceMotion = useReducedMotion();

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
      <header
        className={`navbar${showNavbarIntro && !reduceMotion ? " is-intro" : ""}`}
      >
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
              <TopnavLabel>{t("Now Playing")}</TopnavLabel>
            </Link>
            <Link
              to="/soons"
              aria-current={isCurrentRoute("/soons") ? "page" : undefined}
              className={`topnav-link topnav-button${
                isCurrentRoute("/soons") ? " topnav-link--active" : ""
              }`}
              onClick={onSoonsNavClick}
            >
              <svg
                className="topnav-icon"
                width="15"
                height="22"
                viewBox="4.5 1 15 22"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5.5 22h13M5.5 2h13" />
                <path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22" />
                <path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2" />
                <path
                  strokeWidth="2"
                  d="M10.43 5.3h3.14M10.43 5.6h3.14M10.57 5.8h2.86M10.75 6h2.5M10.92 6.2h2.16M11.1 6.4h1.8M11.28 6.6h1.44"
                />
                <circle
                  cx="12"
                  cy="19.2"
                  r="0.8"
                  fill="currentColor"
                  stroke="none"
                />
              </svg>
              <TopnavLabel>{t("Coming Soon")}</TopnavLabel>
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
              <TopnavLabel>{t("All Showtimes")}</TopnavLabel>
            </Link>
          </nav>
          <NavbarActions
            catalogReady={catalogReady}
            searchLoading={searchLoading}
            cinemathequeUnavailable={cinemathequeUnavailable}
            searchCollections={searchCollections}
            onSearchIntent={onSearchIntent}
            onSearchOpen={onSearchOpen}
            onSelectResult={onSelectResult}
          />
        </div>
      </header>
    </div>
  );
}
