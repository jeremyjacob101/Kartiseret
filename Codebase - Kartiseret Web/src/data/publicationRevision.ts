import { queryClient as browserQueryClient } from "../lib/queryClient.js";
import type { QueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "./apiClient.js";

const revisions = new WeakMap<object, string>();

export function tagPublication<T extends object>(
  value: T,
  revision: string,
): T {
  revisions.set(value, revision);
  return value;
}
export function publicationOf(value: object): string | undefined {
  return revisions.get(value);
}
export const publicCinemaKey = (
  cinemaId: string | undefined,
  revision: string | undefined,
) => ["publicCinema", cinemaId, revision] as const;
export const publicPagePublicationKey = ["publicPagePublication"] as const;

export function currentPublicationRevision(
  queryClient: QueryClient = browserQueryClient,
): string | undefined {
  return (
    queryClient.getQueryData<{ publicationRevision?: string }>([
      "movieCatalog",
      "collections",
      "nowPlaying",
    ])?.publicationRevision ?? clientPublicationFallback(queryClient)
  );
}
function clientPublicationFallback(queryClient: QueryClient) {
  return (
    queryClient.getQueryData<string>(publicPagePublicationKey) ??
    queryClient.getQueryData<{ publicationRevision?: string }>([
      "movieCatalog",
      "collections",
      "comingSoon",
    ])?.publicationRevision
  );
}

export function assertPublication(
  value: object,
  expected = currentPublicationRevision(),
): void {
  const revision = publicationOf(value);
  if (revision !== undefined && expected !== undefined && revision !== expected)
    throw new ApiRequestError(
      409,
      "publication_changed",
      "Published data changed. Reload the catalog.",
    );
}
export async function refreshPublicationCollections(
  queryClient: QueryClient = browserQueryClient,
): Promise<void> {
  const collections = queryClient
    .getQueryCache()
    .findAll({ queryKey: ["movieCatalog", "collections"] });
  await Promise.all(
    collections.map((query) =>
      queryClient.fetchQuery({
        ...query.options,
        queryKey: query.queryKey,
        staleTime: 0,
      })),
  );
}
