import { devices, expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost"].includes(url.hostname)) {
      await route.continue();
    } else if (
      url.hostname === "basemaps.cartocdn.com" &&
      url.pathname.endsWith("/style.json")
    ) {
      await route.fulfill({ json: { version: 8, sources: {}, layers: [] } });
    } else {
      await route.abort();
    }
  });
});

test("the shared skip link is the first stop and page headings describe their routes", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [path, heading] of [
    ["/", "New Releases"],
    ["/movies", "Now Playing in Israel"],
    ["/soons", "Coming Soon in Israel"],
    ["/showtimes", "All Showtimes in Israel"],
    ["/D01", "Dev Catalog Film"],
    ["/privacy", "Privacy Policy"],
    ["/he/movies", "מוצגים כעת בישראל"],
    ["/he/soons", "בקרוב בישראל"],
    ["/he/showtimes", "כל ההקרנות בישראל"],
  ]) {
    await page.goto(path);
    const main = page.getByRole("main");
    const levelOne = main.getByRole("heading", { level: 1 });
    await expect(levelOne).toHaveCount(1);
    await expect(levelOne).toHaveText(heading);
    await expect(
      main
        .locator(
          'button:not(:disabled):not([tabindex="-1"]), a[href]:not([tabindex="-1"])',
        )
        .filter({ visible: true })
        .first(),
    ).toBeVisible();

    const skip = page.getByRole("link", {
      name: path.startsWith("/he/")
        ? "דילוג לתוכן הראשי"
        : "Skip to main content",
    });
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(main).toBeFocused();

    await page.keyboard.press("Tab");
    const next = await main.evaluate((element) =>
      element.contains(document.activeElement));
    // An information page has its own section links, and other tested routes
    // have interactive content immediately after the shared header.
    expect(next).toBe(true);
  }
});

test("catalog and all showtimes headers align and show the release heading once", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const headerPositions = [];
    for (const path of ["/movies", "/soons", "/showtimes"]) {
      await page.goto(path);
      const header = page.locator(".catalog-page-header");
      await expect(
        header.getByRole("heading", { name: "New Releases" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: /New Releases/, level: 3 }),
      ).toHaveCount(0);
      const { x, y } = (await header
        .getByRole("heading", { level: 1 })
        .boundingBox())!;
      headerPositions.push({ x, y });
    }
    expect(headerPositions.slice(1)).toEqual([
      headerPositions[0],
      headerPositions[0],
    ]);
  }
});

test("only the current primary navigation tab shows bold text and a heavier icon", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/movies");
  const navigation = page.getByRole("navigation", { name: "Primary" });
  const tabs = ["Now Playing", "Coming Soon", "All Showtimes"];
  const icons = navigation.locator(".topnav-icon");
  const iconSizes = await icons.evaluateAll((elements) =>
    elements.map((icon) => [icon.clientWidth, icon.clientHeight]));
  for (const tab of tabs) {
    const active = navigation.getByRole("link", { name: tab, exact: true });
    await active.click();
    await expect(active).toHaveAttribute("aria-current", "page");
    await expect(active.locator("svg")).toHaveCSS("stroke-width", "3.2px");
    const bold = active.locator(".topnav-label-bold");
    await expect(bold).toHaveCSS("font-weight", "750");
    await expect(bold).toHaveCSS("opacity", "1");
    await expect(active.locator(".topnav-label-regular")).toHaveCSS(
      "opacity",
      "0",
    );
    const inactive = navigation.locator("a:not([aria-current]) svg");
    await expect(inactive).toHaveCount(2);
    for (const icon of await inactive.all()) {
      await expect(icon).toHaveCSS("stroke-width", "2px");
    }
    expect(
      await icons.evaluateAll((elements) =>
        elements.map((icon) => [icon.clientWidth, icon.clientHeight])),
    ).toEqual(iconSizes);
  }
});

