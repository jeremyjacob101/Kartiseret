// Run from the web workspace after building the isolated control.
import { chromium } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile, copyFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const root = resolve(process.argv[2] || "p00-results");
await mkdir(root);
const runs = ["control", "repeat"].map((n) => join(root, n));
for (const output of runs) {
  const run = spawnSync(
    process.execPath,
    [
      "../node_modules/vitest/vitest.mjs",
      "run",
      "tests/seo/seoHandler.test.ts",
      "-t",
      "frozen P00",
    ],
    {
      env: { ...process.env, TZ: "Asia/Jerusalem", P00_CAPTURE: output },
      stdio: "inherit",
    },
  );
  assert.equal(run.status, 0);
}
const files = await readdir(runs[0]);
assert.deepEqual(files, await readdir(runs[1]));
assert.ok(files.includes("responses.json"));
for (const file of files) {
  const [a, b] = await Promise.all(
    runs.map((dir) => readFile(join(dir, file))),
  );
  assert.ok(a.equals(b), "Control drift in " + file);
}
const json = async (dir, file) =>
  JSON.parse(await readFile(join(dir, file), "utf8"));
const save = (name, value) =>
  writeFile(join(root, name), JSON.stringify(value, null, 2));
const responses = await json(runs[0], "responses.json");
const browser = await chromium.launch();
const profile = {
  viewport: { width: 390, height: 844 },
  timezoneId: "Asia/Jerusalem",
  deviceScaleFactor: 1,
  hasTouch: true,
  isMobile: true,
  javaScriptEnabled: false,
  serviceWorkers: "block",
  reducedMotion: "reduce",
};
try {
  await save("profile.json", {
    ...profile,
    chromium: browser.version(),
    node: process.version,
  });
  for (const lang of ["en", "he"]) {
    const context = await browser.newContext({
      ...profile,
      locale: lang === "he" ? "he-IL" : "en-US",
    });
    const page = await context.newPage();
    let html, network;
    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const type = req.resourceType();
      network.push([type, url.origin, url.pathname]);
      if (type === "document" && url.origin === "https://control.test")
        return route.fulfill({ contentType: "text/html", body: html });
      if (
        url.origin === "https://control.test" &&
        /^\/assets\/[\w.-]+\.(css|woff2?)$/.test(url.pathname)
      )
        return route.fulfill({ path: join("dist", url.pathname) });
      if (
        url.origin === "https://control.test" &&
        /^\/logos\/[\w.-]+\.(svg|png|webp)$/.test(url.pathname)
      )
        return route.fulfill({ path: join("dist", url.pathname) });
      if (type === "image")
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 3"><path fill="#485770" d="M0 0h2v3H0z"/></svg>',
        });
      return route.abort();
    });
    for (const response of responses.filter(
      (r) =>
        r.file.includes("-" + lang + "-") &&
        r.status === 200 &&
        !r.file.includes("R14"),
    )) {
      const snapshots = [];
      for (const dir of runs) {
        html = await readFile(join(dir, response.file), "utf8");
        network = [];
        await page.goto("https://control.test" + response.path);
        await page.evaluate(() => document.fonts.ready);
        // A browser paint resolves content-visibility before we read innerText.
        const image = await page.screenshot({ animations: "disabled" });
        snapshots.push(
          await page.evaluate(() => ({
            text: document.body.innerText,
            head: document.head.innerHTML,
            language: document.documentElement.lang,
            links: Array.from(document.links, (a) => [
              a.getAttribute("href"),
              a.innerText,
            ]),
          })),
        );
        if (dir === runs[0]) {
          const name = response.file.replace(".html", "");
          assert.equal(snapshots[0].language, lang);
          assert.ok(snapshots[0].text.trim(), name);
          await writeFile(join(root, name + ".png"), image);
          await save(name + ".json", { ...snapshots[0], network });
        }
      }
      assert.deepEqual(snapshots[0], snapshots[1], response.file);
    }
    await context.close();
  }
} finally {
  await browser.close();
}

// An incomplete replacement must fail before it can replace the good bundle.
const partial = join(root, "interrupted");
await mkdir(partial);
const entry = "dist-ssr/entry-server.js";
await copyFile(entry, join(partial, "entry-server.js"));
const fixture = JSON.parse(
  (await readFile(join(runs[0], "A-en-R04.html"), "utf8")).match(
    /id="kartiseret-bootstrap"[^>]*>(.*?)<\/script>/s,
  )[1],
);
async function probe(path) {
  const { renderPublicApplication } = await import(path);
  return renderPublicApplication(fixture);
}
const before = await probe(resolve(entry));
assert.ok(before.includes("All Showtimes in Israel"));
await assert.rejects(probe(join(partial, "entry-server.js")), {
  code: "ERR_MODULE_NOT_FOUND",
});
const started = performance.now();
const restored = await probe(resolve(entry) + "?restored");
assert.equal(restored, before);
await save("drill.json", {
  restoreMs: performance.now() - started,
  before: "OK",
  interrupted: "missing dependency",
  restored: "identical SSR",
  responses: responses.length,
  filesCompared: files.length,
});
