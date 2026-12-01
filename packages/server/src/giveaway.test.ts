import express from "express";
import { MemoryStore } from "express-rate-limit";
import type { Pool } from "pg";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { isReservedRouteSegment } from "@kartiseret/contracts/public-routes";
import { createGiveawayRouter } from "./giveaway.js";

it("reserves the giveaway slug independently of letter case", () => {
  expect(isReservedRouteSegment("Giveaway")).toBe(true);
  expect(isReservedRouteSegment("giveawa1")).toBe(false);
});

it("normalizes email, accepts repeats identically, drops bots and rejects late entries", async () => {
  const query = vi.fn().mockResolvedValue({ rows: [{ status: "active" }] });
  const app = express();
  app.use(
    express.json(),
    createGiveawayRouter({ query } as unknown as Pool, new MemoryStore()),
  );

  for (const email of [" TEST@EXAMPLE.COM ", "test@example.com"]) {
    const response = await request(app).post("/entries").send({ email });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "accepted" });
  }
  expect(query.mock.calls.map((call) => call[1])).toEqual([
    ["launch", "test@example.com"],
    ["launch", "test@example.com"],
  ]);
  expect(
    (await request(app).post("/entries").send({ email: "bad" })).status,
  ).toBe(400);
  expect(
    (
      await request(app)
        .post("/entries")
        .send({ email: "test@example.com", website: "bot" })
    ).status,
  ).toBe(200);
  expect(query).toHaveBeenCalledTimes(2);
  query.mockResolvedValue({ rows: [{ status: "closed" }] });
  expect(
    (await request(app).post("/entries").send({ email: "test@example.com" }))
      .status,
  ).toBe(409);
});

it("limits repeated submissions before they reach the database", async () => {
  const query = vi.fn().mockResolvedValue({ rows: [{ status: "active" }] });
  const app = express();
  app.use(
    express.json(),
    createGiveawayRouter({ query } as unknown as Pool, new MemoryStore()),
  );
  for (let index = 0; index < 10; index++) {
    expect(
      (await request(app).post("/entries").send({ email: "test@example.com" }))
        .status,
    ).toBe(200);
  }
  expect(
    (await request(app).post("/entries").send({ email: "test@example.com" }))
      .status,
  ).toBe(429);
  expect(query).toHaveBeenCalledTimes(10);
});
