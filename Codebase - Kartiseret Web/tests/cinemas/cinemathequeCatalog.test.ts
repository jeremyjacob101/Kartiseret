import { cinemathequeQueryOptions, nationwideCinemathequeQueryOptions } from "../../src/data/cinemathequeCatalog";
import { directMoviePageKey, movieCatalogQueryKeys, fixedAppDateString } from "../../src/data/movieCatalog";
import { PUBLICATION_REVISION_HEADER } from "@kartiseret/contracts/public-data";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { sampleMovie } from "../fixtures";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cinematheque query", () => {
  it("requests the dedicated endpoint with the selected city and full date window", async () => {
    const fetchMock = vi.fn(async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(String(input)).toBe(
        `/api/v1/cinematheques?city=Jerusalem&startDate=${fixedAppDateString}`,
      );
      expect(new Headers(init?.headers).get(PUBLICATION_REVISION_HEADER)).toBe(
        "7",
      );
      return new Response(
        JSON.stringify({
          data: {
            movies: [sampleMovie],
            movieCodesStatus: "ready",
            showtimes: [],
          },
          error: null,
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            [PUBLICATION_REVISION_HEADER]: "7",
          },
        },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const result = await queryClient.fetchQuery(
      cinemathequeQueryOptions("Jerusalem", "7"),
    );

    expect(result).toMatchObject({
      movies: [sampleMovie],
      movieCodesStatus: "ready",
      showtimes: [],
      publicationRevision: "7",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });

  it("seeds only verified commercial keys for a saved city", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const link = { mode: "nowPlaying", movie: sampleMovie };
    const fetchMock = vi.fn(async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(new Headers(init?.headers).get("X-Kartiseret-Program-Links")).toBe(
        "1",
      );
      return Response.json(
        {
          data: {
            movies: [sampleMovie],
            movieCodesStatus: "ready",
            showtimes: [],
            links: [link],
          },
          error: null,
        },
        { headers: { [PUBLICATION_REVISION_HEADER]: "7" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const program = await client.fetchQuery(
      cinemathequeQueryOptions("Tel Aviv", "7"),
    );
    expect(program.compactProgram).toBe(true);
    expect(client.getQueryData(directMoviePageKey("Ab1", "7"))).toEqual(link);
    expect(client.getQueryData(directMoviePageKey("Ab1", "8"))).toBeUndefined();
    expect(
      client.getQueriesData({ queryKey: movieCatalogQueryKeys.collections() }),
    ).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    client.clear();
  });
  it("requests the nationwide cinematheque collection without a city parameter", async () => {
    const endDate = "2026-11-22";
    const fetchMock = vi.fn(async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(String(input)).toBe(
        `/api/v1/cinematheques?startDate=${fixedAppDateString}&endDate=${endDate}`,
      );
      expect(new Headers(init?.headers).get(PUBLICATION_REVISION_HEADER)).toBe(
        "7",
      );
      return new Response(
        JSON.stringify({
          data: {
            movies: [sampleMovie],
            movieCodesStatus: "ready",
            showtimes: [],
          },
          error: null,
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            [PUBLICATION_REVISION_HEADER]: "7",
          },
        },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    await queryClient.fetchQuery(
      nationwideCinemathequeQueryOptions(endDate, "7"),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });
});
