// Local-only verification. Supply the unpacked P00 control/ directory.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import assert from "node:assert/strict";
import { routeProbe } from "./measure-public-probes.mjs";

const root = process.argv[2];
const controls = JSON.parse(
  await readFile(join(root, "responses.json"), "utf8"),
);
const fixture = JSON.parse(await readFile(join(root, "A.json"), "utf8"));
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, "http://localhost").pathname;
    const send = (type, data) => {
      res.setHeader("Content-Type", type);
      res.end(data);
    };
    if (
      /^\/(assets|logos)\/[\w.-]+\.(js|css|svg|png|webp|woff2?)$/.test(path)
    ) {
      const ext = path.split(".").at(-1);
      return send(
        { js: "text/javascript", css: "text/css", svg: "image/svg+xml" }[ext] ??
          "application/octet-stream",
        await readFile(join("Codebase - Kartiseret Web/dist", path)),
      );
    }
    if (path === "/_vercel/insights/script.js")
      return send("text/javascript", "");
    if (path === "/api/auth/get-session")
      return send("application/json", "null");
    if (path.startsWith("/api/v1/catalog/")) {
      const playing = path.endsWith("now-playing");
      res.setHeader("X-Kartiseret-Publication", fixture.revision);
      return send(
        "application/json",
        JSON.stringify({
          data: {
            mode: playing ? "nowPlaying" : "comingSoon",
            movies: playing ? fixture.current : fixture.soon,
            movieCodesStatus: "ready",
          },
          error: null,
        }),
      );
    }
    if (path === "/he/showtimes/delay")
      return send(
        "text/html",
        `<h1>Heading ready</h1><script>setTimeout(()=>{document.body.insertAdjacentHTML("beforeend",'<article class="all-showtimes-movie-row">Schedule ready</article>')},1700)</script>`,
      );
    const row = controls.find(
      (r) => r.path === path && r.file.startsWith("A-") && r.status === 200,
    );
    if (row)
      return send(
        row.headers["content-type"],
        await readFile(join(root, row.file)),
      );
  } catch {
    res.statusCode = 500;
    res.end();
    return;
  }
  res.statusCode = 404;
  res.end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  const base = "http://127.0.0.1:" + server.address().port;
  const { stdout: pageReport } = await promisify(execFile)(
    process.execPath,
    [
      "scripts/measure-public-pages.mjs",
      base,
      "fixture",
      "1",
      "/he/showtimes?secret=never-print",
    ],
    {
      env: {
        ...process.env,
        KARTISERET_MEASURE_COOKIE_FILE: "",
        KARTISERET_MEASURE_VERCEL: "",
        KARTISERET_MEASURE_PREVIEW_MISS_WINDOW: "",
      },
    },
  );
  assert.ok(!pageReport.includes("never-print"));
  assert.equal(JSON.parse(pageReport).accepted, true);
  assert.equal(JSON.parse(pageReport).language, "he");
  for (const state of ["first", "returning", "delay"]) {
    const rounds = state === "delay" ? 1 : Number(process.argv[3] ?? 1);
    const routes =
      state === "delay"
        ? ["/he/showtimes/delay?secret=never-print"]
        : ["/showtimes", "/he/showtimes"];
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        "scripts/measure-public-browser.mjs",
        base,
        "fixture",
        process.argv[4] ?? "desktop",
        String(rounds),
        ...routes,
      ],
      {
        env: {
          ...process.env,
          KARTISERET_MEASURE_COOKIE_FILE: "",
          KARTISERET_FIXTURE_REPLAY: "1",
          KARTISERET_NOTICE_STATE: state,
          KARTISERET_MEASURE_ACTION: state === "delay" ? "0" : "1",
        },
      },
    );
    assert.ok(!stdout.includes("never-print"));
    const results = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(results.length, rounds * routes.length);
    for (const [i, r] of results.entries()) {
      console.log(JSON.stringify(r));
      assert.equal(r.status, 200);
      assert.equal(
        r.language,
        routeProbe(new URL(routes[i % routes.length], base).pathname).language,
      );
      assert.ok(r.firstUsefulContent > 0);
      if (state === "delay") assert.ok(r.firstUsefulContent >= 1650);
      else {
        assert.equal(r.noticeVisible, state === "first");
        assert.equal(r.hydrationErrors, 0);
        assert.equal(r.pageErrors, 0);
        assert.ok(r.transferBytes > 0 && r.ttfbMs > 0);
        assert.equal(r.action, "complete");
      }
    }
  }
} finally {
  server.closeAllConnections();
  server.close();
}
