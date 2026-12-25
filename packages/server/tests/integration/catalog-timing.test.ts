import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { DrizzleCatalogRepository } from "../../src/catalog/drizzle-repository.js";
import { TimingClient } from "../../src/db/timing-pool.js";
import { createDatabase } from "../../src/db/client.js";
import { withCatalogTiming } from "../../src/catalog-timing.js";

const connectionString = process.env.DATABASE_URL;
const target = new URL(connectionString ?? "http://invalid");
if (
  !["localhost", "127.0.0.1", "::1"].includes(target.hostname) ||
  target.pathname !== "/kartiseret_test"
)
  throw new Error("Timing tests require local disposable kartiseret_test.");

const path = "/api/v1/catalog/now-playing";
const metadata = { firstApiRequest: false, dispatcherImportMs: 0 };

describe("catalog timings with PostgreSQL", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  it("preserves responses and records new connections, reuse and queued checkout", async () => {
    const database = createDatabase(connectionString!, { poolMax: 1 });
    const repository = new DrizzleCatalogRepository(database.db);
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    const write = vi.fn();
    const timed = request((req: IncomingMessage, res: ServerResponse) =>
      withCatalogTiming(req.url, res, metadata, () => app(req, res), write),
    );
    try {
      const queries = vi.spyOn(TimingClient.prototype, "query");
      vi.stubEnv("KARTISERET_TIMING_SAMPLE", "1");
      const first = await timed.get(path).expect(200);
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      const cold = JSON.parse(write.mock.calls[0][0]);
      for (const stage of [
        "db_checkout",
        "db_connect",
        "snapshot",
        "revision_read",
        "movie_rows",
        "movie_codes",
        "response_json",
      ])
        expect(cold.stages[stage]).toMatchObject({ count: 1, errors: 0 });
      expect(cold.stages.db_checkout.ms).toBeGreaterThanOrEqual(
        cold.stages.db_connect.ms,
      );

      expect(cold.operations).toMatchObject({
        playing: { calls: 1 },
        codes: { calls: 1 },
        revision: { calls: 1, rows: 1 },
      });
      expect(cold.stages.row_mapping.count).toBe(1);
      expect(first.text).not.toContain("dispatcherImportMs");
      await vi.waitFor(() => expect(database.pool.idleCount).toBe(1));
      const count = queries.mock.calls.length;
      expect(count).toBeGreaterThan(0);
      queries.mockClear();
      vi.stubEnv("KARTISERET_TIMING_SAMPLE", "0");
      const baseline = await request(app).get(path).expect(200);
      await vi.waitFor(() => expect(database.pool.idleCount).toBe(1));
      expect(queries.mock.calls.length).toBe(count);
      expect(first.body).toEqual(baseline.body);
      for (const header of [
        "cache-control",
        "vary",
        "x-kartiseret-publication",
        "content-type",
        "etag",
      ])
        expect(first.headers[header]).toBe(baseline.headers[header]);
      expect(first.headers["server-timing"]).toBeUndefined();

      await timed.get(path).expect(200);
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
      expect(
        JSON.parse(write.mock.calls[1][0]).stages.db_connect,
      ).toBeUndefined();

      const held = await database.pool.connect();
      let released = false;
      try {
        const queued = timed.get(path).then((res) => res);
        await vi.waitFor(() => expect(database.pool.waitingCount).toBe(1));
        held.release();
        released = true;
        const result = await queued;
        expect(result.status).toBe(200);
        expect(result.body).toEqual(first.body);
        await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(3));
        const log = JSON.parse(write.mock.calls[2][0]);
        expect(log.stages.db_checkout.ms).toBeGreaterThan(0);
        expect(log.stages.db_connect).toBeUndefined();
      } finally {
        if (!released) held.release();
      }
    } finally {
      await database.close();
    }
  });

  it("preserves connection failures and records failed checkout without secrets", async () => {
    const database = createDatabase(connectionString!, {
      connectionOptions: "-c definitely_unknown_setting=1",
    });
    const repository = new DrizzleCatalogRepository(database.db);
    const app = createApp({
      catalogRepository: repository,
      publicDataRepository: repository,
    });
    const write = vi.fn();
    try {
      await request((req: IncomingMessage, res: ServerResponse) =>
        withCatalogTiming(req.url, res, metadata, () => app(req, res), write),
      )
        .get(path)
        .expect(500);
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      const log = JSON.parse(write.mock.calls[0][0]);
      expect(log.stages.db_checkout.errors).toBe(1);
      expect(log.stages.snapshot.errors).toBe(1);
      expect(write.mock.calls[0][0]).not.toContain(
        "definitely_unknown_setting",
      );
      expect(write.mock.calls[0][0]).not.toContain(connectionString);
    } finally {
      await database.close();
    }
  });

  it("captures only the first sampled callback checkout and nests a new connection", async () => {
    const db = createDatabase(connectionString!, { poolMax: 1 });
    const observe = async (sample: string) => {
      vi.stubEnv("KARTISERET_TIMING_SAMPLE", sample);
      const write = vi.fn();
      await withCatalogTiming(
        path,
        { statusCode: 200 },
        metadata,
        async () => {
          const first = await db.pool.query("SELECT $1::text AS marker", [
            "private-marker",
          ]);
          expect(first.rows[0].marker).toBe("private-marker");
          await db.pool.query("SELECT 1");
        },
        write,
      );
      expect(write).toHaveBeenCalledOnce();
      const line = write.mock.calls[0][0];
      expect(line).not.toContain("private-marker");
      expect(line).not.toContain("SELECT");
      expect(line).not.toContain(connectionString);
      return JSON.parse(line);
    };
    try {
      const cold = await observe("1");
      expect(cold.firstCallbackPool).toBe("can_grow");
      for (const stage of ["db_callback_connect", "db_callback_checkout"])
        expect(cold.stages[stage]).toMatchObject({ count: 1, errors: 0 });
      const [connect, checkout] = cold.spans;
      expect(connect.stage).toBe("db_callback_connect");
      expect(checkout.stage).toBe("db_callback_checkout");
      expect(connect.startMs).toBeGreaterThanOrEqual(checkout.startMs);
      expect(connect.endMs).toBeLessThanOrEqual(checkout.endMs);
      const warm = await observe("1");
      expect(warm.firstCallbackPool).toBe("idle");
      expect(warm.stages.db_callback_checkout.count).toBe(1);
      expect(warm.stages.db_callback_connect).toBeUndefined();
      const off = await observe("0");
      expect(off.firstCallbackPool).toBeUndefined();
      expect(off.stages).toEqual({});
      expect(db.pool.idleCount).toBe(1);
    } finally {
      await db.close();
    }
  });

  it("attributes queued callback checkouts to the waiting request and preserves release", async () => {
    vi.stubEnv("KARTISERET_TIMING_SAMPLE", "1");
    const db = createDatabase(connectionString!, { poolMax: 1 });
    const first = vi.fn();
    const second = vi.fn();
    try {
      const held = await withCatalogTiming(
        path,
        { statusCode: 200 },
        metadata,
        () => db.pool.connect(),
        first,
      );
      let released = false;
      try {
        const waiting = withCatalogTiming(
          path,
          { statusCode: 200 },
          metadata,
          () =>
            new Promise<void>((resolve, reject) => {
              db.pool.connect((error, client, release) => {
                if (error) return reject(error);
                release();
                if (!client) return reject(new Error("missing client"));
                resolve();
              });
            }),
          second,
        );
        expect(db.pool.waitingCount).toBe(1);
        held.release();
        released = true;
        await waiting;
        expect(db.pool.idleCount).toBe(1);
        expect(db.pool.waitingCount).toBe(0);
        expect(
          JSON.parse(first.mock.calls[0][0]).stages.db_callback_checkout,
        ).toBeUndefined();
        const log = JSON.parse(second.mock.calls[0][0]);
        expect(log.firstCallbackPool).toBe("at_limit");
        expect(log.stages.db_callback_checkout).toMatchObject({
          count: 1,
          errors: 0,
        });
        expect(log.stages.db_callback_connect).toBeUndefined();
      } finally {
        if (!released) held.release();
      }
    } finally {
      await db.close();
    }
  });

  it("propagates callback connection errors once and records no successful connection", async () => {
    vi.stubEnv("KARTISERET_TIMING_SAMPLE", "1");
    const db = createDatabase(connectionString!, {
      connectionOptions: "-c definitely_unknown_setting=1",
    });
    const write = vi.fn();
    try {
      await expect(
        withCatalogTiming(
          path,
          { statusCode: 500 },
          metadata,
          () => db.pool.query("SELECT 1"),
          write,
        ),
      ).rejects.toThrow();
      expect(write).toHaveBeenCalledOnce();
      const line = write.mock.calls[0][0];
      const log = JSON.parse(line);
      expect(log.stages.db_callback_checkout).toMatchObject({
        count: 1,
        errors: 1,
      });
      expect(log.stages.db_callback_connect).toBeUndefined();
      expect(log.failureStage).toBe("db_callback_checkout");
      expect(line).not.toContain("definitely_unknown_setting");
      expect(db.pool.totalCount).toBe(0);
    } finally {
      await db.close();
    }
  });

  it("retains callback checkout and pool.query behavior outside catalog requests", async () => {
    const database = createDatabase(connectionString!, { poolMax: 1 });
    try {
      await new Promise<void>((resolve, reject) => {
        expect(
          database.pool.connect((error, client, release) => {
            if (error) return reject(error);
            expect(client).toBeDefined();
            release();
            resolve();
          }),
        ).toBeUndefined();
      });
      expect((await database.pool.query("select 42 as result")).rows).toEqual([
        { result: 42 },
      ]);
    } finally {
      await database.close();
    }
  });
});
