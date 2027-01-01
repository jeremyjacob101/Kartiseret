import { cases, compactFixture, legacyPathToCode, makeBootstrap, publicRouteFixtures, renderPublicApplication } from "./ssrBuiltOutput.mjs";
import { addCalendarDays, decodeStructuredShowtimeShareCode } from "@kartiseret/contracts/showtime-links";
import { DEFAULT_SHOWTIME_PREFERENCES } from "@kartiseret/contracts/showtime-preferences";
import { getShowtimesCityFromPath } from "@kartiseret/contracts/showtime-routes";
import { PUBLICATION_REVISION_HEADER } from "@kartiseret/contracts/public-data";
import { CINEMA_IDENTITIES } from "@kartiseret/contracts/cinema-identities";
import { chromium, expect } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { join } from "node:path";

const programDays = 64;
const nowPlayingHeading = "Now Playing in Israel";
const distRoot = resolve("dist");
const baseHtml = await readFile(resolve(distRoot, "index.html"), "utf8");
const screenshotDir = process.env.SSR_BROWSER_SCREENSHOT_DIR;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
const cinemaIdentity = CINEMA_IDENTITIES.find(
  (identity) => identity.displayName === "Cinema City Jerusalem",
);
assert.ok(cinemaIdentity);
const posterFixture = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#00ff00"/></svg>',
);

function escapeAttribute(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function pageTitle(pathname, bootstrap) {
  const renderPath = bootstrap.resolvedRoute?.renderPath ?? pathname;
  const city = getShowtimesCityFromPath(renderPath);
  if (city) return `Movie showtimes in ${city} — Now Playing | Kartiseret`;
  if (
    renderPath.startsWith("/__cinema/") ||
    renderPath.startsWith("/cinemas/")
  ) {
    return `${cinemaIdentity.displayName} showtimes | Kartiseret`;
  }
  if (renderPath === "/movies") return "Movies showing in Israel | Kartiseret";
  if (renderPath === "/soons")
    return "Coming soon movies in Israel | Kartiseret";
  if (renderPath === "/showtimes")
    return "Movie showtimes in Israel — Now Playing | Kartiseret";
  if (renderPath === "/cinematheques")
    return "Cinematheque movie showtimes | Kartiseret";
  if (renderPath.startsWith("/Ab1"))
    return "SSR Test Movie showtimes | Kartiseret";
  return "Kartiseret — Movie showtimes across Israel";
}

async function htmlFor(
  pathname,
  bootstrap = makeBootstrap(pathname),
  clientBootstrap = bootstrap,
  display,
) {
  const markup = await renderPublicApplication(bootstrap, 12_000, display);
  const route = bootstrap.resolvedRoute?.route;
  const canonicalPath =
    route?.kind === "share"
      ? `${pathname.startsWith("/he/") ? "/he" : ""}/${route.destinationId}`
      : pathname;
  const canonical = `https://seret.site${canonicalPath === "/" ? "/" : canonicalPath}`;
  const title = pageTitle(pathname, bootstrap);
  const metadata = `<!-- SEO_META_START --><title>${title}</title><meta name="description" content="${title}" /><link rel="canonical" href="${escapeAttribute(canonical)}" /><meta name="robots" content="index, follow" /><!-- SEO_META_END -->`;
  const renderPath = bootstrap.resolvedRoute?.renderPath ?? pathname;
  const initialPosters =
    renderPath === "/"
      ? [
          bootstrap.catalogs.nowPlaying.movies.at(-1),
          ...bootstrap.catalogs.nowPlaying.movies.slice(0, 4),
        ]
      : [];
  const preloadTags = [
    ...new Set(initialPosters.map((movie) => movie?.imageSrc)),
  ]
    .filter(Boolean)
    .map(
      (imageSrc) =>
        `<link rel="preload" as="image" href="${escapeAttribute(imageSrc)}" fetchpriority="high" />`,
    )
    .join("");
  const bootstrapJson = JSON.stringify(clientBootstrap)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");
  const displayScript = display
    ? `<script id="kartiseret-display" type="application/json">${JSON.stringify(display)}</script>`
    : "";
  let template = display
    ? baseHtml.replace(
        "<html ",
        `<html data-initial-site-color="${display.preferences.siteColor}" style="--main-app-color:${display.preferences.siteColor}" `,
      )
    : baseHtml;
  if (bootstrap.language === "he") {
    template = template.replace('<html lang="en"', '<html lang="he" dir="rtl"');
  }
  const homeIntroTemplate =
    renderPath === "/" || renderPath === "/he"
      ? template.replace(/<html\b/, '<html data-home-intro-route="true"')
      : template;
  const html = homeIntroTemplate
    .replace(/<!-- SEO_META_START -->[\s\S]*?<!-- SEO_META_END -->/, metadata)
    .replace("</head>", () => `${preloadTags}</head>`)
    .replace(
      '<div id="root"></div>',
      `<div id="root" data-ssr="true">${markup}</div>`,
    )
    .replace(
      "</body>",
      `<script id="kartiseret-bootstrap" type="application/json">${bootstrapJson}</script><script>try{window.__KARTISERET_BOOTSTRAP__=JSON.parse(document.getElementById("kartiseret-bootstrap").textContent||"null")}catch{window.__KARTISERET_BOOTSTRAP__=null}</script>${displayScript}</body>`,
    );
  return html;
}

const bootstrapJsonPattern =
  /(<script id="kartiseret-bootstrap"[^>]*>).*?(?=<\/script>)/s;
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/_vercel/insights/script.js") {
      response.writeHead(200, { "Content-Type": "application/javascript" });
      response.end();
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/v1/public-routes/legacy") {
        const path = url.searchParams.get("path") ?? "";
        const code = legacyPathToCode.get(path);
        if (code) {
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(
            JSON.stringify({ data: { path: `/${code}` }, error: null }),
          );
          return;
        }
      }
      const routeCode = /^\/api\/v1\/public-routes\/([a-z0-9]{8})$/.exec(
        url.pathname,
      )?.[1];
      if (routeCode) {
        const route = publicRouteFixtures.get(routeCode);
        if (route) {
          const { renderPath, ...publicRoute } = route;
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(
            JSON.stringify({
              data: { route: publicRoute, renderPath },
              error: null,
            }),
          );
          return;
        }
      }
      response.writeHead(404, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          data: null,
          error: { code: "not_found", message: "Not found." },
        }),
      );
      return;
    }

    if (
      url.pathname.startsWith("/assets/") ||
      url.pathname.startsWith("/logos/")
    ) {
      const filePath = resolve(
        distRoot,
        `.${decodeURIComponent(url.pathname)}`,
      );
      const pathFromDist = relative(distRoot, filePath);
      if (pathFromDist.startsWith("..")) {
        response.writeHead(404);
        response.end();
        return;
      }
      const body = await readFile(filePath);
      const type = filePath.endsWith(".css")
        ? "text/css; charset=utf-8"
        : filePath.endsWith(".svg")
          ? "image/svg+xml"
          : filePath.endsWith(".js")
            ? "text/javascript; charset=utf-8"
            : "application/octet-stream";
      response.writeHead(200, { "Content-Type": type });
      response.end(body);
      return;
    }

    const pathname = decodeURIComponent(url.pathname);
    const localizedRoute = pathname === "/he" || pathname.startsWith("/he/");
    const logicalPath = localizedRoute
      ? pathname === "/he"
        ? "/"
        : pathname.slice("/he".length)
      : pathname;
    if (!cases.some(([path]) => path === logicalPath)) {
      response.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        "<!doctype html><title>Not found</title><h1>Page not found</h1>",
      );
      return;
    }
    const bootstrap = makeBootstrap(logicalPath);
    bootstrap.pathname = pathname;
    if (localizedRoute) bootstrap.language = "he";
    if (logicalPath === "/" && url.searchParams.get("five-posters") === "1") {
      const original = bootstrap.catalogs.nowPlaying.movies[0];
      bootstrap.catalogs.nowPlaying.movies = Array.from(
        { length: url.searchParams.has("artwork-window") ? 24 : 5 },
        (_, index) => ({
          ...original,
          tmdbId: String(201 + index),
          movieCode: `Ax${index.toString(36)}`,
          title: `Opening poster ${index}`,
          imageSrc: `https://images.example.test/opening-${index}.svg`,
          imageSrcSet: undefined,
        }),
      );
      if (url.searchParams.has("shared-artwork")) {
        const later = bootstrap.catalogs.comingSoon.movies;
        later[0] = {
          ...later[0],
          imageSrc: bootstrap.catalogs.nowPlaying.movies[0].imageSrc,
          imageSrcSet: undefined,
        };
      }
    }
    if (logicalPath === "/cinematheques") {
      const program = bootstrap.cinematheques.data;
      if (url.searchParams.has("empty")) {
        program.movies = [];
        program.showtimes = [];
      } else {
        const row = program.showtimes[0];
        // A tiny program fits inline even when a full schedule would
        // stream into a hidden Suspense segment.
        program.showtimes = Array.from({ length: programDays }, (_, day) => ({
          ...row,
          cinema: "Jerusalem Cinematheque",
          dateOfShowing: addCalendarDays(row.dateOfShowing, day + 1),
          hebrewHref: "https://tickets.example.test/he/booking",
        }));
      }
    }
    if (logicalPath === "/Ab1" && url.searchParams.has("populated")) {
      const schedule = bootstrap.targetedMovieShowtimes;
      const [screening] = schedule.showtimes;
      schedule.showtimes = Array.from({ length: 4 }, (_, index) => ({
        ...screening,
        cinema: `Test Cinema ${index}`,
        showtime: "01:04",
        englishHref: `https://tickets.example.test/en/${index}`,
        hebrewHref: `https://tickets.example.test/he/${index}`,
      }));
    }
    if (logicalPath === "/Ab1" && url.searchParams.has("empty")) {
      bootstrap.targetedMovieShowtimes.showtimes = [];
    }
    let clientBootstrap = bootstrap;
    if (url.searchParams.get("stale") === "1") {
      clientBootstrap = {
        ...bootstrap,
        renderedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      };
    }
    const privateHome =
      pathname === "/" && url.searchParams.get("private-home") === "1";
    const privateMovie =
      pathname === "/Ab1" && url.searchParams.get("private-movie") === "1";
    const display =
      privateHome || privateMovie
        ? {
            version: 1,
            accountKey: "0".repeat(64),
            preferences: {
              location: "Tel Aviv",
              language: "en",
              siteColor: "#69b0e2",
              hideReReleases: true,
              notificationDelivery: "email",
              ratingSources: [],
              showtimePreferences: DEFAULT_SHOWTIME_PREFERENCES,
            },
            movieTreatments: privateMovie
              ? []
              : [
                  {
                    tmdbId: "101",
                    title: "SSR Test Movie",
                    releaseYear: null,
                    treatment: "remove",
                    hideBackdrop: false,
                  },
                ],
          }
        : undefined;
    const fixture = url.searchParams.get("bootstrap");
    if (fixture === "compact") clientBootstrap = compactFixture(bootstrap);
    if (fixture === "unknown") clientBootstrap = { ...bootstrap, version: 99 };
    if (fixture === "incomplete")
      clientBootstrap = { ...bootstrap, catalogs: {} };
    let html = await htmlFor(pathname, bootstrap, clientBootstrap, display);
    if (fixture === "truncated")
      html = html.replace(bootstrapJsonPattern, '$1{"version":');
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(html);
  } catch (error) {
    response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    response.end(
      error instanceof Error ? error.message : "SSR smoke server failed.",
    );
  }
});

await new Promise((resolveListen) =>
  server.listen(0, "127.0.0.1", resolveListen));
const address = server.address();
assert.ok(address && typeof address !== "string");
const baseUrl = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch({ headless: true });

