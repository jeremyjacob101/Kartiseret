import { devices, expect, test } from "@playwright/test";

test.use({ userAgent: devices["iPhone 13"].userAgent, reducedMotion: "reduce" });

for (const language of ["en", "he"]) {
  test(`mobile navigation stays centered in ${language}`, async ({ page }) => {
    await page.addInitScript((lang) => {
      localStorage.setItem("guest_language_v1", lang);
    }, language);
    await page.goto("/");
    const nav = page.locator(".topnav");
    await expect(nav).toContainText(language === "he" ? "בקרוב" : "Coming Soon");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    for (const width of [320, 360, 375, 380, 381, 402, 460]) {
      await page.setViewportSize({ width, height: 740 });
      const icons = await nav.locator(".topnav-icon").evaluateAll((items) =>
        items.map((item) => {
          const rect = item.getBoundingClientRect();
          return { x: rect.x + rect.width / 2, y: rect.y };
        }),
      );
      expect(icons).toHaveLength(3);
      const [first, middle, last] = icons;
      expect(middle!.x).toBeCloseTo(width / 2, 0);
      expect(first!.x + last!.x).toBeCloseTo(width, 0);
      expect(first!.y).toBeCloseTo(middle!.y, 0);
      expect(last!.y).toBeCloseTo(middle!.y, 0);
      await page.locator(".navbar").screenshot({ path: test.info().outputPath(`${language}-${width}.png`) });
    }
  });
}
