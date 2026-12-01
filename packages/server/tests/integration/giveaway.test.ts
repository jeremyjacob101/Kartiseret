import express from "express";
import { MemoryStore } from "express-rate-limit";
import { Pool } from "pg";
import request from "supertest";
import { afterAll, expect, it } from "vitest";
import { createGiveawayRouter } from "../../src/giveaway.js";

function localPool(connectionString: string | undefined) {
  if (!connectionString) throw new Error("Test database URL required");
  const target = new URL(connectionString);
  if (
    !["localhost", "127.0.0.1"].includes(target.hostname) ||
    target.pathname !== "/kartiseret_test"
  ) {
    throw new Error("Disposable local giveaway test database required");
  }
  return new Pool({ connectionString });
}

const owner = localPool(process.env.TEST_DATABASE_URL);
const runtime = localPool(process.env.DATABASE_URL);
afterAll(async () => {
  await Promise.all([owner.end(), runtime.end()]);
});

it("stores concurrent entries once, keeps them private, and enforces the campaign lifecycle", async () => {
  const {
    rows: [schedule],
  } = await owner.query<{
    starts_at: Date;
    ends_at: Date;
    announcement_enabled: boolean;
  }>(
    "SELECT starts_at, ends_at, announcement_enabled FROM app_auth.giveaways WHERE slug = 'launch'",
  );
  expect(schedule).toEqual({
    starts_at: new Date("2026-12-13T22:00:00.000Z"),
    ends_at: new Date("2026-12-20T22:00:00.000Z"),
    announcement_enabled: true,
  });
  try {
    await owner.query(`UPDATE app_auth.giveaways SET starts_at = now() + interval '1 minute',
      ends_at = now() + interval '2 minutes', announcement_enabled = false WHERE slug = 'launch'`);
    const app = express();
    app.use(
      express.json(),
      createGiveawayRouter(runtime, {
        status: new MemoryStore(),
        entries: new MemoryStore(),
      }),
    );
    const beforeOpening = await request(app)
      .post("/entries")
      .send({ email: "early@example.com" });
    expect(beforeOpening.status).toBe(409);
    expect(beforeOpening.body).toEqual({ status: "upcoming" });
    await owner.query(
      "UPDATE app_auth.giveaways SET starts_at = now() - interval '2 minutes' WHERE slug = 'launch'",
    );
    const current = await request(app).get("/");
    expect(current.headers["cache-control"]).toBe("no-store");
    expect(current.body).toMatchObject({
      status: "active",
      announcementEnabled: false,
    });
    expect(Date.parse(current.body.serverNow)).toBeLessThan(
      Date.parse(current.body.endsAt),
    );

    const submissions = await Promise.all(
      [" One@example.com ", "one@example.com"].map((email) =>
        request(app).post("/entries").send({ email }),
      ),
    );
    expect(submissions.map(({ status, body }) => ({ status, body }))).toEqual([
      { status: 200, body: { status: "accepted" } },
      { status: 200, body: { status: "accepted" } },
    ]);
    expect(
      (
        await owner.query(
          "SELECT email FROM app_auth.giveaway_entries WHERE giveaway_slug = 'launch'",
        )
      ).rows,
    ).toEqual([{ email: "one@example.com" }]);
    await expect(
      runtime.query("SELECT email FROM app_auth.giveaway_entries"),
    ).rejects.toMatchObject({ code: "42501" });
    await owner.query(
      "UPDATE app_auth.giveaways SET ends_at = now() - interval '1 minute' WHERE slug = 'launch'",
    );
    const pastDeadline = await request(app)
      .post("/entries")
      .send({ email: "late@example.com" });
    expect(pastDeadline.status).toBe(409);
    expect(pastDeadline.body).toEqual({ status: "closed" });
    await owner.query(
      "UPDATE app_auth.giveaways SET ends_at = now() + interval '1 minute' WHERE slug = 'launch'",
    );
    await owner.query(
      "UPDATE app_auth.giveaways SET closed = true WHERE slug = 'launch'",
    );
    expect(
      (await request(app).post("/entries").send({ email: "late@example.com" }))
        .status,
    ).toBe(409);
    await owner.query(
      "UPDATE app_auth.giveaways SET completed = true WHERE slug = 'launch'",
    );
    expect((await request(app).get("/")).body.status).toBe("completed");
    expect(
      (await request(app).post("/entries").send({ email: "late@example.com" }))
        .body,
    ).toEqual({ status: "completed" });
  } finally {
    await owner.query(
      "DELETE FROM app_auth.giveaway_entries WHERE giveaway_slug = 'launch'",
    );
    await owner.query(
      "UPDATE app_auth.giveaways SET starts_at = $1, ends_at = $2, announcement_enabled = $3, closed = false, completed = false WHERE slug = 'launch'",
      [schedule?.starts_at, schedule?.ends_at, schedule?.announcement_enabled],
    );
  }
});