try {
  // A streamed React segment can contain every link and still be hidden
  // until a script moves it into the main region. Check actual visibility.
  for (const prefix of ["", "/he"]) {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({
        javaScriptEnabled: false,
        viewport: { width, height: 844 },
      });
      await page.route("**/*", (route) =>
        route
          .request()
          .url()
          .startsWith(baseUrl + "/")
          ? route.continue()
          : route.abort());
      const hub = baseUrl + prefix + "/cinematheques";
      const response = await page.goto(hub);
      assert.equal(response?.status(), 200);
      const main = page.locator("#main-content");
      const films = main.locator("a.cinematheques-poster-button");
      const film = films.first();
      const booking = main.locator("a.details-showtime-card--link").first();
      await expect(films).toHaveCount(programDays);
      await expect(films.last()).toBeVisible();
      await expect(main.locator(".cinematheques-date").first()).toBeVisible();
      await expect(
        main.locator(".cinematheques-cinema-title").first(),
      ).toBeVisible();
      await expect(film).toBeVisible();
      await expect(film).toHaveAttribute("href", prefix + "/Ab1");
      await expect(film).toHaveAccessibleName(/SSR Test Movie/);
      await expect(booking).toBeVisible();
      await expect(booking).toHaveAttribute(
        "href",
        "https://tickets.example.test" + prefix + "/booking",
      );
      await expect(booking).toHaveAccessibleName(/23:59/);
      await film.focus();
      await page.keyboard.press("Tab");
      await expect(booking).toBeFocused();
      await page.goto(hub + "?empty=1");
      await expect(main.locator(".details-empty-state-title")).toBeVisible();
      await expect(films).toHaveCount(0);
      await page.close();
    }
  }
  // WebKit can take several seconds to deliver its first intersection on a
  // long program. Withhold that callback and check the actual viewport.
  for (const [prefix, width] of [
    ["", 1280],
    ["/he", 390],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    await page.clock.install();
    await page.addInitScript(() => {
      window.observeProgram = [];
      window.IntersectionObserver = class extends IntersectionObserver {
        observe(tile) {
          if (tile.matches(".cinematheques-poster-button")) {
            window.observeProgram.push(() => super.observe(tile));
            return;
          }
          super.observe(tile);
        }
      };
    });
    await page.route("https://images.example.test/**", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"/>',
      }));
    await page.goto(baseUrl + prefix + "/cinematheques");
    await page.waitForFunction(() => window.observeProgram.length > 0);
    // Advance the fallback deadline with intersection delivery still blocked.
    await page.clock.runFor(100);
    const posters = await page
      .locator(".cinematheques-poster-button")
      .evaluateAll((tiles) =>
        tiles.map((tile) => {
          const { top, bottom } = tile.getBoundingClientRect();
          const image = tile.querySelector("img");
          return {
            visible: top < innerHeight && bottom > 0,
            loading: image.loading,
            ready: image.hasAttribute("data-poster-ready"),
          };
        }));
    assert.ok(posters.some((p) => p.visible));
    assert.ok(posters.some((p) => !p.visible));
    for (const { visible, loading, ready } of posters) {
      assert.equal(ready, visible);
      assert.equal(loading, visible ? "eager" : "lazy");
    }
    // The first swipe can land before WebKit reports the initial tiles.
    // Once a new image intersects, it must not wait for another lazy-load pass.
    const next = page
      .locator(".cinematheques-poster-button")
      .nth(posters.findIndex((p) => !p.visible));
    await next.evaluate((tile) => {
      tile.scrollIntoView({ block: "center", behavior: "instant" });
      for (const observe of window.observeProgram) observe();
    });
    const entered = next.locator("img[data-poster-ready]");
    await entered.waitFor({ state: "attached" });
    assert.equal(await entered.getAttribute("loading"), "eager");
    await page.close();
  }
  for (const prefix of ["", "/he"]) {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    let requests = 0;
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (request.resourceType() === "document") requests++;
    });
    await page.route("**/*", (route) =>
      route
        .request()
        .url()
        .startsWith(baseUrl + "/")
        ? route.continue()
        : route.abort());
    for (const fixture of ["unknown", "incomplete", "truncated"]) {
      const before = requests;
      await page.goto(baseUrl + prefix + "/movies?bootstrap=" + fixture);
      const alert = page.getByRole("alert").filter({
        has: page.getByRole("button", {
          name: prefix ? "טעינה מחדש" : "Reload page",
        }),
      });
      await expect(alert).toHaveCount(1);
      await expect(page.locator("#root[data-ssr=true] h1")).toBeVisible();
      assert.equal(requests, before + 1);
    }
    const catalogRequests = [];
    await page.route("**/api/v1/catalog/*", (route) => {
      catalogRequests.push(new URL(route.request().url()).pathname);
      return route.abort();
    });
    await page.goto(
      baseUrl + prefix + "/cinemas/cinema-city-jerusalem?bootstrap=compact",
    );
    await page.waitForFunction(
      () =>
        Object.keys(document.querySelector("#root .app-shell")).some((key) =>
          key.startsWith("__reactFiber")),
      null,
      { timeout: 5000 },
    );
    await expect(page.locator("[data-route-load-error]")).toHaveCount(0);
    await expect(page.locator('details a[href$="/Ab1"]')).toHaveCount(1);
    // Let the observers mount before exercising keyboard search intent.
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    );
    assert.deepEqual(catalogRequests, []);
    await page.locator(".movie-search-trigger").focus();
    await expect.poll(() => new Set(catalogRequests).size).toBe(2);
    assert.deepEqual(errors, []);
    await page.close();
  }

  const privateHome = await browser.newPage({ reducedMotion: "reduce" });
  const privateHomeErrors = [];
  privateHome.on("pageerror", (error) => privateHomeErrors.push(error.message));
  privateHome.on("console", (message) => {
    if (/hydration|did not match|server rendered/i.test(message.text()))
      privateHomeErrors.push(message.text());
  });
  await privateHome.route("**/api/auth/get-session", (route) =>
    route.fulfill({ status: 503, json: { error: "Offline session fixture" } }));
  const privateHomeResponse = await privateHome.goto(
    baseUrl + "/?private-home=1",
  );
  assert.match(
    await privateHomeResponse.text(),
    /data-initial-site-color="#69b0e2"/,
  );
  assert.doesNotMatch(await privateHomeResponse.text(), /href="\/Ab1"/);
  await privateHome
    .locator('.movie-scroller-card[href="/Cd2"]')
    .first()
    .waitFor();
  assert.equal(await privateHome.locator('main a[href="/Ab1"]').count(), 0);
  assert.equal(
    await privateHome.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--main-app-color")
        .trim()),
    "rgb(105, 176, 226)",
  );
  assert.deepEqual(privateHomeErrors, []);
  await privateHome.close();

  const personalizedMovie = await browser.newPage();
  await personalizedMovie.route("**/api/auth/get-session", (route) =>
    route.fulfill({ status: 503, json: { error: "Offline session fixture" } }));
  const { catalogs: movieCatalogs } = makeBootstrap("/");
  await personalizedMovie.route("**/api/v1/catalog/*", (route) => {
    const catalog = new URL(route.request().url()).pathname.endsWith(
      "/now-playing",
    )
      ? movieCatalogs.nowPlaying
      : movieCatalogs.comingSoon;
    return route.fulfill({
      headers: { [PUBLICATION_REVISION_HEADER]: "7" },
      json: { data: catalog, error: null },
    });
  });
  await personalizedMovie.route("**/api/v1/showtimes?**", (route) =>
    route.fulfill({
      headers: { [PUBLICATION_REVISION_HEADER]: "7" },
      json: { data: { showtimes: [] }, error: null },
    }));
  await personalizedMovie.goto(baseUrl + "/Ab1?private-movie=1");
  await personalizedMovie.waitForURL(/\/Ab1[A-Za-z0-9]{7}$/);
  const selection = decodeStructuredShowtimeShareCode(
    new URL(personalizedMovie.url()).pathname.slice(1),
  );
  assert.equal(selection?.city, "Tel Aviv");
  await expect(
    personalizedMovie.locator('link[rel="canonical"]'),
  ).toHaveAttribute("href", "https://seret.site/Ab1");
  await personalizedMovie.close();

  // Hold both imports until both requests start. A serial waterfall deadlocks
  // this barrier and fails the polling assertion.
  for (const first of ["hebrewDictionary", "MoviePage"]) {
    for (const fail of [false, true]) {
      const startup = await browser.newPage();
      const pending = new Map();
      const errors = [];
      startup.on("pageerror", (error) => errors.push(error.message));
      await startup.route(/\/(hebrewDictionary|MoviePage)-[^/]+\.js$/, (
        route,
      ) => {
        pending.set(
          route.request().url().includes("MoviePage-")
            ? "MoviePage"
            : "hebrewDictionary",
          route,
        );
      });
      await startup.goto(baseUrl + "/he/Ab1", { waitUntil: "commit" });
      await expect.poll(() => pending.size).toBe(2);
      const heading = startup.locator("h1");
      const original = await heading.textContent();
      assert.ok(original);
      const second = first === "MoviePage" ? "hebrewDictionary" : "MoviePage";
      if (fail) await pending.get(first).abort();
      else await pending.get(first).continue();
      assert.equal(await heading.textContent(), original);
      await pending.get(second).continue();
      if (fail) {
        await expect(
          startup.locator("[data-route-load-error] button"),
        ).toHaveCount(1);
      } else {
        await startup.waitForFunction(() =>
          Array.from(document.querySelectorAll("main *")).some((node) =>
            Object.keys(node).some((key) => key.startsWith("__reactFiber"))));
        await expect(startup.locator("[data-route-load-error]")).toHaveCount(0);
      }
      await expect(startup.locator("#root")).toHaveCount(1);
      await expect(heading).toHaveCount(1);
      await expect(heading).toHaveText(original);
      assert.deepEqual(errors, []);
      await startup.close();
    }
  }
  for (const prefix of ["", "/he"]) {
    const savedMovie = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await savedMovie.addInitScript(() =>
      localStorage.setItem("guest_location_v1", "Tel Aviv"));
    const session = Promise.withResolvers();
    const requests = [];
    savedMovie.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/api/v1/")) requests.push(url);
    });
    await savedMovie.route("**/api/auth/get-session", async (route) => {
      await session.promise;
      await route.fulfill({ body: "null", contentType: "application/json" });
    });
    await savedMovie.route("**/api/v1/showtimes?**", (route) =>
      route.fulfill({
        headers: { [PUBLICATION_REVISION_HEADER]: "7" },
        json: { data: { showtimes: [] }, error: null },
      }));
    const sessionRequest = savedMovie.waitForRequest("**/api/auth/get-session");
    await savedMovie.goto(baseUrl + prefix + "/Ab1");
    await sessionRequest;
    const schedule = () =>
      requests.filter((url) => url.pathname.startsWith("/api/v1/showtimes"));
    try {
      await expect(
        savedMovie.locator(".details-showtimes[role=status]"),
      ).toBeVisible();
      const space = savedMovie.locator(
        "main .details-showtimes[role=status] > .details-day-picker-reserve",
      );
      assert.ok(await space.evaluate((node) => node.offsetHeight > 0));
      await expect(space.locator("button, a, [tabindex]")).toHaveCount(0);
      assert.deepEqual(
        schedule().map((url) => url.href),
        [],
      );
    } finally {
      session.resolve();
    }
    await expect
      .poll(() =>
        schedule().some(
          (url) =>
            url.searchParams.get("city") === "Tel Aviv" &&
            url.searchParams.get("startDate") !==
              url.searchParams.get("endDate"),
        ))
      .toBe(true);
    assert.ok(
      schedule().every(
        (url) =>
          !url.searchParams.has("city") ||
          url.searchParams.get("city") === "Tel Aviv",
      ),
    );
    assert.ok(
      !requests.some((url) => url.pathname.startsWith("/api/v1/catalog/")),
    );
    await savedMovie.close();
  }
  // A gateway error may omit the auth client's message field.
  const failedSession = await browser.newPage();
  await failedSession.addInitScript(() =>
    localStorage.setItem("guest_location_v1", "Tel Aviv"));
  await failedSession.route("**/api/auth/get-session", (route) =>
    route.fulfill({ status: 503, json: { error: "offline" } }));
  const retryCities = [];
  await failedSession.route("**/api/v1/showtimes?**", (route) => {
    retryCities.push(new URL(route.request().url()).searchParams.get("city"));
    return route.fulfill({
      headers: { [PUBLICATION_REVISION_HEADER]: "7" },
      json: { data: { showtimes: [] }, error: null },
    });
  });
  await failedSession.goto(baseUrl + "/Ab1");
  const retry = failedSession.getByRole("button", {
    name: "Retry",
    exact: true,
  });
  await expect(retry).toBeVisible();
  assert.deepEqual(retryCities, []);
  await retry.click();
  await expect.poll(() => retryCities.length).toBeGreaterThan(0);
  assert.ok(retryCities.every((city) => city === "Tel Aviv"));
  await failedSession.close();

  for (const prefix of ["", "/he"]) {
    const film = await browser.newPage({
      viewport: { width: 390, height: 844 },
      javaScriptEnabled: false,
    });
    await film.goto(baseUrl + prefix + "/Ab1");
    await expect(film.locator("main .movie-page h1")).toBeVisible();
    await expect(film.locator("main .details-rail")).toBeVisible();
    await expect(film.locator(".details-day-picker-reserve")).toBeHidden();
    await film.close();

    const narrow = await browser.newPage({
      viewport: { width: 320, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await narrow.route("**/api/auth/get-session", (route) =>
      route.fulfill({ body: "null", contentType: "application/json" }));
    await narrow.route("**/api/v1/showtimes?**", (route) =>
      route.fulfill({
        headers: { [PUBLICATION_REVISION_HEADER]: "7" },
        json: { data: { showtimes: [] }, error: null },
      }));
    await narrow.addInitScript(() => {
      localStorage.setItem("kartiseret:larger-text", "true");
      localStorage.setItem("kartiseret:reduce-motion", "true");
    });
    const gate = Promise.withResolvers();
    await narrow.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
      await gate.promise;
      await route.continue();
    });
    try {
      await narrow.goto(baseUrl + prefix + "/Ab1", { waitUntil: "commit" });
      await expect(narrow.locator("main .details-rail")).toBeVisible();
      await expect(
        narrow.locator("html[data-larger-text][data-reduce-motion]"),
      ).toHaveCount(1);
      // Replay a layout read before the stylesheet arrives. A 0.01 ms
      // transition can still leave the first styled frame at the wrong size.
      const [first, settled] = await narrow
        .locator("main .details-rail")
        .evaluate(async (rail) => {
          const sheet = document.querySelector('link[rel="stylesheet"]').sheet;
          const grid = rail.querySelector(".details-time-grid");
          const sizes = () =>
            [rail, grid, grid.querySelector("a")].map((node) => {
              const { top, height } = node.getBoundingClientRect();
              return { top, height };
            });
          sheet.disabled = true;
          sizes();
          await new Promise(requestAnimationFrame);
          sheet.disabled = false;
          const initial = sizes();
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return [initial, sizes()];
        });
      assert.deepEqual(first, settled);
    } finally {
      gate.resolve();
    }
    await narrow.addStyleTag({ content: "html {font-size: 200% !important}" });
    await expect(
      narrow.locator("button.details-day-picker-city"),
    ).toBeVisible();
    const city = await narrow
      .locator("button.details-day-picker-city")
      .boundingBox();
    const actions = await narrow
      .locator(".details-day-picker-actions")
      .boundingBox();
    assert.ok(city && actions && city.x >= 0 && city.x + city.width <= 320);
    assert.ok(
      city.y + city.height <= actions.y ||
        city.x + city.width <= actions.x ||
        actions.x + actions.width <= city.x,
    );
    assert.ok(
      await narrow.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await narrow.close();
  }

  // Keep the ticket area stable through loading, failure and recovery. No default-city
  // booking may be used while the session is still being resolved.
  for (const [prefix, fail, empty] of [
    ["", false],
    ["/he", false],
    ["", true],
    ["/he", true],
    ["", true, true],
    ["/he", true, true],
    ["", false, true],
    ["/he", false, true],
  ]) {
    const film = await browser.newPage({
      viewport: { width: empty && fail ? 320 : 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    if (prefix === "/he") {
      await film.addInitScript(() => {
        localStorage.setItem("kartiseret:reduce-motion", "true");
      });
    }
    const moduleGate = Promise.withResolvers();
    const session = Promise.withResolvers();
    await film.route(/\/MoviePage-[^/]+\.js$/, async (route) => {
      await moduleGate.promise;
      await route.continue();
    });
    await film.route("**/api/auth/get-session", async (route) => {
      await session.promise;
      if (fail) {
        await route.fulfill({ status: 503, json: { error: "offline" } });
        return;
      }
      await route.fulfill({ body: "null", contentType: "application/json" });
    });
    await film.route("**/api/v1/showtimes?**", (route) =>
      route.fulfill({
        headers: { [PUBLICATION_REVISION_HEADER]: "7" },
        json: { data: { showtimes: [] }, error: null },
      }));
    const nearbyGate = Promise.withResolvers();
    if (empty) {
      const { date } = makeBootstrap("/Ab1").targetedMovieShowtimes;
      await film.route("**/api/v1/showtimes/nearby", async (route) => {
        await nearbyGate.promise;
        await route.fulfill({
          headers: { [PUBLICATION_REVISION_HEADER]: "7" },
          json: {
            data: {
              Modiin: addCalendarDays(date, 3),
              Rehovot: addCalendarDays(date, 1),
            },
            error: null,
          },
        });
      });
    }
    const schedule = film.locator("main .details-showtimes");
    const links = schedule.locator(".details-time-grid a");
    const measure = () =>
      schedule.evaluate((node) => ({
        height: node.getBoundingClientRect().height,
        footer: document
          .querySelector(".bottom-bar-shell")
          .getBoundingClientRect().top,
      }));
    try {
      await film.goto(
        baseUrl + prefix + (empty ? "/Ab1?empty" : "/Ab1?populated"),
        {
          waitUntil: "commit",
        },
      );
      if (empty)
        await expect(schedule.locator(".details-empty-state")).toBeVisible();
      await expect(links).toHaveCount(empty ? 0 : 4);
      await film.evaluate(() => document.fonts.ready);
      const original = await measure();
      const destinations = await links.evaluateAll((nodes) =>
        nodes.map((link) => link.href));
      // Measure at the DOM change too. Even a very short reduced-motion
      // transition can be over by the time a visibility check completes.
      const measurements = await schedule.evaluateHandle((section) => {
        const result = { height: null, alert: null };
        const messagePosition = () => {
          const p = section.querySelector("p");
          const box = p.getBoundingClientRect();
          const text = document.createRange();
          text.selectNodeContents(p);
          return [box.left, box.top, text.getBoundingClientRect().top];
        };
        const observer = new MutationObserver(() => {
          const role = section.getAttribute("role");
          if (role === "status") {
            result.height ??= section.getBoundingClientRect().height;
          } else {
            if (role === "alert") result.alert = messagePosition();
            observer.disconnect();
          }
        });
        observer.observe(section, { attributeFilter: ["role"] });
        return { result, messagePosition };
      });
      const messagePosition = () =>
        measurements.evaluate((m) => m.messagePosition());
      moduleGate.resolve();
      await expect(
        film.locator("main .details-showtimes[role=status]"),
      ).toBeVisible();
      assert.equal(
        await measurements.evaluate((m) => m.result.height),
        original.height,
      );
      assert.equal(await schedule.locator("a, button").count(), 0);
      assert.deepEqual(await measure(), original);
      const loading = await messagePosition();
      session.resolve();
      if (fail) {
        const retry = schedule.getByRole("button", { name: /./ });
        await expect(schedule).toHaveAttribute("role", "alert");
        await expect(retry).toBeVisible();
        await expect(links).toHaveCount(0);
        assert.deepEqual(
          await measurements.evaluate((m) => m.result.alert),
          loading,
        );
        assert.deepEqual(await messagePosition(), loading);
        assert.deepEqual(await measure(), original);
        await retry.press("Enter");
      }
      if (empty) {
        await expect(schedule.locator(".details-empty-state")).toBeVisible();
        await expect(
          schedule.locator(".showtime-day-button[aria-checked=true]"),
        ).toBeEnabled();
        // Check the footer even when it is below the fold and CLS is zero.
        const nearby = schedule.locator(".details-empty-nearby");
        await expect(nearby.locator(":scope > span")).toBeVisible();
        assert.deepEqual(await measure(), original);
        nearbyGate.resolve();
        const cities = nearby.getByRole("button");
        await expect(cities).toHaveCount(2);
        await expect(cities.first()).toBeEnabled();
        await expect(cities.last()).toBeEnabled();
      }
      await expect(links).toHaveCount(empty ? 0 : 4);
      assert.deepEqual(await measure(), original);
      assert.deepEqual(
        await links.evaluateAll((nodes) => nodes.map((link) => link.href)),
        destinations,
      );
      if (empty && !fail) {
        // The advertised date and city must travel together. Saving a guest
        // preference must not rewrite the next showing to today's date.
        const { date, showtimes } =
          makeBootstrap("/Ab1").targetedMovieShowtimes;
        const city = prefix ? "Modiin" : "Rehovot";
        const day = addCalendarDays(date, prefix ? 3 : 1);
        const requested = [];
        await film.route("**/api/v1/showtimes?**", (route) => {
          const query = new URL(route.request().url()).searchParams;
          const start = query.get("startDate");
          const end = query.get("endDate");
          const matches =
            query.get("city") === city && start <= day && day <= end;
          requested.push([query.get("city"), start, end]);
          const ticket = {
            ...showtimes[0],
            screeningCity: city,
            dateOfShowing: day,
            englishHref: "https://tickets.example.test/en/nearby",
            hebrewHref: "https://tickets.example.test/he/nearby",
          };
          return route.fulfill({
            headers: { [PUBLICATION_REVISION_HEADER]: "7" },
            json: { data: { showtimes: matches ? [ticket] : [] }, error: null },
          });
        });
        const cities = schedule.locator(".details-empty-nearby button");
        if (prefix) await cities.first().tap();
        else await cities.last().press("Enter");
        await expect(links).toHaveCount(1);
        await expect(links).toHaveAttribute(
          "href",
          `https://tickets.example.test/${prefix ? "he" : "en"}/nearby`,
        );
        await expect(schedule.locator(".details-day-panel")).toHaveAttribute(
          "data-showtime-date",
          day,
        );
        const selection = decodeStructuredShowtimeShareCode(
          new URL(film.url()).pathname.split("/").pop(),
        );
        assert.equal(selection?.date, day);
        assert.equal(selection?.city, city);
        assert.equal(selection?.movieCode, "Ab1");
        // Backfill can include a single day (today for a tomorrow link).
        // The first read must target the selection, with no overlapping reads.
        assert.deepEqual(requested[0], [city, day, day]);
        for (const [otherCity, start, end] of requested.slice(1)) {
          assert.equal(otherCity, city);
          assert.ok(end < day || start > day);
        }
        assert.equal(
          await film.evaluate(() => localStorage.getItem("guest_location_v1")),
          city,
        );
      }
    } finally {
      moduleGate.resolve();
      session.resolve();
      nearbyGate.resolve();
      await film.close();
    }
  }

  // Freeze the server paint before the movie module can hydrate. Both
  // the rail and its contents must keep their positions when dates appear.
  for (const [prefix, fail] of [
    ["", false],
    ["/he", false],
    ["/he", true],
  ]) {
    const mobile = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const release = Promise.withResolvers();
    await mobile.route(/\/MoviePage-[^/]+\.js$/, async (route) => {
      await release.promise;
      if (fail) await route.abort();
      else await route.continue();
    });
    await mobile.route("**/api/auth/get-session", (route) =>
      route.fulfill({ body: "null", contentType: "application/json" }));
    await mobile.route("**/api/v1/showtimes?**", (route) =>
      route.fulfill({
        headers: { [PUBLICATION_REVISION_HEADER]: "7" },
        json: { data: { showtimes: [] }, error: null },
      }));
    await mobile.goto(baseUrl + prefix + "/Ab1", { waitUntil: "commit" });
    if (prefix) {
      const navbar = mobile.locator(".navbar");
      await expect(navbar).toHaveCSS("direction", "rtl");
      assert.equal(
        await navbar.evaluate(
          (node) => getComputedStyle(node, "::before").direction,
        ),
        "ltr",
      );
    }
    const rail = mobile.locator("main .details-rail");
    await expect(rail).toBeVisible();
    if (prefix)
      await mobile.addStyleTag({
        content: "html { font-size: 150% !important }",
      });
    const positions = () =>
      rail.evaluate((node) =>
        [node, node.firstElementChild].map(
          (element) => element.getBoundingClientRect().top + window.scrollY,
        ));
    const before = await positions();
    const date = mobile.locator(
      'main .showtime-day-button[aria-checked="true"]',
    );
    await expect(date).toHaveCount(0);
    release.resolve();
    const control = fail
      ? mobile.locator("[data-route-load-error] button")
      : date;
    await expect(control).toBeVisible();
    await expect(control).toBeEnabled();
    assert.deepEqual(await positions(), before);
    await mobile.close();
  }

  const defaultMovie = await browser.newPage();
  await defaultMovie.route("**/api/auth/get-session", (route) =>
    route.fulfill({ body: "null", contentType: "application/json" }));
  const englishScripts = [];
  defaultMovie.on("request", (request) => englishScripts.push(request.url()));
  await defaultMovie.goto(baseUrl + "/Ab1");
  await expect(defaultMovie.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://seret.site/Ab1",
  );
  await expect(defaultMovie).toHaveURL(baseUrl + "/Ab1");
  assert.ok(!englishScripts.some((url) => url.includes("hebrewDictionary-")));
  await expect
    .poll(() =>
      englishScripts.some((url) => url.includes("/api/v1/showtimes?")))
    .toBe(true);
  assert.ok(!englishScripts.some((url) => url.includes("/api/v1/catalog/")));
  const pendingCatalogs = [];
  await defaultMovie.route("**/api/v1/catalog/*", (route) => {
    pendingCatalogs.push(route);
  });
  await defaultMovie.locator(".movie-search-trigger").focus();
  await expect.poll(() => pendingCatalogs.length).toBe(2);
  await defaultMovie.locator(".movie-search-trigger").click();
  await defaultMovie.getByRole("searchbox").fill("SSR Test Movie");
  await expect(defaultMovie.locator(".movie-search-result")).toHaveCount(1);
  for (const route of pendingCatalogs) await route.abort();
  await expect
    .poll(() => englishScripts.some((url) => url.includes("/api/v1/catalog/")))
    .toBe(true);
  await defaultMovie.close();

  const hebrewPage = await browser.newPage({
    reducedMotion: "reduce",
    deviceScaleFactor: 3,
  });
  const hebrewPageErrors = [];
  hebrewPage.on("pageerror", (error) => hebrewPageErrors.push(error.message));
  hebrewPage.on("console", (message) => {
    if (/hydration|did not match|server rendered/i.test(message.text())) {
      hebrewPageErrors.push(message.text());
    }
  });
  await hebrewPage.route("**/api/auth/get-session", (route) =>
    route.fulfill({ status: 503, json: { error: "Offline session fixture" } }));
  await hebrewPage.route("https://images.example.test/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: posterFixture }));
  const hebrewResponse = await hebrewPage.goto(`${baseUrl}/he`);
  assert.equal(hebrewResponse?.status(), 200);
  assert.equal(
    await hebrewPage
      .locator(".topnav-label", { hasText: "מוצגים כעת" })
      .count(),
    1,
  );
  assert.equal(
    await hebrewPage
      .evaluate(() => [
        document.documentElement.lang,
        document.documentElement.dir,
      ])
      .then((attributes) => attributes.join("/")),
    "he/rtl",
  );
  const hebrewBrand = hebrewPage.locator(".brand-text--hebrew");
  await expect(hebrewBrand).toHaveText("כרטיסרט");
  const initial = hebrewBrand.locator(".brand-hebrew-initial");
  await expect(initial).toHaveText("כ");
  assert.match(
    await initial.evaluate((element) => getComputedStyle(element).maskImage),
    /kartiseret-hebrew-initial\.svg/,
  );
  assert.match(
    await hebrewBrand
      .locator(".brand-hebrew-lettering")
      .evaluate((element) => getComputedStyle(element).maskImage),
    /kartiseret-hebrew-lettering\.svg/,
  );
  if (screenshotDir) {
    await hebrewPage.locator(".brand-button").screenshot({
      path: join(screenshotDir, "hebrew-navbar-logo.png"),
      scale: "device",
    });
  }
  await expect(
    hebrewPage.locator(".section-heading .section-title"),
  ).toHaveText(["סרטים חדשים", "בקרוב", "חזרו לקולנוע"]);
  await expect(hebrewPage.locator(".bottom-bar-credit")).toHaveText(
    /©\d{4} כרטיסרט/,
  );
  await expect(hebrewPage.locator(".bottom-bar-credit bdi")).toHaveAttribute(
    "dir",
    "ltr",
  );
  const hebrewMoviesLink = hebrewPage.locator('a[href="/he/movies"]');
  await expect(hebrewMoviesLink).toHaveCount(1);
  await hebrewMoviesLink.click();
  await hebrewPage.waitForURL(`${baseUrl}/he/movies`);
  await expect(
    hebrewPage.getByRole("link", {
      name: "עמוד הסרט: SSR Test Movie",
      exact: true,
    }),
  ).toHaveAttribute("href", "/he/Ab1");
  await hebrewPage.locator(".navbar-quick-preferences summary").click();
  await hebrewPage
    .locator(".navbar-quick-preferences select")
    .first()
    .selectOption("en");
  await hebrewPage.waitForURL(`${baseUrl}/movies`);
  await expect(
    hebrewPage.locator(".topnav-label", { hasText: "Now Playing" }),
  ).toHaveCount(1);
  assert.equal(
    await hebrewPage
      .evaluate(() => [
        document.documentElement.lang,
        document.documentElement.dir,
        localStorage.getItem("guest_language_v1"),
      ])
      .then((attributes) => attributes.join("/")),
    "en/ltr/en",
  );
  assert.deepEqual(hebrewPageErrors, []);
  await hebrewPage.close();

  async function readPosterGeometry(path, direction) {
    const page = await browser.newPage({
      viewport: { width: 1512, height: 982 },
      reducedMotion: "reduce",
    });
    try {
      await page.route("https://images.example.test/**", (route) =>
        route.fulfill({ contentType: "image/svg+xml", body: posterFixture }));
      await page.goto(`${baseUrl}${path}?five-posters=1`);
      await expect(page.locator("html")).toHaveAttribute("dir", direction);
      const track = page.locator(".movie-scroller-collapsed").first();
      await track.locator('[aria-label*="Opening poster 0"]').first().waitFor();
      const geometry = await track.evaluate((element, rtl) => {
        const trackRect = element.getBoundingClientRect();
        const posters = [...element.querySelectorAll(".movie-scroller-card")]
          .map((card) => {
            const rect = card.getBoundingClientRect();
            return {
              index: Number(
                card.getAttribute("data-movie-scroller-item-index"),
              ),
              offset: rtl
                ? trackRect.right - rect.right
                : rect.left - trackRect.left,
              width: rect.width,
              height: rect.height,
              opacity: Number(
                card.getAttribute("data-movie-scroller-positional-opacity"),
              ),
            };
          })
          .filter(
            ({ offset, width }) =>
              offset + width > 0 && offset < trackRect.width,
          )
          .sort((left, right) => left.offset - right.offset);
        return { posters, trackWidth: trackRect.width };
      }, direction === "rtl");
      if (screenshotDir) {
        await track.screenshot({
          path: join(screenshotDir, `poster-focus-${direction}.png`),
        });
      }
      const left = page
        .locator(".movie-scroller-arrow-row")
        .first()
        .locator(".scroll-arrow--left");
      const right = page
        .locator(".movie-scroller-arrow-row")
        .first()
        .locator(".scroll-arrow--right");
      assert.ok((await left.boundingBox()).x < (await right.boundingBox()).x);
      const readScrollLeft = () =>
        track.evaluate((element) => element.scrollLeft);
      const start = await readScrollLeft();
      await left.click();
      await expect.poll(readScrollLeft).toBeLessThan(start - 10);
      await right.click();
      await expect.poll(readScrollLeft).toBeCloseTo(start, 0);
      await track.press("ArrowRight");
      await expect.poll(readScrollLeft).toBeGreaterThan(start + 10);
      await track.press("ArrowLeft");
      await expect.poll(readScrollLeft).toBeCloseTo(start, 0);
      await track.hover();
      await page.mouse.wheel(140, 0);
      await expect.poll(readScrollLeft).toBeGreaterThan(start + 10);
      await page.mouse.wheel(-140, 0);
      await expect.poll(readScrollLeft).toBeCloseTo(start, 0);
      return geometry;
    } finally {
      await page.close();
    }
  }

  const ltr = await readPosterGeometry("/", "ltr");
  const rtl = await readPosterGeometry("/he", "rtl");
  assert.equal(ltr.trackWidth, rtl.trackWidth);
  assert.ok(ltr.posters.length >= 3);
  assert.ok(
    ltr.posters.some(({ offset }) => offset < 0),
    "Includes a clipped edge poster",
  );
  assert.deepEqual(
    rtl.posters.map(({ index }) => index),
    ltr.posters.map(({ index }) => index),
    "The same cards are visible in mirrored order",
  );
  for (const [index, poster] of ltr.posters.entries()) {
    const mirror = rtl.posters[index];
    for (const property of ["offset", "width", "height"]) {
      assert.ok(
        Math.abs(poster[property] - mirror[property]) < 1,
        `Poster ${poster.index} mirrors its ${property}`,
      );
    }
    assert.ok(
      Math.abs(poster.opacity - mirror.opacity) < 0.01,
      `Poster ${poster.index} mirrors its fade`,
    );
  }

  const touchPage = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  try {
    await touchPage.route("https://images.example.test/**", (route) =>
      route.fulfill({ contentType: "image/svg+xml", body: posterFixture }));
    await touchPage.goto(`${baseUrl}/he?five-posters=1`);
    const track = touchPage.locator(".movie-scroller-collapsed").first();
    await track.locator('[aria-label*="Opening poster 0"]').first().waitFor();
    await track.scrollIntoViewIfNeeded();
    await expect(track).toHaveAttribute("data-scroller-intro-phase", "done");
    const { x, y } = await track.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(
          (Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2,
        ),
      };
    });
    assert.ok(
      await track.evaluate(
        (element, point) =>
          element.contains(document.elementFromPoint(point.x, point.y)),
        { x, y },
      ),
    );
    const session = await touchPage.context().newCDPSession(touchPage);
    const swipe = async (distance) => {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x, y }],
      });
      try {
        for (let step = 1; step <= 8; step += 1) {
          await session.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [{ x: x + (distance * step) / 8, y }],
          });
        }
        // Lift after the finger has stopped so momentum cannot affect the reverse swipe.
        await touchPage.waitForTimeout(120);
      } finally {
        await session.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      }
    };
    const readScrollLeft = () =>
      track.evaluate((element) => element.scrollLeft);
    const start = await readScrollLeft();
    await swipe(120);
    await expect.poll(readScrollLeft).toBeLessThan(start - 20);
    const after = await readScrollLeft();
    await swipe(-120);
    await expect.poll(readScrollLeft).toBeGreaterThan(after + 20);
  } finally {
    await touchPage.close();
  }

  // A short row cannot detect speculative loading of hidden loop clones.
  const artworkPage = await browser.newPage({
    viewport: { width: 1512, height: 982 },
    reducedMotion: "no-preference",
  });
  try {
    const requests = new Set();
    await artworkPage.route("https://images.example.test/**", async (route) => {
      const movie = /opening-(\d+)\.svg$/.exec(route.request().url());
      if (movie) requests.add(Number(movie[1]));
      await route.fulfill({
        contentType: "image/svg+xml",
        body: posterFixture,
      });
    });
    const response = await artworkPage.goto(
      baseUrl + "/?five-posters=1&artwork-window=1&shared-artwork=1",
    );
    const copies =
      (await response.text()).match(/<img [^>]*opening-0\.svg[^>]*>/g) ?? [];
    assert.equal(copies.length, 2);
    assert.ok(copies.every((tag) => tag.includes('loading="eager"')));
    const shelf = artworkPage
      .locator('[data-scroller-intro-phase="done"]')
      .first();
    await shelf.waitFor();
    const initial = [23, 0, 1, 2, 3];
    assert.deepEqual(requests, new Set(initial));
    const move = async (steps) => {
      await shelf.evaluate(async (row, n) => {
        const [a, b] = row.querySelectorAll(".movie-scroller-card");
        const span = b.offsetLeft - a.offsetLeft;
        row.scrollBy({ left: span * n, behavior: "instant" });
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)));
      }, steps);
    };
    const active = () =>
      shelf
        .locator(".movie-scroller-card img[src]")
        .evaluateAll((images) =>
          images.map((img) => Number(/opening-(\d+)/.exec(img.src)?.[1])));
    const windowAt = (first) =>
      Array.from({ length: 15 }, (_, i) => first - 5 + i);
    await move(11);
    await expect.poll(active).toEqual(windowAt(10));
    assert.deepEqual(requests, new Set([...initial, ...windowAt(10)]));
    await move(1);
    await expect.poll(active).toEqual(windowAt(11));
    const covered = new Set([...initial, ...windowAt(10), 20]);
    assert.deepEqual(requests, covered);
    await move(-1);
    await expect.poll(active).toEqual(windowAt(10));
    assert.deepEqual(requests, covered);
    await artworkPage.setViewportSize({ width: 390, height: 844 });
    await expect.poll(active).toContain(11);
    await artworkPage.setViewportSize({ width: 1512, height: 982 });
    await expect.poll(active).toEqual(windowAt(10));
  } finally {
    await artworkPage.close();
  }

  const introPage = await browser.newPage({ reducedMotion: "no-preference" });
  let releaseLastPoster;
  const lastPoster = new Promise((resolve) => {
    releaseLastPoster = resolve;
  });
  await introPage.route("https://images.example.test/**", async (route) => {
    if (route.request().url().endsWith("opening-4.svg")) await lastPoster;
    await route.fulfill({ contentType: "image/svg+xml", body: posterFixture });
  });
  try {
    await introPage.goto(baseUrl + "/?five-posters=1", {
      waitUntil: "domcontentloaded",
    });
    const firstScroller = introPage.locator(".scroller-slot").first();
    await firstScroller.locator('[data-scroller-intro-phase="pre"]').waitFor();
    await introPage.waitForFunction(
      () =>
        performance
          .getEntriesByType("resource")
          .filter((entry) => /opening-[0-3]\.svg$/.test(entry.name)).length >=
        4,
    );
    assert.equal(
      await firstScroller.locator('[data-scroller-intro-phase="pre"]').count(),
      1,
    );
    const fallbackLink = firstScroller.locator(".home-poster-row a").first();
    await expect(fallbackLink).toBeAttached();
    await expect(fallbackLink).toBeHidden();
    await expect(firstScroller.locator(".home-scroller-mount")).toHaveAttribute(
      "inert",
      "",
    );
    await expect(fallbackLink).toHaveAttribute("href", "/Ax0");
    // A phase change alone does not prove the CSS entrance ran. Check
    // actual transitions on all five cards, including the leading loop card.
    await firstScroller.evaluate((slot) => {
      window.openingDelays = [];
      slot.addEventListener("transitionrun", (event) => {
        if (
          event.propertyName !== "transform" ||
          !event.target.matches(".movie-scroller-card")
        )
          return;
        const style = getComputedStyle(event.target);
        if (style.transitionDuration === "1.12s, 0.54s") {
          window.openingDelays.push(parseFloat(style.transitionDelay));
        }
      });
    });
    releaseLastPoster();
    await firstScroller
      .locator('[data-scroller-intro-phase="animating"]')
      .waitFor();
    await firstScroller.locator('[data-scroller-intro-phase="done"]').waitFor();
    await expect(fallbackLink).toHaveCount(0);
    assert.deepEqual(
      await introPage.evaluate(() =>
        window.openingDelays.sort((a, b) => a - b)),
      [0, 0.072, 0.144, 0.216, 0.288],
    );

    // Click the moving card once, without Playwright waiting for it to settle.
    await introPage.goto(baseUrl + "/?five-posters=1", {
      waitUntil: "domcontentloaded",
    });
    await firstScroller
      .locator('[data-scroller-intro-phase="animating"]')
      .waitFor();
    const target = await introPage.waitForFunction(
      () => {
        const track = document.querySelector(
          ".scroller-slot [data-scroller-intro-phase]",
        );
        if (
          !track ||
          track.getAttribute("data-scroller-intro-phase") !== "animating"
        )
          return null;
        const rect = track.getBoundingClientRect();
        const x = rect.left + rect.width / 2,
          y = rect.top + rect.height / 2;
        const card = document
          .elementFromPoint(x, y)
          ?.closest("a.movie-scroller-card");
        if (card && Number(getComputedStyle(card).opacity) > 0.5)
          return { x, y };
        return null;
      },
      undefined,
      { timeout: 3000 },
    );
    const { x, y } = await target.jsonValue();
    await introPage.mouse.click(x, y);
    await expect(
      firstScroller.locator(".movie-scroller-shell.is-open"),
    ).toHaveCount(1);
    await expect(
      firstScroller.locator("[data-scroller-intro-phase]"),
    ).toHaveAttribute("data-scroller-intro-phase", "done");
  } finally {
    releaseLastPoster();
    await introPage.close();
  }

  // Exercise the HTML deadline while a mounted scroller is still waiting
  // for artwork. The first visible frame after handoff must be settled.
  const latePage = await browser.newPage({ reducedMotion: "no-preference" });
  let releaseArtwork;
  const artwork = new Promise((resolve) => {
    releaseArtwork = resolve;
  });
  try {
    await latePage.route("https://images.example.test/**", async (route) => {
      if (route.request().url().endsWith("opening-4.svg")) await artwork;
      await route.fulfill({
        contentType: "image/svg+xml",
        body: posterFixture,
      });
    });
    await latePage.goto(baseUrl + "/he?five-posters=1", {
      waitUntil: "domcontentloaded",
    });
    const slot = latePage.locator(".scroller-slot").first();
    await slot.locator('[data-scroller-intro-phase="pre"]').waitFor();
    const link = slot.locator(".home-poster-row a").first();
    await expect(link).toHaveCSS("visibility", "hidden");
    await latePage.evaluate(() => {
      document.documentElement.dataset.homeIntro = "fallback";
    });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/he/Ax0");
    await slot.evaluate((element) => {
      window.handoff = new Promise((resolve) => {
        const sample = () => {
          if (element.querySelector(".home-poster-row")) {
            requestAnimationFrame(sample);
            return;
          }
          const track = element.querySelector("[data-scroller-intro-phase]");
          const rect = track.getBoundingClientRect();
          resolve({
            phase: track.dataset.scrollerIntroPhase,
            visible: [...track.querySelectorAll(".movie-scroller-card")].some((
              card,
            ) => {
              const bounds = card.getBoundingClientRect();
              return (
                bounds.right > rect.left &&
                bounds.left < rect.right &&
                Number(getComputedStyle(card).opacity) > 0.9
              );
            }),
          });
        };
        requestAnimationFrame(sample);
      });
    });
    releaseArtwork();
    assert.deepEqual(await latePage.evaluate(() => window.handoff), {
      phase: "done",
      visible: true,
    });
  } finally {
    releaseArtwork();
    await latePage.close();
  }

  for (const savedMotion of [false, true]) {
    const focusPage = await browser.newPage({
      reducedMotion: savedMotion ? "no-preference" : "reduce",
    });
    if (savedMotion) {
      await focusPage.addInitScript(() => {
        localStorage.setItem("kartiseret:reduce-motion", "true");
      });
    }
    let releaseEntry;
    const entry = new Promise((resolve) => {
      releaseEntry = resolve;
    });
    try {
      await focusPage.route("https://images.example.test/**", (route) =>
        route.fulfill({ contentType: "image/svg+xml", body: posterFixture }));
      await focusPage.route("**/assets/index-*.js", async (route) => {
        await entry;
        await route.continue();
      });
      await focusPage.goto(baseUrl + "/he?five-posters=1", {
        waitUntil: "commit",
      });
      const first = focusPage.locator(".scroller-slot").first();
      const link = first.locator(".home-poster-row a").first();
      await expect(link).toHaveAttribute("href", "/he/Ax0");
      await expect(link).toBeVisible();
      await link.focus();
      releaseEntry();
      await first
        .locator('[data-scroller-intro-phase="done"]')
        .waitFor({ state: "attached" });
      await expect(link).toBeFocused();
      await first.evaluate((slot) => {
        window.handoffOpacity = new Promise((resolve) => {
          const sample = () => {
            const mount = slot.querySelector(".home-scroller-mount");
            if (mount.inert) {
              requestAnimationFrame(sample);
              return;
            }
            resolve(getComputedStyle(mount).opacity);
          };
          requestAnimationFrame(sample);
        });
      });
      await link.blur();
      await expect(link).toHaveCount(0);
      assert.equal(await focusPage.evaluate(() => window.handoffOpacity), "1");
      await expect(first.locator(".home-scroller-mount")).not.toHaveAttribute(
        "inert",
        "",
      );
    } finally {
      releaseEntry();
      await focusPage.close();
    }
  }

  const noScriptPage = await browser.newPage({ javaScriptEnabled: false });
  const noScriptResponse = await noScriptPage.goto(`${baseUrl}/movies`);
  await expect(noScriptPage.locator('a[href="/Ab1"]')).toBeVisible();
  assert.equal(noScriptResponse?.status(), 200);
  assert.equal(await noScriptPage.locator("#root[data-ssr='true']").count(), 1);
  assert.equal(
    await noScriptPage
      .getByRole("heading", {
        name: nowPlayingHeading,
        exact: true,
        level: 1,
      })
      .count(),
    1,
  );
  assert.equal(await noScriptPage.locator('a[href="/Ab1"]').count(), 1);
  if (screenshotDir) {
    await noScriptPage.screenshot({
      path: join(screenshotDir, "movies-desktop-without-javascript.png"),
      fullPage: true,
    });
  }
  await noScriptPage.close();

  const noScriptHomePage = await browser.newPage({
    javaScriptEnabled: false,
    viewport: { width: 1280, height: 900 },
  });
  await noScriptHomePage.goto(`${baseUrl}/`);
  await expect(
    noScriptHomePage.locator(".home-poster-row a").first(),
  ).toBeVisible();
  assert.equal(
    await noScriptHomePage
      .getByRole("heading", { name: "New Releases" })
      .count(),
    1,
  );
  assert.equal(
    await noScriptHomePage
      .getByRole("heading", { name: "Coming Soon" })
      .count(),
    1,
  );
  assert.equal(
    await noScriptHomePage
      .getByRole("heading", { name: "Back in Theaters" })
      .count(),
    1,
  );
  assert.equal(
    await noScriptHomePage.locator(".movie-scroller-card").count(),
    0,
    "the browser-only poster scroller remains unmounted when JavaScript is disabled",
  );
  if (screenshotDir) {
    await noScriptHomePage.screenshot({
      path: join(screenshotDir, "home-desktop-without-javascript.png"),
      fullPage: true,
    });
  }
  await noScriptHomePage.close();

  const delayedHomePage = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "no-preference",
  });
  const delayedHomeErrors = [];
  let releaseHomeEntryScript;
  let notifyHomeEntryScriptRequested;
  const homeEntryScriptRequested = new Promise((resolveRequested) => {
    notifyHomeEntryScriptRequested = resolveRequested;
  });
  const homeRequestOrder = [];
  const homeNavigationStartedAt = Date.now();
  let homePosterRequestAt = null;
  delayedHomePage.on("pageerror", (error) =>
    delayedHomeErrors.push(error.message));
  delayedHomePage.on("console", (message) => {
    if (/hydration|did not match|server rendered/i.test(message.text())) {
      delayedHomeErrors.push(message.text());
    }
  });
  delayedHomePage.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname === "images.example.test") {
      homeRequestOrder.push("poster");
      homePosterRequestAt ??= Date.now();
    }
    if (url.pathname === "/api/auth/get-session") {
      homeRequestOrder.push("auth");
    }
  });
  await delayedHomePage.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "images.example.test") {
      await route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: posterFixture,
      });
      return;
    }
    if (
      url.hostname === "127.0.0.1" &&
      /\/assets\/index-[^/]+\.js$/.test(url.pathname)
    ) {
      notifyHomeEntryScriptRequested();
      await new Promise((resolveRelease) => {
        releaseHomeEntryScript = resolveRelease;
      });
    }
    await route.continue();
  });
  await delayedHomePage.goto(baseUrl + "/", { waitUntil: "commit" });
  await homeEntryScriptRequested;
  assert.equal(
    await delayedHomePage.locator("#root[data-ssr='true']").count(),
    1,
  );
  assert.equal(
    await delayedHomePage
      .getByRole("heading", { name: "New Releases" })
      .count(),
    1,
  );
  assert.equal(
    await delayedHomePage.locator(".movie-scroller-card").count(),
    0,
    "the existing poster scroller is not rendered or reshaped by SSR",
  );
  assert.ok(
    homeRequestOrder.includes("poster"),
    "the initial viewport posters are requested from HTML before the app script runs",
  );
  assert.ok(!homeRequestOrder.includes("auth"));
  assert.equal(
    await delayedHomePage
      .locator(".home-poster-row")
      .first()
      .evaluate((row) => getComputedStyle(row).visibility),
    "hidden",
    "the server posters never flash while the application script loads",
  );
  const desktopBeforeHydration = await delayedHomePage.evaluate(() => {
    const slot = document.querySelector(".scroller-slot");
    const nextHeading = [...document.querySelectorAll(".section-heading")][1];
    return {
      slotHeight: slot?.getBoundingClientRect().height,
      nextHeadingY: nextHeading?.getBoundingClientRect().y,
    };
  });
  if (screenshotDir) {
    await delayedHomePage.screenshot({
      path: join(screenshotDir, "home-desktop-before-hydration.png"),
      fullPage: true,
    });
  }
  releaseHomeEntryScript?.();
  await delayedHomePage
    .locator(".scroller-slot")
    .first()
    .locator('[data-scroller-intro-phase="animating"]')
    .waitFor();
  await delayedHomePage.waitForFunction(() =>
    [...document.querySelectorAll(".movie-scroller-card img")].some((image) => {
      const bounds = image.getBoundingClientRect();
      return (
        image.complete &&
        image.naturalWidth > 0 &&
        bounds.right > 0 &&
        bounds.bottom > 0 &&
        bounds.left < innerWidth &&
        bounds.top < innerHeight
      );
    }));
  await delayedHomePage.waitForTimeout(1400);
  assert.deepEqual(delayedHomeErrors, []);
  assert.ok(homeRequestOrder.includes("poster"));
  assert.ok(homePosterRequestAt !== null);
  const desktopAfterHydration = await delayedHomePage.evaluate(() => {
    const slot = document.querySelector(".scroller-slot");
    const nextHeading = [...document.querySelectorAll(".section-heading")][1];
    return {
      slotHeight: slot?.getBoundingClientRect().height,
      nextHeadingY: nextHeading?.getBoundingClientRect().y,
      visibleLoadedPosters: [
        ...document.querySelectorAll(".movie-scroller-card img"),
      ].filter((image) => {
        const bounds = image.getBoundingClientRect();
        return (
          image.complete &&
          image.naturalWidth > 0 &&
          bounds.right > 0 &&
          bounds.bottom > 0 &&
          bounds.left < innerWidth &&
          bounds.top < innerHeight
        );
      }).length,
    };
  });
  assert.ok(desktopAfterHydration.visibleLoadedPosters > 0);
  assert.ok(
    Math.abs(
      desktopAfterHydration.nextHeadingY - desktopBeforeHydration.nextHeadingY,
    ) < 1,
    "mounting the existing scroller does not move the next section",
  );
  if (screenshotDir) {
    await delayedHomePage.screenshot({
      path: join(screenshotDir, "home-desktop-after-hydration.png"),
      fullPage: true,
    });
  }
  const firstPosterRequestElapsed =
    homePosterRequestAt - homeNavigationStartedAt;
  await delayedHomePage.close();
  console.log(
    "Existing scroller mounted after hydration: first poster request " +
      firstPosterRequestElapsed +
      "ms, " +
      desktopAfterHydration.visibleLoadedPosters +
      " decoded posters visible, no hydration errors.",
  );

  const mobileHomePage = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  const mobileHomeErrors = [];
  let releaseMobileHomeEntryScript;
  let notifyMobileHomeEntryScriptRequested;
  const mobileHomeEntryScriptRequested = new Promise((resolveRequested) => {
    notifyMobileHomeEntryScriptRequested = resolveRequested;
  });
  mobileHomePage.on("pageerror", (error) =>
    mobileHomeErrors.push(error.message));
  mobileHomePage.on("console", (message) => {
    if (/hydration|did not match|server rendered/i.test(message.text())) {
      mobileHomeErrors.push(message.text());
    }
  });
  await mobileHomePage.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "images.example.test") {
      await route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: posterFixture,
      });
      return;
    }
    if (
      url.hostname === "127.0.0.1" &&
      /\/assets\/index-[^/]+\.js$/.test(url.pathname)
    ) {
      notifyMobileHomeEntryScriptRequested();
      await new Promise((resolveRelease) => {
        releaseMobileHomeEntryScript = resolveRelease;
      });
    }
    await route.continue();
  });
  await mobileHomePage.goto(baseUrl + "/", { waitUntil: "commit" });
  await mobileHomeEntryScriptRequested;
  await mobileHomePage.waitForFunction(() => {
    const slot = document.querySelector(".scroller-slot");
    return (
      document.documentElement.dataset.deviceType === "mobile" &&
      slot &&
      getComputedStyle(slot).minHeight === "300px"
    );
  });
  await expect(mobileHomePage.locator(".home-poster-row").first()).toHaveCSS(
    "visibility",
    "hidden",
  );
  const mobileBeforeHydration = await mobileHomePage.evaluate(() => {
    const slot = document.querySelector(".scroller-slot");
    const nextHeading = [...document.querySelectorAll(".section-heading")][1];
    return {
      slotHeight: slot?.getBoundingClientRect().height,
      nextHeadingY: nextHeading?.getBoundingClientRect().y,
    };
  });
  assert.equal(await mobileHomePage.locator(".movie-scroller-card").count(), 0);
  if (screenshotDir) {
    await mobileHomePage.screenshot({
      path: join(screenshotDir, "home-mobile-before-hydration.png"),
      fullPage: true,
    });
  }
  releaseMobileHomeEntryScript?.();
  await mobileHomePage.waitForFunction(() =>
    [...document.querySelectorAll(".movie-scroller-card img")].some((image) => {
      const bounds = image.getBoundingClientRect();
      return (
        image.complete &&
        image.naturalWidth > 0 &&
        bounds.right > 0 &&
        bounds.bottom > 0 &&
        bounds.left < innerWidth &&
        bounds.top < innerHeight
      );
    }));
  const mobileAfterHydration = await mobileHomePage.evaluate(() => {
    const slot = document.querySelector(".scroller-slot");
    const nextHeading = [...document.querySelectorAll(".section-heading")][1];
    return {
      slotHeight: slot?.getBoundingClientRect().height,
      nextHeadingY: nextHeading?.getBoundingClientRect().y,
    };
  });
  assert.deepEqual(
    mobileAfterHydration,
    mobileBeforeHydration,
    "the reserved mobile scroller slot stays fixed while the original scroller mounts",
  );
  assert.deepEqual(mobileHomeErrors, []);
  if (screenshotDir) {
    await mobileHomePage.screenshot({
      path: join(screenshotDir, "home-mobile-after-hydration.png"),
      fullPage: true,
    });
  }
  await mobileHomePage.close();

  const mobilePage = await browser.newPage({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  await mobilePage.goto(`${baseUrl}/movies`);
  assert.equal(
    await mobilePage
      .getByRole("heading", {
        name: nowPlayingHeading,
        exact: true,
        level: 1,
      })
      .count(),
    1,
  );
  assert.equal(await mobilePage.locator('a[href="/Ab1"]').count(), 1);
  if (screenshotDir) {
    await mobilePage.screenshot({
      path: join(screenshotDir, "movies-mobile-without-javascript.png"),
      fullPage: true,
    });
  }
  await mobilePage.close();

  const mobileHydrationPage = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  const mobileHydrationErrors = [];
  let releaseMobileEntryScript;
  let releaseMobileRouteChunk;
  let notifyMobileEntryScriptRequested;
  let notifyMobileRouteChunkRequested;
  const mobileEntryScriptRequested = new Promise((resolveRequested) => {
    notifyMobileEntryScriptRequested = resolveRequested;
  });
  const mobileRouteChunkRequested = new Promise((resolveRequested) => {
    notifyMobileRouteChunkRequested = resolveRequested;
  });
  mobileHydrationPage.on("pageerror", (error) =>
    mobileHydrationErrors.push(error.message));
  mobileHydrationPage.on("console", (message) => {
    if (/hydration|did not match|server rendered/i.test(message.text())) {
      mobileHydrationErrors.push(message.text());
    }
  });
  await mobileHydrationPage.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1") {
      await route.fulfill({
        status: 200,
        contentType: "image/gif",
        body: Buffer.from("R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=", "base64"),
      });
      return;
    }
    if (/\/assets\/index-[^/]+\.js$/.test(url.pathname)) {
      notifyMobileEntryScriptRequested();
      await new Promise((resolveRelease) => {
        releaseMobileEntryScript = resolveRelease;
      });
    }
    if (/\/assets\/PosterGridPage-[^/]+\.js$/.test(url.pathname)) {
      notifyMobileRouteChunkRequested();
      await new Promise((resolveRelease) => {
        releaseMobileRouteChunk = resolveRelease;
      });
    }
    await route.continue();
  });
  await mobileHydrationPage.goto(`${baseUrl}/movies`, {
    waitUntil: "commit",
  });
  await mobileEntryScriptRequested;
  assert.equal(
    await mobileHydrationPage.locator("#root[data-ssr='true']").count(),
    1,
  );
  const mobileHeading = mobileHydrationPage.getByRole("heading", {
    name: nowPlayingHeading,
    exact: true,
    level: 1,
  });
  await mobileHeading.waitFor({ state: "visible" });
  assert.equal(await mobileHeading.count(), 1);
  const headingBeforeHydration = await mobileHeading.boundingBox();
  assert.ok(headingBeforeHydration);
  const mobilePoster = mobileHydrationPage
    .locator(".poster-grid-page-tile")
    .first();
  await mobilePoster.waitFor({ state: "visible" });
  const posterBeforeHydration = await mobilePoster.boundingBox();
  assert.ok(posterBeforeHydration);
  const switcherDisplacement = await mobileHydrationPage
    .getByRole("group", { name: "Now Playing release category" })
    .evaluate((switcher) => {
      const grid = switcher
        .closest(".catalog-browser-page")
        ?.querySelector(".poster-grid-page");
      if (!(grid instanceof HTMLElement)) {
        throw new Error("Missing server-rendered catalog grid");
      }
      const topWithGrid = switcher.getBoundingClientRect().top;
      const previousDisplay = grid.style.display;
      grid.style.display = "none";
      try {
        return switcher.getBoundingClientRect().top - topWithGrid;
      } finally {
        grid.style.display = previousDisplay;
      }
    });
  assert.ok(
    Math.abs(switcherDisplacement) < 1,
    "the mobile category switcher stays in place if the grid is briefly absent",
  );
  if (screenshotDir) {
    await mobileHydrationPage.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await mobileHydrationPage.screenshot({
      path: join(screenshotDir, "movies-mobile-before-hydration.png"),
      fullPage: true,
    });
  }
  releaseMobileEntryScript?.();
  await mobileRouteChunkRequested;
  assert.equal(await mobileHeading.count(), 1);
  const headingDuringPreload = await mobileHeading.boundingBox();
  assert.ok(headingDuringPreload);
  assert.ok(
    Math.abs(headingDuringPreload.y - headingBeforeHydration.y) < 1,
    "server-rendered heading should stay in place while the route chunk loads",
  );
  if (screenshotDir) {
    await mobileHydrationPage.screenshot({
      path: join(screenshotDir, "movies-mobile-during-route-preload.png"),
      fullPage: true,
    });
  }
  releaseMobileRouteChunk?.();
  await mobileHydrationPage.waitForLoadState("load");
  await mobileHydrationPage.waitForTimeout(150);
  assert.equal(await mobileHeading.count(), 1);
  const headingAfterHydration = await mobileHeading.boundingBox();
  assert.ok(headingAfterHydration);
  const posterAfterHydration = await mobilePoster.boundingBox();
  assert.ok(posterAfterHydration);
  assert.ok(
    Math.abs(posterAfterHydration.width - posterBeforeHydration.width) < 1 &&
      Math.abs(posterAfterHydration.height - posterBeforeHydration.height) <
        1 &&
      Math.abs(headingAfterHydration.y - headingBeforeHydration.y) < 1,
    "mobile poster and heading layout should remain stable through hydration",
  );
  assert.deepEqual(mobileHydrationErrors, []);
  if (screenshotDir) {
    await mobileHydrationPage.screenshot({
      path: join(screenshotDir, "movies-mobile-after-hydration.png"),
      fullPage: true,
    });
  }
  console.log("Mobile poster dimensions before/after hydration:", {
    before: {
      width: posterBeforeHydration.width,
      height: posterBeforeHydration.height,
    },
    after: {
      width: posterAfterHydration.width,
      height: posterAfterHydration.height,
    },
  });
  await mobileHydrationPage.close();

  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  const hydrationErrors = [];
  let pauseDesktopEntryScript = true;
  let pauseDesktopRouteChunk = true;
  let releaseDesktopEntryScript;
  let releaseDesktopRouteChunk;
  let notifyDesktopEntryScriptRequested;
  let notifyDesktopRouteChunkRequested;
  const desktopEntryScriptRequested = new Promise((resolveRequested) => {
    notifyDesktopEntryScriptRequested = resolveRequested;
  });
  const desktopRouteChunkRequested = new Promise((resolveRequested) => {
    notifyDesktopRouteChunkRequested = resolveRequested;
  });
  page.on("pageerror", (error) => hydrationErrors.push(error.message));
  page.on("console", (message) => {
    if (/hydration|did not match|server rendered/i.test(message.text())) {
      hydrationErrors.push(message.text());
    }
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1") {
      await route.fulfill({
        status: 200,
        contentType: "image/gif",
        body: Buffer.from("R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=", "base64"),
      });
      return;
    }
    if (
      pauseDesktopEntryScript &&
      /\/assets\/index-[^/]+\.js$/.test(url.pathname)
    ) {
      pauseDesktopEntryScript = false;
      notifyDesktopEntryScriptRequested();
      await new Promise((resolveRelease) => {
        releaseDesktopEntryScript = resolveRelease;
      });
    }
    if (
      pauseDesktopRouteChunk &&
      /\/assets\/PosterGridPage-[^/]+\.js$/.test(url.pathname)
    ) {
      pauseDesktopRouteChunk = false;
      notifyDesktopRouteChunkRequested();
      await new Promise((resolveRelease) => {
        releaseDesktopRouteChunk = resolveRelease;
      });
    }
    await route.continue();
  });

  await page.goto(`${baseUrl}/movies`, { waitUntil: "commit" });
  await desktopEntryScriptRequested;
  const analyticsScript = page.locator(
    'script[src="/_vercel/insights/script.js"]',
  );
  await expect(analyticsScript).toHaveCount(0);
  const root = page.locator("#root[data-ssr='true']");
  assert.equal(await root.count(), 1);
  const desktopHeading = page.getByRole("heading", {
    name: nowPlayingHeading,
    exact: true,
    level: 1,
  });
  await desktopHeading.waitFor({ state: "visible" });
  assert.equal(await desktopHeading.count(), 1);
  const desktopHeadingBeforeHydration = await desktopHeading.boundingBox();
  assert.ok(desktopHeadingBeforeHydration);
  const desktopPoster = page.locator(".poster-grid-page-tile").first();
  await desktopPoster.waitFor({ state: "visible" });
  const desktopPosterBeforeHydration = await desktopPoster.boundingBox();
  assert.ok(desktopPosterBeforeHydration);
  const gridOffset = await page.locator(".poster-grid-page").evaluate((
    grid,
  ) => {
    const parent = grid
      .closest(".catalog-browser-page")
      .getBoundingClientRect();
    const box = grid.getBoundingClientRect();
    return box.left + box.right - parent.left - parent.right;
  });
  assert.ok(Math.abs(gridOffset) < 1, "Poster grid is centered in the catalog");
  assert.equal(await page.locator('a[href="/Ab1"]').count(), 1);
  if (screenshotDir) {
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.screenshot({
      path: join(screenshotDir, "movies-desktop-before-hydration.png"),
      fullPage: true,
    });
  }
  releaseDesktopEntryScript?.();
  await desktopRouteChunkRequested;
  assert.equal(await desktopHeading.count(), 1);
  const desktopHeadingDuringPreload = await desktopHeading.boundingBox();
  assert.ok(desktopHeadingDuringPreload);
  assert.ok(
    Math.abs(desktopHeadingDuringPreload.y - desktopHeadingBeforeHydration.y) <
      1,
    "server-rendered heading should stay in place while the desktop route chunk loads",
  );
  if (screenshotDir) {
    await page.screenshot({
      path: join(screenshotDir, "movies-desktop-during-route-preload.png"),
      fullPage: true,
    });
  }
  releaseDesktopRouteChunk?.();
  await page.waitForLoadState("load");
  await expect(analyticsScript).toHaveCount(1);
  await page.waitForTimeout(150);
  assert.equal(await desktopHeading.count(), 1);
  const desktopHeadingAfterHydration = await desktopHeading.boundingBox();
  const desktopPosterAfterHydration = await desktopPoster.boundingBox();
  assert.ok(desktopHeadingAfterHydration);
  assert.ok(desktopPosterAfterHydration);
  assert.ok(
    Math.abs(desktopHeadingAfterHydration.y - desktopHeadingBeforeHydration.y) <
      1 &&
      Math.abs(
        desktopPosterAfterHydration.width - desktopPosterBeforeHydration.width,
      ) < 1 &&
      Math.abs(
        desktopPosterAfterHydration.height -
          desktopPosterBeforeHydration.height,
      ) < 1,
    "desktop heading and poster layout should remain stable through hydration",
  );
  assert.equal(await page.locator('link[rel="canonical"]').count(), 1);
  assert.equal(
    await page.locator('link[rel="canonical"]').getAttribute("href"),
    "https://seret.site/movies",
  );
  assert.deepEqual(hydrationErrors, []);
  if (screenshotDir) {
    await page.screenshot({
      path: join(screenshotDir, "movies-desktop-after-hydration.png"),
      fullPage: true,
    });
  }

  const delayedApiPage = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  const delayedApiRequests = [];
  const delayedApiHydrationErrors = [];
  delayedApiPage.on("pageerror", (error) =>
    delayedApiHydrationErrors.push(error.message));
  delayedApiPage.on("console", (message) => {
    if (/hydration|did not match|server rendered/i.test(message.text())) {
      delayedApiHydrationErrors.push(message.text());
    }
  });
  await delayedApiPage.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1") {
      await route.fulfill({
        status: 200,
        contentType: "image/gif",
        body: Buffer.from("R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=", "base64"),
      });
      return;
    }
    if (!url.pathname.startsWith("/api/")) {
      await route.continue();
      return;
    }
    delayedApiRequests.push(url.pathname);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 700));
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        data: null,
        error: { code: "temporarily_unavailable", message: "Try again." },
      }),
    });
  });
  await delayedApiPage.goto(`${baseUrl}/movies?stale=1`, {
    waitUntil: "domcontentloaded",
  });
  await delayedApiPage.waitForLoadState("load");
  await delayedApiPage
    .getByRole("heading", {
      name: nowPlayingHeading,
      exact: true,
      level: 1,
    })
    .waitFor({ state: "visible", timeout: 5_000 });
  assert.equal(
    await delayedApiPage
      .getByRole("heading", {
        name: nowPlayingHeading,
        exact: true,
        level: 1,
      })
      .count(),
    1,
  );
  assert.equal(await delayedApiPage.locator('a[href="/Ab1"]').count(), 1);
  assert.ok(
    delayedApiRequests.includes("/api/v1/catalog/now-playing"),
    "stale catalog data refetches",
  );
  assert.ok(
    delayedApiRequests.includes("/api/auth/get-session"),
    "client preferences initialize after hydration",
  );
  await delayedApiPage.waitForTimeout(850);
  assert.equal(
    await delayedApiPage
      .getByRole("heading", {
        name: nowPlayingHeading,
        exact: true,
        level: 1,
      })
      .count(),
    1,
  );
  assert.equal(await delayedApiPage.locator('a[href="/Ab1"]').count(), 1);
  assert.deepEqual(delayedApiHydrationErrors, []);
  await delayedApiPage.close();

  const failedScriptPage = await browser.newPage();
  await failedScriptPage.route("**/assets/index-*.js", (route) =>
    route.abort());
  await failedScriptPage.goto(`${baseUrl}/movies`);
  await failedScriptPage.waitForTimeout(300);
  assert.equal(
    await failedScriptPage
      .getByRole("heading", {
        name: nowPlayingHeading,
        exact: true,
        level: 1,
      })
      .count(),
    1,
  );
  assert.equal(await failedScriptPage.locator('a[href="/Ab1"]').count(), 1);
  await failedScriptPage.close();

  await page.goto(`${baseUrl}/share000`, { waitUntil: "load" });
  assert.equal(new URL(page.url()).pathname, "/share000");
  assert.equal(await page.locator('link[rel="canonical"]').count(), 1);
  assert.equal(
    await page.locator('link[rel="canonical"]').getAttribute("href"),
    "https://seret.site/Ab1",
  );
  await page.close();

  const cityShowtimesPage = await browser.newPage({ javaScriptEnabled: false });
  await cityShowtimesPage.goto(`${baseUrl}/showtimes/jerusalem`);
  assert.equal(
    await cityShowtimesPage
      .getByRole("heading", { name: "New Releases in Jerusalem", exact: true })
      .count(),
    1,
  );
  assert.equal(
    await cityShowtimesPage
      .locator('link[rel="canonical"]')
      .getAttribute("href"),
    "https://seret.site/showtimes/jerusalem",
  );
  assert.equal(await cityShowtimesPage.locator('a[href="/Ab1"]').count(), 1);
  const rowOffset = await cityShowtimesPage
    .locator(".all-showtimes-movie-row")
    .first()
    .evaluate((row) => {
      const panel = row.getBoundingClientRect();
      const summary = row
        .querySelector(".all-showtimes-movie-summary")
        .getBoundingClientRect();
      const tickets = row
        .querySelector(".all-showtimes-theaters")
        .getBoundingClientRect();
      return summary.left + tickets.right - panel.left - panel.right;
    });
  assert.ok(Math.abs(rowOffset) < 1, "Movie and tickets are centered together");
  const ticketOffset = await cityShowtimesPage
    .locator(".all-showtimes-movie-row")
    .first()
    .evaluate((row) => {
      const grid = row.querySelector(".details-time-grid");
      const slot = grid.firstElementChild;
      grid.replaceChildren(
        ...Array.from({ length: 6 }, () => slot.cloneNode(true)),
      );
      const panel = row.getBoundingClientRect();
      const poster = row
        .querySelector(".all-showtimes-poster-shell")
        .getBoundingClientRect();
      const last = grid.lastElementChild.getBoundingClientRect();
      return (poster.left + last.right - panel.left - panel.right) / 2;
    });
  assert.ok(Math.abs(ticketOffset) < 0.05, "Full ticket row has equal margins");
  await cityShowtimesPage.close();

  const obsoleteCinemaPage = await browser.newPage({
    javaScriptEnabled: false,
  });
  const obsoleteCinemaResponse = await obsoleteCinemaPage.goto(
    `${baseUrl}/c/${cinemaIdentity.id}`,
  );
  assert.equal(obsoleteCinemaResponse?.status(), 404);
  assert.equal(obsoleteCinemaPage.url(), `${baseUrl}/c/${cinemaIdentity.id}`);
  await obsoleteCinemaPage.close();

  const cinemaPage = await browser.newPage({ javaScriptEnabled: false });
  await cinemaPage.goto(`${baseUrl}/cinemas/cinema-city-jerusalem`);
  assert.equal(
    await cinemaPage
      .getByRole("heading", { name: cinemaIdentity.displayName })
      .count(),
    1,
  );
  // One schedule link plus one deduplicated entry in the full film list.
  assert.equal(await cinemaPage.locator('a[href="/Ab1"]').count(), 2);
  assert.equal(await cinemaPage.locator('details a[href="/Ab1"]').count(), 1);
  assert.equal(
    await cinemaPage.locator('link[rel="canonical"]').getAttribute("href"),
    "https://seret.site/cinemas/cinema-city-jerusalem",
  );
  await cinemaPage.close();

  const hydratedPublicRouteCases = [
    ["/showtimes", "SSR Test Movie"],
    ["/showtimes/jerusalem", "SSR Test Movie"],
    ["/he/showtimes/jerusalem", "SSR Test Movie"],
    ["/cinemas/cinema-city-jerusalem", cinemaIdentity.displayName],
  ];
  let englishDateStrip;
  for (const [pathname, expectedContent] of hydratedPublicRouteCases) {
    const hydratedPage = await browser.newPage({ reducedMotion: "reduce" });
    const isHebrew = pathname.startsWith("/he/");
    const logicalPath = isHebrew ? pathname.slice("/he".length) : pathname;
    const { showtimeCity, publicationRevision } = makeBootstrap(logicalPath);
    const nextShowtimeDate = showtimeCity
      ? addCalendarDays(showtimeCity.endDate, 1)
      : null;
    const routeHydrationErrors = [];
    const venueRequests = [];
    if (pathname.startsWith("/cinemas/")) {
      hydratedPage.on("request", (request) => {
        if (/\/api\/v1\/(cinemas\/|showtimes\?)/.test(request.url()))
          venueRequests.push(request.url());
      });
    }
    hydratedPage.on("pageerror", (error) =>
      routeHydrationErrors.push(error.message));
    hydratedPage.on("console", (message) => {
      if (/hydration|did not match|server rendered/i.test(message.text())) {
        routeHydrationErrors.push(message.text());
      }
    });
    await hydratedPage.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "images.example.test") {
        await route.fulfill({
          status: 200,
          contentType: "image/svg+xml",
          body: posterFixture,
        });
        return;
      }
      await route.continue();
    });
    if (showtimeCity && nextShowtimeDate) {
      await hydratedPage.route("**/api/v1/showtimes?*", (route) => {
        const { searchParams } = new URL(route.request().url());
        assert.equal(searchParams.get("city"), showtimeCity.city);
        assert.equal(searchParams.get("startDate"), nextShowtimeDate);
        assert.ok(searchParams.get("endDate") >= nextShowtimeDate);
        return route.fulfill({
          headers: { [PUBLICATION_REVISION_HEADER]: publicationRevision },
          json: {
            data: {
              showtimes: [
                {
                  ...showtimeCity.showtimes[0],
                  dateOfShowing: nextShowtimeDate,
                },
              ],
            },
            error: null,
          },
        });
      });
    }
    await hydratedPage.goto(`${baseUrl}${pathname}`, { waitUntil: "load" });
    await hydratedPage
      .getByText(expectedContent, { exact: true })
      .first()
      .waitFor({ state: "visible" });
    await hydratedPage.waitForTimeout(100);
    assert.equal(
      await hydratedPage
        .locator(`a[href="${isHebrew ? "/he" : ""}/Ab1"]`)
        .count(),
      pathname.includes("/cinemas/") ? 2 : 1,
      `${pathname} retains its server-rendered movie link after hydration`,
    );
    if (nextShowtimeDate) {
      const dayPicker = hydratedPage.getByRole("radiogroup", {
        name: isHebrew ? "בחירת יום להקרנה" : "Choose showtime day",
      });
      const days = dayPicker.getByRole("radio");
      const previousDate = hydratedPage.getByRole("button", {
        name: isHebrew ? "התאריך הקודם" : "Previous showtime date",
      });
      const nextDate = hydratedPage.getByRole("button", {
        name: isHebrew ? "התאריך הבא" : "Next showtime date",
      });
      const readDateStrip = () =>
        dayPicker.evaluate((track) => {
          const shell = track.closest(".showtime-day-picker-shell");
          const center = (element) => {
            const { left, width } = element.getBoundingClientRect();
            return left + width / 2;
          };
          const origin = center(track.parentElement);
          return [
            track.querySelectorAll('[role="radio"]')[0],
            track.querySelectorAll('[role="radio"]')[1],
            track.querySelector(".showtime-day-button--edge-ghost-before"),
            ...shell.querySelectorAll(".scroll-arrow"),
          ].map((element) => center(element) - origin);
        });
      const expectCentered = (index) =>
        expect
          .poll(async () => {
            const viewport = await dayPicker.locator("..").boundingBox();
            const day = await days.nth(index).boundingBox();
            return Math.abs(
              day.x + day.width / 2 - viewport.x - viewport.width / 2,
            );
          })
          .toBeLessThan(1);

      await expect(days.first()).toHaveAttribute("aria-checked", "true");
      await expect(previousDate).toBeDisabled();
      await expectCentered(0);
      if (pathname === "/showtimes/jerusalem") {
        englishDateStrip = await readDateStrip();
        assert.ok(englishDateStrip[1] > 0, "Later English dates extend right");
      } else if (isHebrew) {
        const hebrewDateStrip = await readDateStrip();
        for (const [index, offset] of hebrewDateStrip.entries()) {
          assert.ok(
            Math.abs(offset + englishDateStrip[index]) < 1,
            `Hebrew date strip element ${index} mirrors English`,
          );
        }
      }

      await nextDate.click();
      await expect(days.nth(1)).toHaveAttribute("aria-checked", "true");
      await expectCentered(1);
      await previousDate.click();
      await expect(days.first()).toHaveAttribute("aria-checked", "true");
      await expectCentered(0);

      if (logicalPath === "/showtimes/jerusalem") {
        const { x, y, width, height } = await days.first().boundingBox();
        await hydratedPage.mouse.move(x + width / 2, y + height / 2);
        await hydratedPage.mouse.down();
        await hydratedPage.mouse.move(
          x + width / 2 + (isHebrew ? width : -width),
          y + height / 2,
          { steps: 8 },
        );
        await hydratedPage.waitForTimeout(120);
        await hydratedPage.mouse.up();
        await expect(days.nth(1)).toHaveAttribute("aria-checked", "true");
        await expectCentered(1);
        await days.nth(1).press(isHebrew ? "ArrowRight" : "ArrowLeft");
        await expect(days.first()).toHaveAttribute("aria-checked", "true");
        await expectCentered(0);

        await hydratedPage.mouse.move(x + width / 2, y + height / 2);
        await hydratedPage.mouse.wheel(isHebrew ? -width : width, 0);
        await expect(days.nth(1)).toHaveAttribute("aria-checked", "true");
        await expectCentered(1);
        await hydratedPage.mouse.wheel(isHebrew ? width : -width, 0);
        await expect(days.first()).toHaveAttribute("aria-checked", "true");
        await expectCentered(0);
      }

      await expect(days.nth(7)).toBeEnabled();
      for (let day = 0; day < 6; day += 1) {
        await days.nth(day).press(isHebrew ? "ArrowLeft" : "ArrowRight");
        await expect(days.nth(day + 1)).toHaveAttribute("aria-checked", "true");
      }
      await days.nth(7).click();
      await expect(days.nth(7)).toHaveAttribute("aria-checked", "true");
      await expect(
        hydratedPage
          .locator(`[data-showtime-date="${nextShowtimeDate}"]`)
          .getByRole("link", { name: /23:59/ }),
      ).toBeVisible();
    }
    assert.deepEqual(
      routeHydrationErrors,
      [],
      `${pathname} hydrates from the same public route component tree`,
    );
    assert.deepEqual(
      venueRequests,
      [],
      "fresh venue needs neither a second venue request nor the default city schedule",
    );
    await hydratedPage.close();
  }
} finally {
  await browser.close();
  await new Promise((resolveClose, rejectClose) =>
    server.close((error) => (error ? rejectClose(error) : resolveClose())));
}

console.log(
  "Built browser SSR smoke passed with JavaScript disabled and after hydration.",
);
