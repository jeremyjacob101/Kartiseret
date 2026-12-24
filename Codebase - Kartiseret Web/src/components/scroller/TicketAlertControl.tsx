import { ticketNavigation, selectUserTicketAlert, ticketTargetsQueryOptions, ticketAlertMutationOptions, ticketAlertPreferencesQueryOptions, ticketAlertQueryKeys, userTicketAlertSubscriptionsQueryOptions } from "../../data/ticketAlerts";
import { DEFAULT_TICKET_ALERT_CRITERIA, resolveTicketAlertCriteria } from "@kartiseret/contracts/private-data";
import { useIsHydratingPreferences, useUserPreferencesStore } from "../../stores/userPreferencesStore";
import { useIsMutating, useMutation, useQuery } from "@tanstack/react-query";
import { usePublicationRevision } from "../../hooks/usePublicationRevision";
import { usePublicRenderClock } from "../../contexts/PublicRenderClock";
import { normalizeTicketAlertTmdbId } from "../../domain/ticketAlerts";
import { getShowtimeSelectionPath } from "../../data/publicRoutes.js";
import { Bell, Check, LoaderCircle, Ticket } from "lucide-react";
import { localizePathname } from "../../i18n/localeRouting";
import { requestAuthMenuOpen } from "../../lib/authMenu";
import type { Movie } from "../../data/movieCatalog";
import { useShallow } from "zustand/react/shallow";
import { useEffect, type ReactNode } from "react";
import { useLocale } from "../../i18n/locale";

type TicketAlertControlProps = {
  movie: Movie;
};

function TicketAlertBellIcon({ checked }: { checked: boolean }) {
  return (
    <span className="ticket-alert-bell" aria-hidden="true">
      <Bell className="ticket-alert-icon" />
      {checked ? <Check className="ticket-alert-bell-check" /> : null}
    </span>
  );
}

export function TicketAlertControl({ movie }: TicketAlertControlProps) {
  usePublicationRevision();
  const { userId, loading } = useUserPreferencesStore(
    useShallow((state) => ({
      userId: state.user?.id ?? null,
      loading: state.loading,
    })),
  );

  // A public snapshot can say "loaded" before the session and saved city are known.
  const preferencesLoading = useIsHydratingPreferences() || loading;

  return (
    <TicketAlertControlContent
      key={JSON.stringify([movie.tmdbId, userId, preferencesLoading])}
      movie={movie}
      userId={userId}
      preferencesLoading={preferencesLoading}
    />
  );
}

