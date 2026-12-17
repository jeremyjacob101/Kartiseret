import { test, expect, type Locator, type Page } from "@playwright/test";
import { Client } from "pg";

let testClientIndex = 0;

async function expectTextInsideViewport(control: Locator) {
  await expect(control).toBeVisible();
  expect(
    await control.evaluate((element) => {
      const text = document.createRange();
      text.selectNodeContents(element);
      return [element.getBoundingClientRect(), ...text.getClientRects()].every(
        (box) =>
          box.width === 0 || (box.left >= -1 && box.right <= innerWidth + 1),
      );
    }),
  ).toBe(true);
}

async function openSignIn(page: Page) {
  await page
    .getByRole("button", { name: "Sign up or log in", exact: true })
    .click();
}

async function login(page: Page, email = "browser@example.test") {
  await page.goto("/");
  await expect(page).toHaveURL("/");
  await openSignIn(page);
  await page.getByLabel("Email address", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("local-fixture-only");
  const signedIn = page.waitForResponse((response) =>
    response.url().endsWith("/api/auth/sign-in/email"));
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  expect((await signedIn).status()).toBe(200);
  await expect(
    page.getByRole("button", { name: "Open User Preferences" }),
  ).toBeVisible();
  const actions = page.locator(".navbar-actions");
  await expect(actions.locator(":scope > *")).toHaveCount(4);
  await expect(actions.locator(".navbar-quick-preferences")).toHaveCount(1);
  await page
    .getByRole("button", { name: "Open User Preferences", exact: true })
    .click();
  await expect(page).toHaveURL("/user?tab=account");
  await expect(
    page.getByRole("heading", { name: "User Preferences", exact: true }),
  ).toBeVisible();
}
test.beforeEach(async ({ page, context }, testInfo) => {
  // Model distinct clients at the trusted local proxy boundary. Production
  // Vercel overwrites this header; keep the real database limiter enabled.
  await context.setExtraHTTPHeaders({
    "X-Forwarded-For": `198.18.${testInfo.workerIndex}.${++testClientIndex}`,
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost"].includes(url.hostname)) {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/gif",
      body: Buffer.from("R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=", "base64"),
    });
  });
});
test("My Tickets opens and stays selected after refreshing its readable URL", async ({
  page,
}) => {
  await login(page);
  const tickets = page.getByRole("button", { name: "My Tickets", exact: true });
  const importHeading = page.getByRole("heading", {
    name: "Import a ticket screenshot",
    exact: true,
  });
  await expect(tickets).toHaveAttribute("aria-pressed", "false");
  await tickets.click();
  await expect(tickets).toHaveAttribute("aria-pressed", "true");
  await expect(importHeading).toBeVisible();
  await expect(page).toHaveURL("/user?tab=tickets");
  await page.reload();
  await expect(tickets).toHaveAttribute("aria-pressed", "true");
  await expect(importHeading).toBeVisible();
});

