import { addCalendarDays, buildMovieShowtimeSharePath, encodeStructuredShowtimeShareCode, getJerusalemCinemaDate } from "@kartiseret/contracts/showtime-links";
import { getCinemaIdentityById } from "@kartiseret/contracts/cinema-identities";
import { test, expect, type Page } from "@playwright/test";
import { Client } from "pg";

const API_ROOT = "/api/v1/";
const TRANSPARENT_GIF = Buffer.from(
  "R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
  "base64",
);

async function blockExternalServices(page: Page): Promise<void> {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost"].includes(url.hostname)) {
      await route.continue();
      return;
    }

    if (
      url.hostname === "basemaps.cartocdn.com" &&
      url.pathname.endsWith("/style.json")
    ) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ version: 8, sources: {}, layers: [] }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "image/gif",
      body: TRANSPARENT_GIF,
    });
  });
}

function addApiRequestCapture(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith(API_ROOT)) {
      requests.push(`${request.method()} ${url.pathname}${url.search}`);
    }
  });
  return requests;
}

async function getFixtureShowtimeDate(
  page: Page,
  city: string,
  tmdbId = "9100001",
): Promise<string> {
  const startDate = getJerusalemCinemaDate(new Date());
  const endDate = addCalendarDays(startDate, 30);
  if (!endDate) {
    throw new Error("Could not calculate the browser fixture date range.");
  }

  const response = await page.request.get(
    `${API_ROOT}showtimes?${new URLSearchParams({
      city,
      startDate,
      endDate,
      tmdbId,
    })}`,
  );
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as {
    data: { showtimes: Array<{ cinema: string; dateOfShowing: string }> };
  };
  const fixture =
    body.data.showtimes.find((row) =>
      row.cinema.startsWith("Development Cinema ")) ?? body.data.showtimes[0];
  if (!fixture) {
    throw new Error(`No seeded showtime fixture was found for ${city}.`);
  }
  return fixture.dateOfShowing;
}

async function getFarFixtureShowtimeRows(page: Page, tmdbId: string) {
  const today = getJerusalemCinemaDate(new Date());
  const startDate = addCalendarDays(today, 70);
  const endDate = addCalendarDays(today, 80);
  if (!startDate || !endDate) {
    throw new Error("Could not calculate the far-ahead browser fixture range.");
  }

  const response = await page.request.get(
    `${API_ROOT}showtimes?${new URLSearchParams({
      city: "Tel Aviv",
      startDate,
      endDate,
      tmdbId,
    })}`,
  );
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as {
    data: {
      showtimes: Array<{
        cinema: string;
        dateOfShowing: string;
        showtime: string;
      }>;
    };
  };
  return body.data.showtimes.filter((row) =>
    row.cinema.startsWith("Development Cinema "));
}

function dateCalendarLabel(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(year!, month! - 1, day!, 12));
}

function escapeRegularExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The preceding account tests share this browser suite's loopback address.
// Give public navigation its own session request budget in the disposable DB.
test.beforeAll(async () => {
  const target = new URL(process.env.TEST_DATABASE_URL ?? "http://invalid");
  if (
    !["localhost", "127.0.0.1", "::1"].includes(target.hostname) ||
    target.pathname !== "/kartiseret_test"
  ) {
    throw new Error("Local disposable database required");
  }
  const database = new Client({ connectionString: target.href });
  await database.connect();
  try {
    await database.query("DELETE FROM app_auth.rate_limits");
  } finally {
    await database.end();
  }
});

test.beforeEach(async ({ page }) => {
  await blockExternalServices(page);
});

async function pickCity(page: Page, city: string, selector: string) {
  await page.locator(selector).click();
  const map = page.getByRole("dialog", { name: "Select a city" });
  await map.getByRole("button", { name: "Open city list" }).click();
  await map.getByRole("option", { name: city, exact: true }).click();
  await expect(map).toHaveCount(0);
}

function pickNavbarCity(page: Page, city: string) {
  return pickCity(page, city, ".navbar-actions .location-menu-trigger");
}

async function expectGuestCity(page: Page, city: string) {
  await expect(
    page.locator(".navbar-actions .location-menu-trigger"),
  ).toHaveAccessibleName(`Open city selector. Current city: ${city}`);
  expect(
    await page.evaluate(() => localStorage.getItem("guest_location_v1")),
  ).toBe(city);
}

test("inline city choices follow guests across movie, showtimes and cinematheques pages", async ({
  page,
}) => {
  const date = await getFixtureShowtimeDate(page, "Tel Aviv");
  const selection = { movieCode: "D01", date, filterMask: 45120 };
  const original = encodeStructuredShowtimeShareCode({
    ...selection,
    city: "Jerusalem",
  });
  const updated = encodeStructuredShowtimeShareCode({
    ...selection,
    city: "Tel Aviv",
  });

  await page.goto(`/${original}`);
  await pickCity(page, "Tel Aviv", ".details-day-picker-city");
  await expect(page).toHaveURL(`/${updated}`);
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Tel Aviv"),
  ).toBeVisible();
  await expectGuestCity(page, "Tel Aviv");

  await page.goto(`/${original}`);
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Jerusalem"),
  ).toBeVisible();
  await expectGuestCity(page, "Tel Aviv");

  await page.goto("/showtimes");
  await expect(page.getByLabel("All showtimes in Tel Aviv")).toBeVisible();
  await pickCity(page, "Jerusalem", ".all-showtimes-page-city");
  await expect(page).toHaveURL("/showtimes/jerusalem");
  await expectGuestCity(page, "Jerusalem");

  await page.goto("/cinematheques");
  await expect(
    page.getByLabel("Cinematheque showtimes in Jerusalem"),
  ).toBeVisible();
  await pickCity(page, "Tel Aviv", ".all-showtimes-page-city");
  await expect(
    page.getByLabel("Cinematheque showtimes in Tel Aviv"),
  ).toBeVisible();
  await expectGuestCity(page, "Tel Aviv");
  await page.reload();
  await expect(
    page.getByLabel("Cinematheque showtimes in Tel Aviv"),
  ).toBeVisible();
  await pickNavbarCity(page, "Jerusalem");
  await expect(
    page.getByLabel("Cinematheque showtimes in Jerusalem"),
  ).toBeVisible();
  await expectGuestCity(page, "Jerusalem");
});

