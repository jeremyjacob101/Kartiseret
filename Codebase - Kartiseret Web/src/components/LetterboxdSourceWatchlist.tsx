import { addLetterboxdSourceMutationOptions, letterboxdSourcesQueryOptions, removeLetterboxdSourceMutationOptions, type LetterboxdSource } from "../data/letterboxdSources";
import type { AppLanguage } from "@kartiseret/contracts/preferences";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, type Translate } from "../i18n/locale";
import { useState, type FormEvent } from "react";
import { ChevronDown } from "lucide-react";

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

export function LetterboxdSourceWatchlist({
  userId,
}: {
  userId: string | null;
}) {
  const { t, language } = useLocale();
  const [sourceUrl, setSourceUrl] = useState("");
  const sourcesQuery = useQuery(letterboxdSourcesQueryOptions(userId));
  const addMutation = useMutation(addLetterboxdSourceMutationOptions(userId));
  const removeMutation = useMutation(
    removeLetterboxdSourceMutationOptions(userId),
  );
  const sources = sourcesQuery.data ?? [];

  if (!userId) return null;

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
    <details
      name="notification-settings"
      className="prefs-disclosure prefs-letterboxd-source-setting"
    >
      <summary className="prefs-disclosure-summary">
        <span className="prefs-disclosure-copy">
          <strong>{t("Letterboxd sources")}</strong>
          <span>
            {t(
              sources.length === 1
                ? "{count} tracked source"
                : "{count} tracked sources",
              { count: sources.length },
            )}{" "}
            · {t("Add public watchlists and lists")}
          </span>
        </span>
        <ChevronDown
          className="prefs-disclosure-chevron"
          size={18}
          aria-hidden="true"
        />
      </summary>
      <div className="prefs-disclosure-content">
        <p className="prefs-alerts-empty letterboxd-source-note">
          {t(
            "Add a public watchlist or list URL, or a share link for a list visible to anyone with the link. Sources that require Letterboxd sign-in are not supported. Sources sync daily; their first sync is silent. Your movie notification cities, filters, and mode apply to these films.",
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
              {t(addMutation.isPending ? "Adding…" : "Track source")}
            </button>
          </div>
        </form>
        {addMutation.error ? (
          <p className="prefs-alerts-error" role="alert">
            {t(addMutation.error.message)}
          </p>
        ) : null}

        <div className="coming-soon-watch-list-heading">
          <span className="prefs-setting-label">{t("Tracked sources")}</span>
          <span className="prefs-setting-summary">
            {t(sources.length === 1 ? "{count} source" : "{count} sources", {
              count: sources.length,
            })}
          </span>
        </div>
        {sourcesQuery.isPending ? (
          <p className="prefs-alerts-empty" role="status">
            {t("Loading your Letterboxd sources…")}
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
          <p className="prefs-alerts-empty">
            {t("You are not tracking any sources yet.")}
          </p>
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
                    href={source.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t(
                      source.sourceType === "watchlist" ? "Watchlist" : "List",
                    )}{" "}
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
                        ? "{count} film in source"
                        : "{count} films in source",
                      { count: source.filmCount },
                    )}
                  </span>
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
      </div>
    </details>
  );
}
