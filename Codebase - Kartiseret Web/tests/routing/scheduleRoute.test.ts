import type { PublicRoute } from "@kartiseret/contracts/public-routes";
import { isFreshScheduleRoute } from "../../src/data/publicRoutes";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("schedule short-link hydration", () => {
  const now = Date.parse("2026-12-31T09:00:00Z");
  const city: PublicRoute = {
    code: "city0001",
    destinationKey: "city:Jerusalem",
    destinationId: "Jerusalem",
    kind: "city",
    payload: {},
  };
  afterEach(() => vi.restoreAllMocks());
  it("only trusts recent schedule mappings", () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    for (const route of [
      city,
      ...["/cinematheques", "/showtimes"].map((destinationId) => ({
        ...city,
        kind: "page" as const,
        destinationId,
      })),
    ]) {
      expect(isFreshScheduleRoute(route, now)).toBe(true);
      expect(isFreshScheduleRoute(route, now - 59_999)).toBe(true);
      expect(isFreshScheduleRoute(route, now - 60_000)).toBe(false);
      expect(isFreshScheduleRoute(route, now + 1)).toBe(false);
    }
  });
  it("keeps share, callback, missing and unrelated routes on the normal lookup path", () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    expect(isFreshScheduleRoute(undefined, now)).toBe(false);
    expect(
      isFreshScheduleRoute(
        { ...city, kind: "share", destinationId: "Ab1" },
        now,
      ),
    ).toBe(false);
    for (const destinationId of ["/", "/?authError=1", "/user", "/movies"])
      expect(
        isFreshScheduleRoute({ ...city, kind: "page", destinationId }, now),
      ).toBe(false);
  });
});