test("changing city in a movie keeps newly edited cinema filters out of the saved defaults", async ({
  page,
}) => {
  const date = await getFixtureShowtimeDate(page, "Tel Aviv");
  const selection = { movieCode: "D01", date, filterMask: 0 };
  const original = encodeStructuredShowtimeShareCode({
    ...selection,
    city: "Jerusalem",
  });
  await page.goto(`/${original}`);
  await page.getByRole("button", { name: "Filter showtimes" }).click();
  const cinemas = page.getByRole("group", { name: "Cinema filters" });
  await cinemas.locator("summary").click();
  await cinemas.getByRole("button", { name: /Lev Cinema/ }).click();
  await page.keyboard.press("Escape");

  await pickCity(page, "Tel Aviv", ".details-day-picker-city");
  const updated = buildMovieShowtimeSharePath({
    ...selection,
    city: "Tel Aviv",
    excludedCinemaIds: ["JtkKielHHLJ5"],
  })!;
  await expect(page).toHaveURL(updated);
  await expectGuestCity(page, "Tel Aviv");
  await page.reload();
  await expect(page).toHaveURL(updated);
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Tel Aviv"),
  ).toBeVisible();

  await page.goto("/D01");
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Tel Aviv"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Filter showtimes", exact: true }),
  ).toBeVisible();
});

test("city links save explicit choices while shared routes and history keep the default", async ({
  page,
}) => {
  await page.goto("/showtimes/tel-aviv");
  await expect(page.getByLabel("All showtimes in Tel Aviv")).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("guest_location_v1")),
  ).toBeNull();
  await pickCity(page, "Tel Aviv", ".all-showtimes-page-city");
  await expectGuestCity(page, "Tel Aviv");

  await page.goto("/showtimes/jerusalem");
  await expect(page.getByLabel("All showtimes in Jerusalem")).toBeVisible();
  await expectGuestCity(page, "Tel Aviv");
  await page.getByText("Browse showtimes by city in Israel").click();
  await page
    .getByRole("link", { name: "Movie showtimes in Haifa", exact: true })
    .click();
  await expect(page).toHaveURL("/showtimes/haifa");
  await expectGuestCity(page, "Haifa");
  await page.goBack();
  await expect(page).toHaveURL("/showtimes/jerusalem");
  await expectGuestCity(page, "Haifa");
});

