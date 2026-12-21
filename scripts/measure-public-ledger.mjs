import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Join the two log streams by dispatcher context. Never sum HTTP and stage time.
export function joinTimings(records) {
  const byId = new Map();
  for (const event of [
    "http_request_complete",
    "catalog_timing",
    "public_page_timing",
  ]) {
    for (const r of records) {
      if (!r.requestId || r.event !== event) continue;
      byId.set(r.requestId, r);
    }
  }
  return byId;
}

export function delta(before, after) {
  if (
    !before.length ||
    !after.length ||
    before[0].reset !== after[0].reset ||
    Date.parse(before[0].observed) >= Date.parse(after[0].observed)
  )
    throw Error("Non-comparable statistics windows");
  const key = (r) => r.client + "/" + r.op;
  const start = new Map(before.map((r) => [key(r), r]));
  if (start.size !== after.length) throw Error("Statistics groups changed");
  return after.map((r) => {
    const prior = start.get(key(r));
    if (
      !prior ||
      Number(r.calls) < Number(prior.calls) ||
      Number(r.rows) < Number(prior.rows)
    )
      throw Error("Missing group or counter reset");
    return {
      client: r.client,
      op: r.op,
      calls: Number(r.calls) - Number(prior.calls),
      rows: Number(r.rows) - Number(prior.rows),
    };
  });
}

export function estimates(fixture, bootstrap) {
  const bytes = (rows) =>
    rows.length
      ? Math.round(
          rows.reduce(
            (sum, r) => sum + Buffer.byteLength(JSON.stringify(r)),
            0,
          ) / rows.length,
        )
      : null;
  const sessions = fixture.rows.filter(
    (row) => !row.cinema.includes("Cinematheque"),
  );
  const program = fixture.rows.filter((row) =>
    row.cinema.includes("Cinematheque"),
  );
  return {
    revision: bytes([{ revision: fixture.revision }]),
    codes: bytes(
      fixture.owners
        .filter((m) => m.movieCode)
        .map(({ tmdbId, movieCode }) => ({ tmdbId, movieCode })),
    ),
    directory: bytes(bootstrap.theaters.theaters),
    eligibility: bytes(
      sessions.map((r) => ({
        city: r.screeningCity,
        cinema: r.cinema,
        active: true,
        venue: true,
        national: true,
      })),
    ),
    playing: bytes(fixture.current),
    upcoming: bytes(fixture.soon),
    sessions: bytes(sessions),
    movie_sessions: bytes(sessions),
    program: bytes(
      program.map((r) => ({
        ...r,
        movie: fixture.owners.find((m) => m.tmdbId === r.tmdbId),
      })),
    ),
  };
}
export function ledger(before, after, sizes) {
  const groups = delta(before, after);
  const rows = groups
    .filter((r) => r.calls > 0)
    .map((r) => ({
      ...r,
      proxyBytes: sizes[r.op] == null ? null : r.rows * sizes[r.op],
    }));
  const runtime = rows.filter((r) => r.client === "runtime");
  const bytes = runtime.reduce((n, r) => n + (r.proxyBytes ?? 0), 0);
  const revisions = runtime.find((r) => r.op === "revision")?.calls ?? 0;
  return {
    start: before[0].observed,
    end: after[0].observed,
    rows,
    runtimeProxyBytes: bytes,
    per1000RevisionReads: revisions
      ? Math.round((bytes * 1000) / revisions)
      : null,
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [folder, file] = process.argv.slice(2);
  const fixture = JSON.parse(await readFile(join(folder, "A.json"), "utf8"));
  const html = await readFile(join(folder, "A-en-R04.html"), "utf8");
  const sizes = estimates(
    fixture,
    JSON.parse(
      html.match(/id="kartiseret-bootstrap"[^>]*>(.*?)<\/script>/s)[1],
    ),
  );
  const snapshots = JSON.parse(await readFile(file, "utf8"));
  const result = { bytesPerFixtureRow: sizes };
  for (const [name, { before, after }] of Object.entries(snapshots))
    result[name] = ledger(before, after, sizes);
  console.log(JSON.stringify(result, null, 2));
}
