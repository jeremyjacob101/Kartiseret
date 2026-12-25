import { Pool } from "pg";
import { expect, it } from "vitest";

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

it("keeps historic entrant addresses inaccessible to the runtime role", async () => {
  const runtime = localPool(process.env.DATABASE_URL);
  try {
    await expect(
      runtime.query("SELECT email FROM app_auth.giveaway_entries LIMIT 0"),
    ).rejects.toMatchObject({ code: "42501" });
  } finally {
    await runtime.end();
  }
});
