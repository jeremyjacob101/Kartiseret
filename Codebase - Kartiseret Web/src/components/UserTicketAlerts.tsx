import { ticketAlertCriteriaMutationOptions, ticketAlertMutationOptions, ticketAlertPreferencesMutationOptions, ticketAlertPreferencesQueryOptions, ticketAlertQueryKeys, userTicketAlertSubscriptionsQueryOptions, type UserTicketAlertSubscription } from "../data/ticketAlerts";
import { DEFAULT_TICKET_ALERT_CRITERIA, type TicketAlertCriteria, type TicketAlertCriteriaOverride } from "@kartiseret/contracts/private-data";
import { useIsMutating, useMutation, useMutationState, useQuery, type UseMutationOptions } from "@tanstack/react-query";
import { movieCollectionQueryOptions, selectMovies, type Movie } from "../data/movieCatalog";
import { useMovieDisplayPreferences } from "../contexts/MovieDisplayPreferencesContext";
import { resolveTicketAlertCriteria } from "@kartiseret/contracts/private-data";
import { applyMovieDisplayPreferences } from "../data/movieDisplayPreferences";
import { useUserPreferencesStore } from "../stores/userPreferencesStore";
import { TicketAlertCriteriaEditor } from "./TicketAlertCriteriaEditor";
import { SlidersHorizontal, ChevronDown, Pencil } from "lucide-react";
import type { AppLanguage } from "@kartiseret/contracts/preferences";
import { useLocale, type Translate } from "../i18n/locale";
import { MoviePosterArtwork } from "./MoviePosterArtwork";
import { AlertRemoveButton } from "./AlertRemoveButton";
import { MovieAlertTabs } from "./MovieAlertTabs";
import { useId, useMemo, useState } from "react";
import { Link } from "react-router";

