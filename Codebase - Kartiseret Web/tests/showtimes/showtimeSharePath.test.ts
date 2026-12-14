import { CINEMA_IDENTITIES } from "@kartiseret/contracts/cinema-identities";
import { createPublicShowtimeSharePath } from "../../src/data/publicRoutes";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("createPublicShowtimeSharePath", () => {
  const state = {
    movieCode: "Ab1",
    city: "Jerusalem",
    date: "2027-04-02",
    filterMask: 45120,
  };
  afterEach(() => vi.unstubAllGlobals());

  it("stores share state even when every filter fits in a short code", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ data: { path: "/abcd1234" }, error: null }));
    vi.stubGlobal("fetch", fetch);
    expect(await createPublicShowtimeSharePath(state)).toBe("/abcd1234");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("saves the complete state with exclusions and shares a queryless path", async () => {
    const selection = {
      ...state,
      excludedCinemaIds: [CINEMA_IDENTITIES[0]!.id],
    };
    const fetch = vi.fn(async (
      _input: RequestInfo | URL,
      _init?: RequestInit,
    ) => Response.json({ data: { path: "/wxyz9876" }, error: null }));
    vi.stubGlobal("fetch", fetch);
    expect(await createPublicShowtimeSharePath(selection)).toBe("/wxyz9876");
    const [input, init] = fetch.mock.calls[0]!;
    expect(String(input)).toContain("/api/v1/public-routes/shares");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(selection);
  });
});
