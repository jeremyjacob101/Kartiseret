import { getShowtimeBookingLink } from "../../src/data/showtimeBookingLink";
import { describe, expect, it } from "vitest";

describe("getShowtimeBookingLink", () => {
  const english = "https://cinema.example/en";
  const hebrew = "https://cinema.example/he";

  it.each([
    ["he", english, hebrew, hebrew],
    ["en", english, hebrew, english],
    ["he", english, null, english],
    ["en", null, hebrew, hebrew],
    ["he", null, null, null],
  ] as const)("chooses the booking URL for %s", (
    language,
    href,
    hebrewHref,
    expected,
  ) => {
    expect(getShowtimeBookingLink({ href, hebrewHref }, language)).toBe(
      expected,
    );
  });
});
