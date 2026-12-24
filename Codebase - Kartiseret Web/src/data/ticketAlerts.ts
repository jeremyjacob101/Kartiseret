import { matchesTicketAlertCriteria, subscriptionsResponseSchema, subscriptionChangeResponseSchema, ticketAlertPreferencesResponseSchema, type TicketAlertCriteria, type TicketAlertCriteriaOverride } from "@kartiseret/contracts/private-data";
import { ticketAlertChangeSchema, ticketAlertShowtimePageSchema, ticketAlertShowtimeRowSchema, type TicketAlertChange, type TicketAlertShowtime, type UserTicketAlertSubscription } from "./ticketAlertSchemas";
import { filterMaskFromUnchecked, getJerusalemCinemaDate, type MovieShowtimeShareState } from "@kartiseret/contracts/showtime-links";
import { isoDateStringSchema, movieCodeSchema, parseBoundary } from "@kartiseret/contracts/runtime";
import { mutationOptions, queryOptions, skipToken, type QueryClient } from "@tanstack/react-query";
import { getShowtimeSortValue, shouldIncludeShowtime } from "@kartiseret/contracts/showtime-day";
import { ticketAvailabilityResponseSchema } from "@kartiseret/contracts/public-data";
import { applicationIdentitySchema } from "@kartiseret/contracts/private-data";
import { normalizeTicketAlertTmdbId } from "../domain/ticketAlerts";

const userIdSchema = applicationIdentitySchema.shape.id;
import { privateApiResponse } from "./privateApi";
import { queryClient } from "../lib/queryClient";
import { movieTargetsResponseSchema } from "@kartiseret/contracts/ticket-summary";
import { getPublicationResponse, isUnsupportedRead, ApiRequestError } from "./apiClient";
import { currentPublicationRevision, refreshPublicationCollections } from "./publicationRevision.js";
import type { z } from "zod";

export type { UserTicketAlertSubscription } from "./ticketAlertSchemas";

const TICKET_ALERT_STALE_TIME = 60 * 1000;
const TICKET_ALERT_GC_TIME = 5 * 60 * 1000;

export type TicketAlertShowtimeRow = {
  id?: string | number | null;
  tmdb_id?: string | number | null;
  screening_city?: string | null;
  date_of_showing?: string | null;
  showtime?: string | null;
  cinema?: string | null;
  english_href?: string | null;
  hebrew_href?: string | null;
  screening_type?: string | null;
  screening_tech?: string | null;
  dub_language?: string | null;
};
export type TicketAlertAvailability = TicketAlertShowtime & {
  shareState: MovieShowtimeShareState | null;
};

type TicketAlertChangeResult =

    | { kind: "available" }
    | { kind: "account"; subscription: UserTicketAlertSubscription | null };

export const ticketAlertQueryKeys = {
  all: ["ticketAlerts"] as const,
  availabilities: () => ["ticketAlerts", "availability"] as const,
  subscriptions: (userId: string | null) =>
    ["ticketAlerts", "subscriptions", userId] as const,
  preferencesChange: (userId: string | null) =>
    ["ticketAlerts", "preferencesChange", userId] as const,
  preferences: (userId: string | null) =>
    ["ticketAlerts", "preferences", userId] as const,
  availability: (tmdbId: string, cinemaDate: string) =>
    [
      "ticketAlerts",
      "availability",
      {
        ...(currentPublicationRevision() === undefined
          ? {}
          : { publicationRevision: currentPublicationRevision() }),
        tmdbId: normalizeTicketAlertTmdbId(tmdbId),
        cinemaDate: parseBoundary(
          isoDateStringSchema,
          cinemaDate,
          "ticket alert cinema date",
        ),
      },
    ] as const,
  change: (userId: string | null, tmdbId: string) =>
    [
      "ticketAlerts",
      "change",
      userId,
      normalizeTicketAlertTmdbId(tmdbId),
    ] as const,
  criteriaChange: (userId: string | null, tmdbId: string) =>
    [
      "ticketAlerts",
      "criteriaChange",
      userId,
      normalizeTicketAlertTmdbId(tmdbId),
    ] as const,
};

export function getValidTicketHref(
  row:
    | Pick<TicketAlertShowtime, "ticketHref">
    | Pick<TicketAlertShowtimeRow, "english_href" | "hebrew_href">,
): string | null {
  if ("ticketHref" in row) {
    return row.ticketHref || null;
  }

  const result = ticketAlertShowtimeRowSchema.safeParse(row);
  return result.success ? result.data.ticketHref : null;
}

