import { devices, expect, test } from "@playwright/test";

test.use({
  userAgent: devices["iPhone 13"].userAgent,
  isMobile: true,
  hasTouch: true,
  viewport: { width: 320, height: 740 },
  reducedMotion: "reduce",
});

for (const language of ["en", "he"]) {
  test(`mobile navigation stays centered in ${language}`, async ({ page }) => {
    await page.addInitScript((lang) => {
      localStorage.setItem("guest_language_v1", lang);
    }, language);
    await page.goto("/");
    const nav = page.locator(".topnav");
    await expect(nav).toContainText(
      language === "he" ? "בקרוב" : "Coming Soon",
    );
    await expect(nav.locator(".topnav-link")).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    for (const width of [320, 360, 375, 380, 381, 402, 460]) {
      await page.setViewportSize({ width, height: 740 });
      // Scrollbars can change the available layout width as content loads.
      await expect(async () => {
        const { center, items } = await nav.evaluate((row) => {
          const midpoint = (element: Element) => {
            const rect = element.getBoundingClientRect();
            return rect.x + rect.width / 2;
          };
          return {
            center: document.documentElement.clientWidth / 2,
            items: Array.from(row.querySelectorAll(".topnav-link"), (link) => {
              const icon = link.querySelector(".topnav-icon")!;
              return {
                x: midpoint(icon),
                y: icon.getBoundingClientRect().y,
                button: midpoint(link),
                width: link.getBoundingClientRect().width,
                overflow: link.scrollWidth - link.clientWidth,
              };
            }),
          };
        });
        const [first, middle, last] = items;
        expect(middle!.x).toBeCloseTo(center, 0);
        expect(first!.x + last!.x).toBeCloseTo(center * 2, 0);
        for (const item of items) {
          expect(item.button).toBeCloseTo(item.x, 0);
          expect(item.width).toBeCloseTo(middle!.width, 0);
          expect(item.y).toBeCloseTo(middle!.y, 0);
          expect(item.overflow).toBe(0);
        }
      }, `Navbar at ${width}px`).toPass({ timeout: 3000 });
    }
  });
}

test("native language links preserve the page, preference and history", async ({
  page,
  context,
}) => {
  await page.goto("/movies");
  const trigger = page.locator(".navbar-quick-preferences summary");
  const alternate = page.locator(".navbar-language-link");
  await trigger.click();
  await expect(alternate).toHaveAttribute("href", "/he/movies");
  await alternate.focus();
  await alternate.press("Enter");
  await expect(page).toHaveURL(/\/he\/movies$/);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await trigger.click();
  await expect(alternate).toHaveAttribute("href", "/movies");
  const [tab] = await Promise.all([
    context.waitForEvent("page"),
    alternate.click({ modifiers: ["ControlOrMeta"] }),
  ]);
  await tab.waitForLoadState();
  await expect(tab.locator("html")).toHaveAttribute("lang", "en");
  await expect(tab.locator(".topnav")).toContainText("Coming Soon");
  await tab.close();
  expect(
    await page.evaluate(() => localStorage.getItem("guest_language_v1")),
  ).toBe("he");
  await page.goBack();
  await expect(page).toHaveURL(/\/movies$/);
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
});
