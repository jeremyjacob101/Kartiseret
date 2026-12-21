import { test } from "node:test";
import assert from "node:assert/strict";
import { routeProbe } from "./measure-public-probes.mjs";
import { joinTimings, ledger } from "./measure-public-ledger.mjs";

test("Hebrew probes require schedule data and do not emit route identifiers", () => {
  for (const path of [
    "/",
    "/movies",
    "/soons",
    "/showtimes",
    "/showtimes/tel-aviv",
    "/cinemas/sample",
    "/cinematheques",
  ]) {
    const he = routeProbe("/he" + path);
    assert.deepEqual(he, { ...routeProbe(path), language: "he" });
  }
  assert.ok(!routeProbe("/he/showtimes").selector.includes("h1"));
  assert.ok(
    !JSON.stringify(routeProbe("/he/private-code")).includes("private-code"),
  );
});
test("a slow timing record wins over duplicate HTTP summaries", () => {
  const timing = {
    requestId: "a",
    event: "catalog_timing",
    responseFinishedMs: 2900,
    stages: { snapshot: { ms: 2700 }, revision_read: { ms: 600 } },
  };
  const joined = joinTimings([
    timing,
    { requestId: "a", event: "http_request_complete" },
    timing,
  ]);
  assert.equal(joined.size, 1);
  assert.equal(joined.get("a").responseFinishedMs, 2900);
});
test("cumulative counters, unknown costs and resets", () => {
  const b = [
    {
      client: "runtime",
      op: "revision",
      calls: "1",
      rows: "1",
      reset: "a",
      observed: "2026-01-01T00:00:00Z",
    },
  ];
  const a = [
    { ...b[0], calls: "4", rows: "4", observed: "2026-01-01T00:01:00Z" },
  ];
  assert.equal(ledger(b, a, { revision: 5 }).per1000RevisionReads, 5000);
  assert.equal(ledger(b, a, {}).rows[0].proxyBytes, null);
  assert.throws(() => ledger(b, [{ ...a[0], reset: "b" }], {}));
  assert.throws(() => ledger(b, [{ ...a[0], calls: "0" }], {}));
});
