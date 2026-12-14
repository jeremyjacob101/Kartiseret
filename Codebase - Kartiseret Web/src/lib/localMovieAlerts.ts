import { DEFAULT_TICKET_ALERT_CRITERIA, comingSoonDateWatchCreateSchema, comingSoonDateWatchSchema, letterboxdSourceCreateSchema, letterboxdSourceSchema, subscriptionCreateSchema, subscriptionSchema, ticketAlertCriteriaSchema, ticketAlertCriteriaUpdateSchema, type LetterboxdSource, type Subscription } from "@kartiseret/contracts/private-data";
import { movieCollectionQueryOptions, type Movie } from "../data/movieCatalog";
import { queryClient } from "./queryClient";
import { z } from "zod";

// Only loaded for the signed-in dev:prod-data account. No private API calls.
const storageKey = "kartiseret.prod-data.movie-alerts.v1";
const stateSchema = z.object({
  subscriptions: z.array(subscriptionSchema),
  preferences: ticketAlertCriteriaSchema,
  watches: z.array(comingSoonDateWatchSchema),
  sources: z.array(letterboxdSourceSchema),
});

export function resetLocalAlerts() {
  localStorage.removeItem(storageKey);
  window.location.reload();
}

function subscription(tmdbId: string, movie?: Movie): Subscription {
  return {
    tmdbId,
    createdAt: new Date().toISOString(),
    notifiedAt: null,
    deliveryTitle: movie?.title ?? null,
    deliveryDate: movie?.releaseDate ?? null,
    criteriaOverrides: {},
    completedCities: [],
  };
}

function source(sourceUrl: string, count: number): LetterboxdSource {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    sourceUrl,
    sourceType: sourceUrl.endsWith("/watchlist/") ? "watchlist" : "list",
    createdAt: now,
    lastSyncAttemptAt: now,
    lastSuccessfulSyncAt: now,
    lastSyncError: null,
    filmCount: count,
    matchedFilmCount: count,
  };
}

function title(movie: Movie) {
  return {
    tmdbId: movie.tmdbId,
    title: movie.title.slice(0, 200),
    releaseYear: movie.year >= 1870 && movie.year <= 2200 ? movie.year : null,
    // The preview uses the catalog artwork directly instead of a TMDB path.
    posterPath: null,
  };
}

function seed(movies: Movie[]) {
  const now = new Date().toISOString();
  return stateSchema.parse({
    subscriptions: movies
      .slice(0, 3)
      .map((movie) => subscription(movie.tmdbId, movie)),
    preferences: DEFAULT_TICKET_ALERT_CRITERIA,
    watches: movies.slice(3, 5).map((movie, index) => {
      const date = index === 1 ? (movie.releaseDate ?? null) : null;
      return {
        ...title(movie),
        createdAt: now,
        comingSoonDate: date,
        notifiedAt: date ? now : null,
      };
    }),
    sources: [
      source("https://letterboxd.com/kartiseret_demo/watchlist/", 4),
      source("https://letterboxd.com/kartiseret_demo/list/movie-night/", 3),
    ],
  });
}

function readState() {
  const saved = localStorage.getItem(storageKey);
  if (!saved) return;
  try {
    return stateSchema.safeParse(JSON.parse(saved)).data;
  } catch {
    return;
  }
}

async function catalog() {
  const collections = await Promise.allSettled(
    (["comingSoon", "nowPlaying"] as const).map((mode) =>
      queryClient.ensureQueryData(movieCollectionQueryOptions(mode))),
  );
  const movies = collections.flatMap((result) =>
    result.status === "fulfilled" ? result.value.movies : []);
  return [
    ...new Map(
      movies
        .filter((movie) => movie.imageSrc)
        .map((movie) => [movie.tmdbId, movie]),
    ).values(),
  ];
}

const ok = (data: unknown) => Response.json({ data, error: null });
const invalid = (message = "Invalid local alert request.") =>
  Response.json(
    { data: null, error: { code: "invalid_request", message } },
    { status: 400 },
  );