test("signed-in appearance exposes the same device accessibility settings", async ({
  page,
}) => {
  await page.route("https://basemaps.cartocdn.com/**/style.json", (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }));
  await page.goto("/");
  await page.locator(".navbar-quick-preferences summary").click();
  await page.getByRole("checkbox", { name: "Larger text" }).check();
  await login(page);
  const actions = page.locator(".navbar-actions");
  const search = actions.getByRole("button", { name: "Search movies" });
  await search.click();
  await expect(
    page.getByRole("dialog", { name: "Search movies" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  const map = actions.getByRole("button", { name: /Open city selector/ });
  await map.click();
  await expect(
    page.getByRole("dialog", { name: "Select a city" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(map).toBeFocused();
  await expect(
    actions.getByRole("button", { name: "Sign up or log in" }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await expect(page).toHaveURL("/user?tab=appearance");
  const accessibility = page.getByRole("group", { name: "Accessibility" });
  await expect(
    accessibility.getByRole("checkbox", { name: "Larger text" }),
  ).toBeChecked();
  await accessibility.getByRole("checkbox", { name: "Larger text" }).uncheck();
  await accessibility.getByRole("checkbox", { name: "Reduce motion" }).check();
  await accessibility.getByRole("checkbox", { name: "High contrast" }).check();
  await accessibility.getByText("Highlight links").click();
  await actions.locator("summary").click();
  await expect(
    actions.getByRole("checkbox", { name: "Highlight links" }),
  ).toBeChecked();
  await actions.getByText("Highlight links").click();
  await page.keyboard.press("Escape");
  await expect(
    accessibility.getByRole("checkbox", { name: "Highlight links" }),
  ).not.toBeChecked();
  await page.reload();
  await expect(
    accessibility.getByRole("checkbox", { name: "Larger text" }),
  ).not.toBeChecked();
  await expect(
    accessibility.getByRole("checkbox", { name: "Reduce motion" }),
  ).toBeChecked();
  await expect(
    accessibility.getByRole("checkbox", { name: "High contrast" }),
  ).toBeChecked();
});

test("movie alert icons independently save all four delivery choices and recover from failure", async ({
  page,
}) => {
  await login(page);
  await page
    .getByRole("button", { name: "Notifications", exact: true })
    .click();
  const group = page.getByRole("group", { name: "Send movie alerts to" });
  const email = group.getByRole("button", { name: "Email", exact: true });
  const phone = group.getByRole("button", { name: "iPhone", exact: true });
  const check = async (mailOn: boolean, phoneOn: boolean) => {
    await expect(email).toBeEnabled();
    await expect(email).toHaveAttribute("aria-pressed", String(mailOn));
    await expect(phone).toHaveAttribute("aria-pressed", String(phoneOn));
  };
  const toggle = async (button: Locator, choice: string) => {
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === "PATCH" &&
        r.url().endsWith("/api/v1/preferences"),
    );
    await button.click();
    const response = await saved;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toEqual({
      notificationDelivery: choice,
    });
  };

  await check(true, false);
  await email.hover();
  await expect(email.getByText("Email")).toBeVisible();
  await page.mouse.move(0, 0);
  await email.focus();
  await page.keyboard.press("Tab");
  await expect(phone.getByText("iPhone")).toBeVisible();
  await toggle(phone, "both");
  await check(true, true);
  await expect(
    page.getByText(/Enable notifications in Kartiseret/),
  ).toBeVisible();
  await toggle(email, "iphone");
  await check(false, true);
  await page.reload();
  await check(false, true);
  await toggle(phone, "neither");
  await check(false, false);
  await expect(
    page.getByText(/Enable notifications in Kartiseret/),
  ).toHaveCount(0);
  await toggle(email, "email");
  await check(true, false);
  await page.route(
    "**/api/v1/preferences",
    (route) =>
      route.fulfill({
        status: 503,
        json: {
          data: null,
          error: {
            code: "fixture_save_failure",
            message: "Alert save unavailable",
          },
        },
      }),
    { times: 1 },
  );
  await phone.click();
  await expect(page.getByText("Alert save unavailable")).toBeVisible();
  await check(true, false);
});

test("movie alert tabs preserve drafts and support keyboard navigation", async ({
  page,
}) => {
  await login(page);
  await page
    .getByRole("button", { name: "Notifications", exact: true })
    .click();
  const tabs = page.getByRole("tablist", { name: "Movie alerts" });
  const tickets = tabs.getByRole("tab", { name: "Tickets" });
  const dates = tabs.getByRole("tab", { name: "Dates" });
  const lists = tabs.getByRole("tab", { name: "Letterboxd" });
  const search = page.getByLabel("Search movie titles");
  const url = page.getByLabel("Letterboxd URL");
  await expect(tickets).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toHaveCount(1);
  await expect(
    page.getByRole("heading", { name: "Ticket alerts" }),
  ).toBeVisible();
  await tickets.press("ArrowRight");
  await expect(dates).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Dates" })).toBeVisible();
  await expect(page.getByText("No date alerts yet.")).toBeVisible();
  await search.fill("M");
  await lists.click();
  await expect(search).toBeHidden();
  await expect(page.getByText("No lists connected yet.")).toBeVisible();
  await url.fill("https://letterboxd.com/example/watchlist/");
  await lists.press("ArrowRight");
  await expect(tickets).toBeFocused();
  await expect(url).toBeHidden();
  await tickets.press("End");
  await expect(lists).toBeFocused();
  await expect(url).toHaveValue("https://letterboxd.com/example/watchlist/");
  await lists.press("ArrowLeft");
  await expect(search).toHaveValue("M");
  await dates.press("Home");
  await expect(tickets).toBeFocused();
  await expect(page.getByRole("tabpanel")).toHaveCount(1);
});

test("account settings, failed save rollback, alerts, refresh and logout use protected APIs", async ({
  page,
}) => {
  const tableRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/rest/v1/"))
      tableRequests.push(request.url());
  });
  await login(page);
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().endsWith("/api/v1/preferences"),
  );
  await page.getByRole("button", { name: "Use Blue site color" }).click();
  expect((await saved).status()).toBe(200);
  await page.reload();
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Use Blue site color" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.route("**/api/v1/preferences", async (route) => {
    if (route.request().method() === "PATCH")
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          data: null,
          error: {
            code: "fixture_save_failure",
            message: "Fixture save unavailable",
          },
        }),
      });
    else await route.continue();
  });
  await page.getByRole("button", { name: "Use Green site color" }).click();
  await expect(page.getByText("Fixture save unavailable")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Use Blue site color" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.unroute("**/api/v1/preferences");
  await page.goto("/D11");
  await page
    .getByRole("button", {
      name: "Notify me when tickets for Dev Coming Soon go on sale",
    })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Cancel ticket alert for Dev Coming Soon",
    }),
  ).toBeVisible();
  await page.goto("/user");
  await page
    .getByRole("button", { name: "Notifications", exact: true })
    .click();
  await expect(page.getByRole("tab", { name: "Tickets (1)" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page
    .getByRole("button", { name: "Cancel ticket alert for Dev Coming Soon" })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Cancel ticket alert for Dev Coming Soon",
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "Tickets", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign up or log in" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "User Preferences", exact: true }),
  ).toHaveCount(0);
  expect(tableRequests).toEqual([]);
});
test("admin correction uses the authenticated transaction while non-admins are denied", async ({
  page,
}) => {
  const db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  try {
    await db.query(
      'DELETE FROM public."finalMovies" WHERE tmdb_id IN (9300001,9300002)',
    );
    await db.query(
      "INSERT INTO public.\"finalMovies\" (tmdb_id,english_title) VALUES (9300001,'Admin Browser Fixture')",
    );
    await login(page, "admin@example.test");
    await page.goto("/movies");
    const fixtureEditor = page.getByRole("button", {
      name: "Edit mapping for Dev Catalog Film",
    });
    await fixtureEditor.focus();
    await page.keyboard.press("Enter");
    const fixtureDialog = page.getByRole("dialog", {
      name: "Edit Dev Catalog Film",
    });
    await page.keyboard.press("Tab");
    const fixtureRadio = fixtureDialog.getByRole("radio", { checked: true });
    await expect(fixtureRadio).toBeFocused();
    await expect(fixtureDialog.getByRole("radio")).toHaveCount(2);
    const initialPosterId = await fixtureRadio.getAttribute("value");
    await page.keyboard.press("ArrowRight");
    await expect(fixtureRadio).not.toHaveAttribute("value", initialPosterId!);
    await expect(fixtureRadio).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(fixtureEditor).toBeFocused();

    const editor = page.getByRole("button", {
      name: "Edit mapping for Admin Browser Fixture",
    });
    await editor.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: "Edit Admin Browser Fixture",
    });
    await expect(dialog).toBeFocused();
    await expect(
      dialog.getByRole("radiogroup", { name: "Choose a poster" }),
    ).toBeVisible();
    await page.keyboard.press("Tab");
    const selectedPoster = dialog.getByRole("radio", { checked: true });
    await expect(selectedPoster).toBeFocused();
    await expect(
      dialog.locator("label:has(input:focus) .poster-grid-edit-option-image"),
    ).toHaveCSS("outline-width", "3px");
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(editor).toBeFocused();
    await page.keyboard.press("Enter");
    await page.getByLabel("Manual TMDB ID").fill("9300002");
    const corrected = page.waitForResponse((response) =>
      response.url().endsWith("/api/v1/admin/movie-corrections"));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    expect((await corrected).status()).toBe(200);
    expect(
      (
        await db.query(
          'SELECT tmdb_id,solo_update FROM public."finalMovies" WHERE tmdb_id=9300002',
        )
      ).rows,
    ).toEqual([{ tmdb_id: 9300002, solo_update: true }]);
    await page.request.post("/api/auth/sign-out", {
      headers: { Origin: new URL(page.url()).origin },
    });
    await page.request.post("/api/auth/sign-in/email", {
      headers: { Origin: new URL(page.url()).origin },
      data: { email: "browser@example.test", password: "local-fixture-only" },
    });
    const denied = await page.request.post("/api/v1/admin/movie-corrections", {
      headers: { Origin: new URL(page.url()).origin },
      data: {
        mode: "nowPlaying",
        currentTmdbId: "9300002",
        selectedTmdbId: "9300003",
        isManualEntry: true,
      },
    });
    expect(denied.status()).toBe(403);
    await page.request.post("/api/auth/sign-out", {
      headers: { Origin: new URL(page.url()).origin },
    });
    expect(
      (
        await page.request.get("/api/v1/account", {
          headers: { Authorization: "Bearer fabricated" },
        })
      ).status(),
    ).toBe(401);
  } finally {
    await db.query(
      'DELETE FROM public."finalMovies" WHERE tmdb_id IN (9300001,9300002)',
    );
    await db.query(
      "DELETE FROM public.\"tableFixes\" WHERE title_fix='9300001'",
    );
    await db.end();
  }
});

