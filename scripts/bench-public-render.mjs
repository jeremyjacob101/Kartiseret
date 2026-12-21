// node scripts/bench-public-render.mjs CONTROL_ENTRY CANDIDATE_ENTRY P00_CONTROL OUTPUT
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [before, after, fixtures, out, mode, index, key] = process.argv.slice(2);
assert(
  out,
  "Expected two SSR entries, P00 control directory and output directory",
);
const variants = [before, after];
const inputs = {};
const extraCities = [
  "Afula",
  "Ashdod",
  "Ashkelon",
  "Ayalon",
  "Bat Yam",
  "Beer Sheva",
  "Carmiel",
  "Chadera",
  "Even Yehuda",
  "Givatayim",
  "Glilot",
  "Herziliya",
  "Kfar Saba",
  "Kiryat Bialik",
  "Kiryat Ono",
  "Modiin",
  "Netanya",
  "Omer",
  "Rehovot",
];
for (const lang of ["en", "he"]) {
  for (const route of ["R04", "R05", "R05s", "R06", "R08"]) {
    const id = "A-" + lang + "-" + route;
    const html = readFileSync(join(fixtures, id + ".html"), "utf8");
    const data = JSON.parse(
      html.match(/id="kartiseret-bootstrap"[^>]*>(.*?)<\/script>/s)[1],
    );
    inputs[id] = data;
    if (route === "R05s") {
      const small = structuredClone(data);
      small.pathname = small.pathname.replace("/haifa", "/nahariya");
      small.showtimeCity.city = "Nahariya";
      const city = {
        ...small.theaters.cities.find((c) => c.name === "Haifa"),
        name: "Nahariya",
        neighboringCities: ["Haifa"],
      };
      small.theaters.cities.push(city);
      const theater = small.theaters.theaters.find(
        (t) => t.theaterName === "Hot Cinema Haifa",
      );
      small.theaters.theaters.push({
        ...theater,
        city,
        theaterName: "Hot Cinema Nahariya",
        location: "https://maps.app.goo.gl/4R9XqnPu9RR9TDNR7",
      });
      small.showtimeCity.showtimes = [
        {
          ...small.showtimeCity.showtimes[0],
          tmdbId: "101",
          screeningCity: city.name,
          cinema: "Hot Cinema",
        },
      ];
      inputs[id + "-nahariya"] = small;
    }
    // Stress the missing-city path without expanding visible rows.
    if (data.showtimeCity) {
      const large = structuredClone(data);
      const movies = large.catalogs.nowPlaying.movies;
      const movie = movies.find((m) => m.tmdbId === "101");
      assert(movie);
      for (let i = 0; i < 98; i++)
        movies.push({
          ...movie,
          title: "Fixture " + i,
          tmdbId: String(1000 + i),
          movieCode: "X" + (100 + i).toString(36),
        });
      const cities = large.theaters.cities;
      for (const name of extraCities)
        cities.push({
          ...cities[0],
          name,
          neighboringCities: [],
        });
      inputs[id + "-large"] = large;
    }
  }
}
const load = async (i) =>
  (await import(pathToFileURL(resolve(variants[i])))).renderPublicApplication;
const save = (file, value) =>
  writeFileSync(join(out, file), JSON.stringify(value, null, 2) + "\n");
const hash = (html) => createHash("sha256").update(html).digest("hex");
async function timed(render, data) {
  const start = performance.now();
  const html = await render(data);
  const ms = performance.now() - start;
  assert(html.length > 1000);
  return { ms, hash: hash(html) };
}
function child(...args) {
  const result = spawnSync(
    process.execPath,
    [...process.argv.slice(1, 6), ...args],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
if (mode === "first") {
  console.log(JSON.stringify(await timed(await load(index), inputs[key])));
} else if (mode === "count") {
  const render = await load(index);
  let count = 0;
  Intl.DateTimeFormat = new Proxy(Intl.DateTimeFormat, {
    construct(target, args) {
      count++;
      return Reflect.construct(target, args);
    },
    apply(target, receiver, args) {
      count++;
      return Reflect.apply(target, receiver, args);
    },
  });
  const counts = {};
  for (const [id, data] of Object.entries(inputs)) {
    await render(data);
    count = 0;
    await render(data);
    counts[id] = count;
  }
  console.log(JSON.stringify(counts));
} else if (mode === "profile") {
  const render = await load(index);
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  for (const [id, data] of Object.entries(inputs)) {
    await render(data);
    await session.post("Profiler.start");
    for (let i = 0; i < 10; i++) await render(data);
    const { profile } = await session.post("Profiler.stop");
    save((index === "0" ? "before-" : "after-") + id + ".cpuprofile", profile);
  }
  session.disconnect();
  console.log("true");
} else {
  mkdirSync(out);
  const results = {};
  const renderers = await Promise.all([load(0), load(1)]);
  for (const [id, data] of Object.entries(inputs)) {
    const first = [0, 1].map((i) => child("first", String(i), id));
    assert.equal(first[0].hash, first[1].hash, id);
    const samples = [[], []];
    for (let round = -5; round < 30; round++) {
      for (const i of round % 2 ? [1, 0] : [0, 1]) {
        const result = await timed(renderers[i], data);
        assert.equal(result.hash, first[0].hash, id);
        if (round >= 0) samples[i].push(result.ms);
      }
    }
    results[id] = samples.map((ms, i) => {
      const sorted = ms.toSorted((a, b) => a - b);
      return {
        first: first[i],
        median: (sorted[14] + sorted[15]) / 2,
        p95: sorted[28],
        ms,
      };
    });
    console.log(id, ...results[id].map((r) => r.median.toFixed(2)));
  }
  for (const i of [0, 1]) {
    const counts = child("count", String(i));
    for (const id in inputs) results[id][i].formatters = counts[id];
    child("profile", String(i));
  }
  save("results.json", {
    node: process.version,
    cpu: cpus()[0].model,
    results,
  });
  for (const [id, [, candidate]] of Object.entries(results)) {
    assert(
      candidate.median < 20 && candidate.formatters < 500,
      "P02 target missed for " + id,
    );
  }
}