export async function localAlertResponse(path: string, options: RequestInit) {
  const { pathname, searchParams } = new URL(path, location.origin);
  const method = options.method ?? "GET";
  const route = pathname.slice("/api/v1/".length);
  if (route === "tmdb/search" && method === "GET") {
    const query = searchParams.get("query")?.trim().toLowerCase();
    if (!query || query.length < 2) return ok({ titles: [] });
    const movies = await catalog();
    const watches = readState()?.watches;
    const titles = movies
      .filter(
        (movie) =>
          movie.title.toLowerCase().includes(query) ||
          movie.hebrewTitle?.toLowerCase().includes(query),
      )
      .slice(0, 20)
      .map((movie) => ({
        ...title(movie),
        // Simulate missing dates so any search result can be tracked.
        comingSoonDate:
          watches?.find((watch) => watch.tmdbId === movie.tmdbId)
            ?.comingSoonDate ?? null,
      }));
    return ok({ titles });
  }

  let state = readState();
  if (!state) {
    const movies = await catalog();
    if (!movies.length)
      return invalid("Movie catalog unavailable. Reload to try again.");
    // Multiple panels can finish loading the same catalog together.
    state = readState() ?? seed(movies);
    localStorage.setItem(storageKey, JSON.stringify(state));
  }
  const save = (data: unknown) => {
    localStorage.setItem(storageKey, JSON.stringify(state));
    return ok(data);
  };
  let body: unknown;
  if (typeof options.body === "string") {
    try {
      body = JSON.parse(options.body);
    } catch {
      return invalid();
    }
  }

  if (route === "ticket-alerts/preferences") {
    if (method === "GET") return ok({ preferences: state.preferences });
    if (method === "PATCH") {
      const input = ticketAlertCriteriaSchema.safeParse(body);
      if (!input.success) return invalid();
      state.preferences = input.data;
      return save({ preferences: state.preferences });
    }
  }
  if (route === "ticket-alerts") {
    if (method === "GET")
      return ok({ subscriptions: state.subscriptions, nextOffset: null });
    if (method === "POST") {
      const input = subscriptionCreateSchema.safeParse(body);
      if (!input.success) return invalid();
      const id = input.data.tmdbId;
      const existing = state.subscriptions.find((item) => item.tmdbId === id);
      const alert = existing ?? subscription(id);
      if (!existing) state.subscriptions.unshift(alert);
      return save({ kind: "account", subscription: alert });
    }
  }
  const ticket = /^ticket-alerts\/(\d+)(\/criteria)?$/.exec(route);
  if (ticket && !ticket[2] && method === "DELETE") {
    state.subscriptions = state.subscriptions.filter(
      (item) => item.tmdbId !== ticket[1],
    );
    return save({ kind: "account", subscription: null });
  }
  if (ticket?.[2] && method === "PATCH") {
    const alert = state.subscriptions.find((item) => item.tmdbId === ticket[1]);
    const input = ticketAlertCriteriaUpdateSchema.safeParse(body);
    if (!alert || !input.success) return invalid();
    alert.criteriaOverrides = input.data.criteriaOverrides;
    return save({ kind: "account", subscription: alert });
  }
  if (route === "coming-soon-watches") {
    if (method === "GET") return ok({ watches: state.watches });
    if (method === "POST") {
      const input = comingSoonDateWatchCreateSchema.safeParse(body);
      if (!input.success) return invalid();
      const existing = state.watches.find(
        (item) => item.tmdbId === input.data.tmdbId,
      );
      const watch = existing ?? {
        ...input.data,
        createdAt: new Date().toISOString(),
        notifiedAt: null,
        comingSoonDate: null,
      };
      if (!existing) state.watches.unshift(watch);
      return save({ kind: "watching", watch });
    }
  }
  const date = /^coming-soon-watches\/(\d+)$/.exec(route);
  if (date && method === "DELETE") {
    state.watches = state.watches.filter((item) => item.tmdbId !== date[1]);
    return save({ removed: true });
  }
  if (route === "letterboxd-sources") {
    if (method === "GET") return ok({ sources: state.sources });
    if (method === "POST") {
      const input = letterboxdSourceCreateSchema.safeParse(body);
      const url = input.success
        ? input.data.sourceUrl.replace(/\/?$/, "/")
        : "";
      if (
        !/^https:\/\/(?:(?:www\.)?letterboxd\.com\/[\w-]+\/(?:watchlist|list\/[\w-]+(?:\/share\/[\w-]+)?)|boxd\.it\/[\w$-]+)\/$/.test(
          url,
        )
      )
        return invalid("Enter a public Letterboxd watchlist or list URL.");
      const existing = state.sources.find((item) => item.sourceUrl === url);
      if (existing) return ok({ source: existing });
      if (state.sources.length >= 50)
        return invalid("You can track up to 50 Letterboxd sources.");
      const added = source(url, 4);
      state.sources.unshift(added);
      return save({ source: added });
    }
  }
  const list = /^letterboxd-sources\/([\da-f-]+)$/.exec(route);
  if (list && method === "DELETE") {
    state.sources = state.sources.filter((item) => item.id !== list[1]);
    return save({ removed: true });
  }
  return invalid();
}
