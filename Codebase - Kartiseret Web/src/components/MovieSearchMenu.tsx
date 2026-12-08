import { useEffect, useId, useMemo, useRef, useState } from "react";
import { MoviePosterArtwork } from "./MoviePosterArtwork";
import { type Movie } from "../data/movieCatalog";
import { useLocale } from "../i18n/locale";
import { flushSync } from "react-dom";
import { Search } from "lucide-react";

export type MovieSearchMode = "nowPlaying" | "comingSoon" | "cinematheque";

export type MovieSearchCollection = {
  mode: MovieSearchMode;
  label: string;
  movies: readonly Movie[];
};

export type MovieSearchResult = {
  tmdbId: string;
  movieCode?: string;
  title: string;
  hebrewTitle?: string | null;
  year: number;
  imageSrc: string;
  hebrewPosterSrc?: string;
  hebrewPosterSrcSet?: string;
  mode: MovieSearchMode;
  sectionLabel: string;
  isCinematheque: boolean;
};

type MovieSearchMenuProps = {
  collections: readonly MovieSearchCollection[];
  loading?: boolean;
  cinemathequeUnavailable?: boolean;
  onOpen?: () => void;
  onSelectResult: (result: MovieSearchResult) => void;
};

const MAX_RESULTS = 10;

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function getSearchScore(movie: Movie, query: string): number {
  const titles = [movie.title, movie.hebrewTitle ?? ""].map(
    normalizeSearchText,
  );
  const year = String(movie.year);

  const titleScore = Math.max(
    ...titles.map((title) => {
      if (title === query) return 500;
      if (title.startsWith(query)) return 400;
      if (title.includes(` ${query}`)) return 320;
      if (title.includes(query)) return 240;
      return 0;
    }),
  );
  if (titleScore > 0) return titleScore;

  if (year === query) {
    return 180;
  }

  if (titles.some((title) => `${title} ${year}`.includes(query))) {
    return 120;
  }

  return 0;
}

