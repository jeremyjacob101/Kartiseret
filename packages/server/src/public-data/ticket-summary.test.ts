import { describe, expect, it, vi } from "vitest";
import {
  bookingPageSchema,
  movieDiscoveryRequestSchema,
  ticketSummaryRequestSchema,
} from "@kartiseret/contracts/ticket-summary";
import type { TicketCandidate, PublicDataRepository } from "./repository.js";
import {
  discoverMovie,
  getTicketMatches,
  getTicketSummary,
} from "./ticket-summary.js";

const day = "2026-11-06",
  now = new Date("2026-11-06T08:00:00Z");
function row(change: Partial<TicketCandidate> = {}): TicketCandidate {
  return {
    screeningCity: "Jerusalem",
    dateOfShowing: day,
    cinema: "Cinema City",
    showtime: "18:10:30.123",
    links: ["https://tickets.example/en", "https://tickets.example/he"],
    screeningTech: "2D",
    screeningType: "Regular",
    dubLanguage: null,
    ...change,
  };
}
async function summary(
  rows: TicketCandidate[],
  client = "android",
  alert: object = {},
  selection: object = {},
  instant = now,
) {
  const input = ticketSummaryRequestSchema.parse({
    tmdbId: "123",
    fromDate: day,
    client,
    alert: {
      cities: ["Jerusalem"],
      notificationMode: "first_any_city",
      filters: {},
      ...alert,
    },
    ...(client === "android"
      ? {
          selection: {
            city: "Jerusalem",
            date: day,
            filters: {},
            ...selection,
          },
        }
      : {}),
  });
  const ticketCandidates = vi.fn(async () => rows);
  const result = await getTicketSummary(
    { ticketCandidates } as unknown as PublicDataRepository,
    input,
    instant,
  );
  expect(ticketCandidates).toHaveBeenCalledExactlyOnceWith(
    "123",
    day,
    client === "ios"
      ? { cities: input.alert.cities, today: expect.any(String) }
      : { city: "Jerusalem", date: day, today: expect.any(String) },
  );
  return result;
}
describe("v2 ticket semantics", () => {
  it.each(["ios", "android"])(
    "checks valid links, selected cities, filters and coverage before choosing a distant first result on %s",
    async (client) => {
      const alert = {
        cities: ["Jerusalem", "Haifa"],
        notificationMode: "first_per_city",
        filters: {
          screenFormat: ["3D"],
          showType: ["VIP"],
          dubLanguage: ["French"],
          screeningTech: ["IMAX"],
        },
      };
      const early = [
        row({ screeningTech: "3D" }),
        row({ screeningType: "Business" }),
        row({ dubLanguage: "French" }),
        row({ screeningTech: "IMAX" }),
        row({ links: [null, "javascript:void(0)"] }),
        row({ screeningCity: "Tel Aviv" }),
      ];
      const distant = row({
        dateOfShowing: "2027-12-16",
        links: [null, "https://tickets.example/he"],
      });
      expect(await summary([...early, distant], client, alert)).toMatchObject({
        covered: false,
        first: null,
      });
      const response = await summary(
        [
          ...early,
          distant,
          row({ dateOfShowing: "2027-12-17", screeningCity: "Haifa" }),
        ],
        client,
        alert,
      );
      expect(response).toMatchObject({
        covered: true,
        first: { city: "Jerusalem", date: "2027-12-16" },
        alternatives: client === "ios" ? [] : [{ city: "Tel Aviv", date: day }],
      });
    },
  );
  it("matches each platform's equal-minute ties and punctuation rules", async () => {
    const rows = [
      row({ cinema: "Zulu", showtime: "16:00:01" }),
      row({ cinema: "Alpha", showtime: "16:00:55" }),
    ];
    expect((await summary(rows, "ios")).first?.cinema).toBe("Alpha");
    expect((await summary(rows)).first?.cinema).toBe("Zulu");
    const filters = { filters: { screeningTech: ["Standard"] } };
    const special = [row({ screeningTech: "2D.IMAX" })];
    expect((await summary(special, "ios", filters)).covered).toBe(true);
    expect((await summary(special, "android", filters)).covered).toBe(false);
    const empty = { cities: [], notificationMode: "first_per_city" };
    expect(await summary(rows, "ios", empty)).toMatchObject({
      covered: true,
      first: null,
    });
    expect((await summary(rows, "android", empty)).covered).toBe(false);
  });
  it("keeps duplicates, Hebrew fallback, selected-day rows and a distinct schedule filter", async () => {
    const local = row({
      links: ["javascript:void(0)", "https://tickets.example/he"],
      screeningTech: "3D",
    });
    const result = await summary(
      [
        local,
        local,
        row({ dateOfShowing: "2026-11-07", screeningTech: "3D" }),
        row({ dateOfShowing: "2026-11-08" }),
      ],
      "android",
      {},
      { filters: { screenFormat: ["3D"] } },
    );
    expect(result.showtimes).toHaveLength(2);
    expect(result.showtimes[0]).toMatchObject({
      showtime: "18:10",
      englishHref: null,
      hebrewHref: "https://tickets.example/he",
    });
    expect(result.first?.date).toBe(day);
    expect(result.alternatives).toEqual([
      { city: "Jerusalem", date: "2026-11-08" },
    ]);
  });
  it("retains same-day, venue exclusions and day 179 choices while leaving alerts open-ended", async () => {
    const choices = [
      row({ screeningCity: "Haifa", cinema: "Haifa" }),
      row({
        dateOfShowing: "2026-11-07",
        cinema: " Jerusalem   Cinematheque ",
      }),
      row({ dateOfShowing: "2027-05-04" }),
      row({ screeningCity: "Tel Aviv", dateOfShowing: "2027-05-05" }),
    ];
    const result = await summary(
      choices,
      "android",
      { cities: ["Tel Aviv"] },
      { excludedCinemaIds: ["smBcm2HtRvQA"] },
    );
    expect(result.showtimes).toEqual([]);
    expect(result.alternatives).toEqual([
      { city: "Haifa", date: day },
      { city: "Jerusalem", date: "2027-05-04" },
    ]);
    expect(result.first?.date).toBe("2027-05-05");
  });
  it("handles the 01:05 boundary, an inclusive 15-minute grace and cinema-day sorting", async () => {
    const rows = ["01:04", "01:05", "01:06", "14:00", "23:59"].map((showtime) =>
      row({ showtime }),
    );
    for (const [minute, first] of [
      [14, "14:00"],
      [15, "14:00"],
      [16, "23:59"],
    ] as const) {
      const result = await summary(
        rows,
        "android",
        {},
        {},
        new Date(`2026-11-06T12:${minute}:00Z`),
      );
      expect(result.first?.showtime).toBe(first);
      expect(result.showtimes.map((x) => x.showtime)).toContain("01:04");
    }
    expect(
      (await summary(rows, "ios", {}, {}, new Date("2026-11-06T23:04:00Z")))
        .first?.showtime,
    ).toBe("01:04");
  });
  it("does not rank or surface an invalid clock with a valid minute prefix", async () => {
    const result = await summary([
      row({ showtime: "15:35:60" }),
      row({ showtime: "18:00:01" }),
    ]);
    expect(result.first?.showtime).toBe("18:00");
    expect(result.showtimes).toHaveLength(1);
  });

  it("rejects credentials and retains a valid fallback language", async () => {
    const unsafe = row({ links: ["https://user@tickets.example/book", null] });
    const result = await summary([unsafe]);
    expect(result.covered).toBe(false);
    expect(result.showtimes).toHaveLength(0);
    expect(
      (
        await summary([
          { ...unsafe, links: [unsafe.links![0], "https://example.test/ok"] },
        ])
      ).covered,
    ).toBe(true);
  });
});

