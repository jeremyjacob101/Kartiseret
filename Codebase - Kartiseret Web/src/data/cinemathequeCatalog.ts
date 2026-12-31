import { PROGRAM_LINKS_HEADER, publicCinemathequeResponseSchema, type PublicCinemathequeData } from "@kartiseret/contracts/public-data";
import { directMoviePageKey, movieCatalogQueryKeys, fixedAppDateString, SHOWTIME_WINDOW_DAY_COUNT } from "./movieCatalog.js";
import { currentPublicationRevision, refreshPublicationCollections, tagPublication } from "./publicationRevision.js";
import { getPublicationResponse, ApiRequestError } from "./apiClient.js";
import { addCalendarDays } from "@kartiseret/contracts/showtime-links";
import type { AppLocation } from "../prefs/definitions/locations.js";
import { queryOptions } from "@tanstack/react-query";

const CINEMATHEQUE_STALE_TIME = 60 * 1000;
const CINEMATHEQUE_GC_TIME = 30 * 60 * 1000;

export type CinemathequeData = PublicCinemathequeData & {
  publicationRevision: string;
  compactProgram?: true;
};

export const cinemathequeQueryKeys = {
  all: ["cinematheques"] as const,
  data: (
    city: AppLocation | null,
    publicationRevision = currentPublicationRevision(),
    endDate?: string,
  ) =>
    [
      "cinematheques",
      {
        city: city ?? "nationwide",
        endDate: endDate ?? "open-ended",
        ...(publicationRevision === undefined ? {} : { publicationRevision }),
      },
    ] as const,
};

export function getCinemathequeDateRange(startDate = fixedAppDateString) {
  const endDate = addCalendarDays(startDate, SHOWTIME_WINDOW_DAY_COUNT - 1);
  if (endDate === null) {
    throw new Error("The cinematheque date range is invalid.");
  }

  return { startDate, endDate };
}

export function buildCinemathequeDateRange(
  startDate: string,
  endDate: string,
): string[] {
  const dates: string[] = [];
  let currentDate: string | null = startDate;

  while (currentDate !== null && currentDate <= endDate) {
    dates.push(currentDate);
    currentDate = addCalendarDays(currentDate, 1);
  }

  return dates;
}

export function cinemathequeQueryOptions(
  city: AppLocation | null,
  publicationRevision = currentPublicationRevision(),
  endDate?: string,
) {
  return queryOptions({
    queryKey: cinemathequeQueryKeys.data(city, publicationRevision, endDate),
    queryFn: async ({ signal, client }): Promise<CinemathequeData> => {
      const params = new URLSearchParams();
      if (city) params.set("city", city);
      params.set("startDate", fixedAppDateString);
      if (endDate) params.set("endDate", endDate);

      const requestLinks =
        city &&
        !endDate &&
        publicationRevision &&
        (["nowPlaying", "comingSoon"] as const).some(
          (mode) =>
            client.getQueryData<{ publicationRevision: string }>(
              movieCatalogQueryKeys.collection(mode),
            )?.publicationRevision !== publicationRevision,
        );
      try {
        const { response, revision } = await getPublicationResponse(
          `/api/v1/cinematheques?${params.toString()}`,
          publicCinemathequeResponseSchema,
          signal,
          publicationRevision,
          undefined,
          requestLinks ? { [PROGRAM_LINKS_HEADER]: "1" } : undefined,
        );
        signal.throwIfAborted();
        const { links, ...data } = response.data;
        if (requestLinks && links) {
          for (const link of links) {
            if (link.movie.movieCode)
              client.setQueryData(
                directMoviePageKey(link.movie.movieCode, revision),
                link,
              );
          }
        }
        tagPublication(response.data.movies, revision);
        tagPublication(response.data.showtimes, revision);
        const program: CinemathequeData = {
          ...data,
          ...(requestLinks && links ? { compactProgram: true as const } : {}),
          publicationRevision: revision,
        };
        // A client-only visit can render the city before the catalogs reveal
        // its revision. Keep the same posters mounted when the keys converge.
        if (city && !endDate && publicationRevision === undefined) {
          const key = cinemathequeQueryKeys.data(city, revision);
          if (!client.getQueryState(key)) {
            // Failed code lookups still need a refresh on the pinned read.
            client.setQueryData(
              key,
              program,
              data.movieCodesStatus === "failed" ? { updatedAt: 0 } : undefined,
            );
          }
        }
        return program;
      } catch (error) {
        if (
          error instanceof ApiRequestError &&
          error.code === "publication_changed"
        ) {
          await refreshPublicationCollections();
        }
        throw error;
      }
    },
    retry: (count, error) =>
      !(
        error instanceof ApiRequestError && error.code === "publication_changed"
      ) && count < 1,
    staleTime: CINEMATHEQUE_STALE_TIME,
    gcTime: CINEMATHEQUE_GC_TIME,
  });
}

export function nationwideCinemathequeQueryOptions(
  endDate?: string,
  publicationRevision = currentPublicationRevision(),
) {
  return cinemathequeQueryOptions(null, publicationRevision, endDate);
}