test("real signup verification, current-password change and signed-out one-time recovery", async ({
  page,
  request,
}) => {
  const email = `pr5-browser-${Date.now()}@example.test`;
  const accountName = "Maya Browser";
  const origin = "http://127.0.0.1:" + (process.env.PR3_E2E_WEB_PORT ?? 4173);
  const api = "http://127.0.0.1:" + (process.env.PR3_E2E_API_PORT ?? 3210);
  const db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  async function captured(kind: string) {
    const response = await request.get(
      `${api}/__test/mail?email=${encodeURIComponent(email)}`,
    );
    const rows = (await response.json()) as { kind: string; url: string }[];
    const item = rows.findLast((row) => row.kind === kind);
    expect(item).toBeDefined();
    return item!.url;
  }
  try {
    await page.goto("/");
    await openSignIn(page);
    await page
      .getByRole("tab", { name: "Create account", exact: true })
      .click();
    await page.getByLabel("Name", { exact: true }).fill(accountName);
    await page.getByLabel("Email address", { exact: true }).fill(email);
    await page
      .getByLabel("Password", { exact: true })
      .fill("browser-password-123");
    await page
      .getByRole("button", { name: "Create account", exact: true })
      .click();
    await expect(
      page.getByText("Check your email to confirm your account, then log in."),
    ).toBeVisible();
    const { rows } = await db.query<{ name: string }>(
      "SELECT name FROM app_auth.users WHERE email = $1",
      [email],
    );
    expect(rows).toEqual([{ name: accountName }]);
    await page.goto(await captured("verification"));
    await expect(
      page.getByText("Your Kartiseret email address is confirmed."),
    ).toBeVisible();
    await page.getByRole("link", { name: "Continue to Kartiseret" }).click();
    await openSignIn(page);
    await page.getByLabel("Email address", { exact: true }).fill(email);
    await page
      .getByLabel("Password", { exact: true })
      .fill("browser-password-123");
    const signedIn = page.waitForResponse((response) =>
      response.url().endsWith("/api/auth/sign-in/email"));
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    expect((await signedIn).status()).toBe(200);
    await expect(
      page.getByRole("button", { name: "Open User Preferences" }),
    ).toBeVisible();
    await page.goto("/user");
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "User Preferences", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Account", exact: true }).click();
    await page.getByText("Sign-in & security", { exact: true }).click();
    await page
      .locator("summary")
      .filter({ hasText: "Change password" })
      .click();
    await page
      .getByLabel("Current password", { exact: true })
      .fill("browser-password-123");
    await page
      .getByLabel("New password", { exact: true })
      .fill("changed-browser-123");
    await page
      .getByLabel("Confirm new password", { exact: true })
      .fill("changed-browser-123");
    await page
      .getByRole("button", { name: "Change password", exact: true })
      .click();
    await expect(
      page.getByText("Password updated.", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Account", exact: true }).click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await openSignIn(page);
    await page
      .getByRole("button", { name: "Forgot password?", exact: true })
      .click();
    await page.getByLabel("Email address", { exact: true }).fill(email);
    await page
      .getByRole("button", { name: "Send reset link", exact: true })
      .click();
    await expect(
      page.getByText(
        "If an account exists for that email, you’ll receive a reset link.",
      ),
    ).toBeVisible();
    await page.goto(await captured("reset"));
    const resetPath = page.url();
    await page
      .getByLabel("New password", { exact: true })
      .fill("reset-browser-123");
    await page
      .getByLabel("Confirm new password", { exact: true })
      .fill("reset-browser-123");
    await page
      .getByRole("button", { name: "Update password", exact: true })
      .click();
    await expect(
      page.getByText("Password updated. You can now return to Kartiseret."),
    ).toBeVisible();
    await page.goto(resetPath);
    await page
      .getByLabel("New password", { exact: true })
      .fill("another-browser-123");
    await page
      .getByLabel("Confirm new password", { exact: true })
      .fill("another-browser-123");
    await page
      .getByRole("button", { name: "Update password", exact: true })
      .click();
    await expect(page.getByRole("alert")).toBeVisible();
    await page.goto(`${origin}/reset-password`);
    await expect(
      page.getByRole("heading", {
        name: "This reset link is invalid or expired",
      }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await db.query("DELETE FROM app_auth.users WHERE email=$1", [email]);
    await db.end();
  }
});

test("admin overlays contain keyboard focus and account deletion returns focus on cancel", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/v1/homepage/featured", (route) =>
    route.fulfill({
      json: {
        data: {
          lineup: {
            weekStart: "2026-11-30",
            nowPlayingIds: ["9100001"],
            comingSoonIds: [],
          },
          highlights: [],
          promotions: [],
        },
        error: null,
      },
    }));
  await login(page, "admin@example.test");

  for (const [path, openerName, dialogName] of [
    ["/", "Manage promotions", "Manage promotions"],
    ["/", "Edit highlight", "Feature this movie"],
    ["/movies", "Feature Dev Catalog Film on homepage", "Feature on homepage"],
  ] as const) {
    await page.goto(path);
    const opener = page.getByRole("button", { name: openerName, exact: true });
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: dialogName });
    await expect(dialog).toBeVisible();
    for (const key of ["Tab", "Shift+Tab", "Shift+Tab", "Tab"]) {
      await expect
        .poll(() =>
          dialog.evaluate((node) => node.contains(document.activeElement)))
        .toBe(true);
      await page.keyboard.press(key);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  }

  await page.goto("/user?tab=account");
  await page
    .getByText("Permanently remove your Kartiseret account", { exact: true })
    .click();
  const deletion = page.getByRole("region", { name: "Delete account" });
  const opener = deletion.getByRole("button", {
    name: "Delete account",
    exact: true,
  });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(deletion.getByLabel("Type DELETE to confirm")).toBeFocused();
  await deletion.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(opener).toBeFocused();
});

test("account deletion confirmation opens from a legacy email link", async ({
  page,
}) => {
  const token = "fixture-deletion-token";
  await page.goto(`/confirm-account-deletion#token=${token}`);
  await expect(page).toHaveURL(`/d${token}`);
  await expect(
    page
      .getByRole("main")
      .getByRole("heading", { name: "Delete your account?" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
});

test("an inline city change saves only location and survives signed-in reload", async ({
  page,
}) => {
  await page.route("https://basemaps.cartocdn.com/**/style.json", (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }));
  await login(page);
  await page.getByRole("button", { name: "Showtimes", exact: true }).click();
  const defaultCity = page.locator(".prefs-location-title");
  await expect(defaultCity).toBeVisible();
  const initialCity = (await defaultCity.innerText()).trim();
  const nextCity = initialCity === "Tel Aviv" ? "Jerusalem" : "Tel Aviv";
  const writes: unknown[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "PATCH" &&
      request.url().endsWith("/api/v1/preferences")
    ) {
      writes.push(request.postDataJSON());
    }
  });
  const chooseCity = async (city: string) => {
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" &&
        response.url().endsWith("/api/v1/preferences"),
    );
    await page.locator(".all-showtimes-page-city").click();
    const map = page.getByRole("dialog", { name: "Select a city" });
    await map.getByRole("button", { name: "Open city list" }).click();
    await map.getByRole("option", { name: city, exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(map).toHaveCount(0);
  };

  await page.goto("/cinematheques");
  await expect(page.locator(".all-showtimes-page-city")).toHaveText(
    initialCity,
  );
  await chooseCity(nextCity);
  await page.goto("/user?tab=showtimes");
  await expect(defaultCity).toHaveText(nextCity);
  await page.reload();
  await expect(defaultCity).toHaveText(nextCity);
  await page.goto("/showtimes");
  await expect(page.locator(".all-showtimes-page-city")).toHaveText(nextCity);
  await chooseCity(initialCity);
  expect(writes).toEqual([{ location: nextCity }, { location: initialCity }]);
});

test("saved showtime defaults survive reload while temporary filters reset on leaving", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: "Showtimes", exact: true }).click();
  await page.getByText("My screening filters", { exact: true }).click();
  const hebrewDefault = page.getByRole("button", {
    name: "Hebrew",
    exact: true,
  });
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().endsWith("/api/v1/preferences"),
  );
  await hebrewDefault.click();
  expect((await saved).status()).toBe(200);
  await page.reload();
  await page.getByText("My screening filters", { exact: true }).click();
  await expect(hebrewDefault).toHaveAttribute("aria-pressed", "false");
  let preferenceWrites = 0;
  page.on("request", (request) => {
    if (
      request.method() === "PATCH" &&
      request.url().endsWith("/api/v1/preferences")
    )
      preferenceWrites += 1;
  });
  await page.getByRole("link", { name: "All Showtimes", exact: true }).click();
  await page.getByRole("button", { name: /^Filter showtimes/ }).click();
  const filters = page.getByRole("dialog", { name: "Showtime filters" });
  await filters
    .getByRole("button", { name: "Show everything", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Now Playing", exact: true }).click();
  await page.getByRole("link", { name: "All Showtimes", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^Filter showtimes, 1 active/ }),
  ).toBeVisible();
  expect(preferenceWrites).toBe(0);
});