test("navbar bold labels and icon strokes ease in and out together", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/movies");
  const navigation = page.getByRole("navigation", { name: "Primary" });
  const comingSoon = navigation.getByRole("link", { name: "Coming Soon" });
  await comingSoon.click();
  await expect(comingSoon).toHaveAttribute("aria-current", "page");
  const samples = await navigation.evaluate((nav) => {
    return [...nav.querySelectorAll(".topnav-link")].slice(0, 2).map((link) => {
      const motion = link
        .getAnimations()
        .find(
          (animation) =>
            animation instanceof CSSTransition &&
            animation.transitionProperty === "--topnav-emphasis",
        )!;
      const duration = Number(motion.effect!.getComputedTiming().duration);
      const label = link.querySelector(".topnav-label")!;
      const bold = label.querySelector(".topnav-label-bold")!;
      const icon = link.querySelector(".topnav-icon")!;
      motion.pause();
      const frames = [0, duration / 2, duration].map((time) => {
        motion.currentTime = time;
        return {
          text: parseFloat(getComputedStyle(bold).opacity),
          icon: parseFloat(getComputedStyle(icon).strokeWidth),
          width: label.getBoundingClientRect().width,
        };
      });
      motion.finish();
      return { duration, frames };
    });
  });
  expect(samples.map(({ duration }) => duration)).toEqual([150, 150]);
  const [outgoing, incoming] = samples.map(({ frames }) => frames);
  expect(outgoing![1]!.text).toBeGreaterThan(outgoing![2]!.text);
  expect(outgoing![1]!.text).toBeLessThan(outgoing![0]!.text);
  expect(incoming![1]!.text).toBeGreaterThan(incoming![0]!.text);
  expect(incoming![1]!.text).toBeLessThan(incoming![2]!.text);
  expect(incoming![1]!.icon).toBeCloseTo(2.6);
  expect(outgoing![1]!.icon).toBeCloseTo(2.6);
  expect(outgoing!.map((sample) => sample.width)).toEqual(
    Array(3).fill(outgoing![0]!.width),
  );
  expect(incoming!.map((sample) => sample.width)).toEqual(
    Array(3).fill(incoming![0]!.width),
  );
});