test("navbar city changes the open movie share with its date and filters intact", async ({
  page,
}) => {
  const fixtureDate = await getFixtureShowtimeDate(page, "Tel Aviv");
  const selection = {
    movieCode: "D01",
    date: fixtureDate,
    filterMask: 45120,
  };
  const sharedCode = encodeStructuredShowtimeShareCode({
    ...selection,
    city: "Jerusalem",
  });
  const updatedCode = encodeStructuredShowtimeShareCode({
    ...selection,
    city: "Tel Aviv",
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${sharedCode}`);
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Jerusalem"),
  ).toBeVisible();
  await pickNavbarCity(page, "Tel Aviv");
  await expect(page).toHaveURL(`/${updatedCode}`);
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Tel Aviv"),
  ).toBeVisible();
  await expect(page.locator(".details-day-panel")).toHaveAttribute(
    "data-showtime-date",
    fixtureDate,
  );
  await expect(page.getByText("19:30", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("guest_location_v1")),
  ).toBe("Tel Aviv");

  await page.goto(`/${sharedCode}`);
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Jerusalem"),
  ).toBeVisible();
  await pickNavbarCity(page, "Tel Aviv");
  await expect(page).toHaveURL(`/${updatedCode}`);
});

for (const source of ["navbar", "movie"] as const) {
  test(`${source} city keeps cinema exclusions in the open movie URL`, async ({
    page,
  }) => {
    const selection = {
      movieCode: "D01",
      date: await getFixtureShowtimeDate(page, "Tel Aviv"),
      filterMask: 0,
      excludedCinemaIds: ["GlBNYtNRhpA6"],
    };
    const updatedPath = buildMovieShowtimeSharePath({
      ...selection,
      city: "Tel Aviv",
    })!;
    expect(updatedPath).toBeTruthy();
    const shared = await page.request.post("/api/v1/public-routes/shares", {
      data: { ...selection, city: "Jerusalem" },
    });
    expect(shared.ok()).toBe(true);
    const { data } = (await shared.json()) as { data: { path: string } };

    await page.goto(data.path);
    await expect(
      page.getByLabel("Dev Catalog Film showtimes in Jerusalem"),
    ).toBeVisible();
    if (source === "navbar") await pickNavbarCity(page, "Tel Aviv");
    else await pickCity(page, "Tel Aviv", ".details-day-picker-city");
    await expectGuestCity(page, "Tel Aviv");
    await expect(page).toHaveURL(updatedPath);
    await page.reload();
    await expect(
      page.getByLabel("Dev Catalog Film showtimes in Tel Aviv"),
    ).toBeVisible();
    await expect(page).toHaveURL(updatedPath);
  });
}

test("navbar city changes All Showtimes and keeps the selected date", async ({
  page,
}) => {
  const fixtureDate = await getFixtureShowtimeDate(page, "Tel Aviv");
  await page.goto("/showtimes/jerusalem");
  const dateButton = page.getByRole("radio", {
    name: new RegExp(escapeRegularExpression(dateCalendarLabel(fixtureDate))),
  });
  await dateButton.click();
  await pickNavbarCity(page, "Tel Aviv");
  await expect(page).toHaveURL("/showtimes/tel-aviv");
  await expect(
    page.getByRole("region", { name: "All showtimes in Tel Aviv" }),
  ).toBeVisible();
  await expect(dateButton).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("19:30", { exact: true })).toBeVisible();

  await page.goto("/showtimes");
  await expect(
    page.getByRole("region", { name: "All showtimes in Tel Aviv" }),
  ).toBeVisible();
  await pickNavbarCity(page, "Jerusalem");
  await expect(
    page.getByRole("region", { name: "All showtimes in Jerusalem" }),
  ).toBeVisible();
  await expect(page).toHaveURL("/showtimes");
});

for (const [path, title] of [
  ["/", "Dev Coming Soon"],
  ["/movies", "Dev Catalog Film"],
  ["/soons", "Dev Coming Soon"],
  ["/cinematheques", "Dev Cinematheque Film"],
]) {
  test(`browser Find can locate the poster title on ${path}`, async ({
    page,
  }) => {
    await page.goto(path);
    const titleText = page
      .getByText(title, { exact: true })
      .and(page.locator(".poster-find-title"));
    await expect(titleText.first()).toHaveCSS("inset-block-end", "8px");
    const foundPosterTitle = await page.evaluate((query) => {
      const browser = window as Window & { find?: (text: string) => boolean };
      const selection = window.getSelection();
      selection?.collapse(document.body, 0);
      for (let match = 0; match < 10 && browser.find?.(query); match += 1) {
        if (
          selection?.anchorNode?.parentElement?.closest(".poster-find-title")
        ) {
          return true;
        }
      }
      return false;
    }, title);
    expect(foundPosterTitle).toBe(true);
  });
}

test("catalog API supports search and permanent short-code movie details", async ({
  page,
}) => {
  const requests = addApiRequestCapture(page);
  await page.goto("/movies");

  await expect(
    page.getByRole("link", {
      name: "Open Dev Catalog Film movie page",
    }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Search movies" }).click();
  await page
    .getByRole("searchbox", { name: "Search movies" })
    .fill("Dev Catalog Film");
  await page
    .getByRole("button", { name: /Dev Catalog Film.*Now Playing/ })
    .click();

  await expect(
    page.getByRole("heading", { name: "Dev Catalog Film" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/D01$/);
  const moviePageUrl = page.url();
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://seret.site/D01",
  );

  expect(
    requests.some((request) => request.endsWith("/catalog/now-playing")),
  ).toBe(true);
  expect(
    requests.some((request) => request.endsWith("/catalog/coming-soon")),
  ).toBe(true);
  expect(requests.some((request) => request.includes("/rest/v1/"))).toBe(false);

  await page.goBack();
  await expect(page).toHaveURL(/\/movies$/);
  await expect(
    page.getByRole("link", {
      name: "Open Dev Catalog Film movie page",
    }),
  ).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(moviePageUrl);
  await expect(
    page.getByRole("heading", { name: "Dev Catalog Film" }),
  ).toBeVisible();

  const shortLinkPage = await page.context().newPage();
  await blockExternalServices(shortLinkPage);
  await shortLinkPage.goto("/D01");
  await expect(shortLinkPage).toHaveURL(/\/D01$/);
  await expect(
    shortLinkPage.getByRole("heading", { name: "Dev Catalog Film" }),
  ).toBeVisible();
  await shortLinkPage.close();
});

test("the first cinematheque poster survives catalog revision discovery", async ({
  page,
}) => {
  const requests = addApiRequestCapture(page);
  let release!: () => void;
  const catalogs = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/catalog/*", async (route) => {
    await catalogs;
    await route.continue();
  });

  await page.goto("/cinematheques");
  const title = page.locator(".cinematheques-page .poster-find-title").first();
  await expect(title).toHaveText("Dev Cinematheque Film");
  const original = await title.elementHandle();
  release();

  // Wait for the catalog to be consumed, not for a replacement poster.
  await page.getByRole("button", { name: "Search movies" }).click();
  await page.getByRole("searchbox").fill("Dev Catalog Film");
  await expect(
    page.getByRole("button", { name: /Dev Catalog Film.*Now Playing/ }),
  ).toBeVisible();
  expect(await original.evaluate((node) => node.isConnected)).toBe(true);
  const programs = requests.filter(
    (request) =>
      request.startsWith("GET /api/v1/cinematheques?") &&
      new URLSearchParams(request.split("?", 2)[1]).has("city"),
  );
  expect(programs).toHaveLength(1);
});

test("nationwide cinematheque search switches cities and highlights the first screening", async ({
  page,
}) => {
  const requests = addApiRequestCapture(page);
  await page.addInitScript(() =>
    localStorage.setItem("guest_location_v1", "Tel Aviv"));
  await page.goto("/movies");

  await page.getByRole("button", { name: "Search movies" }).click();
  await page
    .getByRole("searchbox", { name: "Search movies" })
    .fill("Dev Cinematheque Film");

  const result = page.getByRole("button", { name: /Dev Cinematheque Film/ });
  await expect(result).toBeVisible();
  await expect(result.getByText("Cinematheque", { exact: true })).toBeVisible();
  expect(await result.count()).toBe(1);

  const nationwideRequest = requests.find((request) =>
    request.startsWith("GET /api/v1/cinematheques?"));
  expect(nationwideRequest).toBeDefined();
  const nationwideParams = new URLSearchParams(
    nationwideRequest!.split("?", 2)[1],
  );
  expect(nationwideParams.get("city")).toBeNull();
  expect(nationwideParams.get("endDate")).toBeTruthy();

  await result.click();
  await expect(page).toHaveURL("/cinematheques");
  await expect(
    page.getByRole("heading", { name: "Cinematheque Showtimes" }),
  ).toBeVisible();
  const poster = page.locator('[data-cinematheque-movie="9100012"]').first();
  await expect(poster.locator(".cinematheques-search-trace")).toBeVisible();
  await expect(poster.locator(".cinematheques-poster-button")).toBeFocused();
  await expect(poster).toBeInViewport();
  await expect(
    page.getByRole("region", { name: "Cinematheque showtimes in Jerusalem" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("guest_location_v1")),
  ).toBe("Tel Aviv");
  await expect(
    page.getByRole("heading", { name: "Development Cinematheque" }),
  ).toBeVisible();
  const ticket = page
    .locator(".details-time-pill")
    .filter({ hasText: "20:00" });
  await expect(ticket).toBeVisible();
  expect(
    await ticket.evaluate(
      (element) => getComputedStyle(element, "::before").maskImage,
    ),
  ).toMatch(/^url\(/);
  await pickNavbarCity(page, "Tel Aviv");
  await expect(
    page.getByLabel("Cinematheque showtimes in Tel Aviv"),
  ).toBeVisible();
});

test("cinematheque showings appear after commercial cinemas in movie showtimes", async ({
  page,
}, testInfo) => {
  const database = new Client({
    connectionString: process.env.TEST_DATABASE_URL,
  });
  const target = new URL(process.env.TEST_DATABASE_URL ?? "http://invalid");
  if (
    !["localhost", "127.0.0.1", "::1"].includes(target.hostname) ||
    target.pathname !== "/kartiseret_test"
  ) {
    throw new Error("Local disposable database required");
  }

  const tmdbId = 9201002;
  const movieCode = "Wh9";
  const title = "Wild Horse Nine";
  const planetCinema = getCinemaIdentityById("GlBNYtNRhpA6");
  if (!planetCinema)
    throw new Error("Planet Cinema Jerusalem identity missing.");
  let insertedPlanetTheater = false;
  await database.connect();
  try {
    const fixtureDate = addCalendarDays(getJerusalemCinemaDate(new Date()), 10);
    if (!fixtureDate) throw new Error("Could not calculate fixture date.");

    await database.query(
      `INSERT INTO public."finalMovies"
        (tmdb_id, english_title, release_year, runtime, popularity, genres, solo_update)
       VALUES ($1, $2, 2026, 117, 100, ARRAY['Comedy', 'Crime', 'Thriller'], false)`,
      [tmdbId, title],
    );
    await database.query(
      `INSERT INTO public."finalThequeMovies"
        (tmdb_id, english_title, release_year, genres, solo_update)
       VALUES ($1, $2, 2026, ARRAY['Comedy', 'Crime', 'Thriller'], false)`,
      [tmdbId, title],
    );
    await database.query(
      `INSERT INTO public."movieCodes" (tmdb_id, movie_code)
       VALUES ($1, $2)`,
      [tmdbId, movieCode],
    );

    const commercialShowtimes = [
      ["Planet Cinema", "10:00", "https://tickets.example/planet-cinema"],
      ["Cinema City", "11:30", "https://tickets.example/cinema-city"],
      ["Lev Cinema", "14:00", "https://tickets.example/lev-cinema"],
    ];
    for (const [cinema, showtime, href] of commercialShowtimes) {
      await database.query(
        `INSERT INTO public."finalShowtimes"
          (tmdb_id, english_title, cinema, screening_city, date_of_showing,
           showtime, english_href, hebrew_href, screening_tech, screening_type, dub_language)
         VALUES ($1, $2, $3, 'Jerusalem', $4, $5, $6, $7, '2D', $8, $9)`,
        [
          tmdbId,
          title,
          cinema,
          fixtureDate,
          showtime,
          href,
          cinema === "Planet Cinema" ? `${href}-he` : null,
          cinema === "Planet Cinema" ? "Premium" : "Regular",
          cinema === "Planet Cinema"
            ? "Hebrew"
            : cinema === "Cinema City"
              ? "French"
              : null,
        ],
      );
    }

    const cinemathequeShowtimes = [
      [
        "Jerusalem Cinematheque",
        "16:00",
        "https://tickets.example/jerusalem-cinematheque",
        "2D",
        "Regular",
      ],
      [
        "Sam Spiegel Cinema",
        "18:00",
        "https://tickets.example/sam-spiegel",
        "IMAX",
        "Regular",
      ],
    ];
    for (const [
      cinema,
      showtime,
      href,
      screeningTech,
      screeningType,
    ] of cinemathequeShowtimes) {
      await database.query(
        `INSERT INTO public."finalTheques"
          (tmdb_id, english_title, screening_city, date_of_showing, cinema,
           showtime, english_href, screening_tech, screening_type, run_id)
         VALUES ($1, $2, 'Jerusalem', $3, $4, $5, $6, $7, $8, 9100000)`,
        [
          tmdbId,
          title,
          fixtureDate,
          cinema,
          showtime,
          href,
          screeningTech,
          screeningType,
        ],
      );
    }

    const planetTheaterResult = await database.query(
      `INSERT INTO public.theaters
        (location, chain, address, latitude, longitude, theater_name, city_name)
       VALUES ($1, 'Planet Cinema', '1 Test Cinema Street', 31.78, 35.2, $2, 'Jerusalem')
       ON CONFLICT (location) DO NOTHING
       RETURNING location`,
      [planetCinema.locationKeys[0], planetCinema.displayName],
    );
    insertedPlanetTheater = planetTheaterResult.rowCount === 1;

    await page.goto("/movies");
    await page.getByRole("button", { name: "Search movies" }).click();
    await page.getByRole("searchbox", { name: "Search movies" }).fill(title);
    const result = page
      .locator("button.movie-search-result")
      .filter({ hasText: title });
    await expect(result).toHaveCount(2);
    const regularResult = result.filter({ hasText: "Now Playing" });
    const cinemathequeResult = result.filter({ hasText: "Cinematheque" });
    await expect(regularResult).toBeVisible();
    await expect(regularResult.getByText("Cinematheque")).toHaveCount(0);
    await expect(
      cinemathequeResult.getByText("Cinematheque", { exact: true }),
    ).toBeVisible();
    await page.getByRole("dialog", { name: "Search movies" }).screenshot({
      path: testInfo.outputPath("separate-search-desktop.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(regularResult).toBeVisible();
    await expect(cinemathequeResult).toBeVisible();
    await page.getByRole("dialog", { name: "Search movies" }).screenshot({
      path: testInfo.outputPath("separate-search-mobile.png"),
    });
    await cinemathequeResult.click();
    await expect(page).toHaveURL("/cinematheques");
    await expect(
      page.getByRole("heading", { name: "Cinematheque Showtimes" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Search movies" }).click();
    await page.getByRole("searchbox", { name: "Search movies" }).fill(title);
    await page
      .getByRole("button", { name: `${title} Now Playing • 2026` })
      .click();
    await expect(page).toHaveURL(`/${movieCode}`);
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 900 });

    const showtimeDate = await getFixtureShowtimeDate(
      page,
      "Jerusalem",
      String(tmdbId),
    );
    await page.goto("/showtimes");
    const dateButton = page.getByRole("radio", {
      name: new RegExp(
        escapeRegularExpression(dateCalendarLabel(showtimeDate)),
      ),
    });
    await expect(
      page.getByRole("radiogroup", { name: "Choose showtime day" }),
    ).toBeVisible();
    if (!(await dateButton.count())) {
      await page
        .getByRole("radiogroup", { name: "Choose showtime day" })
        .getByRole("radio")
        .last()
        .click();
    }
    await expect(dateButton).toBeVisible();
    await dateButton.scrollIntoViewIfNeeded();
    await dateButton.click();

    const movieRow = page.locator(".all-showtimes-movie-row").filter({
      has: page.getByRole("heading", { name: title, exact: true }),
    });
    await expect(movieRow).toBeVisible();
    const venueNames = movieRow.locator(".details-theater-name > :last-child");
    await expect(venueNames).toHaveText([
      "Planet Cinema",
      "Cinema City",
      "Lev Cinema",
      "Jerusalem Cinematheque",
      "Sam Spiegel Cinema",
    ]);

    const venueDots = movieRow.locator(".details-theater-dot");
    await expect(venueDots.nth(3)).toHaveCSS(
      "background-color",
      "rgb(49, 162, 109)",
    );
    await expect(venueDots.nth(4)).toHaveCSS(
      "background-color",
      "rgb(118, 201, 159)",
    );
    await expect(
      movieRow.getByRole("link", {
        name: /Open Wild Horse Nine 18:00 showtime at Sam Spiegel Cinema/,
      }),
    ).toHaveAttribute("href", "https://tickets.example/sam-spiegel");
    await expect(movieRow.getByText("IMAX", { exact: true })).toBeVisible();

    await movieRow.scrollIntoViewIfNeeded();
    await movieRow.screenshot({
      path: testInfo.outputPath("combined-showtimes-desktop.png"),
    });

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileWidth = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(mobileWidth.document).toBeLessThanOrEqual(mobileWidth.viewport + 1);
    await movieRow.screenshot({
      path: testInfo.outputPath("combined-showtimes-mobile.png"),
    });

    await page.getByRole("button", { name: "Filter showtimes" }).click();
    const filterDialog = page.getByRole("dialog", { name: "Showtime filters" });
    await filterDialog
      .locator("summary")
      .filter({ hasText: "Screening technology" })
      .click();
    const filmFilter = filterDialog.getByRole("button", {
      name: "IMAX",
      exact: true,
    });
    await expect(filmFilter).toBeVisible();
    await filmFilter.click();
    await expect(venueNames).toHaveText([
      "Planet Cinema",
      "Cinema City",
      "Lev Cinema",
      "Jerusalem Cinematheque",
    ]);
    await filmFilter.click();
    await expect(venueNames).toHaveText([
      "Planet Cinema",
      "Cinema City",
      "Lev Cinema",
      "Jerusalem Cinematheque",
      "Sam Spiegel Cinema",
    ]);

    await page.goto(`/${movieCode}`);
    await expect(page).toHaveURL(new RegExp(`/${movieCode}$`));
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    const share = await page.request.post("/api/v1/public-routes/shares", {
      data: { movieCode, city: "Jerusalem", date: showtimeDate, filterMask: 0 },
    });
    expect(share.ok()).toBe(true);
    const { data } = (await share.json()) as { data: { path: string } };
    await page.goto(data.path);
    const detailsDayPanel = page.locator(".details-day-panel");
    await expect(detailsDayPanel).toHaveAttribute(
      "data-showtime-date",
      showtimeDate,
    );
    const detailVenueNames = detailsDayPanel.locator(
      ".details-theater-name > :last-child",
    );
    await expect(detailVenueNames).toHaveText([
      planetCinema.displayName,
      "Cinema City",
      "Lev Cinema",
      "Jerusalem Cinematheque",
      "Sam Spiegel Cinema",
    ]);
    await expect(
      detailsDayPanel.locator(".details-theater-dot").nth(3),
    ).toHaveCSS("background-color", "rgb(49, 162, 109)");
    await expect(
      detailsDayPanel.getByRole("link", {
        name: /Open Wild Horse Nine 18:00 showtime at Sam Spiegel Cinema/,
      }),
    ).toHaveAttribute("href", "https://tickets.example/sam-spiegel");
    await page.locator(".movie-page-card").screenshot({
      path: testInfo.outputPath("movie-detail-showtimes-desktop.png"),
    });

    await page.getByRole("button", { name: "Filter showtimes" }).click();
    const cinemaFilters = page.getByRole("group", { name: "Cinema filters" });
    await cinemaFilters.locator("summary").click();
    await cinemaFilters.getByRole("button", { name: /Lev Cinema/ }).click();
    await page.keyboard.press("Escape");
    await expect(detailVenueNames).not.toContainText(["Lev Cinema"]);

    await page.evaluate(() => {
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async (data: ShareData) =>
          sessionStorage.setItem("shared-showtimes-url", data.url ?? ""),
      });
    });
    await page.getByRole("button", { name: "Share these showtimes" }).click();
    const sharedUrl = () =>
      page.evaluate(() => sessionStorage.getItem("shared-showtimes-url") ?? "");
    await expect.poll(sharedUrl).toMatch(/\/[a-z0-9]{8}$/);
    const shared = new URL(await sharedUrl());
    expect(shared.search).toBe("");
    await page.goto(`/he${shared.pathname}`);
    await expect(page.locator("html")).toHaveAttribute("lang", "he");
    await expect(detailsDayPanel).toHaveAttribute(
      "data-showtime-date",
      showtimeDate,
    );
    await expect(detailVenueNames).toHaveCount(4);
    await expect(
      detailsDayPanel.locator(
        'a[href="https://tickets.example/planet-cinema-he"]',
      ),
    ).toBeVisible();
    await expect(
      detailsDayPanel.locator('a[href="https://tickets.example/lev-cinema"]'),
    ).toHaveCount(0);

    await page.evaluate(() => {
      localStorage.setItem("guest_language_v1", "he");
      sessionStorage.removeItem("shared-showtimes-url");
    });
    await page.goto(shared.pathname);
    await expect(page.locator("html")).toHaveAttribute("lang", "he");
    expect(new URL(page.url()).pathname).toBe(shared.pathname);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: async (data: ShareData) =>
          sessionStorage.setItem("shared-showtimes-url", data.url ?? ""),
      });
    });
    await page.getByRole("button", { name: "שיתוף ההקרנות האלה" }).click();
    await expect.poll(sharedUrl).toMatch(/\/he\/[a-z0-9]{8}$/);
    await page.evaluate(() => localStorage.removeItem("guest_language_v1"));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/he/showtimes");
    await expect(page.locator(".brand-text--hebrew")).toHaveText("כרטיסרט");
    await expect(page.locator(".brand")).toHaveCSS("opacity", "1");
    await page
      .locator(".brand")
      .screenshot({ path: testInfo.outputPath("hebrew-navbar-wordmark.png") });
    const hebrewDateLabel = new Intl.DateTimeFormat("he-IL", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${showtimeDate}T12:00:00Z`));
    const hebrewDay = page.getByRole("radio", {
      name: new RegExp(escapeRegularExpression(hebrewDateLabel)),
    });
    if (!(await hebrewDay.count())) {
      await page
        .getByRole("radiogroup", { name: "בחירת יום להקרנה" })
        .getByRole("radio")
        .last()
        .click();
    }
    await hebrewDay.press("Enter", { timeout: 5_000 });
    await expect(hebrewDay).toHaveAttribute("aria-checked", "true");
    await expect(venueNames.first()).toHaveText("פלאנט סינמה");
    await expect(venueNames.first()).toHaveAttribute(
      "href",
      "/he/cinemas/planet-cinema-jerusalem",
    );
    await expect(
      movieRow.getByText("קומדיה, פשע, מתח", { exact: true }),
    ).toBeVisible();
    const premium = movieRow.getByRole("link", {
      name: /פרימיום.*מדובב לעברית/,
    });
    const hebrewFlag = premium.locator('img[src="/flags/israel.svg"]');
    const star = premium.locator(".details-time-pill-type-icon");
    await expect(hebrewFlag).toBeVisible();
    await expect(star).toBeVisible();
    await expect(
      movieRow.locator('img[src="/flags/france.svg"]'),
    ).toBeVisible();
    const positions = await premium.evaluate((card) => {
      const flag = card
        .querySelector(".details-time-pill-flag")
        ?.getBoundingClientRect();
      const star = card
        .querySelector(".details-time-pill-type-icon")
        ?.getBoundingClientRect();
      const pill = card
        .querySelector(".details-time-pill")
        ?.getBoundingClientRect();
      return flag && star && pill
        ? {
            flag: flag.x + flag.width / 2,
            star: star.x + star.width / 2,
            pill: (pill.left + pill.right) / 2,
          }
        : null;
    });
    expect(positions).not.toBeNull();
    expect(positions!.star).toBeLessThan(positions!.pill);
    expect(positions!.flag).toBeGreaterThan(positions!.pill);
    await movieRow.screenshot({
      path: testInfo.outputPath("hebrew-showtimes-badges.png"),
    });

    await page.goto("/showtimes/jerusalem");
    await page
      .getByText("Browse cinemas in Jerusalem", { exact: true })
      .click();
    const planetCinemaLink = page.getByRole("link", {
      name: "Planet Cinema Jerusalem showtimes",
      exact: true,
    });
    await expect(planetCinemaLink).toBeVisible();
    await planetCinemaLink.click();
    await expect(page).toHaveURL("/cinemas/planet-cinema-jerusalem");
    await page.reload();
    await expect(page).toHaveURL("/cinemas/planet-cinema-jerusalem");
    await expect(
      page.getByRole("heading", {
        name: "Planet Cinema Jerusalem",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page).toHaveTitle(
      "Planet Cinema Jerusalem showtimes in Jerusalem | Kartiseret",
    );
    await expect(page.getByText(/Also known as Yes Planet/)).toHaveCount(0);
    const cinemaPage = page.locator(".cinema-showtimes-page");
    await expect(
      cinemaPage.getByRole("link", { name: "Cinematheque showtimes" }),
    ).toHaveCount(0);
    await expect(
      cinemaPage.getByRole("link", { name: "All Jerusalem showtimes" }),
    ).toHaveAttribute("href", "/showtimes/jerusalem");
    await expect(
      cinemaPage.getByRole("heading", { name: "New Releases" }),
    ).toHaveCount(0);
    const header = cinemaPage.locator(".catalog-page-header");
    await header.getByRole("button", { name: "Back in Theaters" }).click();
    await expect(
      cinemaPage.locator(".all-showtimes-empty-category"),
    ).toBeVisible();
    await expect(cinemaPage.locator('a[href="/cinematheques"]')).toHaveCount(0);
    await header.getByRole("button", { name: "New Releases" }).click();
    await page.route("https://www.google.com/maps?*", (route) =>
      route.fulfill({ body: "" }));
    const mapTrigger = cinemaPage.getByRole("button", { name: "View map" });
    await expect(cinemaPage.locator("iframe")).toHaveCount(0);
    await mapTrigger.click();
    const mapDialog = page.getByRole("dialog", {
      name: "Planet Cinema Jerusalem",
    });
    await expect(mapDialog.locator("iframe")).toHaveAttribute(
      "src",
      /output=embed/,
    );
    await expect(
      mapDialog.getByRole("link", { name: "Open in Google Maps" }),
    ).toHaveAttribute("href", planetCinema.locationKeys[0]!);
    await mapDialog.screenshot({ path: testInfo.outputPath("cinema-map.png") });
    await page.keyboard.press("Escape");
    await expect(mapDialog).toHaveCount(0);
    await expect(mapTrigger).toBeFocused();
    const cinemaDateButton = page.getByRole("radio", {
      name: new RegExp(
        escapeRegularExpression(dateCalendarLabel(showtimeDate)),
      ),
    });
    await expect(cinemaDateButton).toBeVisible();
    await cinemaDateButton.scrollIntoViewIfNeeded();
    await cinemaDateButton.click();
    const cinemaMovieRow = page.locator(".all-showtimes-movie-row").filter({
      has: page.getByRole("heading", { name: title, exact: true }),
    });
    await expect(cinemaMovieRow).toBeVisible();
    await expect(
      cinemaMovieRow.locator(".details-theater-name > span:last-child"),
    ).toHaveText(["Planet Cinema"]);
    await expect(
      cinemaMovieRow.locator(".details-time-pill--planet-cinema").first(),
    ).toBeVisible();
    await cinemaPage.screenshot({
      path: testInfo.outputPath("cinema-desktop.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      cinemaPage.locator(".cinema-showtimes-city-link"),
    ).toBeInViewport();
    await expect(cinemaDateButton).toHaveClass(/showtime-day-button--preview/);
    await expect(cinemaMovieRow).toBeVisible();
    await cinemaPage.screenshot({
      path: testInfo.outputPath("cinema-mobile.png"),
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await pickNavbarCity(page, "Tel Aviv");
    await expect(page).toHaveURL("/cinemas/planet-cinema-jerusalem");
    await expect(cinemaMovieRow).toBeVisible();
    await expect(cinemaDateButton).toHaveAttribute("aria-checked", "true");
    await pickNavbarCity(page, "Jerusalem");

    await page.goto("/he/cinematheques");
    await expect(
      page
        .getByRole("heading", { name: "סינמטק ירושלים", exact: true })
        .first(),
    ).toBeVisible();
  } finally {
    await database.query(
      'DELETE FROM public."finalTheques" WHERE tmdb_id = $1',
      [tmdbId],
    );
    await database.query(
      'DELETE FROM public."finalShowtimes" WHERE tmdb_id = $1',
      [tmdbId],
    );
    await database.query('DELETE FROM public."movieCodes" WHERE tmdb_id = $1', [
      tmdbId,
    ]);
    await database.query(
      'DELETE FROM public."finalThequeMovies" WHERE tmdb_id = $1',
      [tmdbId],
    );
    await database.query(
      'DELETE FROM public."finalMovies" WHERE tmdb_id = $1',
      [tmdbId],
    );
    if (insertedPlanetTheater && planetCinema.locationKeys[0]) {
      await database.query("DELETE FROM public.theaters WHERE location = $1", [
        planetCinema.locationKeys[0],
      ]);
    }
    await database.end();
  }
});

test("showtimes browse a real city/date and the active filter changes results", async ({
  page,
}) => {
  const requests = addApiRequestCapture(page);
  const fixtureDate = await getFixtureShowtimeDate(page, "Jerusalem");
  await page.route("**/api/v1/catalog/now-playing", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const movie = body.data.movies.find(
      (item: { tmdbId: string }) => item.tmdbId === "9100001",
    );
    movie.trailerKey = "dQw4w9WgXcQ";
    await route.fulfill({ response, json: body });
  });
  await page.goto("/showtimes");

  await expect(
    page.getByRole("region", { name: "All showtimes in Jerusalem" }),
  ).toBeVisible();
  const dateButton = page.getByRole("radio", {
    name: new RegExp(escapeRegularExpression(dateCalendarLabel(fixtureDate))),
  });
  await expect(
    page.getByRole("radiogroup", { name: "Choose showtime day" }),
  ).toBeVisible();
  if (!(await dateButton.count())) {
    await page
      .getByRole("radiogroup", { name: "Choose showtime day" })
      .getByRole("radio")
      .last()
      .click();
  }
  await expect(dateButton).toBeVisible();
  await dateButton.scrollIntoViewIfNeeded();
  await dateButton.click();

  await expect(
    page.getByRole("heading", { name: "Dev Catalog Film" }),
  ).toBeVisible();
  await expect(page.getByText("20:15", { exact: true })).toBeVisible();
  const showtimeRequests = requests
    .filter((request) => request.includes("/showtimes?"))
    .map((request) => new URLSearchParams(request.split("?", 2)[1] ?? ""));
  expect(showtimeRequests.length).toBeGreaterThan(0);
  expect(showtimeRequests[0]!.get("startDate")).toBe(
    showtimeRequests[0]!.get("endDate"),
  );
  const fixtureRange = showtimeRequests.find((params) => {
    const startDate = params.get("startDate") ?? "";
    const endDate = params.get("endDate") ?? "";
    return (
      params.get("city") === "Jerusalem" &&
      startDate <= fixtureDate &&
      endDate >= fixtureDate
    );
  });
  expect(fixtureRange).toBeDefined();
  const startTime = Date.parse(`${fixtureRange!.get("startDate")}T00:00:00Z`);
  const endTime = Date.parse(`${fixtureRange!.get("endDate")}T00:00:00Z`);
  expect((endTime - startTime) / 86_400_000 + 1).toBeLessThanOrEqual(15);

  await page.getByRole("button", { name: "Filter showtimes" }).click();
  const filterDialog = page.getByRole("dialog", { name: "Showtime filters" });
  await filterDialog.locator("summary").filter({ hasText: "Format" }).click();
  const twoDimensionalFilter = filterDialog.getByRole("button", {
    name: "2D",
    exact: true,
  });
  await expect(twoDimensionalFilter).toBeVisible();
  await twoDimensionalFilter.click();
  await expect(
    page.getByText("No Jerusalem showtimes match the active filters"),
  ).toBeVisible();
  await twoDimensionalFilter.click();
  await expect(page.getByText("20:15", { exact: true })).toBeVisible();

  const summary = page.locator(".all-showtimes-movie-summary").filter({
    has: page.getByRole("heading", { name: "Dev Catalog Film" }),
  });
  const metrics = summary.locator(".all-showtimes-metrics-row");
  const trailer = summary.getByRole("button", {
    name: "Watch Dev Catalog Film trailer",
  });
  await expect(metrics).not.toHaveClass(/--trailer-beside-meta/);
  await page.setViewportSize({ width: 320, height: 850 });
  await expect(trailer).toBeVisible();
  await trailer.scrollIntoViewIfNeeded();
  await expect(metrics).toHaveClass(/--trailer-beside-meta/);
  const positions = await metrics.evaluate((row) => {
    const trailer = row
      .querySelector(".details-trailer-launch")!
      .getBoundingClientRect();
    const divider = row
      .querySelector(".details-metrics-divider")!
      .getBoundingClientRect();
    const metadata = row
      .querySelector(".details-subtitle")!
      .getBoundingClientRect();
    const ratings = row
      .querySelector(".details-metrics")!
      .getBoundingClientRect();
    return {
      trailerBeforeMetadata:
        trailer.right <= divider.left && divider.right <= metadata.left,
      ratingsBelowMetadata: ratings.top >= metadata.bottom,
    };
  });
  expect(positions).toEqual({
    trailerBeforeMetadata: true,
    ratingsBelowMetadata: true,
  });
  await trailer.click();
  await expect(
    page.getByRole("dialog", { name: /Dev Catalog Film trailer/i }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trailer).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(metrics).not.toHaveClass(/--trailer-beside-meta/);

  const citySelector = page.getByRole("button", {
    name: "Open city selector. Current city: Jerusalem",
  });
  await citySelector.last().click();
  const cityDialog = page.getByRole("dialog");
  await expect(cityDialog).toBeVisible();
  const cityListButton = cityDialog.getByRole("button", {
    name: "Open city list",
  });
  await expect(cityListButton).toBeEnabled();
  await cityListButton.click();
  await cityDialog.getByRole("option", { name: "Tel Aviv" }).click();
  await expect(
    page.getByRole("region", { name: "All showtimes in Tel Aviv" }),
  ).toBeVisible();

  const dayPicker = page.locator(".all-showtimes-day-picker-shell");
  const cinemathequeLink = dayPicker.getByRole("link", {
    name: "Cinematheque showtimes",
  });
  await expect(cinemathequeLink).toBeVisible();
  await expect(
    dayPicker.locator(".all-showtimes-day-picker-actions > :first-child"),
  ).toHaveAccessibleName("Cinematheque showtimes");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    dayPicker.getByRole("button", { name: "Filter showtimes" }),
  ).toBeVisible();
  await cinemathequeLink.click();
  await expect(page).toHaveURL("/cinematheques");
});

test("an encoded Tel Aviv share link opens on mobile with targeted showtimes", async ({
  page,
}) => {
  const requests = addApiRequestCapture(page);
  const fixtureDate = await getFixtureShowtimeDate(page, "Tel Aviv");
  const routeCode = encodeStructuredShowtimeShareCode({
    movieCode: "D01",
    city: "Tel Aviv",
    date: fixtureDate,
    filterMask: 0,
  });
  expect(routeCode).toBeTruthy();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/${routeCode}`);
  const sharePath = new URL(page.url()).pathname;
  expect(sharePath).toBe(`/${routeCode}`);

  await expect(
    page.getByRole("heading", { name: "Dev Catalog Film" }),
  ).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://seret.site/D01",
  );
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
    "content",
    `https://seret.site${sharePath}`,
  );
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Tel Aviv"),
  ).toBeVisible();
  await expect(page.getByText("19:30", { exact: true })).toBeVisible();
  expect(
    requests.some(
      (request) =>
        request.includes("/showtimes?") &&
        request.includes("city=Tel+Aviv") &&
        request.includes(`startDate=${fixtureDate}`) &&
        request.includes("tmdbId=9100001"),
    ),
  ).toBe(true);
});

test("a far-ahead movie link keeps repeated yesterday/tomorrow navigation working", async ({
  page,
}) => {
  const requests = addApiRequestCapture(page);
  const fixtureRows = await getFarFixtureShowtimeRows(page, "9100001");
  const linkedShowing = fixtureRows.find((row) => row.showtime === "19:30");
  expect(linkedShowing).toBeTruthy();
  const linkedDate = linkedShowing!.dateOfShowing;
  const yesterday = addCalendarDays(linkedDate, -1)!;
  const tomorrow = addCalendarDays(linkedDate, 1)!;
  const routeCode = encodeStructuredShowtimeShareCode({
    movieCode: "D01",
    city: "Tel Aviv",
    date: linkedDate,
    filterMask: 45120,
  })!;

  await page.goto(`/${routeCode}?date=${linkedDate}`);
  const sharePath = new URL(page.url()).pathname;
  expect(sharePath).toBe(`/${routeCode}`);
  await expect.poll(() => new URL(page.url()).search).toBe("");
  await expect(
    page.getByRole("heading", { name: "Dev Catalog Film" }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Tel Aviv"),
  ).toBeVisible();
  await expect(
    page.getByRole("radio", {
      name: new RegExp(escapeRegularExpression(dateCalendarLabel(linkedDate))),
    }),
  ).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".details-day-panel")).toHaveAttribute(
    "data-showtime-date",
    linkedDate,
  );
  await expect(page.getByText("19:30", { exact: true })).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("radio", {
      name: new RegExp(escapeRegularExpression(dateCalendarLabel(linkedDate))),
    }),
  ).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".details-day-panel")).toHaveAttribute(
    "data-showtime-date",
    linkedDate,
  );
  await expect(page.getByText("19:30", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Filter showtimes" }).click();
  const filters = page.getByRole("dialog", { name: "Showtime filters" });
  await filters
    .locator("summary")
    .filter({ hasText: "Screening type" })
    .click();
  await expect(
    filters.getByRole("button", { name: "VIP", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await filters.locator("summary").filter({ hasText: "Format" }).click();
  await expect(
    filters.getByRole("button", { name: "3D", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await filters
    .locator("summary")
    .filter({ hasText: "Screening technology" })
    .click();
  await expect(
    filters.getByRole("button", { name: "IMAX", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");

  for (const date of [yesterday, linkedDate, tomorrow, linkedDate, yesterday]) {
    const expectedRouteCode = encodeStructuredShowtimeShareCode({
      movieCode: "D01",
      city: "Tel Aviv",
      date,
      filterMask: 45120,
    })!;
    const dateButton = page.getByRole("radio", {
      name: new RegExp(escapeRegularExpression(dateCalendarLabel(date))),
    });
    await expect(dateButton).toBeVisible();
    await dateButton.click();
    await expect(page).toHaveURL(new RegExp(`/${expectedRouteCode}$`));
    expect(new URL(page.url()).search).toBe("");
    await expect(page.locator(".details-day-panel")).toHaveAttribute(
      "data-showtime-date",
      date,
    );
    await expect(dateButton).toHaveAttribute("aria-checked", "true");
    const expectedTime =
      date === yesterday ? "18:30" : date === tomorrow ? "20:30" : "19:30";
    await expect(page.getByText(expectedTime, { exact: true })).toBeVisible();
  }

  const showtimeRequests = requests
    .filter((request) => request.includes("/showtimes?"))
    .map((request) => new URLSearchParams(request.split("?", 2)[1]));
  for (const date of [yesterday, linkedDate, tomorrow]) {
    expect(
      showtimeRequests.some(
        (query) =>
          query.get("city") === "Tel Aviv" &&
          query.get("tmdbId") === "9100001" &&
          (query.get("startDate") ?? "") <= date &&
          (query.get("endDate") ?? "") >= date,
      ),
      `expected a targeted showtime fetch covering ${date}`,
    ).toBe(true);
  }
});

test("a coming-soon movie with future screenings accepts the selected date route", async ({
  page,
}) => {
  const fixtureRows = await getFarFixtureShowtimeRows(page, "9100011");
  const linkedShowing = fixtureRows[0];
  expect(linkedShowing).toBeTruthy();
  const linkedDate = linkedShowing!.dateOfShowing;
  const routeCode = encodeStructuredShowtimeShareCode({
    movieCode: "D11",
    city: "Tel Aviv",
    date: linkedDate,
    filterMask: 45120,
  })!;

  await page.goto(`/${routeCode}?date=${linkedDate}`);
  expect(new URL(page.url()).pathname).toBe(`/${routeCode}`);
  await expect.poll(() => new URL(page.url()).search).toBe("");
  await expect(
    page.getByRole("heading", { name: "Dev Coming Soon" }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Dev Coming Soon showtimes in Tel Aviv"),
  ).toBeVisible();
  await expect(
    page.getByRole("radio", {
      name: new RegExp(escapeRegularExpression(dateCalendarLabel(linkedDate))),
    }),
  ).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".details-day-panel")).toHaveAttribute(
    "data-showtime-date",
    linkedDate,
  );
  await expect(page.getByText("19:30", { exact: true })).toBeVisible();
});

test("unknown API routes remain JSON 404s instead of returning the SPA", async ({
  request,
}) => {
  const response = await request.get(`${API_ROOT}not-a-route`);
  expect(response.status()).toBe(404);
  expect(response.headers()["content-type"]).toContain("application/json");
  expect(await response.text()).not.toContain("<html");
});

test("an open catalog refreshes coherently when publication changes before loading showtimes", async ({
  page,
}) => {
  const database = new Client({
    connectionString: process.env.TEST_DATABASE_URL,
  });
  const target = new URL(process.env.TEST_DATABASE_URL ?? "http://invalid");
  if (
    !["localhost", "127.0.0.1", "::1"].includes(target.hostname) ||
    target.pathname !== "/kartiseret_test"
  )
    throw new Error("Local disposable database required");
  await database.connect();
  const id = 2101000100;
  const cinema = "PR4 browser cinema";
  let snapshots: { title: string }[] = [];
  const fixtureDate = addCalendarDays(getJerusalemCinemaDate(new Date()), 1)!;
  try {
    await database.query(
      "insert into public.\"finalMovies\"(tmdb_id,english_title,release_year,runtime,popularity) values($1,'PR4 old film',2026,90,100)",
      [id],
    );
    await database.query(
      "insert into public.\"movieCodes\"(tmdb_id,movie_code) values($1,'Pr4')",
      [id],
    );
    await database.query(
      "insert into public.\"finalShowtimes\"(tmdb_id,english_title,cinema,screening_city,date_of_showing,showtime,english_href,run_id) values($1,'PR4 old film',$2,'Jerusalem',$3,'20:45','https://tickets.example/pr4',901)",
      [id, cinema, fixtureDate],
    );
    await page.goto("/movies");
    await expect(
      page.getByRole("link", { name: "Open PR4 old film movie page" }),
    ).toBeVisible();
    await database.query("begin");
    await database.query(
      "update public.\"finalMovies\" set english_title='PR4 published film' where tmdb_id=$1",
      [id],
    );
    await database.query(
      "update public.\"finalShowtimes\" set english_title='PR4 published film',showtime='21:45' where tmdb_id=$1",
      [id],
    );
    await database.query("commit");
    const changed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/v1/showtimes" &&
        response.status() === 409,
    );
    await page
      .getByRole("link", { name: "All Showtimes", exact: true })
      .click();
    await changed;
    const date = page.getByRole("radio", {
      name: new RegExp(escapeRegularExpression(dateCalendarLabel(fixtureDate))),
    });
    await expect(date).toBeVisible();
    await date.scrollIntoViewIfNeeded();
    await date.click();
    await expect(
      page.getByRole("heading", { name: "PR4 published film" }),
    ).toBeVisible();
    await expect(page.getByText("21:45", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "PR4 old film" }),
    ).toHaveCount(0);
    await page.screenshot({
      path: "/tmp/kartiseret-pr4-publication.png",
      fullPage: true,
    });
  } finally {
    await database.query("rollback");
    await database.query(
      'delete from public."finalShowtimes" where tmdb_id=$1',
      [id],
    );
    await database.query('delete from public."finalMovies" where tmdb_id=$1', [
      id,
    ]);
    // Removing the final published row snapshots the last title. Clear only
    // this disposable fixture before releasing its otherwise protected code.
    snapshots = (
      await database.query<{ title: string }>(
        "delete from public.retained_movie_pages where tmdb_id=$1 returning title",
        [id],
      )
    ).rows;
    await database.query('delete from public."movieCodes" where tmdb_id=$1', [
      id,
    ]);
    await database.end();
  }
  expect(snapshots).toEqual([{ title: "PR4 published film" }]);
});