type SelectedTicketShowtime = TicketAlertShowtime;

function compareSelectedShowtimes(
  left: SelectedTicketShowtime,
  right: SelectedTicketShowtime,
): number {
  return (
    left.date.localeCompare(right.date) ||
    getShowtimeSortValue(left.time) - getShowtimeSortValue(right.time) ||
    left.city.localeCompare(right.city) ||
    left.cinema.localeCompare(right.cinema) ||
    left.ticketHref.localeCompare(right.ticketHref)
  );
}

export function selectTicketAlertShowtime(
  rows: readonly (TicketAlertShowtime | TicketAlertShowtimeRow)[],
  criteria: TicketAlertCriteria,
  instant: Date = new Date(),
): SelectedTicketShowtime | null {
  let earliestAnywhere: SelectedTicketShowtime | null = null;

  for (const candidateRow of rows) {
    const row =
      "city" in candidateRow && "ticketHref" in candidateRow
        ? candidateRow
        : (() => {
            const result = ticketAlertShowtimeRowSchema.safeParse(candidateRow);
            return result.success ? result.data : null;
          })();
    if (!row) continue;
    if (!shouldIncludeShowtime(row.date, row.time, instant)) {
      continue;
    }
    if (
      !matchesTicketAlertCriteria(
        {
          city: row.city,
          time: row.time,
          screeningTech: row.screeningTech,
          screeningType: row.screeningType,
          dubLanguage: row.dubLanguage,
        },
        criteria,
      )
    )
      continue;

    const candidate: SelectedTicketShowtime = {
      city: row.city,
      cinema: row.cinema,
      date: row.date,
      time: row.time,
      ticketHref: row.ticketHref,
      screeningTech: row.screeningTech,
      screeningType: row.screeningType,
      dubLanguage: row.dubLanguage,
    };

    if (
      !earliestAnywhere ||
      compareSelectedShowtimes(candidate, earliestAnywhere) < 0
    ) {
      earliestAnywhere = candidate;
    }
  }

  return earliestAnywhere;
}

export function selectTicketAlertAvailability(
  rows: readonly (TicketAlertShowtime | TicketAlertShowtimeRow)[],
  criteria: TicketAlertCriteria,
  movieCode?: string,
  instant: Date = new Date(),
): TicketAlertAvailability | null {
  const showtime = selectTicketAlertShowtime(rows, criteria, instant);
  const movieCodeResult = movieCodeSchema.safeParse(movieCode);
  return showtime
    ? {
        ...showtime,
        shareState: movieCodeResult.success
          ? {
              movieCode: movieCodeResult.data,
              city: showtime.city,
              date: showtime.date,
              filterMask: filterMaskFromUnchecked(criteria.filters),
              excludedCinemaIds: [],
            }
          : null,
      }
    : null;
}

async function fetchLinkedShowtimeRows(
  tmdbId: string,
  cinemaDate: string,
  signal: AbortSignal,
  publicationRevision?: string,
): Promise<TicketAlertShowtime[]> {
  const params = new URLSearchParams({ tmdbId, fromDate: cinemaDate });
  let response;
  try {
    ({ response } = await getPublicationResponse(
      `/api/v1/ticket-availability?${params.toString()}`,
      ticketAvailabilityResponseSchema,
      signal,
      publicationRevision,
    ));
  } catch (error) {
    if (
      error instanceof ApiRequestError &&
      error.code === "publication_changed"
    )
      await refreshPublicationCollections();
    throw error;
  }
  const rawRows = response.data.showtimes.map((row) => ({
    screening_city: row.screeningCity,
    date_of_showing: row.dateOfShowing,
    cinema: row.cinema,
    showtime: row.showtime,
    english_href: row.englishHref,
    hebrew_href: row.hebrewHref,
    screening_type: row.screeningType,
    screening_tech: row.screeningTech,
    dub_language: row.dubLanguage,
  }));
  return parseBoundary(
    ticketAlertShowtimePageSchema,
    rawRows,
    "ticket availability response",
  ).filter((row): row is TicketAlertShowtime => row !== null);
}

