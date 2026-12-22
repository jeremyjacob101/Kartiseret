import { filmInventory } from "../../server/seo/inventory";
import { it, expect } from "vitest";

const today = "2026-12-22";
const owner = { tmdbId: "123", movieCode: "Ab1" };
const inactive = {
  code: "Ab1",
  retained: false,
  hasCommercialScreening: false,
};
it("excludes expired owners and reactivates only with evidence", () => {
  expect(filmInventory([owner], [owner], [], [inactive], today).size).toBe(0);
  expect(
    filmInventory(
      [owner],
      [],
      [],
      [{ ...inactive, hasCommercialScreening: true }],
      today,
    ).get("/Ab1"),
  ).toBe("current");
  expect(
    filmInventory(
      [],
      [{ ...owner, releaseDate: today }],
      [],
      [inactive],
      today,
    ).get("/Ab1"),
  ).toBe("upcoming");
  expect(
    filmInventory(
      [],
      [{ ...owner, releaseDate: "2026-01-01" }],
      [],
      [inactive],
      today,
    ).size,
  ).toBe(0);
  expect(filmInventory([], [], ["Ab1"], [inactive], today).get("/Ab1")).toBe(
    "program",
  );
  expect(
    filmInventory([], [], [], [{ ...inactive, retained: true }], today).get(
      "/Ab1",
    ),
  ).toBe("retained");
});
it("deduplicates overlapping releases and rejects ambiguous or malformed owners", () => {
  expect(filmInventory([owner], [owner], ["Ab1"], [], today).size).toBe(1);
  expect(() =>
    filmInventory(
      [owner],
      [{ ...owner, tmdbId: "321" }],
      [],
      [],
      today,
    )).toThrow();
  expect(() => filmInventory([], [], ["A&B"], [], today)).toThrow();
});