test("search, account tabs, and the city map handle keyboard focus", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/showtimes");

  const search = page.getByRole("button", { name: "Search movies" });
  await search.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("searchbox", { name: "Search movies" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();

  const actions = page.locator(".navbar-actions");
  const settings = actions.locator(".navbar-quick-preferences summary");
  const authTrigger = actions.getByRole("button", {
    name: "Sign up or log in",
  });
  await expect(actions.locator(":scope > *")).toHaveCount(4);
  await expect(authTrigger).toBeVisible();
  await expect(settings.locator("svg")).toHaveCSS(
    "color",
    await search
      .locator("svg")
      .evaluate((icon) => getComputedStyle(icon).color),
  );
  await authTrigger.focus();
  await page.keyboard.press("Enter");
  const login = page.getByRole("tab", { name: "Log in" });
  const signup = page.getByRole("tab", { name: "Create account" });
  const email = page.getByRole("textbox", { name: "Email address" });
  await expect(email).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(login).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(signup).toBeFocused();
  await expect(signup).toHaveAttribute("aria-selected", "true");
  await expect(login).toHaveAttribute("tabindex", "-1");
  await expect(
    page.getByRole("tabpanel", { name: "Create account" }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("textbox", { name: "Name", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(authTrigger).toBeFocused();

  const trigger = page
    .getByRole("button", { name: /Open city selector/ })
    .last();
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Select a city" });
  await expect(dialog).toBeVisible();
  await expect
    .poll(() =>
      dialog.evaluate((element) => element.contains(document.activeElement)))
    .toBe(true);
  for (const key of ["Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    expect(
      await dialog.evaluate((element) =>
        element.contains(document.activeElement)),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("the search trigger expands into a white pill that fits the viewport", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/movies", "/he/movies"]) {
      await page.goto(path);
      const trigger = page.locator(".movie-search-trigger");
      const field = page.locator(".movie-search-field");
      const map = page.locator(".navbar-actions .location-menu-trigger");
      await expect(field).toHaveCSS("box-shadow", "none");
      await expect(trigger).toHaveCSS(
        "background-color",
        await map.evaluate(
          (button) => getComputedStyle(button).backgroundColor,
        ),
      );
      const closedBox = (await trigger.boundingBox())!;
      await trigger.click();
      const input = page.getByRole("searchbox");
      await expect(input).toBeFocused();
      await expect(input).toHaveCSS("border-radius", "0px");
      await expect(input).toHaveCSS("padding-inline-start", "6px");
      await expect(field).toHaveCSS("background-color", "rgb(255, 255, 255)");
      await expect(field).toBeInViewport({ ratio: 0.99 });
      await expect(page.locator(".movie-search-results")).toBeHidden();
      const triggerBox = (await trigger.boundingBox())!;
      const fieldBox = (await field.boundingBox())!;
      const inputBox = (await input.boundingBox())!;
      expect(fieldBox.width).toBeGreaterThan(closedBox.width);
      expect(triggerBox.y).toBe(inputBox.y);
      if (path.startsWith("/he")) {
        expect(triggerBox.x).toBeGreaterThan(closedBox.x);
        expect(triggerBox.x).toBeCloseTo(inputBox.x + inputBox.width);
      } else {
        expect(triggerBox.x).toBeLessThan(closedBox.x);
        expect(triggerBox.x + triggerBox.width).toBeCloseTo(inputBox.x);
      }
      await input.fill("Dev Catalog Film");
      await expect(
        page.getByRole("listitem").filter({ hasText: /Dev Catalog Film/ }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
  }
});

test("the search pill and magnifier move together in both directions", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/movies");
  await page.locator(".movie-search-trigger").click();
  const panel = page.locator(".movie-search-panel");
  const sampleTransition = () =>
    panel.evaluate((element) => {
      const transitions = element.getAnimations();
      const duration = Number(
        transitions[0]!.effect!.getComputedTiming().duration,
      );
      const icon = element.querySelector(".movie-search-trigger svg")!;
      transitions.forEach((transition) => transition.pause());
      const snapshots = [0, duration / 2, duration].map((time) => {
        transitions.forEach((transition) => {
          transition.currentTime = time;
        });
        const pill = element.getBoundingClientRect();
        return {
          left: pill.left,
          width: pill.width,
          iconOffset: icon.getBoundingClientRect().left - pill.left,
        };
      });
      transitions.forEach((transition) => transition.finish());
      return snapshots;
    });
  const opening = await sampleTransition();
  const [start, middle, end] = opening;
  expect(start!.width).toBeLessThan(middle!.width);
  expect(middle!.width).toBeLessThan(end!.width);
  expect(start!.left).toBeGreaterThan(middle!.left);
  expect(middle!.left).toBeGreaterThan(end!.left);
  expect(middle!.iconOffset).toBeCloseTo(start!.iconOffset);
  expect(end!.iconOffset).toBeCloseTo(start!.iconOffset);
  await page.keyboard.press("Escape");
  const closing = await sampleTransition();
  expect(closing).toEqual([...opening].reverse());
});

test("cached navbar contrast is present before the client mounts", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("cached_site_color_v1", "#000000"));
  await page.route("**/src/entry-client.tsx", (route) => route.abort());
  await page.goto("/privacy");
  const color = await page.locator("html").evaluate((html) => ({
    site: html.style.getPropertyValue("--main-app-color"),
    navbar: html.style.getPropertyValue("--navbar-surface"),
    text: html.style.getPropertyValue("--navbar-inactive-foreground"),
  }));
  expect(color.site).toBe("#000000");
  expect(color.navbar).toMatch(/^#[0-9a-f]{6}$/);
  expect(color.navbar).not.toBe(color.site);
  expect(color.text).toMatch(/^#[0-9a-f]{6}$/);
});

test("keyboard movie activation focuses details and restores the catalog poster", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/movies");
  const poster = page.getByRole("link", {
    name: "Open Dev Catalog Film movie page",
  });
  await poster.focus();
  await page.keyboard.press("Enter");

  const title = page.getByRole("heading", {
    name: "Dev Catalog Film",
    exact: true,
  });
  await expect(title).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(poster).toBeFocused();

  await page.getByRole("button", { name: "Search movies" }).click();
  await page.getByRole("searchbox").fill("Dev Catalog Film");
  const result = page.getByRole("button", {
    name: /Dev Catalog Film.*Now Playing/,
  });
  await result.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/D01$/);
  await expect(title).toBeFocused();
});

test("featured rotation requires explicit Play after keyboard focus or Pause", async ({
  page,
}) => {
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
          promotions: [
            {
              id: "00000000-0000-4000-8000-000000000001",
              title: "Fixture cinema offer",
              body: "A second item for the featured carousel.",
              startsOn: "2026-11-30",
              endsOn: "2027-01-01",
              priority: 1,
              enabled: true,
              ctaLabel: "See showtimes",
              ctaHref: "/showtimes",
            },
          ],
        },
        error: null,
      },
    }));
  await page.clock.install();
  await page.goto("/");
  const carousel = page.getByRole("region", {
    name: "Featured movies and cinema offers",
  });
  const selected = carousel.locator('button[aria-current="true"]');
  const pause = carousel.getByRole("button", { name: "Pause slideshow" });
  const play = carousel.getByRole("button", { name: "Play slideshow" });
  await expect(pause).toBeVisible();
  const initial = await selected.getAttribute("aria-label");
  await page.clock.runFor(5_100);
  await expect(selected).not.toHaveAttribute("aria-label", initial!);

  await page.keyboard.press("Tab");
  await pause.focus();
  await expect(play).toBeFocused();
  const stopped = await selected.getAttribute("aria-label");
  await page.getByRole("button", { name: "Search movies" }).focus();
  await page.clock.runFor(5_100);
  await expect(selected).toHaveAttribute("aria-label", stopped!);

  await play.focus();
  await page.keyboard.press("Enter");
  await expect(pause).toBeFocused();
  await page.clock.runFor(5_100);
  await expect(selected).not.toHaveAttribute("aria-label", stopped!);
  await page.keyboard.press("Space");
  await expect(play).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    carousel.getByRole("button", { name: "Previous featured item" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  const firstDot = carousel.getByRole("button", {
    name: /Show featured item 1 of/,
  });
  await expect(firstDot).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(firstDot).toHaveAttribute("aria-current", "true");
  await page.clock.runFor(5_100);
  await expect(firstDot).toHaveAttribute("aria-current", "true");

  await play.click();
  await expect(pause).toBeVisible();
  await page.locator(".navbar-quick-preferences summary").click();
  const reduceMotion = page.getByRole("checkbox", { name: "Reduce motion" });
  await reduceMotion.check();
  await expect(play).toBeVisible();
  await page.clock.runFor(5_100);
  await expect(firstDot).toHaveAttribute("aria-current", "true");
  await reduceMotion.uncheck();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/he");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const rtlCarousel = page.locator(".homepage-featured");
  const rtlPause = rtlCarousel.getByRole("button", { name: "הפעלת המצגת" });
  const rotationBounds = await rtlPause.boundingBox();
  const dotsBounds = await rtlCarousel
    .locator(".homepage-featured-dots")
    .boundingBox();
  expect(rotationBounds).not.toBeNull();
  expect(dotsBounds).not.toBeNull();
  expect(rotationBounds!.x + rotationBounds!.width).toBeLessThanOrEqual(
    dotsBounds!.x + 1,
  );
  const rtlSelected = rtlCarousel.locator('button[aria-current="true"]');
  const rtlInitial = await rtlSelected.getAttribute("aria-label");
  await page.clock.runFor(5_100);
  await expect(rtlSelected).toHaveAttribute("aria-label", rtlInitial!);
});

test.describe("narrow-screen text resize", () => {
  test.use({
    userAgent: devices["iPhone 13"].userAgent,
    isMobile: true,
    hasTouch: true,
    viewport: { width: 320, height: 745 },
  });

  test("catalog and showtime controls fit the viewport at twice the root text size", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const path of [
      "/movies",
      "/soons",
      "/showtimes",
      "/showtimes/jerusalem",
      "/he/showtimes",
    ]) {
      await page.goto(path);
      const switcher = page.locator(".release-category-switcher");
      await expect(switcher).toBeVisible();
      await page.addStyleTag({
        content: "html { font-size: 200% !important; }",
      });
      const clipped = await page
        .locator(
          ".topnav-link, .topnav-label, .catalog-page-header h1, .release-category-switcher-button, .poster-grid-page-tile-link, .all-showtimes-city-links a, .cinematheque-link-button",
        )
        .evaluateAll((elements) =>
          elements.flatMap((element) => {
            const bounds = element.getBoundingClientRect();
            if (!bounds.width) return [];
            const text = document.createRange();
            text.selectNodeContents(element);
            return [bounds, ...text.getClientRects()].some(
              (box) =>
                box.width > 0 &&
                (box.left < -1 ||
                  box.right > document.documentElement.clientWidth + 1),
            )
              ? [element.textContent || element.getAttribute("aria-label")]
              : [];
          }));
      expect(clipped, path).toEqual([]);
      if (!path.startsWith("/he/")) {
        const lines = await switcher
          .getByRole("button", { name: "New Releases" })
          .evaluate((button) => {
            const text = button.firstChild;
            if (!text?.textContent) return 0;
            const range = document.createRange();
            range.setStart(text, text.textContent.indexOf("Releases"));
            range.setEnd(text, text.textContent.length);
            return range.getClientRects().length;
          });
        expect(lines, path).toBe(1);
      }
    }
  });
});

test("movie overlays close one layer at a time and restore their opener", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://www.youtube-nocookie.com/embed/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<button>Play trailer</button><button>Player settings</button>",
    }));
  await page.route("**/api/v1/catalog/now-playing", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const movie = json.data.movies.find(
      (candidate: { tmdbId: string }) => candidate.tmdbId === "9100001",
    );
    if (movie) movie.trailerKey = "dQw4w9WgXcQ";
    await route.fulfill({ response, json });
  });
  await page.goto("/movies");
  const poster = page.getByRole("link", {
    name: "Open Dev Catalog Film movie page",
  });
  await poster.focus();
  await page.keyboard.press("Enter");
  const title = page.getByRole("heading", {
    name: "Dev Catalog Film",
    exact: true,
  });
  await expect(title).toBeFocused();

  await expect(
    page
      .locator(".movie-scroller-detail-card")
      .getByText(/Rotten Tomatoes audience score (88|92)%/)
      .first(),
  ).toBeAttached();

  const filter = page
    .locator(".movie-scroller-detail-card")
    .getByRole("button", { name: /Filter showtimes/ });
  await filter.focus();
  await page.keyboard.press("Enter");
  const filterPanel = page.getByRole("dialog", { name: "Showtime filters" });
  await expect(filterPanel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(filterPanel.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(filter).toBeFocused();
  await expect(title).toBeVisible();

  const watch = page.getByRole("button", {
    name: "Watch Dev Catalog Film trailer",
  });
  await watch.focus();
  await page.keyboard.press("Enter");
  const trailer = page.getByRole("dialog", {
    name: "Dev Catalog Film trailer",
  });
  await expect(trailer).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    trailer.getByRole("button", { name: "Close trailer" }),
  ).toBeFocused();
  const player = trailer.frameLocator("iframe");
  await expect(
    player.getByRole("button", { name: "Play trailer" }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    player.getByRole("button", { name: "Play trailer" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    player.getByRole("button", { name: "Player settings" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    trailer.getByRole("button", { name: "Close trailer" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(watch).toBeFocused();
  await expect(trailer).toHaveCount(0);
  await expect(title).toBeVisible();
});

test("search and filters own their keyboard interactions above a movie preview", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/movies");
  const poster = page.getByRole("link", {
    name: "Open Dev Catalog Film movie page",
  });
  await poster.focus();
  await page.keyboard.press("Enter");
  const previewTitle = page.getByRole("heading", {
    name: "Dev Catalog Film",
    exact: true,
  });
  await expect(previewTitle).toBeFocused();

  const filter = page
    .locator(".movie-scroller-detail-card")
    .getByRole("button", { name: /Filter showtimes/ });
  const panel = page.getByRole("dialog", { name: "Showtime filters" });
  await filter.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(filter).toBeFocused();
  await expect(panel).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  const firstFilter = panel.locator("summary").first();
  await expect(firstFilter).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(firstFilter).toBeFocused();
  await expect(previewTitle).toBeVisible();
  await panel
    .locator(
      "summary, button:visible:not(:disabled), input:visible:not(:disabled)",
    )
    .last()
    .focus();
  await page.keyboard.press("Tab");
  await expect(filter).toBeFocused();
  await expect(panel).toHaveCount(0);

  const search = page.getByRole("button", {
    name: "Search movies",
    exact: true,
  });
  await search.focus();
  await page.keyboard.press("Enter");
  const input = page.getByRole("searchbox", { name: "Search movies" });
  await input.fill("Dev Catalog");
  await input.evaluate((element: HTMLInputElement) =>
    element.setSelectionRange(2, 2));
  await page.keyboard.press("ArrowRight");
  expect(
    await input.evaluate((element: HTMLInputElement) => element.selectionStart),
  ).toBe(3);
  await expect(previewTitle).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  await expect(input).toHaveCount(0);
  await expect(previewTitle).toBeVisible();
});

test("the homepage exposes each visible poster once even when the shelf loops", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const poster = page.getByRole("link", {
    name: "Open Dev Catalog Film details",
    exact: true,
  });
  await expect(poster).toHaveCount(1);
  await expect(poster).toHaveAttribute("tabindex", "0");
  await expect(
    page.locator(
      'a.movie-scroller-card[aria-label="Open Dev Catalog Film details"]',
    ),
  ).not.toHaveCount(1);
  await poster.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Dev Catalog Film", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(poster).toBeFocused();
});

test("Tab crosses the visible homepage posters once before reaching the right arrow", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/v1/catalog/now-playing", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const [movie] = body.data.movies;
    body.data.movies = Array.from({ length: 12 }, (_, index) => ({
      ...movie,
      tmdbId: String(9200000 + index),
      title: `Focus test movie ${index + 1}`,
      movieCode: undefined,
      publicRouteCode: undefined,
    }));
    await route.fulfill({ response, json: body });
  });
  for (const width of [1280, 850, 650]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const row = page.locator(".movie-scroller-arrow-row").first();
    const left = row.getByRole("button", { name: "Scroll posters left" });
    const right = row.getByRole("button", { name: "Scroll posters right" });
    const shelf = row.locator(".movie-scroller-collapsed");
    await expect(left).toBeEnabled();
    await expect(right).toBeEnabled();
    const tabbablePosters = shelf.locator(".movie-scroller-card[tabindex='0']");
    const initialPoster = await tabbablePosters
      .first()
      .getAttribute("data-movie-scroller-item-index");
    await right.click();
    await expect(tabbablePosters.first()).not.toHaveAttribute(
      "data-movie-scroller-item-index",
      initialPoster!,
    );
    await left.focus();
    const start = await shelf.evaluate((element) => element.scrollLeft);
    const posters = await tabbablePosters.all();
    expect(posters.length).toBeGreaterThan(1);
    for (const poster of posters) {
      await page.keyboard.press("Tab");
      await expect(poster).toBeFocused();
      await expect
        .poll(
          () =>
            poster.evaluate((element) => {
              const poster = element.getBoundingClientRect();
              const shelf = element
                .closest(".movie-scroller-collapsed")!
                .getBoundingClientRect();
              return Math.max(
                shelf.left - poster.left,
                poster.right - shelf.right,
                0,
              );
            }),
          { message: `Focused poster fits the shelf at ${width}px` },
        )
        .toBeLessThanOrEqual(1.5);
    }
    await page.keyboard.press("Tab");
    await expect(right).toBeFocused();
    expect(await shelf.evaluate((element) => element.scrollLeft)).toBe(start);
    await page.keyboard.press("Shift+Tab");
    await expect(posters.at(-1)!).toBeFocused();
  }
});

test("carousel Get Tickets opens the canonical movie showtimes page", async ({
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
          ranking: {
            asOf: "2026-12-01",
            localReleaseDates: {},
            ticketedUpcomingIds: [],
          },
        },
        error: null,
      },
    }));
  await page.goto("/");
  const carousel = page.getByRole("region", {
    name: "Featured movies and cinema offers",
  });
  await expect(
    carousel.getByRole("heading", { name: "Dev Catalog Film" }),
  ).toBeVisible();
  const tickets = carousel.getByRole("link", { name: "Get tickets" });
  await expect(tickets).toHaveAttribute("href", "/D01");
  await tickets.click();
  await expect(page).toHaveURL("/D01");
  await expect(
    page.getByLabel("Dev Catalog Film showtimes in Jerusalem"),
  ).toBeVisible();
});

