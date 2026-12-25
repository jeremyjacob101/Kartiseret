import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { getRequestId, getRequestLogger } from "./logging.js";

// Imported first by the dispatcher. This excludes platform startup and the
// evaluation of this small module; it is not a full Vercel cold-start duration.
export const dispatcherImportStartedAt = performance.now();
const instanceId = randomUUID();
const requests = new AsyncLocalStorage<TimingContext>();

type Stage =
  | "handler_load"
  | "ssr_load"
  | "homepage_featured"
  | "homepage_tickets"
  | "homepage_initial"
  | "db_callback_checkout"
  | "db_callback_connect"
  | "homepage_recheck"
  | "row_mapping"
  | "runtime_init"
  | "db_checkout"
  | "db_connect"
  | "snapshot"
  | "revision_read"
  | "movie_rows"
  | "movie_codes"
  | "response_json"
  | "public_data"
  | "page_preferences"
  | "page_movie_treatments"
  | "html_render"
  | "html_assembly";
type CacheOutcome = "hit" | "miss" | "wait" | "bypass";
type Operation =
  | "playing"
  | "upcoming"
  | "codes"
  | "nearby"
  | "eligibility"
  | "showtimes"
  | "program"
  | "movie_sources"
  | "movie_sessions"
  | "directory"
  | "retained"
  | "revision";
type EligibilityReason =
  | "live-listings"
  | "empty-listings"
  | "verified-film"
  | "retained-film"
  | "active-venue"
  | "empty-venue"
  | "missing";
export function recordEligibility(reason: EligibilityReason) {
  const detail = requests.getStore()?.detail;
  if (detail) detail.eligibility = reason;
}
interface Detail {
  firstCallbackPool?: "idle" | "at_limit" | "can_grow";
  eligibility?: EligibilityReason;
  started: number;
  failureStage?: Stage | Operation;
  operations: Partial<
    Record<
      Operation,
      { calls: number; rows: number; errors: number; ms: number }
    >
  >;
  spans: { stage: Stage; startMs: number; endMs: number }[];
}
interface TimingContext {
  detail?: Detail;
  stages: Partial<Record<Stage, { ms: number; count: number; errors: number }>>;
  active: Set<{ stage: Stage; started: number }>;
  preparationCache: {
    hits: number;
    misses: number;
    waits: number;
    bypasses: number;
    buildMs: number;
    copyMs: number;
    waitMs: number;
    operations: Record<string, number>;
  };
}

export function recordPreparationCacheMetric(
  operation: Operation,
  outcome: CacheOutcome,
  duration: { buildMs?: number; copyMs?: number; waitMs?: number } = {},
): void {
  const context = requests.getStore();
  if (!context) return;
  const metrics = context.preparationCache;
  if (outcome === "hit") metrics.hits++;
  else if (outcome === "miss") metrics.misses++;
  else if (outcome === "wait") metrics.waits++;
  else metrics.bypasses++;
  metrics.operations[operation] = (metrics.operations[operation] ?? 0) + 1;
  metrics.buildMs += duration.buildMs ?? 0;
  metrics.copyMs += duration.copyMs ?? 0;
  metrics.waitMs += duration.waitMs ?? 0;
}

export function recordCatalogTiming(
  stage: Stage,
  ms: number,
  failed = false,
  endedAt?: number,
): void {
  const context = requests.getStore();
  if (!context) return;
  const entry = (context.stages[stage] ??= { ms: 0, count: 0, errors: 0 });
  entry.ms += ms;
  entry.count++;
  if (context.detail && stage === "revision_read") {
    const metric = (context.detail.operations.revision ??= {
      calls: 0,
      rows: 0,
      errors: 0,
      ms: 0,
    });
    metric.calls++;
    metric.ms += ms;
    if (failed) metric.errors++;
    else metric.rows++;
  }
  if (failed) {
    entry.errors++;
    if (context.detail) context.detail.failureStage ??= stage;
  }
  if (context.detail && context.detail.spans.length < 32) {
    const endMs = (endedAt ?? performance.now()) - context.detail.started;
    context.detail.spans.push({
      stage,
      startMs: Math.max(0, endMs - ms),
      endMs,
    });
  }
}

export function startCatalogTiming(stage: Stage) {
  const context = requests.getStore();
  if (!context) return () => undefined;
  const span = { stage, started: performance.now() };
  context.active.add(span);
  let done = false;
  return (failed = false) => {
    if (done) return;
    done = true;
    requests.run(context, () =>
      recordCatalogTiming(stage, performance.now() - span.started, failed),
    );
    context.active.delete(span);
  };
}

