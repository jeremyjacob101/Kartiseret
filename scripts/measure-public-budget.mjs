// Interleave identical built renders. Report per-batch CPU to suppress timer noise.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  withPublicPageTiming,
  timeCatalogStage,
  timeCatalogStageSync,
  measureRead,
  mapSampledRows,
} from "@kartiseret/server/catalog-timing";
import { renderPublicApplication } from "../Codebase - Kartiseret Web/dist-ssr/entry-server.js";

const html = await readFile(join(process.argv[2], "A-en-R04.html"), "utf8");
const bootstrap = JSON.parse(
  html.match(/id="kartiseret-bootstrap"[^>]*>(.*?)<\/script>/s)[1],
);
const baseline = await renderPublicApplication(bootstrap);
let calls = 0;
const read = measureRead("showtimes", async () => {
  calls++;
  if (slow) await new Promise((resolve) => setTimeout(resolve, 125));
  return bootstrap.showtimeCity.showtimes;
});
let trace;
let slow = false;
async function run() {
  const result = await withPublicPageTiming(
    "page",
    { statusCode: 200 },
    async () => {
      const data = await timeCatalogStage("public_data", () =>
        timeCatalogStage("snapshot", async () => {
          await timeCatalogStage(
            "revision_read",
            async () => bootstrap.publicationRevision,
          );
          const rows = await read();
          return mapSampledRows(() => ({
            ...bootstrap,
            showtimeCity: { ...bootstrap.showtimeCity, showtimes: rows },
          }));
        }),
      );
      const output = await timeCatalogStage("html_render", () =>
        renderPublicApplication(data),
      );
      return timeCatalogStageSync("html_assembly", () => output);
    },
    (line) => {
      trace = line;
    },
    0,
    "/showtimes",
  );
  assert.equal(result, baseline);
}
const batches = { off: [], on: [] };
const size = 20;
for (let n = -6; n < 60; n++) {
  for (const mode of n % 2 ? ["off", "on"] : ["on", "off"]) {
    process.env.KARTISERET_TIMING_SAMPLE = mode === "on" ? "1" : "0";
    const start = process.cpuUsage();
    for (let j = 0; j < size; j++) await run();
    const used = process.cpuUsage(start);
    if (n >= 0) batches[mode].push((used.user + used.system) / size);
    assert.equal(!!JSON.parse(trace).operations, mode === "on");
  }
}
assert.equal(calls, 66 * 2 * size);
const median = (a) => {
  const x = [...a].sort((a, b) => a - b);
  return (x[29] + x[30]) / 2;
};
const overhead = 100 * (median(batches.on) / median(batches.off) - 1);
const normal = JSON.parse(trace);
slow = true;
process.env.KARTISERET_TIMING_SAMPLE = "1";
await run();
const delayed = JSON.parse(trace);
assert.ok(delayed.operations.showtimes.ms >= 110);
console.log(
  JSON.stringify(
    {
      size,
      delayed,
      batches,
      offUs: median(batches.off),
      onUs: median(batches.on),
      overhead,
      withinBudget: overhead <= 2,
      trace: normal,
    },
    null,
    2,
  ),
);
