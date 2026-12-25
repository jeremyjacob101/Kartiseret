# Catalog request timings

The root `tsconfig.json` is shared by Vercel's API compiler and `npm run
api:typecheck`. It keeps the deployment compiler aligned with CI's strict checking
and modern Node.js library definitions. The frontend and server packages retain
their own existing compiler configurations.

Production emits one JSON `catalog_timing` line for each request to
`/api/v1/catalog/now-playing` or `/api/v1/catalog/coming-soon`. Search Vercel runtime
logs for that event. Public HTML, sitemap and robots use public_page_timing. The optional sample below also covers selected public API families.

Each record contains a generated request ID, a process-local instance ID, catalog
mode, HTTP status, completion outcome, response duration and named stage timings
(milliseconds, call count and failure count). No query strings, SQL, parameters,
cookies, account identifiers, database URLs or error messages are recorded.
Vercel's normal log envelope supplies its platform request ID and region.

| Field/stage          | Meaning                                                                                                                                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `firstApiRequest`    | First API dispatch in this module instance; not a platform cold-start flag. An auth request can initialize the app before the catalog.                                                                      |
| `moduleAgeMs`        | Elapsed time since the timing module evaluated, at request entry.                                                                                                                                           |
| `dispatcherImportMs` | Evaluation interval from the first timing import until the dispatcher module body runs. Excludes platform provisioning and work before that import; repeated as instance metadata, not a per-request stage. |
| `runtime_init`       | Synchronous production app composition, only when it occurs in this catalog request.                                                                                                                        |
| `db_checkout`        | Drizzle's pool checkout, including queueing, a new connection when needed, and driver scheduling.                                                                                                           |
| `db_connect`         | Successful new PostgreSQL connection setup (including TLS/authentication), nested inside checkout. Absent for a reused connection, or when checkout fails before a client is returned.                      |
| `snapshot`           | Existing publication transaction elapsed at response completion, including checkout, BEGIN, reads and response work. Usually still in flight when the response finishes.                                    |
| `revision_read`      | Publication revision query round trip.                                                                                                                                                                      |
| `movie_rows`         | Catalog row read, including its driver mapping.                                                                                                                                                             |
| `movie_codes`        | Code lookup duration, including all existing chunks; count is lookup calls.                                                                                                                                 |
| `response_json`      | Existing Express JSON serialization/send call; excludes later platform compression and network delivery.                                                                                                    |

Timings **overlap; do not add every stage together**. On successful new checkouts,
`db_checkout - db_connect` measures non-connection checkout time (queueing plus
driver scheduling), not pure queue time. Query timings include network waits and
driver work, not just PostgreSQL execution. BEGIN/COMMIT are not separately measured.

`responseFinishedMs` ends at Node's response `finish` event, or `close`, a synchronous dispatch throw or a rejected handler promise (see `outcome`). Logging happens immediately at response completion,
without waiting for the
transaction's existing post-response commit or keeping the function alive. An
unresolved stage has `inFlight` set to its active call count; its `ms` is elapsed
time so far, and `errors: 0` does not establish success. A later commit/rollback is
not captured by that record. This also permits logging an aborted request while
its query remains unresolved. Logging failures are swallowed. These logs cannot measure browser scripts,
posters, or Vercel
startup before application JavaScript begins. No response headers are added.

## Optional operation detail

Set KARTISERET_TIMING_SAMPLE in the server process only. Missing, zero, out-of-range and nonnumeric values leave detail off. A value of 1 records every eligible request and 0.01 samples about one percent independently at entry. Leave it off outside controlled measurements until rollout is approved. Remove it or set it to zero to stop extra collection. No client flag, database migration, exporter, SQL query, public header or real-user beacon is required.

A sampled request adds bounded family, URL language, access class, process first use, dispatcher import duration and a shortened Git SHA. The fallback release label is local if a SHA is unavailable. Guest/private describes the route class. API responses are locale-neutral. A private display can override the URL language. Platform start is unknown until independently matched to a provider record. Never infer platform cold start from first use.

For catalogs and public pages the original aggregate line survives regardless of the sample decision, including slow and failed requests. For additional public API families (nearby, schedules, cinemas, theaters, programs, availability and featured), only selected requests emit catalog_timing. Auth and account APIs are excluded. Failures retain only names and counts. The first recorded failing operation wins. For a 5xx with unfinished stages the last open stage is a diagnostic hint.

Each detail record stores up to 32 completed relative spans plus aggregates for all timed stages. handler_load and ssr_load measure first lazy imports. The latter is inside html_render. row_mapping covers main catalog conversion. Repository operations count logical calls and returned rows, map entries or non-null singletons. The revision SELECT normally returns one row. A bulk call can issue multiple SQL statements. Ticket availability uses movie_sessions, shared with movie detail. Use the family to distinguish callers. Aggregates overlap parent spans. preparationCache has no active producer in the inspected tree. Its compatibility zeros are not measurements.

Join by requestId, preferring a timing event over http_request_complete. Count one response per ID. Keep instanceId for process grouping and exclude unmatched summaries when the denominator is timing events. The latency denominator is responseFinishedMs once. Neither the sum of spans nor the sum of API and HTTP events represents elapsed time.

### First callback checkout

Detailed samples include the first callback checkout on each request. The driver
uses this path for pool.query even if the caller awaits a promise. The existing
db_checkout and db_connect stages still cover the promise overload, which is
normally used for the catalog snapshot.

- firstCallbackPool describes the pool at entry. The values idle, at_limit and
  can_grow distinguish an idle client, a full pool with no idle client and
  remaining capacity. A queue can change before the client is assigned.
- db_callback_checkout runs from the request for a client until the driver
  invokes the callback. It includes queueing, scheduling and any connection setup.
- db_callback_connect measures successful new connection setup within that
  checkout. On failure check errors and inFlight first. A reused connection
  needs no new setup. Later callbacks are excluded to keep the sample bounded.
- homepage_initial measures the first homepage read, including its checkout.
  It reads the publication revision, lineup, highlights, promotions and release
  dates in one statement.
  homepage_tickets measures the ticket work. The catalog snapshot and final
  homepage_recheck remain separate.

Compare start and end offsets before subtracting nested intervals. Another
operation can check out a client first, especially on private pages. Any time
after checkout includes query preparation, driver work, transit, execution
and decoding. It cannot identify server execution time by itself. Distinguish
first use, idle return, pool contention and a new connection using matched
samples from the same build, publication and region. Control sampling with
the existing setting only.

See [the local P01 report](p01/README.md) for measurement commands, overhead, traffic scope and residuals.
