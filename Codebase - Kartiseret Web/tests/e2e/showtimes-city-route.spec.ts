import { clockCases } from "../showtimes/clockCases";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("city showtimes routes are shareable and work with browser history", async ({
  page,
}) => {
  const fetchedCities = new Set<string | null>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/showtimes")
      fetchedCities.add(url.searchParams.get("city"));
  });
  await page.goto("/showtimes/tel-aviv");
  const telAvivUrl = page.url();
  const telAvivPath = new URL(telAvivUrl).pathname;
  expect(telAvivPath).toBe("/showtimes/tel-aviv");

  await expect(
    page.getByRole("heading", { name: "New Releases in Tel Aviv" }),
  ).toBeVisible();
  await expect(page).toHaveTitle(
    "Movie showtimes in Tel Aviv — Now Playing | Kartiseret",
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    `https://seret.site${telAvivPath}`,
  );

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "New Releases in Tel Aviv" }),
  ).toBeVisible();
  await expect(page).toHaveTitle(
    "Movie showtimes in Tel Aviv — Now Playing | Kartiseret",
  );

  await page.getByText("Browse showtimes by city in Israel").click();
  await page
    .getByRole("link", { name: "Movie showtimes in Jerusalem" })
    .click();
  const jerusalemPath = new URL(page.url()).pathname;
  expect(jerusalemPath).toBe("/showtimes/jerusalem");
  await expect(
    page.getByRole("heading", { name: "New Releases in Jerusalem" }),
  ).toBeVisible();

  expect(
    [...fetchedCities].filter(
      (city) => city !== "Tel Aviv" && city !== "Jerusalem",
    ),
  ).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(telAvivUrl);
  await expect(page).toHaveTitle(
    "Movie showtimes in Tel Aviv — Now Playing | Kartiseret",
  );
});

test("general showtimes does not inherit account-page noindex metadata", async ({
  page,
}) => {
  await page.goto("/attribution");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "noindex, nofollow",
  );
  await page.getByRole("link", { name: "All Showtimes", exact: true }).click();
  await expect(page).toHaveURL("/showtimes");
  await expect(page).toHaveTitle(
    "Movie showtimes in Israel — Now Playing | Kartiseret",
  );
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "index, follow",
  );
});

test("Chromium matches the Jerusalem cinema dates and screening IDs", async ({
  page,
}) => {
  const source = await readFile(
    "../packages/contracts/dist/showtime-day.js",
    "utf8",
  );
  const actual = await page.evaluate(
    async ({ source, cases }) => {
      const url = URL.createObjectURL(
        new Blob([source], { type: "text/javascript" }),
      );
      try {
        const clock: typeof import("@kartiseret/contracts/showtime-day") =
          await import(url);
        return cases.map(({ instant, screenings }) => {
          const now = new Date(instant);
          const include = clock.createShowtimeInclusionPredicate(now);
          return {
            date: clock.getCinemaDayDate(now),
            ids: screenings
              .filter(([, day, time]) => include(day, time))
              .map(([id]) => id),
          };
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    { source, cases: clockCases },
  );
  expect(actual).toEqual(clockCases.map(({ date, ids }) => ({ date, ids })));
});
