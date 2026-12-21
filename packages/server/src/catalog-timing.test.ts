import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { withRequestLogContext } from "./logging.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  measureRead,
  startCatalogTiming,
  timeCatalogStage,
  timeCatalogStageSync,
  withCatalogTiming,
  withPublicPageTiming,
} from "./catalog-timing.js";

function response() {
  return Object.assign(new EventEmitter(), {
    statusCode: 200,
    writableFinished: false,
  }) as unknown as ServerResponse;
}
const metadata = { firstApiRequest: false, dispatcherImportMs: 10 };
const path = "/api/v1/catalog/now-playing";

describe("catalog request timings", () => {
  it("does nothing for other routes and preserves synchronous return values", () => {
    const res = response();
    const write = vi.fn();
    expect(
      withCatalogTiming(
        "/api/auth/get-session",
        res,
        metadata,
        () => 42,
        write,
      ),
    ).toBe(42);
    res.emit("finish");
    expect(write).not.toHaveBeenCalled();
    expect(res.listenerCount("close")).toBe(0);
  });

  it("logs at response finish, marks unfinished work and emits once", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const res = response();
    const write = vi.fn();
    const result = withCatalogTiming(
      path + "?secret=do-not-log",
      res,
      metadata,
      () => {
        const snapshot = startCatalogTiming("snapshot");
        now = 5;
        timeCatalogStageSync("response_json", () => {
          now = 8;
        });
        res.emit("finish");
        expect(write).toHaveBeenCalledTimes(1);
        now = 12;
        snapshot();
        snapshot();
        res.emit("close");
        return "unchanged";
      },
      write,
    );
    expect(result).toBe("unchanged");
    expect(write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({
      event: "catalog_timing",
      catalog: "nowPlaying",
      status: 200,
      outcome: "finished",
      responseFinishedMs: 8,
      stages: {
        snapshot: { ms: 8, count: 1, errors: 0, inFlight: 1 },
        response_json: { ms: 3, count: 1, errors: 0 },
      },
    });
    expect(write.mock.calls[0][0]).not.toContain("secret");
  });

  it("keeps concurrent scrollers isolated across asynchronous boundaries", async () => {
    const write = vi.fn();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = response(),
      second = response();
    const one = withCatalogTiming(
      path,
      first,
      metadata,
      async () => {
        await timeCatalogStage("movie_rows", () => gate);
        first.emit("finish");
      },
      write,
    );
    await withCatalogTiming(
      "/api/v1/catalog/coming-soon",
      second,
      metadata,
      async () => {
        await timeCatalogStage("movie_codes", async () => undefined);
        second.emit("finish");
      },
      write,
    );
    release();
    await one;
    const [soon, playing] = write.mock.calls.map(([line]) => JSON.parse(line));
    expect(soon.catalog).toBe("comingSoon");
    expect(Object.keys(soon.stages)).toEqual(["movie_codes"]);
    expect(Object.keys(playing.stages)).toEqual(["movie_rows"]);
    expect(soon.requestId).not.toBe(playing.requestId);
    expect(soon.instanceId).toBe(playing.instanceId);
  });

  it("preserves errors and logs only counts, never error contents", async () => {
    const res = response(),
      write = vi.fn();
    const failure = new Error("postgresql://private-password");
    await withCatalogTiming(
      path,
      res,
      metadata,
      async () => {
        await expect(
          timeCatalogStage("movie_rows", async () => {
            throw failure;
          }),
        ).rejects.toBe(failure);
        res.statusCode = 500;
        res.emit("finish");
      },
      write,
    );
    expect(JSON.parse(write.mock.calls[0][0]).stages.movie_rows).toMatchObject({
      count: 1,
      errors: 1,
    });
    expect(write.mock.calls[0][0]).not.toContain("password");
  });

  it("labels closed responses and synchronous initialization failures", () => {
    const write = vi.fn(),
      res = response();
    withCatalogTiming(
      path,
      res,
      metadata,
      () => {
        const end = startCatalogTiming("movie_rows");
        res.emit("close");
        end();
      },
      write,
    );
    expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({
      outcome: "closed",
      stages: { movie_rows: { inFlight: 1 } },
    });
    const failure = new Error("init failure");
    expect(() =>
      withCatalogTiming(
        path,
        response(),
        metadata,
        () =>
          timeCatalogStageSync("runtime_init", () => {
            throw failure;
          }),
        write,
      ),
    ).toThrow(failure);
    expect(JSON.parse(write.mock.calls[1][0])).toMatchObject({
      outcome: "threw",
      stages: { runtime_init: { errors: 1 } },
    });
  });

  it("never lets a logging failure change the response path", () => {
    const res = response();
    expect(
      withCatalogTiming(
        path,
        res,
        metadata,
        () => {
          res.emit("finish");
          return 42;
        },
        () => {
          throw new Error("logger unavailable");
        },
      ),
    ).toBe(42);
  });

  it("supports lightweight response doubles without lifecycle events", async () => {
    const write = vi.fn();
    const res = { statusCode: 404 } as ServerResponse;
    const result = await withPublicPageTiming(
      "movie",
      res,
      async () => {
        await timeCatalogStage("public_data", async () => undefined);
        return "rendered";
      },
      write,
    );

    expect(result).toBe("rendered");
    expect(JSON.parse(write.mock.calls[0]![0]!)).toMatchObject({
      event: "public_page_timing",
      route: "movie",
      status: 404,
      outcome: "finished",
      stages: { public_data: { count: 1, errors: 0 } },
    });
  });
});

