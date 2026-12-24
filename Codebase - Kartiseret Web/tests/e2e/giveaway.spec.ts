import { expect, test } from "@playwright/test";

for (const prefix of ["", "/he"]) {
  test(`retired campaign returns to ${prefix || "/"} without polling or a public code lookup`, async ({
    page,
  }) => {
    const requests: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (/^\/api\/v1\/(?:public-routes\/)?giveaway(?:\/|$)/.test(url.pathname))
        requests.push(url.pathname);
    });
    await page.goto(prefix + "/giveaway");
    await expect.poll(() => new URL(page.url()).pathname).toBe(prefix || "/");
    await expect(page.locator("html")).toHaveAttribute(
      "lang",
      prefix ? "he" : "en",
    );
    await expect(page.locator("#main-content")).toBeVisible();
    await expect(
      page.locator('a[href$="/giveaway"], .giveaway-announcement'),
    ).toHaveCount(0);
    await expect(page.locator("#main-content input[type=email]")).toHaveCount(
      0,
    );
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  });
}
