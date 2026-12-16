import { expect, test } from "@playwright/test";

const campaign = {
  status: "active",
  announcementEnabled: true,
  serverNow: "2026-12-01T12:00:00.000Z",
  endsAt: "2026-12-21T21:59:00.000Z",
};

test("shows localized announcements and confirms entries in both languages", async ({
  page,
}) => {
  const submitted: unknown[] = [];
  const publicLookups: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (/public-routes\/giveaway(?:\?|$)/.test(request.url()))
      publicLookups.push(request.url());
  });
  await page.route("**/api/v1/giveaway", (route) =>
    route.fulfill({ json: campaign }));
  await page.route("**/api/v1/giveaway/entries", async (route) => {
    submitted.push(route.request().postDataJSON());
    await route.fulfill(
      submitted.length === 1
        ? { status: 400, json: { status: "invalid" } }
        : { json: { status: "accepted" } },
    );
  });

  await page.goto("/");
  const lightText = "rgb(246, 240, 249)";
  await expect(page.locator(".giveaway-announcement")).toHaveCSS(
    "color",
    lightText,
  );
  await expect(page.locator(".giveaway-announcement")).toHaveAttribute(
    "href",
    "/giveaway",
  );
  await page.goto("/movies");
  await expect(page.locator(".giveaway-announcement")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/he");
  await page.locator(".giveaway-announcement").click();
  await expect(page).toHaveURL("/he/giveaway");
  await expect(page).toHaveTitle("הגרלת ההשקה של קרטיסרט");
  const form = page.getByRole("region", { name: "הגרלת ההשקה!" });
  await expect(form).toHaveAttribute("dir", "rtl");
  await expect(form.getByRole("heading")).toHaveCSS("color", lightText);
  await expect(form.getByText("ההשתתפות מגיל 18 ומעלה")).toBeVisible();
  await expect(form.locator("time")).toHaveCSS("color", lightText);
  await expect(form.locator("label[for=giveaway-email]")).toHaveCSS(
    "color",
    lightText,
  );
  await expect(form.locator("time")).toContainText("23:59");
  await expect(
    form.getByRole("link", { name: "תנאי ההגרלה ופרטיות" }),
  ).toHaveAttribute(
    "href",
    "https://gist.github.com/jeremyjacob101/f2baa12df3f7ee1603417ec69448a23d",
  );
  const email = form.getByRole("textbox", { name: "כתובת אימייל" });
  await email.fill("invalid");
  await form.getByRole("button", { name: "להרשמה להגרלה" }).click();
  await expect(form.getByRole("status")).toHaveText(
    "יש להזין כתובת אימייל תקינה.",
  );
  await email.fill("browser@example.test");
  await form.getByRole("button", { name: "להרשמה להגרלה" }).click();
  await expect(form.getByRole("status")).toHaveText("ההרשמה התקבלה. בהצלחה!");
  await expect(
    form.getByRole("link", { name: "לקטלוג של קרטיסרט" }),
  ).toHaveAttribute("href", "/he");
  await expect(form.getByRole("status")).toBeFocused();
  await expect(form.getByText(/מוזמנים לשתף/)).toHaveCount(0);
  await expect(
    form.getByRole("link", { name: "תנאי ההגרלה ופרטיות" }),
  ).toBeVisible();
  await expect(form.getByRole("status")).toHaveCSS("color", lightText);
  await expect(form.getByRole("textbox")).toHaveCount(0);
  expect(submitted[1]).toEqual({ email: "browser@example.test", website: "" });
  expect(
    await form.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await expect(form.getByRole("link", { name: "English" })).toHaveCount(0);
  await expect(form.getByRole("img")).toHaveAttribute(
    "src",
    "/giveaway-art/launch-he.webp",
  );
  await expect(form.getByRole("img")).toHaveJSProperty("naturalWidth", 1734);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/giveaway");
  const english = page.locator(".giveaway-page");
  await expect(english.getByRole("img")).toHaveAttribute(
    "src",
    "/giveaway-art/launch-en.webp",
  );
  await expect(english.getByRole("img")).toHaveJSProperty("naturalWidth", 1734);
  await expect(english.getByRole("link", { name: "עברית" })).toHaveCount(0);
  await expect(page).toHaveURL("/giveaway");
  await expect(
    page.getByRole("heading", { name: "Launch Giveaway!" }),
  ).toBeVisible();
  await expect(page).toHaveTitle("Kartiseret launch giveaway");
  await expect(page.locator(".giveaway-page time")).toContainText(
    "21 December 2026 at 23:59",
  );
  await expect(english.getByText("18+ to enter")).toBeVisible();
  await expect(english.getByText(/Entries close/)).toContainText("(IST)");
  await expect(
    page.getByRole("link", { name: "Giveaway terms and privacy" }),
  ).toHaveAttribute(
    "href",
    "https://gist.github.com/jeremyjacob101/2400a18faa794145f98b2984a01590d3",
  );
  await english
    .getByRole("textbox", { name: "Email address" })
    .fill("guest@example.test");
  await english.getByRole("button", { name: "Enter the giveaway" }).click();
  await expect(english.getByRole("status")).toHaveText(
    "You’re entered. Good luck!",
  );
  await expect(
    english.getByRole("link", { name: "Explore Kartiseret" }),
  ).toHaveAttribute("href", "/");
  await expect(english.getByText(/Feel free to share/)).toHaveCount(0);
  await expect(
    english.getByRole("link", { name: "Giveaway terms and privacy" }),
  ).toBeVisible();
  expect(publicLookups).toEqual([]);
  expect(errors).toEqual([]);
});