const EMPTY_MOVIES: Movie[] = [];
const EMPTY_ALERTS: UserTicketAlertSubscription[] = [];
const alertDateFormatter = {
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

function formatAlertDate(
  value: string | null | undefined,
  language: AppLanguage,
  t: Translate,
): string {
  if (!value) {
    return t("Release date pending");
  }

  const parsed = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(parsed.getTime())
    ? value
    : alertDateFormatter[language].format(parsed);
}

function useCriteriaAutosave<T, Result>(
  options: UseMutationOptions<Result, Error, T> & {
    mutationKey: readonly unknown[];
  },
  confirmed: T,
) {
  const { mutate, error } = useMutation(options);
  // A reopened editor can have saves still queued from its previous mount.
  const queued = useMutationState({
    filters: {
      mutationKey: options.mutationKey,
      exact: true,
      status: "pending",
    },
    select: (mutation) => mutation.state.variables as T,
  }).at(-1);
  const [local, setLocal] = useState<T>();
  function save(next: T) {
    // Update controlled inputs during the click, before query notifications.
    setLocal(next);
    mutate(next, { onSettled: () => setLocal(undefined) });
  }
  return { value: local ?? queued ?? confirmed, save, error };
}

function UserTicketAlertItem({
  userId,
  alert,
  movie,
  defaults,
}: {
  userId: string;
  alert: UserTicketAlertSubscription;
  movie?: Movie;
  defaults: TicketAlertCriteria;
}) {
  const { t, language, cityName, movieTitle } = useLocale();
  const [editing, setEditing] = useState(false);
  const editorId = useId();
  const mutation = useMutation(
    ticketAlertMutationOptions(userId, alert.tmdbId),
  );
  const pending =
    useIsMutating({
      mutationKey: ticketAlertQueryKeys.change(userId, alert.tmdbId),
      exact: true,
    }) > 0;
  const criteriaMutation = useCriteriaAutosave(
    ticketAlertCriteriaMutationOptions(userId, alert.tmdbId),
    alert.criteriaOverrides,
  );
  const overrides = criteriaMutation.value;
  const preferredCity = useUserPreferencesStore(
    (state) => state.preferences.location,
  );
  const criteria = resolveTicketAlertCriteria(
    defaults,
    overrides,
    preferredCity,
  );
  const completed = alert.completedCities ?? [];
  const remaining = (criteria.cities ?? []).filter(
    (city) => !completed.includes(city),
  );
  const watchStatus =
    criteria.notificationMode === "first_per_city"
      ? remaining.length
        ? t("Watching {cities}", {
            cities: remaining.map((city) => cityName(city)).join(", "),
          })
        : t("Selected cities covered")
      : completed.length || alert.notifiedAt
        ? t("Alert completed")
        : t("Watching");
  const title = movie
    ? movieTitle(movie)
    : (alert.deliveryTitle ?? t("Coming soon movie"));
  const releaseDate = movie?.releaseDate ?? alert.deliveryDate ?? null;
  const error = criteriaMutation.error ?? mutation.error;

  return (
    <li className="prefs-alert-row">
      <div className="prefs-alert-poster-shell">
        <MoviePosterArtwork
          title={title}
          tmdbId={alert.tmdbId}
          hebrewPosterSrc={movie?.hebrewPosterSrc}
          hebrewPosterSrcSet={movie?.hebrewPosterSrcSet}
          imageSrc={movie?.imageSrc}
          imageSrcSet={movie?.imageSrcSet}
          imageSizes="(max-width: 640px) 38px, 42px"
          alt=""
          className="prefs-alert-poster"
          fallbackClassName="prefs-alert-poster"
          loading="lazy"
        />
      </div>
      <div className="prefs-alert-copy">
        {movie?.movieCode ? (
          <Link className="prefs-alert-title" to={`/${movie.movieCode}`}>
            {title}
          </Link>
        ) : (
          <span className="prefs-alert-title">{title}</span>
        )}
        <span className="prefs-alert-date">
          {formatAlertDate(releaseDate, language, t)}
          {` · ${watchStatus}`}
        </span>
      </div>
      <div className="prefs-alert-actions">
        <button
          className="prefs-alert-action"
          type="button"
          title={t("Edit notification criteria")}
          aria-label={t("Edit alert for {title}", { title })}
          aria-expanded={editing}
          aria-controls={editorId}
          disabled={pending}
          onClick={() => setEditing((open) => !open)}
        >
          <Pencil size={19} aria-hidden="true" />
        </button>
        <AlertRemoveButton
          label={t("Cancel ticket alert for {movie}", { movie: title })}
          pending={pending}
          onRemove={() => mutation.mutate({ action: "cancel" })}
        />
      </div>
      <div
        className="ticket-alert-criteria-details"
        id={editorId}
        hidden={!editing}
      >
        <TicketAlertCriteriaEditor
          mode="title"
          value={overrides}
          defaults={defaults}
          disabled={pending}
          onSave={(value) =>
            criteriaMutation.save(value as TicketAlertCriteriaOverride)
          }
        />
      </div>
      {error ? (
        <p className="prefs-alerts-error" role="alert">
          {t(error.message)}
        </p>
      ) : null}
    </li>
  );
}

export function UserTicketAlerts({ userId }: { userId: string | null }) {
  const { t } = useLocale();
  const displayPreferences = useMovieDisplayPreferences();
  const alertsQuery = useQuery(
    userTicketAlertSubscriptionsQueryOptions(userId),
  );
  const preferencesQuery = useQuery(ticketAlertPreferencesQueryOptions(userId));
  const preferencesMutation = useCriteriaAutosave(
    ticketAlertPreferencesMutationOptions(userId),
    preferencesQuery.data ?? DEFAULT_TICKET_ALERT_CRITERIA,
  );
  const { data: rawNowPlaying = EMPTY_MOVIES } = useQuery({
    ...movieCollectionQueryOptions("nowPlaying"),
    select: selectMovies,
    enabled: Boolean(userId),
  });
  const { data: rawComingSoon = EMPTY_MOVIES } = useQuery({
    ...movieCollectionQueryOptions("comingSoon"),
    select: selectMovies,
    enabled: Boolean(userId),
  });
  const moviesById = useMemo(
    () =>
      new Map(
        applyMovieDisplayPreferences(
          [...rawNowPlaying, ...rawComingSoon],
          displayPreferences.preferencesById,
        ).map((movie) => [movie.tmdbId, movie]),
      ),
    [displayPreferences.preferencesById, rawComingSoon, rawNowPlaying],
  );
  const alerts = alertsQuery.data ?? EMPTY_ALERTS;
  const visibleAlerts = alerts.filter(
    (alert) =>
      displayPreferences.preferencesById.get(alert.tmdbId)?.treatment !==
      "remove",
  );
  const defaults = preferencesMutation.value;

  if (!userId) {
    return null;
  }

  if (!displayPreferences.ready) {
    return (
      <section className="prefs-setting prefs-alerts-setting">
        <p className="prefs-alerts-empty" role="status">
          {t("Loading your movie display preferences…")}
        </p>
      </section>
    );
  }

  return (
    <section
      className="prefs-alerts-setting"
      aria-label={t("Movie notifications")}
    >
      <MovieAlertTabs
        userId={userId}
        ticketCount={visibleAlerts.length}
        previewMovies={
          import.meta.env.DEV_TEST_ACCOUNT ? moviesById : undefined
        }
      >
        {alertsQuery.isPending ? (
          <p className="prefs-alerts-empty" role="status">
            {t("Loading your alerts…")}
          </p>
        ) : alertsQuery.isError &&
          !alertsQuery.data ? null : visibleAlerts.length === 0 ? (
          <p className="prefs-alerts-empty">
            {t("Choose “Notify me” on a Coming Soon movie to add it here.")}
          </p>
        ) : (
          <ul className="prefs-alerts-list">
            {visibleAlerts.map((alert) => (
              <UserTicketAlertItem
                key={alert.tmdbId}
                userId={userId}
                alert={alert}
                movie={moviesById.get(alert.tmdbId)}
                defaults={defaults}
              />
            ))}
          </ul>
        )}
        {alertsQuery.error ? (
          <div className="prefs-alerts-error" role="alert">
            <p>{t(alertsQuery.error.message)}</p>
            <button
              className="prefs-alert-remove"
              type="button"
              onClick={() => void alertsQuery.refetch()}
            >
              {t("Try again")}
            </button>
          </div>
        ) : null}
      </MovieAlertTabs>
      <details className="ticket-alert-defaults-details">
        <summary>
          <SlidersHorizontal size={17} aria-hidden="true" />
          {t("Ticket alert settings")}
          <ChevronDown
            className="prefs-disclosure-chevron"
            size={18}
            aria-hidden="true"
          />
        </summary>
        <p>
          {t(
            "Applies to ticket alerts for individual movies and Letterboxd lists.",
          )}
        </p>
        {preferencesQuery.isError ? (
          <p className="prefs-alerts-error" role="alert">
            {t(preferencesQuery.error.message)}
          </p>
        ) : null}
        <TicketAlertCriteriaEditor
          mode="defaults"
          value={defaults}
          defaults={defaults}
          disabled={!preferencesQuery.data}
          onSave={(value) =>
            preferencesMutation.save(value as TicketAlertCriteria)
          }
        />
        {preferencesMutation.error ? (
          <p className="prefs-alerts-error" role="alert">
            {t(preferencesMutation.error.message)}
          </p>
        ) : null}
      </details>
    </section>
  );
}