async function fetchUserTicketAlertSubscriptions(
  userId: string,
  signal: AbortSignal,
): Promise<UserTicketAlertSubscription[]> {
  const validatedUserId = parseBoundary(
    userIdSchema,
    userId,
    "ticket alert user ID",
  );
  const alerts: UserTicketAlertSubscription[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const response: z.output<typeof subscriptionsResponseSchema> =
      await privateApiResponse(
        `/api/v1/ticket-alerts?offset=${offset}`,
        subscriptionsResponseSchema,
        { userId: validatedUserId, signal },
      );
    alerts.push(...response.data.subscriptions);
    offset = response.data.nextOffset;
  }
  return alerts;
}

async function fetchUserTicketAlertPreferences(
  userId: string,
  signal: AbortSignal,
): Promise<TicketAlertCriteria> {
  const validatedUserId = parseBoundary(
    userIdSchema,
    userId,
    "ticket alert user ID",
  );
  const response = await privateApiResponse(
    "/api/v1/ticket-alerts/preferences",
    ticketAlertPreferencesResponseSchema,
    { userId: validatedUserId, signal },
  );
  return response.data.preferences;
}

export function ticketAlertAvailabilityQueryOptions(
  tmdbId: string,
  cinemaDate = getJerusalemCinemaDate(),
) {
  const publicationRevision = currentPublicationRevision();
  const normalizedTmdbId = normalizeTicketAlertTmdbId(tmdbId);
  const normalizedCinemaDate = parseBoundary(
    isoDateStringSchema,
    cinemaDate,
    "ticket alert cinema date",
  );
  return queryOptions({
    queryKey: ticketAlertQueryKeys.availability(
      normalizedTmdbId,
      normalizedCinemaDate,
    ),
    queryFn: ({ signal }) =>
      fetchLinkedShowtimeRows(
        normalizedTmdbId,
        normalizedCinemaDate,
        signal,
        publicationRevision,
      ),
    retry: (count, error) =>
      !(
        error instanceof ApiRequestError && error.code === "publication_changed"
      ) && count < 1,
    staleTime: TICKET_ALERT_STALE_TIME,
    gcTime: TICKET_ALERT_GC_TIME,
  });
}

type TicketTarget = { city: string; date: string; showtime: string };

export function ticketTargetsQueryOptions(
  movieId: string,
  userId: string | null,
  criteria: TicketAlertCriteria,
  fromDate = getJerusalemCinemaDate(),
  compact = true,
) {
  const tmdbId = normalizeTicketAlertTmdbId(movieId);
  const revision = currentPublicationRevision();
  const cities = criteria.cities ?? [];
  return queryOptions({
    queryKey: [
      ...ticketAlertQueryKeys.availability(tmdbId, fromDate),
      userId,
      criteria,
      compact,
    ] as const,
    queryFn: async ({ signal }): Promise<TicketTarget[]> => {
      if (!cities.length) return [];
      if (compact) {
        try {
          const { response } = await getPublicationResponse(
            "/api/v2/ticket-availability/discover",
            movieTargetsResponseSchema,
            signal,
            revision,
            {
              kind: "status",
              client: "web",
              tmdbId,
              fromDate,
              alert: criteria,
            },
          );
          const { targets } = response.data;
          if (
            new Set(targets.map((x) => x.city)).size !== targets.length ||
            targets.some(
              (x) =>
                !cities.some((city) => city === x.city) || x.date < fromDate,
            )
          )
            throw new ApiRequestError(
              502,
              "invalid_response",
              "Invalid ticket targets.",
            );
          return targets;
        } catch (error) {
          if (
            error instanceof ApiRequestError &&
            error.code === "publication_changed"
          )
            await refreshPublicationCollections();
          if (!isUnsupportedRead(error)) throw error;
          signal.throwIfAborted();
        }
      }
      const rows = await fetchLinkedShowtimeRows(
        tmdbId,
        fromDate,
        signal,
        revision,
      );
      return cities.flatMap((city) => {
        const row = selectTicketAlertShowtime(rows, {
          ...criteria,
          cities: [city],
        });
        return row ? [{ city, date: row.date, showtime: row.time }] : [];
      });
    },
    retry: (count, error) =>
      !(
        error instanceof ApiRequestError && error.code === "publication_changed"
      ) && count < 1,
    staleTime: TICKET_ALERT_STALE_TIME,
    gcTime: TICKET_ALERT_STALE_TIME,
  });
}