export function MovieSearchMenu({
  collections,
  loading = false,
  cinemathequeUnavailable = false,
  onOpen,
  onSelectResult,
}: MovieSearchMenuProps) {
  const { t, movieTitle } = useLocale();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const panelId = useId();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handleOutsidePointerDown(event: PointerEvent) {
      const target = event.target;

      if (!(target instanceof Node)) {
        return;
      }

      if (!menuRef.current?.contains(target)) {
        setIsOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.key !== "Escape" ||
        !menuRef.current?.contains(document.activeElement)
      )
        return;
      event.preventDefault();
      setIsOpen(false);
      triggerRef.current?.focus();
    }

    window.addEventListener("pointerdown", handleOutsidePointerDown);
    document.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("pointerdown", handleOutsidePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen]);

  const normalizedQuery = normalizeSearchText(query);

  const results = useMemo(() => {
    if (!normalizedQuery) {
      return [] as MovieSearchResult[];
    }

    const candidates = new Map<
      string,
      { result: MovieSearchResult; score: number }
    >();
    for (const collection of collections) {
      for (const movie of collection.movies) {
        const score = getSearchScore(movie, normalizedQuery);
        if (score === 0) continue;
        const isCinematheque = collection.mode === "cinematheque";
        const key = `${isCinematheque ? "cinematheque" : "catalog"}-${movie.tmdbId}`;
        if (!candidates.has(key)) {
          candidates.set(key, {
            result: {
              tmdbId: movie.tmdbId,
              movieCode: movie.movieCode,
              title: movie.title,
              hebrewTitle: movie.hebrewTitle,
              year: movie.year,
              imageSrc: movie.imageSrc,
              hebrewPosterSrc: movie.hebrewPosterSrc,
              hebrewPosterSrcSet: movie.hebrewPosterSrcSet,
              mode: collection.mode,
              sectionLabel: collection.label,
              isCinematheque,
            },
            score,
          });
        }
      }
    }

    return [...candidates.values()]
      .sort((leftEntry, rightEntry) => {
        const scoreDifference = rightEntry.score - leftEntry.score;
        if (scoreDifference !== 0) return scoreDifference;
        const left = leftEntry.result;
        const right = rightEntry.result;
        if (left.year !== right.year) {
          return right.year - left.year;
        }

        return (
          left.title.localeCompare(right.title) ||
          Number(left.isCinematheque) - Number(right.isCinematheque)
        );
      })
      .slice(0, MAX_RESULTS)
      .map((entry) => entry.result);
  }, [collections, normalizedQuery]);

  function handleResultSelect(result: MovieSearchResult) {
    onSelectResult(result);
    setIsOpen(false);
    setQuery("");
  }

  return (
    <div
      className="movie-search"
      ref={menuRef}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setIsOpen(false);
      }}
    >
      <div
        id={panelId}
        className={`movie-search-panel${isOpen ? " is-open" : ""}`}
        role={isOpen ? "dialog" : undefined}
        aria-label={isOpen ? t("Search movies") : undefined}
      >
        <form
          className="movie-search-field"
          onSubmit={(event) => {
            event.preventDefault();
            const firstResult = results[0];
            if (firstResult) handleResultSelect(firstResult);
          }}
        >
          <button
            ref={triggerRef}
            type="button"
            className={`movie-search-trigger${isOpen ? " is-open" : ""}`}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
            aria-controls={isOpen ? panelId : undefined}
            aria-label={t("Search movies")}
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
                return;
              }
              // Focus during the activating event so touch browsers open the keyboard.
              flushSync(() => setIsOpen(true));
              inputRef.current?.focus({ preventScroll: true });
              inputRef.current?.select();
              onOpen?.();
            }}
          >
            <Search size={20} strokeWidth={2.75} className="app-accent-icon" />
          </button>
          {isOpen ? (
            <input
              ref={inputRef}
              type="search"
              aria-label={t("Search movies")}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          ) : null}
        </form>

        {isOpen ? (
          <div className="movie-search-results" hidden={!normalizedQuery}>
            <p
              className={
                normalizedQuery && results.length === 0
                  ? "movie-search-empty"
                  : "visually-hidden"
              }
              role="status"
            >
              {normalizedQuery &&
                (results.length > 0
                  ? t(
                      results.length === 1
                        ? "1 movie found."
                        : "{count} movies found.",
                      { count: results.length },
                    )
                  : t(
                      loading ? "Loading movie library..." : "No movies found.",
                    ))}
            </p>
            {results.length > 0 ? (
              <ul className="movie-search-result-list" role="list">
                {results.map((result) => (
                  <li key={`${result.mode}-${result.tmdbId}`}>
                    <button
                      type="button"
                      className="movie-search-result"
                      onClick={() => {
                        handleResultSelect(result);
                      }}
                    >
                      <MoviePosterArtwork
                        title={movieTitle(result)}
                        tmdbId={result.tmdbId}
                        hebrewPosterSrc={result.hebrewPosterSrc}
                        hebrewPosterSrcSet={result.hebrewPosterSrcSet}
                        imageSrc={result.imageSrc}
                        alt=""
                        className="movie-search-result-image"
                        fallbackTitleClassName="movie-poster-fallback-title--compact"
                        decoding="async"
                        loading="lazy"
                      />
                      <span className="movie-search-result-copy">
                        <span className="movie-search-result-title">
                          {movieTitle(result)}
                        </span>
                        <span className="movie-search-result-meta">
                          {result.mode === "cinematheque"
                            ? result.year || t("Unknown year")
                            : `${t(result.sectionLabel)} • ${result.year || t("Unknown year")}`}
                        </span>
                        {result.isCinematheque ? (
                          <span className="movie-search-cinematheque-label">
                            {t("Cinematheque")}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {cinemathequeUnavailable ? (
              <p
                className="movie-search-cinematheque-unavailable"
                role="status"
              >
                {t("Cinematheque titles could not be loaded.")}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
