import { comingSoonDateUnwatchMutationOptions, comingSoonDateWatchMutationOptions, comingSoonDateWatchesQueryOptions, tmdbTitleSearchQueryOptions, type ComingSoonDateWatch, type TmdbTitleSearchResult } from "../data/comingSoonDateWatches";
import { useMovieDisplayPreferences } from "../contexts/MovieDisplayPreferencesContext";
import type { AppLanguage } from "@kartiseret/contracts/preferences";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MoviePosterArtwork } from "./MoviePosterArtwork";
import { useLocale } from "../i18n/locale";
import { ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";

const EMPTY_WATCHES: ComingSoonDateWatch[] = [];
const EMPTY_RESULTS: TmdbTitleSearchResult[] = [];
const dateFormatter = {
  en: new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }),
  he: new Intl.DateTimeFormat("he-IL", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }),
};

function formatDate(value: string, language: AppLanguage): string {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime())
    ? value
    : dateFormatter[language].format(parsed);
}

function titleLabel(title: TmdbTitleSearchResult): string {
  return title.releaseYear === null
    ? title.title
    : `${title.title} (${title.releaseYear})`;
}

function posterUrl(path: string | null): string | null {
  return path ? `https://image.tmdb.org/t/p/w185${path}` : null;
}

export function ComingSoonDateWatchlist({ userId }: { userId: string | null }) {
  const { t, language } = useLocale();
  const displayPreferences = useMovieDisplayPreferences();
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim();
  const searchQuery = useQuery(tmdbTitleSearchQueryOptions(normalizedQuery));
  const watchesQuery = useQuery(comingSoonDateWatchesQueryOptions(userId));
  const watchMutation = useMutation(comingSoonDateWatchMutationOptions(userId));
  const unwatchMutation = useMutation(
    comingSoonDateUnwatchMutationOptions(userId),
  );
  const watches = watchesQuery.data ?? EMPTY_WATCHES;
  const visibleWatches = watches.filter(
    (watch) =>
      displayPreferences.preferencesById.get(watch.tmdbId)?.treatment !==
      "remove",
  );
  const watchedById = useMemo(
    () => new Map(watches.map((watch) => [watch.tmdbId, watch])),
    [watches],
  );
  const results = (searchQuery.data ?? EMPTY_RESULTS).filter(
    (result) =>
      displayPreferences.preferencesById.get(result.tmdbId)?.treatment !==
      "remove",
  );

  if (!userId) return null;

  return (
    <details
      name="notification-settings"
      className="prefs-disclosure prefs-coming-soon-watch-setting"
    >
      <summary className="prefs-disclosure-summary">
        <span className="prefs-disclosure-copy">
          <strong>{t("Coming Soon date watches")}</strong>
          <span>
            {t(
              visibleWatches.length === 1
                ? "{count} tracked title"
                : "{count} tracked titles",
              { count: visibleWatches.length },
            )}{" "}
            · {t("Follow a film's local release date")}
          </span>
        </span>
        <ChevronDown
          className="prefs-disclosure-chevron"
          size={18}
          aria-hidden="true"
        />
      </summary>
      <div className="prefs-disclosure-content">
        <label
          className="coming-soon-watch-search-label"
          htmlFor="coming-soon-watch-search"
        >
          {t("Search movie titles")}
        </label>
        <input
          id="coming-soon-watch-search"
          className="coming-soon-watch-search"
          type="search"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder={t("Search TMDb")}
        />
        {normalizedQuery.length < 2 ? (
          <p className="prefs-alerts-empty">
            {t("Enter at least two characters to search.")}
          </p>
        ) : searchQuery.isFetching ? (
          <p className="prefs-alerts-empty" role="status">
            {t("Searching TMDb…")}
          </p>
        ) : searchQuery.isError ? (
          <p className="prefs-alerts-error" role="alert">
            {t(searchQuery.error.message)}
          </p>
        ) : results.length === 0 ? (
          <p className="prefs-alerts-empty">
            {t("No TMDb titles matched that search.")}
          </p>
        ) : (
          <ul
            className="coming-soon-watch-results"
            aria-label={t("TMDb search results")}
          >
            {results.map((result) => {
              const existing = watchedById.get(result.tmdbId);
              return (
                <li className="coming-soon-watch-result" key={result.tmdbId}>
                  <div className="prefs-alert-poster-shell">
                    <MoviePosterArtwork
                      title={result.title}
                      tmdbId={result.tmdbId}
                      imageSrc={posterUrl(result.posterPath) ?? undefined}
                      alt=""
                      className="prefs-alert-poster"
                      fallbackClassName="prefs-alert-poster"
                      loading="lazy"
                    />
                  </div>
                  <div className="prefs-alert-copy">
                    <span className="prefs-alert-title">
                      {titleLabel(result)}
                    </span>
                    <span className="prefs-alert-date">
                      {result.comingSoonDate
                        ? t("Local Coming Soon date: {date}", {
                            date: formatDate(result.comingSoonDate, language),
                          })
                        : t("No local Coming Soon date yet")}
                    </span>
                  </div>
                  {existing ? (
                    <span className="coming-soon-watch-badge">
                      {t("Watching")}
                    </span>
                  ) : result.comingSoonDate ? (
                    <span className="coming-soon-watch-badge">
                      {t("Date available")}
                    </span>
                  ) : (
                    <button
                      className="coming-soon-watch-action"
                      type="button"
                      disabled={watchMutation.isPending}
                      onClick={() =>
                        watchMutation.mutate({
                          tmdbId: result.tmdbId,
                          title: result.title,
                          releaseYear: result.releaseYear,
                          posterPath: result.posterPath,
                        })
                      }
                    >
                      {t(watchMutation.isPending ? "Saving…" : "Watch date")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {watchMutation.data?.kind === "known" ? (
          <p className="prefs-alerts-empty" role="status">
            {t("{title} already has a local Coming Soon date: {date}.", {
              title: watchMutation.data.title,
              date: formatDate(watchMutation.data.comingSoonDate, language),
            })}
          </p>
        ) : null}
        {watchMutation.error ? (
          <p className="prefs-alerts-error" role="alert">
            {t(watchMutation.error.message)}
          </p>
        ) : null}

        <div className="coming-soon-watch-list-heading">
          <span className="prefs-setting-label">
            {t("Titles you are watching")}
          </span>
          <span className="prefs-setting-summary">
            {t(
              visibleWatches.length === 1 ? "{count} title" : "{count} titles",
              { count: visibleWatches.length },
            )}
          </span>
        </div>
        {watchesQuery.isPending ? (
          <p className="prefs-alerts-empty" role="status">
            {t("Loading your title watches…")}
          </p>
        ) : watchesQuery.isError ? (
          <p className="prefs-alerts-error" role="alert">
            {t(watchesQuery.error.message)}
          </p>
        ) : visibleWatches.length === 0 ? (
          <p className="prefs-alerts-empty">
            {t("You are not watching any titles yet.")}
          </p>
        ) : (
          <ul className="prefs-alerts-list">
            {visibleWatches.map((watch) => {
              return (
                <li className="prefs-alert-row" key={watch.tmdbId}>
                  <div className="prefs-alert-poster-shell">
                    <MoviePosterArtwork
                      title={watch.title}
                      tmdbId={watch.tmdbId}
                      imageSrc={posterUrl(watch.posterPath) ?? undefined}
                      alt=""
                      className="prefs-alert-poster"
                      fallbackClassName="prefs-alert-poster"
                      loading="lazy"
                    />
                  </div>
                  <div className="prefs-alert-copy">
                    <span className="prefs-alert-title">
                      {watch.title}
                      {watch.releaseYear ? ` (${watch.releaseYear})` : ""}
                    </span>
                    <span className="prefs-alert-date">
                      {watch.comingSoonDate
                        ? t("Local Coming Soon date: {date}", {
                            date: formatDate(watch.comingSoonDate, language),
                          }) +
                          " · " +
                          t(watch.notifiedAt ? "Alert sent" : "Alert pending")
                        : t("Waiting for a local Coming Soon date")}
                    </span>
                  </div>
                  <button
                    className="prefs-alert-remove"
                    type="button"
                    aria-label={t("Stop watching {title}", {
                      title: watch.title,
                    })}
                    disabled={unwatchMutation.isPending}
                    onClick={() => unwatchMutation.mutate(watch.tmdbId)}
                  >
                    {t(unwatchMutation.isPending ? "Removing…" : "Unwatch")}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {unwatchMutation.error ? (
          <p className="prefs-alerts-error" role="alert">
            {t(unwatchMutation.error.message)}
          </p>
        ) : null}
      </div>
    </details>
  );
}
