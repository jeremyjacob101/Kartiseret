import { preferencesResponseSchema, accountResponseSchema, subscriptionsResponseSchema, subscriptionChangeResponseSchema, ticketAlertPreferencesResponseSchema, comingSoonDateWatchListResponseSchema, comingSoonDateWatchChangeSchema, letterboxdSourceListResponseSchema, letterboxdSourceChangeSchema } from "@kartiseret/contracts/private-data";
import { tmdbTitleSearchResponseSchema } from "@kartiseret/contracts/public-data";
import { authResponse, accountResponse, login } from "../../src/lib/localAccount";
import { movieCatalogQueryKeys } from "../../src/data/movieCatalog";
import { resetLocalAlerts } from "../../src/lib/localMovieAlerts";
import { queryClient } from "../../src/lib/queryClient";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  queryClient.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("keeps a non-admin session and saved preferences local across sign-out", async () => {
  vi.stubGlobal("window", { localStorage, location: { reload: vi.fn() } });
  expect(login("wrong", "password")).toBe(false);
  expect(login("username", "wrong")).toBe(false);
  const session = () => authResponse("/api/auth/get-session").json();
  expect(await session()).toBeNull();
  expect(login("username", "password")).toBe(true);
  const { user } = await session();
  const account = accountResponseSchema.parse(
    await (await accountResponse("/api/v1/account", {}))?.json(),
  );
  expect(account.data.isAdmin).toBe(false);
  expect(account.data.user.id).toBe(user.id);
  const pref = "/api/v1/preferences";
  const saved = await accountResponse(pref, {
    method: "PATCH",
    body: JSON.stringify({ language: "he" }),
  });
  expect(
    preferencesResponseSchema.parse(await saved?.json()).data.language,
  ).toBe("he");
  expect(
    (await accountResponse("/api/v1/ticket-passes", { method: "POST" }))
      ?.status,
  ).toBe(403);
  expect(authResponse("/api/auth/delete-user").status).toBe(403);
  authResponse("/api/auth/sign-out");
  expect(await session()).toBeNull();
  expect(login("username", "password")).toBe(true);
  expect(
    (
      await (
        await accountResponse(pref + "/initialize", { method: "POST" })
      )?.json()
    ).data.language,
  ).toBe("he");
});

function startPreview() {
  vi.stubGlobal("window", { localStorage, location: { reload: vi.fn() } });
  vi.stubGlobal("fetch", vi.fn());
  const movies = Array.from({ length: 6 }, (_, i) => ({
    tmdbId: String(i + 1),
    title: "Movie " + (i + 1),
    hebrewTitle: "סרט " + (i + 1),
    year: 2027,
    releaseDate: "2027-01-09",
    imageSrc: "/poster.webp",
  }));
  for (const mode of ["comingSoon", "nowPlaying"] as const)
    queryClient.setQueryData(movieCatalogQueryKeys.collection(mode), {
      movies,
    });
  login("username", "password");
}

async function request(route: string, method = "GET", body?: unknown) {
  const result = await accountResponse("/api/v1/" + route, {
    method,
    body: JSON.stringify(body),
  });
  expect(result?.ok).toBe(true);
  return result?.json();
}

it("keeps sample ticket edits across logins and resets only alerts", async () => {
  expect(await accountResponse("/api/v1/ticket-alerts", {})).toBeUndefined();
  startPreview();
  const tickets = async () =>
    subscriptionsResponseSchema.parse(await request("ticket-alerts")).data
      .subscriptions;
  expect(await tickets()).toHaveLength(3);
  await request("preferences", "PATCH", { language: "he" });
  const defaults = ticketAlertPreferencesResponseSchema.parse(
    await request("ticket-alerts/preferences"),
  ).data.preferences;
  await request("ticket-alerts/preferences", "PATCH", {
    ...defaults,
    cities: [],
  });
  subscriptionChangeResponseSchema.parse(
    await request("ticket-alerts", "POST", { tmdbId: "6" }),
  );
  await request("ticket-alerts/6/criteria", "PATCH", {
    criteriaOverrides: { cities: null },
  });
  await request("ticket-alerts/1", "DELETE");
  authResponse("/api/auth/sign-out");
  login("username", "password");
  expect((await tickets())[0]).toMatchObject({
    tmdbId: "6",
    criteriaOverrides: { cities: null },
  });
  expect((await tickets()).map((a) => a.tmdbId)).toEqual(["6", "2", "3"]);
  expect(
    (await request("ticket-alerts/preferences")).data.preferences.cities,
  ).toEqual([]);
  resetLocalAlerts();
  expect((await tickets()).map((a) => a.tmdbId)).toEqual(["1", "2", "3"]);
  expect((await request("preferences")).data.language).toBe("he");
  expect(fetch).not.toHaveBeenCalled();
});

it("searches cached movies and edits date watches and simulated lists offline", async () => {
  startPreview();
  const dates = "coming-soon-watches";
  const lists = "letterboxd-sources";
  const watches = async () =>
    comingSoonDateWatchListResponseSchema.parse(await request(dates)).data
      .watches;
  const sources = async () =>
    letterboxdSourceListResponseSchema.parse(await request(lists)).data.sources;
  expect(await watches()).toHaveLength(2);
  const [movie] = tmdbTitleSearchResponseSchema.parse(
    await request("tmdb/search?query=" + encodeURIComponent("סרט 6")),
  ).data.titles;
  expect(movie).toMatchObject({ tmdbId: "6", comingSoonDate: null });
  const { tmdbId, title, releaseYear, posterPath } = movie;
  comingSoonDateWatchChangeSchema.parse(
    await request(dates, "POST", { tmdbId, title, releaseYear, posterPath }),
  );
  expect(await watches()).toHaveLength(3);
  await request(dates + "/6", "DELETE");
  expect(await watches()).toHaveLength(2);
  expect(await sources()).toHaveLength(2);
  expect(
    (
      await accountResponse("/api/v1/" + lists, {
        method: "POST",
        body: JSON.stringify({
          sourceUrl: "https://example.org/demo/watchlist/",
        }),
      })
    )?.status,
  ).toBe(400);
  const input = { sourceUrl: "https://letterboxd.com/test/watchlist/" };
  const { source } = letterboxdSourceChangeSchema.parse(
    await request(lists, "POST", input),
  ).data;
  await request(lists, "POST", input);
  expect(await sources()).toHaveLength(3);
  await request(lists + "/" + source.id, "DELETE");
  expect(await sources()).toHaveLength(2);
  expect(fetch).not.toHaveBeenCalled();
});