test("the appearance language selector and ticket date stay visible at large text sizes", async ({
  page,
}) => {
  await login(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const notice = page.locator(".cookie-notice");
  await expect(notice).toBeInViewport({ ratio: 1 });
  await expect(notice.getByRole("button", { name: "Got it" })).toBeInViewport({
    ratio: 1,
  });
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await expectTextInsideViewport(
    page.getByRole("combobox", { name: "Site language" }),
  );

  await page.setViewportSize({ width: 768, height: 1024 });
  await page.getByRole("button", { name: "My Tickets", exact: true }).click();
  await page
    .locator("summary")
    .filter({ hasText: "Screening details" })
    .click();
  await expectTextInsideViewport(
    page.getByLabel("Show date (Israel time)", { exact: true }),
  );
});

test("saved ticket delete confirmation retains keyboard focus through cancel", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const id = "00000000-0000-4000-8000-000000000100";
  const base = {
    id,
    tmdbId: null,
    title: "Keyboard Audit Ticket",
    city: "Jerusalem",
    cinema: "Cinema City Jerusalem",
    screeningDate: "2026-12-11",
    screeningTime: "19:30",
    reminderEnabled: false,
    createdAt: "2026-12-01T12:00:00Z",
    updatedAt: "2026-12-01T12:00:00Z",
  };
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort());
  await page.route("**/api/v1/ticket-passes", (route) =>
    route.fulfill({ json: { data: { tickets: [base] }, error: null } }));
  await page.route("**/api/v1/ticket-passes/*/family", (route) =>
    route.fulfill({
      json: {
        data: {
          ticket: {
            ...base,
            qrMessage: "local audit code",
            qrCodes: [{ id, qrMessage: "local audit code" }],
          },
        },
        error: null,
      },
    }));
  await login(page);
  await page.getByRole("button", { name: "My Tickets", exact: true }).click();
  await page.getByRole("button", { name: /Keyboard Audit Ticket/ }).click();
  const remove = page.getByRole("button", {
    name: "Delete ticket",
    exact: true,
  });
  await remove.focus();
  await page.keyboard.press("Enter");
  const confirm = page.getByRole("group", { name: "Confirm ticket deletion" });
  await expect(confirm).toBeVisible();
  const cancel = confirm.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(remove).toBeVisible();
  await expect(remove).toBeFocused();
});