// pool.query uses the callback overload. Its first checkout may open a
// connection before a snapshot ever reaches the promise overload. Bound
// detail to that first callback and attribute a queued wake-up to its caller.
export function startSampledCallbackCheckout(pool: {
  idleCount: number;
  totalCount: number;
  options: { max: number };
}) {
  const context = requests.getStore();
  if (!context?.detail || context.detail.firstCallbackPool) return;
  context.detail.firstCallbackPool = pool.idleCount
    ? "idle"
    : pool.totalCount >= pool.options.max
      ? "at_limit"
      : "can_grow";
  const started = performance.now();
  const finish = startCatalogTiming("db_callback_checkout");
  return (failed: boolean, connection?: { started: number; ms: number }) => {
    if (!failed && connection && connection.started >= started) {
      requests.run(context, () =>
        recordCatalogTiming(
          "db_callback_connect",
          connection.ms,
          false,
          connection.started + connection.ms,
        ),
      );
    }
    finish(failed);
  };
}

export async function timeCatalogStage<T>(
  stage: Stage,
  work: () => PromiseLike<T>,
): Promise<T> {
  const end = startCatalogTiming(stage);
  try {
    const result = await work();
    end();
    return result;
  } catch (error) {
    end(true);
    throw error;
  }
}

export function timeCatalogStageSync<T>(stage: Stage, work: () => T): T {
  const end = startCatalogTiming(stage);
  try {
    const result = work();
    end();
    return result;
  } catch (error) {
    end(true);
    throw error;
  }
}

// Count logical reads (including chunked lookups) without inspecting SQL or rows.
export function measureRead<This, Args extends unknown[], Result>(
  operation: Operation,
  method: (this: This, ...args: Args) => Promise<Result>,
) {
  return function (this: This, ...args: Args): Promise<Result> {
    const detail = requests.getStore()?.detail;
    if (!detail) return method.apply(this, args);
    const metric = (detail.operations[operation] ??= {
      calls: 0,
      rows: 0,
      errors: 0,
      ms: 0,
    });
    metric.calls++;
    const started = performance.now();
    return method.apply(this, args).then(
      (result) => {
        metric.ms += performance.now() - started;
        metric.rows += Array.isArray(result)
          ? result.length
          : result instanceof Map
            ? result.size
            : result == null
              ? 0
              : 1;
        return result;
      },
      (error) => {
        metric.ms += performance.now() - started;
        metric.errors++;
        detail.failureStage ??= operation;
        throw error;
      },
    );
  };
}

export function timeSampledStage<T>(
  stage: Stage,
  work: () => Promise<T>,
): Promise<T> {
  return requests.getStore()?.detail ? timeCatalogStage(stage, work) : work();
}
export function mapSampledRows<T>(work: () => T): T {
  return requests.getStore()?.detail
    ? timeCatalogStageSync("row_mapping", work)
    : work();
}

type ResponseLike = Pick<ServerResponse, "statusCode"> &
  Partial<Pick<ServerResponse, "once" | "writableFinished">>;
type Write = (line: string) => void;
const pages = new Set([
  "movie",
  "cinema",
  "page",
  "legacy-movie",
  "localized-page",
  "route-code",
  "email-action",
  "sitemap",
  "robots",
  "not-found",
]);
const apiRoutes = new Set([
  "showtimes",
  "showtimes/nearby",
  "cinematheques",
  "theaters",
  "ticket-availability",
  "homepage/featured",
]);
let firstPage = true;
function sampled() {
  const rate = Number(process.env.KARTISERET_TIMING_SAMPLE ?? 0);
  return rate > 0 && rate <= 1 && Math.random() < rate;
}