test.describe("narrow navigation dialogs", () => {
  test.use({
    viewport: { width: 320, height: 680 },
    isMobile: true,
    hasTouch: true,
    userAgent: devices["iPhone 13"].userAgent,
  });

  for (const language of ["en", "he"]) {
    test(`${language} quick settings and sign-in stay on screen at 100% and 200% text`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const size of [100, 200]) {
        await page.goto(language === "he" ? "/he/movies" : "/movies");
        await page.addStyleTag({
          content: `html {font-size:${size}% !important}`,
        });
        const quick = page.locator(".navbar-quick-preferences summary");
        const signIn = page.locator(".user-menu-trigger");
        await quick.click();
        for (const control of [
          page.locator(".navbar-quick-preferences-panel"),
          signIn,
          ...(await page
            .locator(".navbar-quick-preferences-panel :is(select, input)")
            .all()),
        ]) {
          await expect(control).toBeInViewport({ ratio: 0.99 });
        }
        await signIn.click();
        const dialog = page.locator(".user-menu-dialog");
        const close = dialog.locator(".user-menu-close");
        await expect(dialog).toBeVisible();
        await expect(close).toBeInViewport({ ratio: 0.99 });
        await close.click();
        await expect(dialog).toHaveCount(0);
      }
    });
  }
});

