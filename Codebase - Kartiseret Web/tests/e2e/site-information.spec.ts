import { expect, test } from "@playwright/test";

const pages = [
  ["Support", "Support", "/support"],
  ["Accessibility", "Accessibility", "/accessibility"],
  ["Privacy", "Privacy Policy", "/privacy"],
  ["Terms of Use", "Terms of Use", "/terms"],
  ["Credits", "Credits", "/attribution"],
] as const;

test("direct static-index URLs resolve to the readable home route", async ({
  page,
}) => {
  await page.goto("/index.html");
  await expect(page).toHaveURL("/");
});

test("Hebrew homepage, navigation, and callbacks keep readable URLs", async ({
  page,
}) => {
  const conversions: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/public-routes/legacy") {
      conversions.push(request.url());
    }
  });

  await page.goto("/he");
  await expect(page).toHaveURL("/he");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const primary = page.getByRole("navigation", { name: "ניווט ראשי" });
  for (const [label, path] of [
    ["מוצגים כעת", "/he/movies"],
    ["בקרוב", "/he/soons"],
    ["כל ההקרנות", "/he/showtimes"],
  ]) {
    const link = primary.getByRole("link", { name: label, exact: true });
    await expect(link).toHaveAttribute("href", path);
    await link.click();
    await expect(page).toHaveURL(path);
    await page.reload();
    await expect(page).toHaveURL(path);
  }

  await page.locator(".brand-button").click();
  await expect(page).toHaveURL("/he");
  await page.goto("/?accountDeleted=1");
  await expect(
    page.getByText("Your Kartiseret account has been deleted."),
  ).toBeVisible();
  await expect(page).toHaveURL("/?accountDeleted=1");
  expect(conversions).toEqual([]);
});

test("Alison’s hat appears on desktop hover without moving the credits", async ({
  page,
}) => {
  await page.goto("/attribution#thanks");
  const name = page.getByText("Alison", { exact: true });
  const hat = name.locator("svg");
  await name.scrollIntoViewIfNeeded();
  const before = await name.boundingBox();
  await expect(hat).toBeHidden();
  await name.hover();
  await expect(hat).toBeVisible();
  await expect(hat).toHaveCSS("animation-name", "alison-hat-tip");
  await expect(hat).toHaveCSS("animation-iteration-count", "1");
  expect(await name.boundingBox()).toEqual(before);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(hat).toHaveCSS("animation-name", "none");
  await page.mouse.move(0, 0);
  await expect(hat).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await name.hover();
  await expect(hat).toBeHidden();
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
]) {
  test(`Credits logos fit their tiles at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/attribution");
    await expect(page.locator(".site-info-index a").last()).toHaveAttribute(
      "href",
      "#thanks",
    );
    await expect(page.locator("#thanks")).toContainText("Shaun");
    const logos = page.locator(".site-info-source-logo img");
    await expect(logos).toHaveCount(20);
    for (const logo of await logos.all()) {
      await logo.scrollIntoViewIfNeeded();
      const fits = await logo.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        const bounds = image.getBoundingClientRect();
        const tile = image.parentElement!.getBoundingClientRect();
        return (
          bounds.width > 0 &&
          bounds.height > 0 &&
          bounds.left >= tile.left &&
          bounds.top >= tile.top &&
          bounds.right <= tile.right &&
          bounds.bottom <= tile.bottom
        );
      });
      expect(fits, (await logo.getAttribute("src")) ?? undefined).toBe(true);
    }

    for (const name of ["Holon Cinematheque", "Jerusalem Cinematheque"]) {
      await expect(
        page.getByRole("link", { name, exact: true }).locator("img"),
      ).toHaveCSS("filter", "brightness(0)");
    }
    await expect(
      page
        .getByRole("link", { name: "Rotten Tomatoes Audience" })
        .locator("img"),
    ).toHaveCSS("filter", "none");
  });

  test(`site information navigation works at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/support");
    const footer = page.getByRole("navigation", { name: "Footer" });

    for (const [label, title, path] of pages) {
      await footer.getByRole("link", { name: label, exact: true }).click();
      await expect(page).toHaveURL(path);
      await expect(page).toHaveTitle(`${title} | Kartiseret`);
      await expect(
        page.getByRole("heading", { level: 1, name: title }),
      ).toBeInViewport();
      await expect(
        footer.getByRole("link", { name: label, exact: true }),
      ).toHaveAttribute("aria-current", "page");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    }
    await page.evaluate(() =>
      window.scrollTo({
        top: document.body.scrollHeight,
        behavior: "instant",
      }));
    const notice = page.locator(".cookie-notice");
    await expect(notice).toBeVisible();
    const footerBottom = await footer.evaluate(
      (el) => el.getBoundingClientRect().bottom,
    );
    const noticeTop = await notice.evaluate(
      (el) => el.getBoundingClientRect().top,
    );
    expect(footerBottom).toBeLessThanOrEqual(noticeTop);
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "Credits" }),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "On this page" })
      .getByRole("link", { name: "Licenses & rights" })
      .click();
    const creditsPath = new URL(page.url()).pathname;
    expect(creditsPath).toBe("/attribution");
    await expect(page).toHaveURL(`${creditsPath}#licenses-and-rights`);
    await expect(
      page.getByRole("heading", { name: "Licenses & rights" }),
    ).toBeInViewport();

    await footer.getByRole("link", { name: "Terms of Use" }).click();
    await page.getByRole("link", { name: "Report a correction" }).click();
    const supportPath = new URL(page.url()).pathname;
    expect(supportPath).toBe("/support");
    await expect(page).toHaveURL(`${supportPath}#showtime-corrections`);
    await expect(
      page.getByRole("heading", { name: "Showtimes and corrections" }),
    ).toBeInViewport();
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Showtimes and corrections" }),
    ).toBeInViewport();

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const home = page.getByRole("banner").getByRole("link", { name: "Home" });
    await expect(home).toHaveAttribute("href", "/");
    if (viewport.width === 1280) {
      const [newTab] = await Promise.all([
        page.context().waitForEvent("page"),
        home.click({ modifiers: ["ControlOrMeta"] }),
      ]);
      await expect(newTab).toHaveURL("/");
      await expect(page).toHaveURL(`${supportPath}#showtime-corrections`);
      await newTab.close();
    }
    await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(
      1,
    );
  });
}