describe("sampled operation diagnostics", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it("correlates a delayed nested read without duplicating completion or logging input", async () => {
    vi.stubEnv("KARTISERET_TIMING_SAMPLE", "1");
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "forbidden");
    const write = vi.fn(),
      res = response();
    class Fixture {
      list = measureRead("directory", async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return ["forbidden"];
      });
    }
    await withRequestLogContext(
      () =>
        withPublicPageTiming(
          "private-localized-page",
          res,
          async () => {
            await timeCatalogStage("snapshot", () => new Fixture().list());
            res.emit("finish");
            res.emit("close");
          },
          write,
          3,
          "/he/showtimes/forbidden",
        ),
      undefined,
      "test-request",
    );
    expect(write).toHaveBeenCalledTimes(1);
    const raw = write.mock.calls[0][0];
    expect(raw).not.toContain("forbidden");
    const trace = JSON.parse(raw);
    expect(trace).toMatchObject({
      requestId: "test-request",
      language: "he",
      access: "private",
      family: "city",
      release: "local",
      operations: { directory: { calls: 1, rows: 1 } },
      platformStart: "unknown",
    });
    expect(trace.operations.directory.ms).toBeGreaterThan(15);
    expect(trace.responseFinishedMs).toBeGreaterThanOrEqual(
      trace.stages.snapshot.ms,
    );
    expect(trace.stages.snapshot.ms).toBeGreaterThanOrEqual(
      trace.operations.directory.ms,
    );
  });
  it("closes rejected async API loads once and preserves the failure", async () => {
    vi.stubEnv("KARTISERET_TIMING_SAMPLE", "1");
    const res = response(),
      write = vi.fn(),
      error = new Error("forbidden");
    await expect(
      withCatalogTiming(
        path,
        res,
        metadata,
        () =>
          timeCatalogStage("handler_load", async () => {
            throw error;
          }),
        write,
      ),
    ).rejects.toBe(error);
    res.emit("close");
    expect(write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({
      failureStage: "handler_load",
      outcome: "threw",
    });
    expect(write.mock.calls[0][0]).not.toContain("forbidden");
  });
  it("bounds spans, labels and unfinished timeouts", async () => {
    vi.stubEnv("KARTISERET_TIMING_SAMPLE", "1");
    const res = response(),
      write = vi.fn();
    await withPublicPageTiming(
      "forbidden",
      res,
      () => {
        for (let i = 0; i < 40; i++) startCatalogTiming("response_json")();
        const end = startCatalogTiming("ssr_load");
        res.statusCode = 503;
        res.emit("finish");
        end(true);
        res.emit("close");
      },
      write,
    );
    expect(write).toHaveBeenCalledTimes(1);
    const trace = JSON.parse(write.mock.calls[0][0]);
    expect(trace).toMatchObject({
      route: "unknown",
      failureStage: "ssr_load",
      stages: { ssr_load: { count: 1, inFlight: 1 } },
    });
    expect(trace.spans).toHaveLength(32);
  });
  it.each(["0", "-1", "bad", "2"])(
    "keeps extra collection off at %s",
    async (rate) => {
      vi.stubEnv("KARTISERET_TIMING_SAMPLE", rate);
      const write = vi.fn();
      await withPublicPageTiming("page", { statusCode: 200 }, () => 42, write);
      expect(JSON.parse(write.mock.calls[0][0])).not.toHaveProperty("spans");
    },
  );
  it("isolates a throwing sampled sink", async () => {
    vi.stubEnv("KARTISERET_TIMING_SAMPLE", "1");
    expect(
      await withPublicPageTiming(
        "page",
        { statusCode: 200 },
        () => 42,
        () => {
          throw new Error();
        },
      ),
    ).toBe(42);
  });
});

describe("eligible API families", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it.each([
    ["cinemas/private-id", "cinema"],
    ["ticket-availability", "ticket-availability"],
    ["showtimes", "showtimes"],
  ])("only emits a fixed label for %s", (endpoint, family) => {
    const write = vi.fn();
    for (const rate of ["0", "1"]) {
      vi.stubEnv("KARTISERET_TIMING_SAMPLE", rate);
      const res = response();
      withCatalogTiming(
        "/api/v1/" + endpoint + "?ticket=fixture-secret",
        res,
        metadata,
        () => res.emit("finish"),
        write,
      );
    }
    expect(write).toHaveBeenCalledTimes(1);
    const line = write.mock.calls[0][0];
    expect(line).not.toMatch(/private-id|fixture-secret/);
    expect(JSON.parse(line).family).toBe(family);
  });
});