function observe<T>(
  response: ResponseLike,
  fields: Record<string, unknown>,
  work: () => T,
  write: Write,
  extended: boolean,
  labels: {
    family: string;
    firstUse: boolean;
    dispatcherImportMs: number;
    language: string;
    access: string;
  },
): T {
  const started = performance.now();
  const requestId = getRequestId() ?? randomUUID();
  const context: TimingContext = {
    stages: {},
    active: new Set(),
    detail: extended ? { started, operations: {}, spans: [] } : undefined,
    preparationCache: {
      hits: 0,
      misses: 0,
      waits: 0,
      bypasses: 0,
      buildMs: 0,
      copyMs: 0,
      waitMs: 0,
      operations: {},
    },
  };
  let logged = false;
  const complete = (outcome: "finished" | "closed" | "threw") => {
    if (logged) return;
    logged = true;
    const completedAt = performance.now();
    try {
      const stages = structuredClone(context.stages) as Partial<
        Record<
          Stage,
          { ms: number; count: number; errors: number; inFlight?: number }
        >
      >;
      for (const span of context.active) {
        const entry = (stages[span.stage] ??= { ms: 0, count: 0, errors: 0 });
        entry.ms += completedAt - span.started;
        entry.count++;
        entry.inFlight = (entry.inFlight ?? 0) + 1;
      }
      const detail = context.detail;
      const sha = detail ? (process.env.VERCEL_GIT_COMMIT_SHA ?? "") : "";
      const extra = detail
        ? {
            ...labels,
            release: /^[a-f0-9]{40}$/.test(sha) ? sha.slice(0, 12) : "local",
            platformStart: "unknown",
            firstCallbackPool: detail.firstCallbackPool,
            failureStage:
              detail.failureStage ??
              (context.active.size && response.statusCode >= 500
                ? [...context.active].at(-1)?.stage
                : undefined),
            ...(detail.eligibility ? { eligibility: detail.eligibility } : {}),
            operations: detail.operations,
            spans: detail.spans,
          }
        : undefined;
      write(
        JSON.stringify({
          ...fields,
          requestId,
          instanceId,
          ...extra,
          status: outcome === "threw" ? null : response.statusCode,
          outcome,
          responseFinishedMs: completedAt - started,
          stages,
          preparationCache: context.preparationCache,
        }),
      );
    } catch {
      // Diagnostics must never change the response path.
    }
  };
  response.once?.("finish", () => complete("finished"));
  response.once?.("close", () =>
    complete(response.writableFinished ? "finished" : "closed"),
  );
  return requests.run(context, () => {
    try {
      const result = work();
      if (result instanceof Promise) {
        void result.then(
          () => {
            if (!response.once) complete("finished");
          },
          () => complete("threw"),
        );
      } else if (!response.once) complete("finished");
      return result;
    } catch (error) {
      complete("threw");
      throw error;
    }
  });
}

export function withCatalogTiming<T>(
  url: string | undefined,
  response: ResponseLike,
  metadata: { firstApiRequest: boolean; dispatcherImportMs: number },
  work: () => T,
  write: Write = (line) => getRequestLogger().info(JSON.parse(line)),
): T {
  const path = url?.split("?", 1)[0] ?? "";
  const catalog =
    path === "/api/v1/catalog/now-playing"
      ? "nowPlaying"
      : path === "/api/v1/catalog/coming-soon"
        ? "comingSoon"
        : undefined;
  const api = path.startsWith("/api/v1/") ? path.slice(8) : "";
  const family =
    catalog ??
    (apiRoutes.has(api)
      ? api
      : /^cinemas\/[^/]+$/.test(api)
        ? "cinema"
        : undefined);
  if (!family) return work();
  const extended = sampled();
  if (!catalog && !extended) return work();
  return observe(
    response,
    {
      event: "catalog_timing",
      catalog,
      ...metadata,
      moduleAgeMs: performance.now() - dispatcherImportStartedAt,
    },
    work,
    write,
    extended,
    {
      family,
      language: "neutral",
      access: "guest",
      firstUse: metadata.firstApiRequest,
      dispatcherImportMs: metadata.dispatcherImportMs,
    },
  );
}

export function withPublicPageTiming<T>(
  route: string,
  response: ResponseLike,
  work: () => T,
  write: Write = (line) => console.info(line),
  dispatcherImportMs = 0,
  path?: string,
): Promise<Awaited<T>> {
  const kind = route.replace(/^private-/, "");
  const safe = pages.has(kind) ? route : "unknown";
  const firstUse = firstPage;
  firstPage = false;
  const language = kind === "localized-page" ? "he" : "en";
  const local =
    path === undefined ? "" : path.replace(/^\/he(?=\/|$)/, "") || "/";
  const family =
    kind.endsWith("page") && pages.has(kind)
      ? local === "/"
        ? "home"
        : /^\/(movies|soons|cinematheques|showtimes)$/.test(local)
          ? local.slice(1)
          : local.startsWith("/showtimes/")
            ? "city"
            : local.startsWith("/cinemas/")
              ? "cinema"
              : "page"
      : pages.has(kind)
        ? kind
        : "unknown";
  return observe(
    response,
    { event: "public_page_timing", route: safe },
    async (): Promise<Awaited<T>> => await work(),
    write,
    sampled(),
    {
      family,
      language,
      access:
        safe.startsWith("private-") || kind === "email-action"
          ? "private"
          : "guest",
      firstUse,
      dispatcherImportMs,
    },
  );
}