test("Hebrew information pages translate copy and preserve section and support links", async ({
  page,
}) => {
  await page.goto("/he/support");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(
    page.getByRole("heading", { name: "תמיכה", exact: true }),
  ).toBeVisible();
  const index = page.getByRole("navigation", { name: "בעמוד זה" });
  await index.getByRole("link", { name: "הקרנות ותיקונים" }).click();
  await expect(page).toHaveURL(/#showtime-corrections$/);
  await expect(
    page.getByRole("link", { name: "דיווח על בעיה בפרטי הקרנה" }),
  ).toHaveAttribute("href", /^mailto:/);

  const footer = page.getByRole("navigation", { name: "קישורים בתחתית העמוד" });
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [link, title, chapter, path] of [
    ["נגישות", "נגישות", "תקנות הנגישות בישראל", "/he/accessibility"],
    ["פרטיות", "מדיניות פרטיות", "עוגיות, אחסון במכשיר ומיקום", "/he/privacy"],
    ["תנאי שימוש", "תנאי שימוש", "רכישת כרטיסים", "/he/terms"],
    ["קרדיטים", "קרדיטים", "רישיונות וזכויות", "/he/attribution"],
  ] as const) {
    await footer.getByRole("link", { name: link, exact: true }).click();
    await expect(page).toHaveURL(path);
    await expect(
      page.getByRole("heading", { level: 1, name: title }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: chapter }),
    ).toBeVisible();
    if (link === "נגישות") {
      const sidebar = page.locator(".site-info-index");
      await expect(sidebar).toHaveCSS("border-right-width", "2px");
      await expect(sidebar).toHaveCSS("padding-right", "16px");
    }
    if (link === "קרדיטים") {
      await expect(
        page.getByRole("link", { name: "סינמטק הרצליה", exact: true }),
      ).toBeVisible();
    }
  }
});