it("reads just one extra booking for a dense first page", async () => {
  const ticketCandidates = vi.fn(async () =>
    Array.from({ length: 51 }, () => row()),
  );
  const result = await getTicketMatches(
    { ticketCandidates } as unknown as PublicDataRepository,
    {
      tmdbId: "123",
      fromDate: day,
      offset: 0,
      alert: {
        cities: ["Jerusalem"],
        notificationMode: "first_any_city",
        filters: {
          showType: [],
          screenFormat: [],
          screeningTech: [],
          dubLanguage: [],
        },
      },
    },
    now,
  );
  expect(ticketCandidates).toHaveBeenCalledExactlyOnceWith("123", day, {
    cities: ["Jerusalem"],
    page: { offset: 0, limit: 51 },
  });
  expect(result.nextOffset).toBe(50);
  expect(result.showtimes).toHaveLength(50);
});

describe("Android conditional schedule", () => {
  const base = {
    tmdbId: "123",
    fromDate: day,
    kind: "schedule",
    city: "Jerusalem",
    date: day,
  };
  const raw = {
    ...row(),
    tmdbId: 123,
    showtime: "11:00",
    scheduleOrder: 1,
    englishHref: null,
    hebrewHref: null,
  };
  const read = (
    rows: unknown[],
    discoveryRows: unknown,
    args: object = { ifEmpty: {} },
    instant = now,
  ) =>
    discoverMovie(
      {
        movieDayRows: async () => rows,
        findCinemathequeShowtimeRows: async () => [],
        discoveryRows,
      } as unknown as PublicDataRepository,
      movieDiscoveryRequestSchema.parse({ ...base, ...args }),
      instant,
    );

  it("skips discovery on any visible row, including unlinked and supplement-only rows", async () => {
    const lookup = vi.fn();
    expect(await read([raw], lookup)).toMatchObject({
      showtimes: [{ cinema: "Cinema City" }],
    });
    expect(
      await read(
        [
          {
            ...raw,
            screeningCity: " Jerusalem ",
            englishHref: "https://example.org/a",
          },
        ],
        lookup,
      ),
    ).toMatchObject({
      showtimes: [],
      supplement: [{ englishHref: "https://example.org/a" }],
    });
    expect(await read([], lookup, {})).toEqual({
      version: 2,
      showtimes: [],
      supplement: [],
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("uses the cutoff and grace, keeps raw rows and returns an authoritative empty list", async () => {
    const lookup = vi.fn(async () => []);
    expect(
      await read([raw], lookup, undefined, new Date("2026-11-06T09:15:00Z")),
    ).not.toHaveProperty("alternatives");
    expect(
      await read([raw], lookup, undefined, new Date("2026-11-06T09:16:00Z")),
    ).toMatchObject({ showtimes: [{ showtime: "11:00" }], alternatives: [] });
    expect(
      await read([{ ...raw, showtime: "01:04" }], lookup),
    ).not.toHaveProperty("alternatives");
    expect(await read([{ ...raw, showtime: "01:05" }], lookup)).toHaveProperty(
      "alternatives",
      [],
    );
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("respects blocked formats and the 179 day horizon without concealing failure", async () => {
    const lookup = vi.fn(async () => [
      row({
        screeningCity: "Haifa",
        screeningTech: "3D",
        dateOfShowing: "2027-05-04",
      }),
      row({
        screeningCity: "Afula",
        screeningTech: "3D",
        dateOfShowing: "2027-05-05",
      }),
      row({ screeningCity: "Tel Aviv" }),
    ]);
    const reply = await read([raw], lookup, {
      ifEmpty: { filters: { screenFormat: ["2D"] } },
    });
    expect(reply).toMatchObject({
      showtimes: [{ showtime: "11:00" }],
      alternatives: [{ city: "Haifa", date: "2027-05-04" }],
    });
    await expect(
      read([], async () => {
        throw Error("reader unavailable");
      }),
    ).rejects.toThrow("reader unavailable");
  });
});

describe("bookings for deep alert scrolls", () => {
  const input = {
    tmdbId: "123",
    fromDate: day,
    cities: ["Jerusalem"],
    kind: "bookings",
  };
  const unpack = async (rows: TicketCandidate[], args: object = {}) => {
    const ticketCandidates = vi.fn(
      async (
        _id: string,
        _from: string,
        scope: { page: { offset: number; limit: number } },
      ) => rows.slice(scope.page.offset, scope.page.offset + scope.page.limit),
    );
    const result = await discoverMovie(
      { ticketCandidates } as unknown as PublicDataRepository,
      movieDiscoveryRequestSchema.parse({ ...input, ...args }),
      now,
    );
    if (!("columns" in result)) throw Error("missing page");
    const { prefixes } = bookingPageSchema.parse(result);
    return {
      result,
      ticketCandidates,
      links: Array.from({ length: result.count }, (_, i) =>
        [4, 5].map((j) => {
          const col = result.columns[j]!;
          const val = col[col.length === 1 ? 0 : i];
          return val === null ? null : (prefixes?.[j - 4] ?? "") + val;
        }),
      ),
    };
  };
  it("round trips exact language URLs, nulls, empty suffixes, fragments and unrelated origins", async () => {
    const links = Array.from({ length: 12 }, (_, i) =>
      row({
        links: [
          i === 1
            ? null
            : "https://tickets.example/reserve/" +
              (i === 0 ? "" : i + "?ref=x%2Fy&value=1#part"),
          i % 3 === 0 ? null : "https://tickets" + (i % 2) + ".example/" + i,
        ],
      }),
    );
    const decoded = await unpack(links);
    expect(decoded.result).toHaveProperty("prefixes", [
      "https://tickets.example/reserve/",
      "",
    ]);
    expect(decoded.links).toEqual(links.map((x) => x.links));
    const repeated = await unpack(Array(12).fill(row()));
    expect(repeated.result).not.toHaveProperty("prefixes");
    expect(repeated.links).toEqual(Array(12).fill(row().links));
  });
  it("keeps the original page bounds until requested and advances by candidates across rejected rows", async () => {
    const rows = Array.from({ length: 1210 }, (_, i) =>
      row({
        screeningTech: i < 160 ? "3D" : "2D",
        links: ["https://tickets.example/" + i, null],
      }),
    );
    const filters = { screenFormat: ["3D"] };
    const seen: unknown[] = [];
    let offset: number | null = 0;
    for (const [size, batch] of [
      [50, undefined],
      [200, undefined],
      [250, 250],
      [500, 500],
      [50, 500],
    ] as const) {
      const page = await unpack(rows, { offset, batch, filters });
      expect(page.result.count).toBe(size);
      seen.push(...page.links);
      offset = page.result.nextOffset;
    }
    expect(offset).toBeNull();
    expect(seen).toEqual(rows.slice(160).map((x) => x.links));
    const empty = await unpack(rows, { cities: [] });
    expect(empty.ticketCandidates).not.toHaveBeenCalled();
    expect(empty.result).toMatchObject({ count: 0, nextOffset: null });
  });
});
