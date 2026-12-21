import { routeProbe, measureAction } from "./measure-public-probes.mjs";
import { readFile } from "node:fs/promises";
import { chromium, devices } from "playwright";

const [origin, label, profile, rounds, ...routes] = process.argv.slice(2);
const count = Number(rounds);
if (
  !origin ||
  !label ||
  !["desktop", "mobile", "no-js"].includes(profile) ||
  !Number.isInteger(count) ||
  count < 1 ||
  !routes.length
) {
  throw new Error(
    "Usage: node scripts/measure-public-browser.mjs ORIGIN BUILD desktop|mobile|no-js COUNT /path [...]",
  );
}
const base = new URL(origin);
const posterPath = /\/poster\/|\/t\/p\//;
const cookieFile = process.env.KARTISERET_MEASURE_COOKIE_FILE;
const cookies = cookieFile
  ? (await readFile(cookieFile, "utf8")).split(/\r?\n/).flatMap((line) => {
      const [domain, , path, secure, expires, name, value] = line
        .replace(/^#HttpOnly_/, "")
        .split("\t");
      if (!name || domain.replace(/^\./, "") !== base.hostname) return [];
      return [
        {
          domain,
          path,
          secure: secure === "TRUE",
          expires: Number(expires) || -1,
          httpOnly: line.startsWith("#HttpOnly_"),
          name,
          value,
        },
      ];
    })
  : [];

const browser = await chromium.launch();
try {
  for (let iteration = 1; iteration <= count; iteration += 1) {
    for (const route of routes) {
      const url = new URL(route, base);
      if (url.origin !== base.origin)
        throw new Error("Routes must stay on the requested origin.");
      const context = await browser.newContext({
        ...(profile === "mobile"
          ? devices["Pixel 7"]
          : { viewport: { width: 1366, height: 768 } }),
        javaScriptEnabled: profile !== "no-js",
      });
      const probe = routeProbe(url.pathname);
      const returning = process.env.KARTISERET_NOTICE_STATE === "returning";
      const timestamp = new Date().toISOString();
      try {
        if (cookies.length) await context.addCookies(cookies);
        await context.addInitScript(
          ({ selector, family, returning }) => {
            if (returning)
              localStorage.setItem("kartiseret:cookie-notice", "1");
            const data = {
              longTasks: 0,
              longTaskMs: 0,
              lcpElement: null,
              fcp: null,
              lcp: null,
              layoutShift: 0,
              firstUsefulContent: null,
              firstFivePostersMs: null,
              scrollerIntroStartMs: null,
              scrollerIntroEndMs: null,
            };
            window.kartiseretMeasurement = data;
            for (const type of [
              "longtask",
              "paint",
              "largest-contentful-paint",
              "layout-shift",
            ]) {
              if (!PerformanceObserver.supportedEntryTypes.includes(type))
                continue;
              new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                  if (entry.name === "first-contentful-paint")
                    data.fcp = entry.startTime;
                  if (type === "largest-contentful-paint") {
                    data.lcp = entry.startTime;
                    data.lcpElement = entry.element?.closest(".cookie-notice")
                      ? "notice"
                      : entry.element?.tagName === "IMG"
                        ? "image"
                        : "text-or-other";
                  }
                  if (type === "longtask") {
                    data.longTasks++;
                    data.longTaskMs += entry.duration;
                  }
                  if (type === "layout-shift" && !entry.hadRecentInput)
                    data.layoutShift += entry.value;
                }
              }).observe({ type, buffered: true });
            }
            function check() {
              for (const node of document.querySelectorAll(selector)) {
                const rect = node.getBoundingClientRect();
                const style = getComputedStyle(node);
                const image = node.querySelector("img");
                if (
                  rect.width > 0 &&
                  rect.height > 0 &&
                  rect.bottom > 0 &&
                  rect.top < innerHeight &&
                  rect.right > 0 &&
                  rect.left < innerWidth &&
                  style.visibility !== "hidden" &&
                  Number(style.opacity) > 0 &&
                  (!image || image.naturalWidth > 0)
                ) {
                  data.firstUsefulContent = performance.now();
                  return;
                }
              }
              if (performance.now() < 15_000) requestAnimationFrame(check);
            }
            requestAnimationFrame(check);
            if (family === "home") {
              let openingCards = [];
              function checkScroller() {
                const scroller = document.querySelector(
                  "[data-scroller-intro-phase]",
                );
                const phase = scroller?.getAttribute(
                  "data-scroller-intro-phase",
                );
                if (phase === "pre" || phase === "animating") {
                  openingCards = Array.from(
                    scroller.querySelectorAll(
                      "[data-movie-scroller-item-index]",
                    ),
                  ).filter((card) =>
                    /cubic-bezier\(0\.22,\s*0\.86,/.test(card.style.transition),
                  );
                }
                const images = openingCards.map((card) =>
                  card.querySelector("img"),
                );
                if (
                  data.firstFivePostersMs === null &&
                  images.length === 5 &&
                  images.every(
                    (image) => image?.complete && image.naturalWidth > 0,
                  )
                ) {
                  data.firstFivePostersMs = performance.now();
                }
                if (phase === "animating")
                  data.scrollerIntroStartMs ??= performance.now();
                if (phase === "done")
                  data.scrollerIntroEndMs ??= performance.now();
                if (
                  performance.now() < 15_000 &&
                  (data.firstFivePostersMs === null || phase !== "done")
                )
                  requestAnimationFrame(checkScroller);
              }
              requestAnimationFrame(checkScroller);
            }
          },
          { ...probe, returning },
        );
        const page = await context.newPage();
        if (
          process.env.KARTISERET_FIXTURE_REPLAY === "1" &&
          base.hostname === "127.0.0.1"
        ) {
          // Freeze only calendar time. Keep native Performance entries and timers.
          await page.addInitScript(() => {
            const fixed = Date.parse("2026-12-31T09:00:00Z");
            const NativeDate = Date;
            window.Date = class extends NativeDate {
              constructor(...args) {
                super(...(args.length ? args : [fixed]));
              }
              static now() {
                return fixed;
              }
            };
          });
          await page.route("**/*", (route) => {
            const target = new URL(route.request().url());
            if (target.origin === base.origin) return route.continue();
            if (route.request().resourceType() === "image")
              return route.fulfill({
                contentType: "image/svg+xml",
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="gray"/></svg>',
              });
            return route.abort();
          });
        }
        let pageErrors = 0;
        let hydrationErrors = 0;
        const posterResponses = [];
        page.on("requestfinished", (request) => {
          const url = new URL(request.url());
          if (
            request.resourceType() !== "image" ||
            !posterPath.test(url.pathname)
          )
            return;
          posterResponses.push(
            (async () => {
              const response = await request.response();
              const headers = response?.headers() ?? {};
              const sizes = await request.sizes().catch(() => null);
              return {
                status: response?.status(),
                bodyBytes: sizes?.responseBodySize ?? null,
                cache: headers["cf-cache-status"] ?? headers["x-vercel-cache"],
              };
            })(),
          );
        });
        page.on("pageerror", () => {
          pageErrors += 1;
        });
        page.on("console", (message) => {
          if (
            message.type() === "error" &&
            /hydration|did not match/i.test(message.text())
          )
            hydrationErrors += 1;
        });
        const response = await page.goto(url.href, {
          waitUntil: "load",
          timeout: 25000,
        });
        if (process.env.KARTISERET_MEASURE_ACTION !== "1")
          await page.waitForTimeout(1200);
        else if (!returning)
          await page
            .locator(".cookie-notice")
            .waitFor({ timeout: 2000 })
            .catch(() => {});
        if (probe.family === "home" && profile !== "no-js") {
          await page
            .locator('[data-scroller-intro-phase="done"]')
            .first()
            .waitFor({ timeout: 5000 })
            .catch(() => {});
        }
        if (profile !== "no-js")
          await page
            .waitForFunction(
              () => window.kartiseretMeasurement?.firstUsefulContent != null,
              null,
              { timeout: 5000 },
            )
            .catch(() => {});
        const browserData = await page.evaluate(() => {
          const navigation = performance.getEntriesByType("navigation")[0];
          const resources = performance.getEntriesByType("resource");
          const posterRequests = resources.filter((entry) =>
            /\/poster\/|image\.tmdb\.org\/t\/p\//.test(entry.name),
          );
          const session = resources.find((entry) =>
            entry.name.includes("/api/auth/get-session"),
          );
          return {
            noticeVisible: !!document
              .querySelector(".cookie-notice")
              ?.getClientRects().length,
            transferBytes: performance
              .getEntriesByType("navigation")
              .concat(resources)
              .reduce((n, r) => n + r.transferSize, 0),
            duplicateRequests:
              resources.length - new Set(resources.map((r) => r.name)).size,
            ttfbMs: navigation?.responseStart,
            domContentLoadedMs: navigation?.domContentLoadedEventEnd,
            loadMs: navigation?.loadEventEnd,
            ...window.kartiseretMeasurement,
            resources: resources.length,
            posterRequests: posterRequests.length,
            firstPosterRequestMs: posterRequests.length
              ? Math.min(...posterRequests.map((entry) => entry.startTime))
              : null,
            sessionStartMs: session?.startTime,
            sessionEndMs: session?.responseEnd,
          };
        });
        console.log(
          JSON.stringify({
            timestamp,
            label,
            profile,
            iteration,
            route: probe.family,
            language: probe.language,
            noticeState: returning ? "returning" : "first",
            status: response?.status(),
            cache: response?.headers()["x-vercel-cache"],
            pageErrors,
            hydrationErrors,
            posterResponses: await Promise.all(posterResponses),
            ...browserData,
            ...(profile !== "no-js" &&
            process.env.KARTISERET_MEASURE_ACTION === "1"
              ? await measureAction(page, base, probe.family, probe.language)
              : {}),
          }),
        );
      } catch {
        console.log(
          JSON.stringify({
            timestamp,
            label,
            profile,
            iteration,
            route: probe.family,
            language: probe.language,
            noticeState: returning ? "returning" : "first",
            error: "measurement_failed",
          }),
        );
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