for (const path of ["/giveaway", "/he/giveaway"]) {
  test(`keeps the terms centered and entry form in view on ${path}`, async ({
    page,
  }) => {
    await page.route("**/api/v1/giveaway", (route) =>
      route.fulfill({ json: campaign }));
    await page.goto(path);
    const section = page.locator(".giveaway-page");
    const email = section.getByRole("textbox");
    await expect(email).toHaveAttribute("dir", "ltr");
    await expect(section.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(section.getByRole("img")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect
        .poll(
          () =>
            section.evaluate((element) => {
              const form = element
                .querySelector("form")!
                .getBoundingClientRect();
              const terms = element
                .querySelector(".giveaway-terms")!
                .getBoundingClientRect();
              return {
                centered:
                  Math.abs(form.left + form.right - terms.left - terms.right) <
                  2,
                noOverflow: element.scrollWidth <= element.clientWidth,
                formFits: form.left >= 0 && form.right <= window.innerWidth,
                termsInView: terms.bottom <= window.innerHeight,
              };
            }),
          { message: `Giveaway layout at ${width}px` },
        )
        .toEqual({
          centered: true,
          noOverflow: true,
          formFits: true,
          termsInView: true,
        });
    }
  });
}

test("uses the server clock and recovers if a manual close is reversed", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2035-01-01T00:00:00.000Z") });
  const active = { ...campaign, endsAt: "2026-12-01T12:00:40.000Z" };
  let lifecycle = active;
  await page.route("**/api/v1/giveaway", (route) =>
    route.fulfill({ json: lifecycle }));
  await page.route("**/api/v1/giveaway/entries", (route) =>
    route.fulfill({
      status: 409,
      json: { status: "closed" },
    }));
  await page.goto("/giveaway");
  const email = page.getByRole("textbox", { name: "Email address" });
  await expect(email).toBeVisible();
  await email.fill("browser@example.test");
  await page.getByRole("button", { name: "Enter the giveaway" }).click();
  await expect(page.getByRole("status")).toHaveText("Entries are closed.");
  await expect(email).toHaveCount(0);
  lifecycle = { ...active, serverNow: "2026-12-01T12:00:30.000Z" };
  await page.clock.fastForward(30_000);
  await expect(email).toBeVisible();
  await page.clock.fastForward(10_000);
  await expect(page.getByRole("status")).toHaveText("Entries are closed.");
  lifecycle = { ...active, status: "completed" };
  await page.reload();
  await expect(page.getByRole("status")).toHaveText(
    "The launch giveaway has ended. Thanks for taking part!",
  );
});

test("centers the giveaway link between navigation and the carousel", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/v1/giveaway", (route) =>
    route.fulfill({ json: campaign }));
  await page.route("**/api/v1/homepage/featured", (route) =>
    route.fulfill({
      json: {
        data: { lineup: null, highlights: [], promotions: [] },
        error: null,
      },
    }));

  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    const banner = page.locator(".giveaway-announcement");
    await expect(banner).toBeVisible();
    await expect(page.locator(".homepage-featured-frame")).toBeVisible();
    const layout = await banner.evaluate((element) => {
      const nav = document.querySelector(".navbar")!.getBoundingClientRect();
      const frame = document
        .querySelector(".homepage-featured-frame")!
        .getBoundingClientRect();
      const box = element.getBoundingClientRect();
      const title = element.querySelector("strong")!;
      return {
        titleLines: Math.round(
          title.getBoundingClientRect().height /
            parseFloat(getComputedStyle(title).lineHeight),
        ),
        above: box.top - nav.bottom,
        below: frame.top - box.bottom,
        offset: (box.left + box.right - frame.left - frame.right) / 2,
        fits: element.scrollWidth <= element.clientWidth,
      };
    });
    expect(layout.above).toBeGreaterThan(0);
    expect(layout.below).toBeCloseTo(layout.above, 0);
    expect(Math.abs(layout.offset)).toBeLessThan(1);
    expect(layout.fits).toBe(true);
    expect(layout.titleLines).toBe(1);
  }
});

test("giveaway banner follows the saved language even on the opposite homepage", async ({
  page,
}) => {
  await page.route("**/api/v1/giveaway", (route) =>
    route.fulfill({ json: campaign }));
  await page.addInitScript(() => {
    localStorage.setItem(
      "guest_language_v1",
      location.pathname === "/he" ? "en" : "he",
    );
  });
  const banner = page.locator(".giveaway-announcement");
  await page.goto("/he");
  await expect(banner).toHaveAccessibleName(
    /Launch giveaway! Win 2 movie tickets Enter now/i,
  );
  await expect(banner).toHaveAttribute("lang", "en");
  await expect(banner).toHaveAttribute("dir", "ltr");
  await expect(banner).toHaveAttribute("href", "/giveaway");
  await page.goto("/");
  await expect(banner).toHaveAccessibleName(
    "הגרלת ההשקה! זכו בזוג כרטיסים לקולנוע להשתתפות",
  );
  await expect(banner).toHaveAttribute("lang", "he");
  await expect(banner).toHaveAttribute("dir", "rtl");
  await expect(banner).toHaveAttribute("href", "/he/giveaway");
});
