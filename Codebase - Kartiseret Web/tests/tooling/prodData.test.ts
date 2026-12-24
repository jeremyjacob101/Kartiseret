import config, { isPublicRead } from "../../config/vite.config";
import { afterEach, expect, it, vi } from "vitest";
import type { UserConfigFnObject } from "vite";

afterEach(() => vi.unstubAllEnvs());
it("requires the root prod-data script and mode, and never enables mock auth in builds or preview", () => {
  const enabled = (
    script: string,
    mode: string,
    command: "serve" | "build" = "serve",
    isPreview = false,
  ) => {
    vi.stubEnv("npm_lifecycle_event", script);
    return (config as UserConfigFnObject)({ mode, command, isPreview })
      .define?.["import.meta.env.DEV_TEST_ACCOUNT"];
  };
  expect(enabled("dev:prod-data", "prod-data")).toBe("true");
  expect(enabled("dev", "development")).toBe("false");
  expect(enabled("dev", "prod-data")).toBe("false");
  expect(enabled("dev:prod-data", "development")).toBe("false");
  expect(enabled("dev:prod-data", "prod-data", "serve", true)).toBe("false");
  for (const mode of ["staging", "production", "prod-data"])
    expect(enabled("dev:prod-data", mode, "build")).toBe("false");
});
it("only proxies public reads", () => {
  for (const path of [
    "catalog/now-playing",
    "showtimes?date=today",
    "cinemas/1",
  ]) {
    expect(isPublicRead("GET", "/api/v1/" + path)).toBe(true);
    for (const method of ["POST", "PATCH", "DELETE", "PUT"])
      expect(isPublicRead(method, "/api/v1/" + path)).toBe(false);
  }
  for (const path of [
    "v1/giveaway",
    "v1/giveaway/entries",
    "auth/get-session",
    "v1/account",
    "v1/tmdb/search?query=test",
    "v1/preferences",
    "v1/admin",
    "v1/showtimes/../account",
    "v1/ticket-alerts",
  ])
    expect(isPublicRead("GET", "/api/" + path)).toBe(false);
});