test("guest settings apply and retain accessibility choices and language", async ({
  page,
}) => {
  await page.goto("/movies");
  const html = page.locator("html");
  const originalSize = await html.evaluate((element) =>
    parseFloat(getComputedStyle(element).fontSize));
  const notice = page.locator(".cookie-notice");
  await expect(notice).toBeInViewport({ ratio: 1 });
  await expect(notice).toHaveCSS("position", "fixed");
  await expect(notice.getByRole("link")).toHaveAttribute("href", "/privacy");
  await notice.getByText("Got it").click();
  const gear = page.locator(".navbar-quick-preferences summary");
  const panel = page.locator(".navbar-quick-preferences-panel");
  await gear.click();
  await expect(panel.getByRole("combobox")).toHaveCount(1);
  await expect(panel.getByRole("combobox", { name: "Language" })).toBeVisible();
  await panel.getByRole("checkbox", { name: "Larger text" }).check();
  await expect(html).toHaveCSS("font-size", `${originalSize * 1.2}px`);
  await panel.getByRole("checkbox", { name: "Reduce motion" }).check();
  await expect(page.locator(".navbar")).not.toHaveClass(/is-intro/);
  await panel.getByRole("checkbox", { name: "High contrast" }).check();
  await expect(html).toHaveCSS("background-color", "rgb(0, 0, 0)");

  await page.reload();
  await gear.click();
  await expect(notice).toHaveCount(0);
  for (const name of ["Larger text", "Reduce motion", "High contrast"]) {
    await expect(panel.getByRole("checkbox", { name })).toBeChecked();
  }
  await panel.getByText("Highlight links").click();
  await expect(panel.getByRole("link").first()).toHaveCSS(
    "text-decoration-line",
    "underline",
  );
  await panel.getByText("Reset accessibility settings").click();
  await expect(panel.locator("input:checked")).toHaveCount(0);
  await panel.getByRole("combobox", { name: "Language" }).selectOption("he");
  await expect(page).toHaveURL(/\/he\/movies$/);
  await expect(html).toHaveAttribute("dir", "rtl");
});

