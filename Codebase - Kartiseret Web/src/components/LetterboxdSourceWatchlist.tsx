import { addLetterboxdSourceMutationOptions, removeLetterboxdSourceMutationOptions, type LetterboxdSource } from "../data/letterboxdSources";
import { useMutation, type UseQueryResult } from "@tanstack/react-query";
import type { AppLanguage } from "@kartiseret/contracts/preferences";
import { useLocale, type Translate } from "../i18n/locale";
import type { Movie } from "../data/movieCatalog";
import { useState, type FormEvent } from "react";

const dateFormatter = {
  en: new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }),
  he: new Intl.DateTimeFormat("he-IL", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }),
};

function formatDate(
  value: string | null,
  language: AppLanguage,
): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? null
    : dateFormatter[language].format(date);
}

function sourceStatus(
  source: LetterboxdSource,
  language: AppLanguage,
  t: Translate,
): string {
  if (source.lastSyncError)
    return t("Last sync failed: {error}", { error: t(source.lastSyncError) });
  const success = formatDate(source.lastSuccessfulSyncAt, language);
  if (!success)
    return t("First sync pending · current films will be added silently");
  return t("Synced {date} · {count} films match cinema data", {
    date: success,
    count: source.matchedFilmCount,
  });
}

function sampleMatches(
  source: LetterboxdSource,
  movies: ReadonlyMap<string, Movie>,
) {
  const posters = [...movies.values()].filter((movie) => movie.imageSrc);
  if (!posters.length) return [];
  // Keep each list's sample posters stable when other lists are added or removed.
  const start = parseInt(source.id.slice(0, 8), 16) % posters.length;
  return posters
    .slice(start)
    .concat(posters.slice(0, start))
    .slice(0, source.matchedFilmCount);
}

export function LetterboxdSourceWatchlist({
  userId,
  previewMovies,
  sourcesQuery,
}: {
  userId: string;
  previewMovies?: ReadonlyMap<string, Movie>;
  sourcesQuery: UseQueryResult<LetterboxdSource[]>;
}) {
  const { t, language } = useLocale();
  const [sourceUrl, setSourceUrl] = useState("");
  const addMutation = useMutation(addLetterboxdSourceMutationOptions(userId));
  const removeMutation = useMutation(
    removeLetterboxdSourceMutationOptions(userId),
  );
  const sources = sourcesQuery.data ?? [];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = sourceUrl.trim();
    if (!normalized) return;
    addMutation.mutate(
      { sourceUrl: normalized },
      { onSuccess: () => setSourceUrl("") },
    );
  }

  return (
    <>
      <p className="prefs-alerts-empty letterboxd-source-note">
        {import.meta.env.DEV_TEST_ACCOUNT
          ? language === "he"
            ? "הדביקו קישור לרשימה כדי לראות דוגמאות ללא סנכרון עם Letterboxd."
            : "Paste a list link to preview sample matches. No Letterboxd sync."
          : t(
              "Paste a list or watchlist link that opens without signing in. Lists sync daily. The first sync is silent.",
            )}
      </p>
      <form className="letterboxd-source-form" onSubmit={submit}>
        <label htmlFor="letterboxd-source-url">{t("Letterboxd URL")}</label>
        <div className="letterboxd-source-form-row">
          <input
            id="letterboxd-source-url"
            dir="ltr"
            type="url"
            inputMode="url"
            autoComplete="url"
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.currentTarget.value)}
            placeholder="https://letterboxd.com/username/watchlist/"
            maxLength={500}
          />
          <button
            className="prefs-alert-remove"
            type="submit"
            disabled={!sourceUrl.trim() || addMutation.isPending}
          >
            {t(addMutation.isPending ? "Adding…" : "Add list")}
          </button>
        </div>
      </form>
      {addMutation.error ? (
        <p className="prefs-alerts-error" role="alert">
          {t(addMutation.error.message)}
        </p>
      ) : null}

      {sourcesQuery.isPending ? (
        <p className="prefs-alerts-empty" role="status">
          {t("Loading lists…")}
        </p>
      ) : sourcesQuery.isError ? (
        <div className="prefs-alerts-error" role="alert">
          <p>{t(sourcesQuery.error.message)}</p>
          <button
            className="prefs-alert-remove"
            type="button"
            onClick={() => void sourcesQuery.refetch()}
          >
            {t("Try again")}
          </button>
        </div>
      ) : sources.length === 0 ? (
        <p className="prefs-alerts-empty">{t("No lists connected yet.")}</p>
      ) : (
        <ul className="prefs-alerts-list">
          {sources.map((source) => (
            <li
              className="prefs-alert-row letterboxd-source-row"
              key={source.id}
            >
              <div className="prefs-alert-copy">
                <a
                  className="prefs-alert-title"
                  href={
                    import.meta.env.DEV_TEST_ACCOUNT
                      ? undefined
                      : source.sourceUrl
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  {t(source.sourceType === "watchlist" ? "Watchlist" : "List")}{" "}
                  ·{" "}
                  <bdi>
                    {source.sourceUrl.replace("https://letterboxd.com/", "")}
                  </bdi>
                </a>
                <span className="prefs-alert-date">
                  {sourceStatus(source, language, t)}
                </span>
                <span className="prefs-alert-date">
                  {t(
                    source.filmCount === 1
                      ? "{count} film in list"
                      : "{count} films in list",
                    { count: source.filmCount },
                  )}
                </span>
                {import.meta.env.DEV_TEST_ACCOUNT && previewMovies && (
                  <div
                    style={{
                      display: "flex",
                      gap: 6,
                      flexWrap: "wrap",
                      marginTop: 6,
                    }}
                  >
                    {sampleMatches(source, previewMovies).map((movie) => (
                      <img
                        key={movie.tmdbId}
                        src={movie.imageSrc}
                        alt={movie.title}
                        title={movie.title}
                        width={38}
                        height={57}
                        style={{ borderRadius: 5, objectFit: "cover" }}
                        loading="lazy"
                      />
                    ))}
                  </div>
                )}
              </div>
              <button
                className="prefs-alert-remove"
                type="button"
                aria-label={t("Remove Letterboxd source {url}", {
                  url: source.sourceUrl,
                })}
                disabled={removeMutation.isPending}
                onClick={() => removeMutation.mutate(source.id)}
              >
                {t(removeMutation.isPending ? "Removing…" : "Remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {removeMutation.error ? (
        <p className="prefs-alerts-error" role="alert">
          {t(removeMutation.error.message)}
        </p>
      ) : null}
    </>
  );
}