// The control only consumes city and date. Cinema and URL ties within the
// winning city produce the same share code.
export function ticketNavigation(
  targets: readonly TicketTarget[],
  criteria: TicketAlertCriteria,
  movieCode?: string,
) {
  const first = [...targets].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      getShowtimeSortValue(a.showtime) - getShowtimeSortValue(b.showtime) ||
      a.city.localeCompare(b.city),
  )[0];
  const code = movieCodeSchema.safeParse(movieCode);
  return first
    ? {
        city: first.city,
        shareState: code.success
          ? {
              movieCode: code.data,
              city: first.city,
              date: first.date,
              filterMask: filterMaskFromUnchecked(criteria.filters),
              excludedCinemaIds: [],
            }
          : null,
      }
    : null;
}

export function userTicketAlertSubscriptionsQueryOptions(
  userId: string | null,
) {
  const normalizedUserId = userId
    ? parseBoundary(userIdSchema, userId, "ticket alert user ID")
    : null;
  return queryOptions({
    queryKey: ticketAlertQueryKeys.subscriptions(normalizedUserId),
    queryFn: normalizedUserId
      ? ({ signal }) =>
          fetchUserTicketAlertSubscriptions(normalizedUserId, signal)
      : skipToken,
    staleTime: TICKET_ALERT_STALE_TIME,
    gcTime: TICKET_ALERT_GC_TIME,
  });
}

export function ticketAlertPreferencesQueryOptions(userId: string | null) {
  const normalizedUserId = userId
    ? parseBoundary(userIdSchema, userId, "ticket alert user ID")
    : null;
  return queryOptions({
    queryKey: ticketAlertQueryKeys.preferences(normalizedUserId),
    queryFn: normalizedUserId
      ? ({ signal }) =>
          fetchUserTicketAlertPreferences(normalizedUserId, signal)
      : skipToken,
    staleTime: TICKET_ALERT_STALE_TIME,
    gcTime: TICKET_ALERT_GC_TIME,
  });
}

export function selectUserTicketAlert(
  alerts: readonly UserTicketAlertSubscription[] | undefined,
  tmdbId: string,
): UserTicketAlertSubscription | null {
  const id = normalizeTicketAlertTmdbId(tmdbId);
  return alerts?.find((alert) => alert.tmdbId === id) ?? null;
}

export function mergeUserTicketAlert(
  alerts: readonly UserTicketAlertSubscription[],
  tmdbId: string,
  subscription: UserTicketAlertSubscription | null,
): UserTicketAlertSubscription[] {
  const id = normalizeTicketAlertTmdbId(tmdbId);
  const next = alerts.filter((alert) => alert.tmdbId !== id);
  if (subscription) {
    next.push(subscription);
  }
  return next.sort(
    (left, right) =>
      right.createdAt.localeCompare(left.createdAt) ||
      (BigInt(left.tmdbId) < BigInt(right.tmdbId)
        ? -1
        : BigInt(left.tmdbId) > BigInt(right.tmdbId)
          ? 1
          : 0),
  );
}

export function invalidateUserTicketAlertQueries(
  client: QueryClient,
  userId: string,
) {
  const validatedUserId = parseBoundary(
    userIdSchema,
    userId,
    "ticket alert user ID",
  );
  return client.invalidateQueries({
    queryKey: ticketAlertQueryKeys.subscriptions(validatedUserId),
    exact: true,
  });
}

async function changeTicketAlert(
  client: QueryClient,
  userId: string | null,
  tmdbId: string,
  change: TicketAlertChange,
): Promise<TicketAlertChangeResult> {
  const validatedUserId = userId
    ? parseBoundary(userIdSchema, userId, "ticket alert user ID")
    : null;
  const parsedChange = parseBoundary(
    ticketAlertChangeSchema,
    change,
    "ticket alert mutation input",
  );
  void client;
  if (!validatedUserId)
    throw new Error("Create an account or log in to manage ticket alerts.");
  const id = normalizeTicketAlertTmdbId(tmdbId);
  const response = await privateApiResponse(
    parsedChange.action === "cancel"
      ? `/api/v1/ticket-alerts/${id}`
      : "/api/v1/ticket-alerts",
    subscriptionChangeResponseSchema,
    {
      method: parsedChange.action === "cancel" ? "DELETE" : "POST",
      userId: validatedUserId,
      ...(parsedChange.action === "subscribe" ? { body: { tmdbId: id } } : {}),
    },
  );
  return response.data;
}