test("quick settings, movie search, and the city list expose their next keyboard step", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/movies");
  await expect(
    page.getByRole("link", { name: "Home", exact: true }),
  ).toHaveAttribute("href", "/");

  const preferences = page.locator(".navbar-quick-preferences");
  const quick = preferences.locator("summary");
  await quick.click();
  await page
    .getByRole("heading", { name: "Now Playing in Israel", exact: true })
    .click();
  await expect(preferences).not.toHaveAttribute("open", "");
  await quick.click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  await expect(quick).toBeFocused();

  const search = page.getByRole("button", {
    name: "Search movies",
    exact: true,
  });
  await search.click();
  const searchPanel = page.getByRole("dialog", { name: "Search movies" });
  await searchPanel.getByRole("searchbox").fill("no such movie xyz");
  await expect(searchPanel.getByRole("status").first()).toHaveText(
    "No movies found.",
  );
  await searchPanel.getByRole("searchbox").fill("Dev Catalog Film");
  await expect(searchPanel.getByRole("listitem")).toHaveCount(1);
  await page.keyboard.press("Escape");

  const mapTrigger = page
    .getByRole("button", { name: /Open city selector/ })
    .first();
  await mapTrigger.click();
  const map = page.getByRole("dialog", { name: "Select a city" });
  const cityTrigger = map.getByRole("button", { name: "Open city list" });
  await cityTrigger.click();
  const selected = map.getByRole("option", { selected: true });
  await expect(selected).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(selected).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cityTrigger).toBeFocused();
  await expect(map.getByRole("listbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(mapTrigger).toBeFocused();
  await mapTrigger.click();
  await cityTrigger.click();
  const city = map.getByRole("option", { name: "Tel Aviv", exact: true });
  await city.click();
  await expect(map).toHaveCount(0);
  await expect(mapTrigger).toHaveAccessibleName(/Tel Aviv/);
  await page.reload();
  await expect(mapTrigger).toHaveAccessibleName(/Tel Aviv/);
});

