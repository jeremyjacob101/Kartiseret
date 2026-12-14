import { DEFAULT_LOCATION, DEFAULT_SITE_COLOR, DEFAULT_RATING_SOURCES } from "@kartiseret/contracts/preferences";
import { DEFAULT_SHOWTIME_PREFERENCES } from "@kartiseret/contracts/showtime-preferences";
import { preferencesSchema } from "@kartiseret/contracts/private-data";

const sessionKey = "kartiseret.prod-data.session";
const preferencesKey = "kartiseret.prod-data.preferences";
const user = {
  id: "d828e90b-02bd-4922-a910-b61817300611",
  email: "test-user@example.invalid",
  name: "Test User",
  emailVerified: true,
};

export function login(username: string, password: string) {
  if (username !== "username" || password !== "password") return false;
  localStorage.setItem(sessionKey, user.id);
  window.location.reload();
  return true;
}

const disabled = {
  code: "disabled",
  message: "This action is disabled for the local test account.",
};

export function authResponse(input: RequestInfo | URL) {
  const path = new URL(
    input instanceof Request ? input.url : input,
    location.origin,
  ).pathname;
  if (path === "/api/auth/sign-out") {
    localStorage.removeItem(sessionKey);
    return Response.json({ success: true });
  }
  if (path === "/api/auth/get-session") {
    return Response.json(
      localStorage.getItem(sessionKey) === user.id
        ? {
            user,
            session: {
              userId: user.id,
              expiresAt: new Date(Date.now() + 86400000),
            },
          }
        : null,
    );
  }
  if (path === "/api/auth/list-accounts") return Response.json([]);
  return Response.json(disabled, { status: 403 });
}

export function accountResponse(path: string, options: RequestInit) {
  const route = path.split("?")[0];
  const method = options.method ?? "GET";
  const ok = (data: unknown) => Response.json({ data, error: null });
  if (localStorage.getItem(sessionKey) !== user.id) return;
  if (
    route === "/api/v1/preferences" ||
    route === "/api/v1/preferences/initialize"
  ) {
    const body =
      typeof options.body === "string" ? JSON.parse(options.body) : {};
    const preferences = preferencesSchema.parse({
      location: body.fallbackLocation ?? DEFAULT_LOCATION,
      siteColor: DEFAULT_SITE_COLOR,
      ratingSources: DEFAULT_RATING_SOURCES,
      language: "en",
      hideReReleases: false,
      notificationDelivery: "neither",
      showtimePreferences: DEFAULT_SHOWTIME_PREFERENCES,
      ...JSON.parse(localStorage.getItem(preferencesKey) ?? "{}"),
      ...(method === "PATCH" ? body : {}),
    });
    localStorage.setItem(preferencesKey, JSON.stringify(preferences));
    return ok(preferences);
  }
  const reads: Record<string, unknown> = {
    "/api/v1/account": { user, isAdmin: false },
    "/api/v1/preferences/movie-display": { preferences: [], nextCursor: null },
    "/api/v1/push/devices/status": { registered: false },
    "/api/v1/ticket-alerts": { subscriptions: [], nextOffset: null },
    "/api/v1/ticket-alerts/preferences": {
      preferences: {
        cities: null,
        filters: DEFAULT_SHOWTIME_PREFERENCES.screeningFilters.unchecked,
      },
    },
    "/api/v1/coming-soon-watches": { watches: [] },
    "/api/v1/ticket-passes": { tickets: [] },
    "/api/v1/letterboxd-sources": { sources: [] },
  };
  if (method === "GET" && route in reads) return ok(reads[route]);
  if (method !== "GET" || route in reads)
    return Response.json({ data: null, error: disabled }, { status: 403 });
}
