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

it("stores concurrent normalized entries once, keeps them private, and honors manual close", async () => {
  await owner.query(`INSERT INTO app_auth.giveaways (slug, starts_at, ends_at)
    VALUES ('launch', now() - interval '1 minute', now() + interval '1 minute')`);
  try {
    const app = express();
    app.use(express.json(), createGiveawayRouter(runtime, new MemoryStore()));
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
      "UPDATE app_auth.giveaways SET closed = true WHERE slug = 'launch'",
    );
    expect(
      (await request(app).post("/entries").send({ email: "late@example.com" }))
        .status,
    ).toBe(409);
  } finally {
    await owner.query(
      "DELETE FROM app_auth.giveaway_entries WHERE giveaway_slug = 'launch'",
    );
    await owner.query("DELETE FROM app_auth.giveaways WHERE slug = 'launch'");
  }
});