test("Hebrew filters fit at a phone width and page text stays in bounds", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 745 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/he/D01");
  await page.locator(".showtime-filter-trigger").first().click();
  const filter = page.locator(".showtime-filter-panel");
  await expect(filter).toBeVisible();
  const box = await filter.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  await page.keyboard.press("Escape");

  for (const path of [
    "/D01",
    "/he/D01",
    "/accessibility",
    "/support",
    "/privacy",
    "/terms",
  ]) {
    await page.goto(path);
    await expect(
      page.getByRole("main").getByRole("heading", { level: 1 }),
    ).toBeVisible();
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    const offscreen = await page
      .locator(
        ".details-day-jump-button, .details-empty-link, .site-info h1, .site-info-index a",
      )
      .evaluateAll((nodes) =>
        nodes.flatMap((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return [node.getBoundingClientRect(), ...range.getClientRects()].some(
            (bounds) =>
              bounds.width > 0 &&
              (bounds.left < -1 || bounds.right > innerWidth + 1),
          )
            ? [node.textContent]
            : [];
        }));
    expect(offscreen, path).toEqual([]);
  }
});

test("email verification and cinema titles reflow on a narrow phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const verified of [true, false]) {
    await page.route(
      "**/api/auth/verify-email?*",
      (route) => route.fulfill({ json: { status: verified } }),
      { times: 1 },
    );
    await page.goto(`/e${"a".repeat(32)}`);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await expect(page).toHaveTitle("Email verification · Kartiseret");
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", {
        name: verified
          ? "Email verified"
          : "This email link is invalid or expired",
      }),
    ).toBeVisible();
    await expect(main.getByRole("status")).toHaveText(
      verified
        ? "Your Kartiseret email address is confirmed."
        : "Request a new verification email and try again.",
    );
    const next = main.getByRole("link", { name: "Continue to Kartiseret" });
    await expect(next).toBeInViewport({ ratio: 0.99 });
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/");
  }
  await page.goto("/cinemas/planet-cinema-jerusalem");
  await expect(
    page.locator(".cinema-page-shell .cinema-page-state"),
  ).toHaveCount(0);
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const heading = page.getByRole("heading", {
    level: 1,
    name: "Planet Cinema Jerusalem",
  });
  await expect(heading).toBeVisible();
  expect(
    await heading.evaluate((element) => {
      const text = document.createRange();
      text.selectNodeContents(element);
      return [...text.getClientRects()].every(
        (rect) => rect.left >= 0 && rect.right <= innerWidth,
      );
    }),
  ).toBe(true);
});

test("email verification returns to the Hebrew homepage from a localized link", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route("**/api/auth/verify-email?*", (route) =>
    route.fulfill({ json: { status: true } }));
  await page.goto(`/he/e${"a".repeat(32)}`);
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await expect(
    page.getByRole("heading", { name: "כתובת הדוא״ל אומתה" }),
  ).toBeVisible();
  const next = page.getByRole("link", { name: "המשך לסרטרט" });
  await expect(next).toHaveAttribute("href", "/he");
  await expect(next).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("Tab");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/he");
  await expect(
    page
      .getByRole("main")
      .getByRole("heading", { name: "סרטים חדשים", exact: true }),
  ).toBeVisible();
});
