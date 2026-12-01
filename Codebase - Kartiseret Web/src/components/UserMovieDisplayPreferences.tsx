import { addMovieDisplayPreferenceMutationOptions, movieDisplayPreferencesQueryOptions, removeMovieDisplayPreferenceMutationOptions, updateMovieDisplayPreferenceMutationOptions, type MovieDisplayPreference } from "../data/movieDisplayPreferences";
import { tmdbTitleSearchQueryOptions } from "../data/comingSoonDateWatches";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale } from "../i18n/locale";
import { ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";

const EMPTY_PREFERENCES: MovieDisplayPreference[] = [];

function titleWithYear(title: string, year: number | null): string {
  return year === null ? title : `${title} (${year})`;
}

function treatmentLabel(
  treatment: MovieDisplayPreference["treatment"],
): string {
  return treatment === "standard" ? "Kartiseret poster" : "Removed from site";
}

export function UserMovieDisplayPreferences({ userId }: { userId: string }) {
  const { t } = useLocale();
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim();
  const searchQuery = useQuery(tmdbTitleSearchQueryOptions(normalizedQuery));
  const preferencesQuery = useQuery(
    movieDisplayPreferencesQueryOptions(userId),
  );
  const addMutation = useMutation(
    addMovieDisplayPreferenceMutationOptions(userId),
  );
  const updateMutation = useMutation(
    updateMovieDisplayPreferenceMutationOptions(userId),
  );
  const removeMutation = useMutation(
    removeMovieDisplayPreferenceMutationOptions(userId),
  );
  const preferences = preferencesQuery.data ?? EMPTY_PREFERENCES;
  const preferencesById = useMemo(
    () =>
      new Map(preferences.map((preference) => [preference.tmdbId, preference])),
    [preferences],
  );
  const results = searchQuery.data ?? [];
  const saving =
    addMutation.isPending ||
    updateMutation.isPending ||
    removeMutation.isPending;

  const addPreference = (
    result: (typeof results)[number],
    treatment: MovieDisplayPreference["treatment"],
  ) => {
    addMutation.mutate({
      tmdbId: result.tmdbId,
      title: result.title,
      releaseYear: result.releaseYear,
      treatment,
      hideBackdrop: true,
    });
  };

  return (
    <details className="prefs-disclosure prefs-movie-display-setting">
      <summary className="prefs-disclosure-summary">
        <span className="prefs-disclosure-copy">
          <strong>{t("Movie display")}</strong>
          <span>
            {t(
              preferences.length === 1
                ? "{count} title rule"
                : "{count} title rules",
              { count: preferences.length },
            )}{" "}
            · {t("Search or edit movie display choices")}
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
          className="movie-display-search-label"
          htmlFor="movie-display-search"
        >
          {t("Search movie titles")}
        </label>
        <input
          id="movie-display-search"
          className="movie-display-search"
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
            className="movie-display-results"
            aria-label={t("TMDb search results")}
          >
            {results.map((result) => {
              const existing = preferencesById.get(result.tmdbId);
              const label = titleWithYear(result.title, result.releaseYear);
              return (
                <li className="movie-display-result" key={result.tmdbId}>
                  <span className="movie-display-result-title">{label}</span>
                  {existing ? (
                    <span className="movie-display-existing">
                      {t(treatmentLabel(existing.treatment))}
                    </span>
                  ) : (
                    <div className="movie-display-actions">
                      <button
                        className="movie-display-action"
                        type="button"
                        disabled={saving}
                        onClick={() => addPreference(result, "standard")}
                      >
                        {t("Use Kartiseret poster")}
                      </button>
                      <button
                        className="movie-display-action movie-display-action--remove"
                        type="button"
                        disabled={saving}
                        onClick={() => addPreference(result, "remove")}
                      >
                        {t("Hide movie")}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {addMutation.error ? (
          <p className="prefs-alerts-error" role="alert">
            {t(addMutation.error.message)}
          </p>
        ) : null}

        <div className="movie-display-list-heading">
          <span className="prefs-setting-label">
            {t("Your movie display choices")}
          </span>
          <span className="prefs-setting-summary">
            {t(preferences.length === 1 ? "{count} title" : "{count} titles", {
              count: preferences.length,
            })}
          </span>
        </div>
        {preferencesQuery.isPending ? (
          <p className="prefs-alerts-empty" role="status">
            {t("Loading your movie preferences…")}
          </p>
        ) : preferencesQuery.isError ? (
          <p className="prefs-alerts-error" role="alert">
            {t(preferencesQuery.error.message)}
          </p>
        ) : preferences.length === 0 ? (
          <p className="prefs-alerts-empty">
            {t("You have not set any movie display choices.")}
          </p>
        ) : (
          <ul className="movie-display-preference-list">
            {preferences.map((preference) => (
              <li className="movie-display-preference" key={preference.tmdbId}>
                <div className="movie-display-preference-main">
                  <span className="movie-display-result-title">
                    {titleWithYear(preference.title, preference.releaseYear)}
                  </span>
                  <div
                    className="movie-display-treatment-controls"
                    role="group"
                    aria-label={t("Display treatment for {title}", {
                      title: preference.title,
                    })}
                  >
                    <button
                      className="movie-display-action"
                      type="button"
                      aria-pressed={preference.treatment === "standard"}
                      disabled={saving}
                      onClick={() =>
                        updateMutation.mutate({
                          tmdbId: preference.tmdbId,
                          patch: { treatment: "standard" },
                        })
                      }
                    >
                      {t("Kartiseret poster")}
                    </button>
                    <button
                      className="movie-display-action movie-display-action--remove"
                      type="button"
                      aria-pressed={preference.treatment === "remove"}
                      disabled={saving}
                      onClick={() =>
                        updateMutation.mutate({
                          tmdbId: preference.tmdbId,
                          patch: { treatment: "remove" },
                        })
                      }
                    >
                      {t("Hide movie")}
                    </button>
                  </div>
                  <label className="movie-display-backdrop-toggle">
                    <input
                      type="checkbox"
                      checked={preference.hideBackdrop}
                      disabled={saving || preference.treatment === "remove"}
                      onChange={(event) =>
                        updateMutation.mutate({
                          tmdbId: preference.tmdbId,
                          patch: { hideBackdrop: event.currentTarget.checked },
                        })
                      }
                    />
                    <span>{t("Hide backdrop on movie details")}</span>
                  </label>
                </div>
                <button
                  className="prefs-alert-remove movie-display-unset"
                  type="button"
                  aria-label={t("Remove display preference for {title}", {
                    title: preference.title,
                  })}
                  disabled={saving}
                  onClick={() => removeMutation.mutate(preference.tmdbId)}
                >
                  {t(
                    removeMutation.isPending
                      ? "Removing…"
                      : "Remove preference",
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {updateMutation.error || removeMutation.error ? (
          <p className="prefs-alerts-error" role="alert">
            {t(
              (updateMutation.error ?? removeMutation.error)?.message ??
                "Could not save movie display choices.",
            )}
          </p>
        ) : null}
      </div>
    </details>
  );
}