test("Hebrew account settings translate each tab and its expanded controls", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: "Got it", exact: true }).click();
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Site language" })
    .selectOption("he");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page).toHaveURL(/\/he\//);
  await expect(
    page.getByRole("button", { name: "בחירת צבע האתר: כחול" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "הקרנות", exact: true }).click();
  await page.getByText("בתי הקולנוע שלי", { exact: true }).click();
  await page.setViewportSize({ width: 320, height: 745 });
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await expectTextInsideViewport(
    page.getByRole("button", { name: "הסרת כל בתי הקולנוע בעיר" }),
  );
  const city = page.getByRole("combobox", { name: "עיר", exact: true });
  await expect(city).toHaveValue("Jerusalem");
  await expect(city.locator("option:checked")).toHaveText("ירושלים");
  await expect(
    page.getByRole("checkbox", { name: "סינמה סיטי ירושלים" }),
  ).toBeVisible();
  await page.getByText("מסנני ההקרנה שלי", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "צרפתית", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "גילוי סרטים", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: /הסתרת סרטים שהופצו מחדש/ }),
  ).toBeVisible();
  await page.getByText("תצוגת סרטים", { exact: true }).click();
  await expect(
    page.getByRole("searchbox", { name: "חיפוש לפי שם סרט" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "התראות", exact: true }).click();
  const delivery = page.getByRole("group", {
    name: "קבלת התראות על סרטים דרך",
  });
  await expect(delivery.getByRole("button", { name: "דוא״ל" })).toBeVisible();
  await expect(delivery.getByRole("button", { name: "iPhone" })).toBeVisible();
  await page.getByText("הגדרות להתראות על כרטיסים", { exact: true }).click();
  await expectTextInsideViewport(
    page.getByLabel("בחירת ערים", { exact: true }),
  );
  await expect(
    page.getByRole("radio", { name: /^זמינות ראשונה באחת מהערים/ }),
  ).toBeChecked();
  await page.getByRole("tab", { name: "כרטיסים" }).press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "תאריכים" })).toBeFocused();
  await expect(
    page.getByRole("searchbox", { name: "חיפוש לפי שם סרט" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Letterboxd" }).click();
  await expect(page.getByLabel("כתובת ב־Letterboxd")).toBeVisible();

  await page.getByRole("button", { name: "הכרטיסים שלי", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "ייבוא צילום מסך של כרטיס" }),
  ).toBeVisible();
  await page.getByText("פרטי ההקרנה", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "שמירה ב״הכרטיסים שלי״" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "חשבון", exact: true }).click();
  await page.getByText("התחברות ואבטחה", { exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "אמצעי התחברות" }),
  ).toBeVisible();
  await expect(page.getByText("דוא״ל וסיסמה", { exact: true })).toBeVisible();
  await page.locator(".prefs-password summary").click();
  await expect(
    page.getByLabel("הסיסמה הנוכחית", { exact: true }),
  ).toBeVisible();
  await page
    .getByText("מחיקת חשבון", { exact: true })
    .filter({ visible: true })
    .click();
  await page.getByRole("button", { name: "מחיקת חשבון", exact: true }).click();
  const confirmation = page.getByRole("button", {
    name: "שלחו לי קישור לאישור בדוא״ל",
  });
  await expect(confirmation).toBeDisabled();
  await page.getByLabel("הקלידו DELETE לאישור").fill("DELETE");
  await expect(confirmation).toBeEnabled();

  await page.getByRole("button", { name: "מראה האתר", exact: true }).click();
  const savedLanguage = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/v1/preferences") &&
      response.request().method() === "PATCH" &&
      response.request().postDataJSON()?.language === "en",
  );
  await page.getByRole("combobox", { name: "שפת האתר" }).selectOption("en");
  expect((await savedLanguage).ok()).toBe(true);
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("heading", { name: "Site color" })).toBeVisible();
});

