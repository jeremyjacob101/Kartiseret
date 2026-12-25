import request from "supertest";
import { expect, it } from "vitest";
import { isReservedRouteSegment } from "@kartiseret/contracts/public-routes";
import type { CatalogRepository } from "./catalog/service.js";
import { createApp } from "./app.js";

it("keeps the retired link out of the public code namespace", () => {
  expect(isReservedRouteSegment("Giveaway")).toBe(true);
  expect(isReservedRouteSegment("giveawa1")).toBe(false);
});

it("answers older clients without a database or an active campaign", async () => {
  const app = createApp({ catalogRepository: {} as CatalogRepository });
  const response = await request(app).get("/api/v1/giveaway").expect(200);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.body).toEqual({
    status: "completed",
    endsAt: null,
    announcementEnabled: false,
    serverNow: expect.any(String),
  });
  expect(new Date(response.body.serverNow).toISOString()).toBe(
    response.body.serverNow,
  );
});

it.each(['{"email":"fixture@example.org"}', "{broken"])(
  "declines old entries before parsing their body",
  async (body) => {
    const app = createApp({ catalogRepository: {} as CatalogRepository });
    const response = await request(app)
      .post("/api/v1/giveaway/entries")
      .type("json")
      .send(body)
      .expect(409);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({ status: "completed" });
  },
);
