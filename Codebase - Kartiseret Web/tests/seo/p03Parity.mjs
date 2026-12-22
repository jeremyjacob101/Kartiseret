// From the web workspace, pass the control folder produced by p00Replay.
import { chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const dir = process.argv[2];
const read = (name) => readFile(join(dir, name), "utf8");
const responses = JSON.parse(await read("responses.json"));
const browser = await chromium.launch();
const failures = [];
let total = 0;
try {
  for (const { path, file, status, headers } of responses) {
    if (status === 404 || status === 503) {
      assert.match(headers["cache-control"], /no-store/, file);
      if (status === 404)
        assert.match(headers["x-robots-tag"], /noindex/, file);
    }
    if (status !== 200 || !file.endsWith(".html")) continue;
    const html = await read(file);
    const raw = html.match(/id="kartiseret-bootstrap"[^>]*>(.*?)<\/script>/s);
    if (!raw) continue;
    const data = JSON.parse(raw[1]);
    const page = await browser.newPage({
      timezoneId: "Asia/Jerusalem",
      serviceWorkers: "block",
    });
    await page.clock.setFixedTime(new Date(data.renderedAt));
    page.on("pageerror", (err) =>
      failures.push([file, err.message.slice(0, 100)]));
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === "https://control.test") {
        if (req.resourceType() === "document")
          return route.fulfill({
            body: url.pathname.endsWith("/Gh4")
              ? await read(file.replace(/R08\.html$/, "R08film.html"))
              : html,
            contentType: "text/html",
          });
        if (/^\/assets\/[\w.-]+\.(js|css|woff2?)$/.test(url.pathname))
          return route.fulfill({ path: join("dist", url.pathname) });
      }
      return route.abort();
    });
    try {
      await page.goto("https://control.test" + path);
      await page.waitForFunction(
        () =>
          Array.from(document.querySelectorAll("#root *")).some((el) =>
            Object.keys(el).some((k) => k.startsWith("__reactFiber"))),
        null,
        { timeout: 4000 },
      );
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      );
      const [source, client] = await page.evaluate((html) => {
        function get(doc) {
          return {
            title: doc.title,
            alternates: [...doc.querySelectorAll("link[hreflang]")].map((x) => [
              x.hreflang,
              x.getAttribute("href"),
            ]),
            canonical: [...doc.querySelectorAll("link[rel=canonical]")].map((
              x,
            ) => x.getAttribute("href")),
            schema: [
              ...doc.querySelectorAll('script[type="application/ld+json"]'),
            ].map((x) => JSON.parse(x.textContent)),
            ...Object.fromEntries(
              [
                ...doc.querySelectorAll(
                  'meta[name=robots],meta[name=description],meta[property^="og:"],meta[name^="twitter:"]',
                ),
              ].map((x) => [x.name || x.getAttribute("property"), x.content]),
            ),
          };
        }
        return [
          get(new DOMParser().parseFromString(html, "text/html")),
          get(document),
        ];
      }, html);
      for (const key of new Set([
        ...Object.keys(source),
        ...Object.keys(client),
      ])) {
        try {
          assert.deepEqual(source[key], client[key]);
        } catch {
          failures.push([
            file,
            key,
            ...[source, client].map((x) =>
              JSON.stringify(x[key])?.slice(0, 110)),
          ]);
        }
      }
      if (
        source.canonical.length !== 1 ||
        headers["x-robots-tag"] !== source.robots
      )
        failures.push([file, "head", headers["x-robots-tag"], source.robots]);
      if (file.endsWith("-R08.html")) {
        const title = page.locator('h3 a[href$="/Gh4"]');
        assert.equal(await title.count(), 1, file);
        assert.equal(
          await page.locator("h3 a").filter({ hasText: "Unresolved" }).count(),
          0,
        );
        await title.click({ timeout: 4000 });
        await page.waitForURL("**/Gh4", { timeout: 4000 });
        const destination = await page
          .locator("#kartiseret-bootstrap")
          .textContent({ timeout: 4000 });
        assert.equal(JSON.parse(destination).movieDetail.movie.tmdbId, "104");
        await page.goBack();
        await title.waitFor({ state: "visible", timeout: 4000 });
        assert.equal(await page.title(), source.title);
      }
      total++;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
console.log(total, failures.length);
for (const f of failures) console.log(JSON.stringify(f));
assert(total >= 98 && !failures.length);
