// Run from the web workspace against a built p00Replay control directory.
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
const read = (file) => readFile(join(process.argv[2], file), "utf8");
const responses = JSON.parse(await read("responses.json"));
const origin = "https://seret.site";
const hubs = ["/", "/movies", "/soons", "/showtimes", "/cinematheques"];
for (const rev of ["A", "B", "C"]) {
  const xml = new JSDOM(await read(rev + "-R13s.html"), {
    contentType: "application/xml",
  }).window.document;
  assert.equal(
    xml.documentElement.namespaceURI,
    "http://www.sitemaps.org/schemas/sitemap/0.9",
  );
  const locs = Array.from(xml.querySelectorAll("loc"), (n) => n.textContent);
  const urls = new Set(locs);
  assert.equal(locs.length, urls.size);
  const expected = [
    ...hubs,
    ...["haifa", "jerusalem", "tel-aviv"].map((city) => "/showtimes/" + city),
    ...[
      "planet-cinema-haifa",
      "cinema-city-jerusalem",
      "jerusalem-cinematheque",
      "tel-aviv-cinematheque",
      "lev-cinema-tel-aviv",
    ].map((name) => "/cinemas/" + name),
    "/Cd2",
    "/Ef3",
    "/Gh4",
    "/Ij6",
    ...(rev === "B" ? [] : ["/Ab1"]),
  ];
  const he = (path) => "/he" + (path === "/" ? "" : path);
  assert.deepEqual(
    urls,
    new Set(expected.flatMap((path) => [origin + path, origin + he(path)])),
  );
  for (const language of ["en", "he"]) {
    const local = language === "he" ? he : (x) => x;
    const graph = new Map(),
      incoming = new Map(),
      distances = new Map(),
      broken = [];
    for (const key of expected) {
      const path = local(key);
      const response = responses.find(
        (r) => r.file.startsWith(rev + "-") && r.path === path,
      );
      assert.equal(response?.status, 200, path);
      assert.equal(response.headers["x-robots-tag"], "index, follow", path);
      const dom = new JSDOM(await read(response.file), { url: origin + path });
      const d = dom.window.document;
      assert.equal(d.documentElement.lang, language, path);
      assert.equal(
        d.documentElement.dir,
        language === "he" ? "rtl" : "ltr",
        path,
      );
      assert.equal(
        d.querySelector("meta[name=robots]").content,
        "index, follow",
        path,
      );
      assert.deepEqual(
        [...d.querySelectorAll("link[rel=canonical]")].map((a) => a.href),
        [origin + path],
      );
      assert.deepEqual(
        [...d.querySelectorAll("link[rel=alternate][hreflang]")].map((a) => [
          a.hreflang,
          a.href,
        ]),
        [
          ["en", origin + key],
          ["he", origin + he(key)],
        ],
        path,
      );
      assert.equal(
        d.querySelector(".navbar-language-link")?.pathname,
        language === "he" ? key : he(key),
        path,
      );
      const links = new Set(
        [...d.links].filter((a) => a.origin === origin).map((a) => a.pathname),
      );
      graph.set(path, links);
      for (const target of links) {
        if (target === path) continue;
        if (
          /^\/(he\/)?[A-Za-z0-9]{3}$/.test(target) &&
          !urls.has(origin + target)
        )
          broken.push({ path, target });
        if (expected.some((item) => local(item) === target))
          incoming.set(target, (incoming.get(target) ?? 0) + 1);
      }
      dom.window.close();
    }
    // A city can be empty while an independent venue still has a program.
    for (const path of expected.filter((path) =>
      path.startsWith("/cinemas/"))) {
      assert(graph.get(local("/showtimes")).has(local(path)), path);
    }
    const queue = hubs.map(local);
    for (const hub of queue) distances.set(hub, 0);
    for (const path of queue) {
      for (const next of graph.get(path)) {
        if (graph.has(next) && !distances.has(next)) {
          distances.set(next, distances.get(path) + 1);
          queue.push(next);
        }
      }
    }
    const rows = [...graph.keys()].map((path) => ({
      path,
      incoming: incoming.get(path) ?? 0,
      depth: distances.get(path) ?? null,
    }));
    console.log(JSON.stringify({ rev, language, rows, broken }));
    assert.deepEqual(broken, []);
    assert.deepEqual(
      rows.filter(
        (row) => row.depth === null || row.depth > 3 || row.incoming === 0,
      ),
      [],
    );
  }
}