export function ticketAlertMutationOptions(
  userId: string | null,
  tmdbId: string,
  client: QueryClient = queryClient,
) {
  const id = normalizeTicketAlertTmdbId(tmdbId);
  const mutationKey = ticketAlertQueryKeys.change(userId, id);
  return mutationOptions({
    mutationKey,
    scope: { id: JSON.stringify(mutationKey) },
    retry: false,
    mutationFn: (change: TicketAlertChange) =>
      changeTicketAlert(client, userId, id, change),
    onSuccess: async (result) => {
      if (result.kind === "available") {
        await client.invalidateQueries({
          queryKey: ticketAlertQueryKeys.availabilities(),
        });
      }
      if (result.kind === "account" && userId) {
        const validatedUserId = parseBoundary(
          userIdSchema,
          userId,
          "ticket alert user ID",
        );
        const queryKey = ticketAlertQueryKeys.subscriptions(validatedUserId);
        await client.cancelQueries({ queryKey, exact: true });
        client.setQueryData<UserTicketAlertSubscription[]>(queryKey, (
          current,
        ) =>
          current
            ? mergeUserTicketAlert(current, id, result.subscription)
            : undefined);
        await invalidateUserTicketAlertQueries(client, validatedUserId);
      }
    },
  });
}

export function ticketAlertPreferencesMutationOptions(
  userId: string | null,
  client: QueryClient = queryClient,
) {
  const validatedUserId = userId
    ? parseBoundary(userIdSchema, userId, "ticket alert user ID")
    : null;
  const mutationKey = ticketAlertQueryKeys.preferencesChange(validatedUserId);
  return mutationOptions({
    mutationKey,
    scope: { id: JSON.stringify(mutationKey) },
    retry: false,
    mutationFn: async (preferences: TicketAlertCriteria) => {
      if (!validatedUserId)
        throw new Error("Log in to update ticket alert preferences.");
      const response = await privateApiResponse(
        "/api/v1/ticket-alerts/preferences",
        ticketAlertPreferencesResponseSchema,
        { method: "PATCH", userId: validatedUserId, body: preferences },
      );
      return response.data.preferences;
    },
    onSuccess: async (preferences) => {
      if (!validatedUserId) return;
      const queryKey = ticketAlertQueryKeys.preferences(validatedUserId);
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueryData(queryKey, preferences);
      await client.invalidateQueries({
        queryKey: ticketAlertQueryKeys.subscriptions(validatedUserId),
        exact: true,
      });
    },
  });
}

export function ticketAlertCriteriaMutationOptions(
  userId: string | null,
  tmdbId: string,
  client: QueryClient = queryClient,
) {
  const validatedUserId = userId
    ? parseBoundary(userIdSchema, userId, "ticket alert user ID")
    : null;
  const id = normalizeTicketAlertTmdbId(tmdbId);
  const mutationKey = ticketAlertQueryKeys.criteriaChange(validatedUserId, id);
  return mutationOptions({
    mutationKey,
    scope: { id: JSON.stringify(mutationKey) },
    retry: false,
    mutationFn: async (criteriaOverrides: TicketAlertCriteriaOverride) => {
      if (!validatedUserId)
        throw new Error("Log in to update ticket alert criteria.");
      const response = await privateApiResponse(
        `/api/v1/ticket-alerts/${id}/criteria`,
        subscriptionChangeResponseSchema,
        {
          method: "PATCH",
          userId: validatedUserId,
          body: { criteriaOverrides },
        },
      );
      return response.data;
    },
    onSuccess: async (result) => {
      if (!validatedUserId || result.kind !== "account") return;
      const queryKey = ticketAlertQueryKeys.subscriptions(validatedUserId);
      await client.cancelQueries({ queryKey, exact: true });
      // Editing an existing alert must not reorder rows under the pointer.
      const updated = result.subscription;
      client.setQueryData<UserTicketAlertSubscription[]>(queryKey, (current) =>
        updated
          ? current?.map((item) => (item.tmdbId === id ? updated : item))
          : current?.filter((item) => item.tmdbId !== id));
      await invalidateUserTicketAlertQueries(client, validatedUserId);
    },
  });
}
