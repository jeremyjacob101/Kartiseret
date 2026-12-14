import { expect, it, vi } from "vitest";
import { serverLogger } from "./logging.js";
import { createProductionApp } from "./production.js";

it("initializes the share-link and protected rate limiters without reusing a store", async () => {
  const error = vi
    .spyOn(serverLogger, "error")
    .mockImplementation(() => undefined);
  const { close } = createProductionApp({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://localhost/kartiseret_test",
    BETTER_AUTH_SECRET: "test-auth-secret-at-least-32-characters",
    INTERNAL_API_SECRET: "test-internal-secret-at-least-32-characters",
  });

  try {
    expect(error).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: "protected_rate_limiter_degraded" }),
      expect.any(String),
    );
  } finally {
    await close();
  }
});
