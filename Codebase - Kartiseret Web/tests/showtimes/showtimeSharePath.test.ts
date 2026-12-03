import { decodeStructuredShowtimeShareCode } from "@kartiseret/contracts/showtime-links";
import { CINEMA_IDENTITIES } from "@kartiseret/contracts/cinema-identities";
import { getShowtimeSharePath } from "../../src/data/publicRoutes";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("getShowtimeSharePath", () => {
  const state = {
    movieCode: "Ab1",
    city: "Jerusalem",
    date: "2027-04-02",
    filterMask: 45120,
  };
  afterEach(() => vi.unstubAllGlobals());

  it("uses a self-contained 10-character path when every filter fits", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const path = await getShowtimeSharePath(state);
    expect(path).toHaveLength(11);
    expect(decodeStructuredShowtimeShareCode(path.slice(1))).toMatchObject(
      state,
    );
    expect(fetch).not.toHaveBeenCalled();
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
    expect(await getShowtimeSharePath(selection)).toBe("/wxyz9876");
    const [input, init] = fetch.mock.calls[0]!;
    expect(String(input)).toContain("/api/v1/public-routes/shares");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(selection);
  });
});