test("compact preferences fit narrow screens and keep alert choices separate", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: "Got it", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 700 });
  const nav = page.locator(".prefs-category-nav");
  await nav.getByText("Appearance", { exact: true }).click();
  await expect(page.locator(".prefs-color-swatch")).toHaveCount(9);
  const rows = await page.locator(".prefs-color-swatch").evaluateAll((
    items,
  ) => {
    const counts = new Map<number, number>();
    for (const item of items) {
      const top = item.getBoundingClientRect().top;
      counts.set(top, (counts.get(top) ?? 0) + 1);
    }
    return [...counts.values()];
  });
  expect(rows).toEqual([5, 4]);
  await nav.getByText("Notifications", { exact: true }).click();
  for (const name of ["Tickets", "Dates", "Letterboxd"]) {
    const tab = page.getByRole("tab", { name });
    await expectTextInsideViewport(tab);
    await tab.click();
    await expect(page.getByRole("tabpanel", { name })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  }
  await page.locator(".ticket-alert-defaults-details > summary").click();
  const choices = page.locator(
    '.ticket-alert-defaults-details label:has(input[type="radio"])',
  );
  await expect(choices).toHaveCount(2);
  expect(
    await choices.evaluateAll(
      ([first, second]) =>
        first!.getBoundingClientRect().bottom <=
        second!.getBoundingClientRect().top,
    ),
  ).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});