function TicketAlertControlContent({
  movie,
  userId,
  preferencesLoading,
}: TicketAlertControlProps & {
  userId: string | null;
  preferencesLoading: boolean;
}) {
  const tmdbId = normalizeTicketAlertTmdbId(movie.tmdbId);
  const subscriptionsQuery = useQuery({
    ...userTicketAlertSubscriptionsQueryOptions(userId),
    enabled: Boolean(userId) && !preferencesLoading,
  });
  const preferencesQuery = useQuery({
    ...ticketAlertPreferencesQueryOptions(userId),
    enabled: Boolean(userId) && !preferencesLoading,
  });
  const mutation = useMutation(ticketAlertMutationOptions(userId, tmdbId));
  const pending =
    useIsMutating({
      mutationKey: ticketAlertQueryKeys.change(userId, tmdbId),
      exact: true,
    }) > 0;
  const subscription = selectUserTicketAlert(subscriptionsQuery.data, tmdbId);
  const preferredCity = useUserPreferencesStore(
    (state) => state.preferences.location,
  );
  const criteriaDefaults =
    preferencesQuery.data ?? DEFAULT_TICKET_ALERT_CRITERIA;
  const criteria = resolveTicketAlertCriteria(
    criteriaDefaults,
    subscription?.criteriaOverrides,
    preferredCity,
  );
  const completedCities = subscription?.completedCities ?? [];
  const waitingOnAccount =
    preferencesLoading ||
    Boolean(userId && (!subscriptionsQuery.data || !preferencesQuery.data));
  const outstanding =
    subscription &&
    criteria.notificationMode === "first_per_city" &&
    (criteria.cities ?? []).some((city) => !completedCities.includes(city));
  const needsTargets = !waitingOnAccount && !outstanding;
  const { cinemaDate, include } = usePublicRenderClock();
  const availabilityQuery = useQuery({
    ...ticketTargetsQueryOptions(tmdbId, userId, criteria, cinemaDate),
    enabled: needsTargets,
  });
  const targets = needsTargets ? (availabilityQuery.data ?? []) : [];
  const expired = targets.some((row) => !include(row.date, row.showtime));
  const refreshTargets = availabilityQuery.refetch;
  useEffect(() => {
    if (expired) void refreshTargets({ cancelRefetch: false });
  }, [expired, refreshTargets]);
  const availableCities = targets.map((x) => x.city);
  const hasCitiesLeft =
    criteria.notificationMode === "first_per_city" &&
    (criteria.cities ?? []).some(
      (city) =>
        !(subscription ? completedCities : availableCities).includes(city),
    );
  const complete =
    criteria.notificationMode === "first_per_city"
      ? Boolean(subscription && !hasCitiesLeft)
      : completedCities.length > 0 || Boolean(subscription?.notifiedAt);
  const loadFailed =
    (needsTargets &&
      availabilityQuery.isError &&
      (!availabilityQuery.data || expired)) ||
    expired ||
    (Boolean(userId) &&
      subscriptionsQuery.isError &&
      !subscriptionsQuery.data) ||
    (Boolean(userId) && preferencesQuery.isError && !preferencesQuery.data);
  const state = {
    availability:
      hasCitiesLeft || expired
        ? null
        : ticketNavigation(targets, criteria, movie.movieCode),
    loading:
      preferencesLoading ||
      (needsTargets &&
        (availabilityQuery.isPending ||
          (expired && availabilityQuery.isFetching))) ||
      (Boolean(userId) && subscriptionsQuery.isPending) ||
      (Boolean(userId) && preferencesQuery.isPending),
    pending,
    subscribed: Boolean(subscription && !complete),
    notified: complete,
    error:
      mutation.error?.message ??
      (needsTargets ? availabilityQuery.error?.message : null) ??
      (userId
        ? (subscriptionsQuery.error?.message ?? preferencesQuery.error?.message)
        : null),
  };
  const { language, t, cityName, movieTitle } = useLocale();
  const showtimeRouteQuery = useQuery({
    queryKey: [
      "public-route",
      "ticket-alert-share",
      state.availability?.shareState ?? "showtimes",
    ],
    queryFn: async () =>
      state.availability?.shareState
        ? getShowtimeSelectionPath(state.availability.shareState)
        : "/showtimes",
    enabled: Boolean(state.availability),
    staleTime: 5 * 60_000,
    gcTime: 60 * 60_000,
    retry: false,
  });

  const handleAccountToggle = () => {
    if (!userId || state.loading || pending || state.notified) {
      return;
    }
    mutation.mutate(
      state.subscribed ? { action: "cancel" } : { action: "subscribe" },
    );
  };

  let control: ReactNode;
  let hint: string;

  if (state.loading || preferencesLoading) {
    control = (
      <button className="ticket-alert-button" type="button" disabled>
        <LoaderCircle className="ticket-alert-icon is-spinning" aria-hidden />
        {t("Checking tickets…")}
      </button>
    );
    hint = "Checking ticket availability.";
  } else if (loadFailed) {
    control = (
      <button
        className="ticket-alert-button"
        type="button"
        onClick={() => {
          if (needsTargets) void availabilityQuery.refetch();
          if (userId) {
            if (subscriptionsQuery.isError) void subscriptionsQuery.refetch();
            if (preferencesQuery.isError) void preferencesQuery.refetch();
          }
        }}
      >
        {t("Retry checking tickets")}
      </button>
    );
    hint = "Ticket alerts are temporarily unavailable.";
  } else if (state.availability && !hasCitiesLeft) {
    control = showtimeRouteQuery.data ? (
      <a
        className="ticket-alert-button ticket-alert-button--available"
        href={localizePathname(showtimeRouteQuery.data, language)}
      >
        <Ticket className="ticket-alert-icon" aria-hidden />
        {t("View showtimes")}
      </a>
    ) : (
      <button className="ticket-alert-button" type="button" disabled>
        <Ticket className="ticket-alert-icon" aria-hidden />
        {showtimeRouteQuery.isError
          ? t("Showtimes link unavailable")
          : t("Preparing showtimes link…")}
      </button>
    );
    const city = cityName(state.availability.city);
    hint = t("Tickets are available in {city}.").replace("{city}", () => city);
  } else if (state.notified) {
    control = (
      <button className="ticket-alert-button is-active" type="button" disabled>
        <TicketAlertBellIcon checked />
        {t("Alert sent")}
      </button>
    );
    hint = "Your selected ticket availability alerts are complete.";
  } else if (!userId) {
    control = (
      <button
        className="ticket-alert-button"
        type="button"
        aria-label={t(
          "Create an account to get a ticket alert for {movie}",
        ).replace("{movie}", () => movieTitle(movie))}
        onClick={requestAuthMenuOpen}
      >
        <TicketAlertBellIcon checked={false} />
        {t("Notify me")}
      </button>
    );
    hint = "Create an account or log in to receive a ticket alert.";
  } else {
    control = (
      <button
        className={`ticket-alert-button${state.subscribed ? " is-active" : ""}`}
        type="button"
        aria-label={
          state.subscribed
            ? t("Cancel ticket alert for {movie}").replace("{movie}", () =>
                movieTitle(movie))
            : t("Notify me when tickets for {movie} go on sale").replace(
                "{movie}",
                () => movieTitle(movie),
              )
        }
        aria-pressed={state.subscribed}
        disabled={state.pending}
        onClick={() => {
          void handleAccountToggle();
        }}
      >
        {state.pending ? (
          <LoaderCircle className="ticket-alert-icon is-spinning" aria-hidden />
        ) : (
          <TicketAlertBellIcon checked={state.subscribed} />
        )}
        {state.pending
          ? t("Saving…")
          : state.subscribed
            ? t("Email alert on")
            : t("Notify me")}
      </button>
    );
    hint =
      criteria.notificationMode === "first_per_city"
        ? state.subscribed
          ? "Watching remaining selected cities. Click to cancel."
          : "Get an alert when tickets first appear in each remaining selected city."
        : state.subscribed
          ? "We’ll alert you when tickets first appear in a selected city. Click to cancel."
          : "Get one alert when tickets first appear in your selected cities.";
  }

  return (
    <div
      className="ticket-alert-control"
      data-movie-scroller-swipe-ignore="true"
    >
      {control}
      <p className="ticket-alert-hint" aria-live="polite">
        {t(hint)}
      </p>
      {state.error ? (
        <p className="ticket-alert-error" role="alert">
          {language === "he"
            ? t("Ticket alerts are temporarily unavailable.")
            : state.error}
        </p>
      ) : null}
    </div>
  );
}
