import { CINEMA_IDENTITIES } from "@kartiseret/contracts/cinema-identities";
import { translateHebrewText } from "../../src/i18n/hebrewDictionary";
import { ALL_LOCATIONS } from "@kartiseret/contracts/preferences";
import { getLocalizedMovieTitle } from "../../src/i18n/locale";
import { describe, expect, it } from "vitest";

describe("Hebrew interface translations", () => {
  it("translates the page loading message", () => {
    expect(translateHebrewText("Loading page…")).toBe("טוען את העמוד…");
  });

  it("translates every supported preferred city", () => {
    for (const city of ALL_LOCATIONS) {
      expect(translateHebrewText(city), city).not.toBe(city);
    }
  });

  it("translates cinema chains with city suffixes and keeps English unchanged", () => {
    expect(translateHebrewText("Cinema City Jerusalem")).toBe(
      "סינמה סיטי ירושלים",
    );
    expect(translateHebrewText("Untranslated phrase")).toBe(
      "Untranslated phrase",
    );
  });

  it("translates every built-in cinema identity", () => {
    for (const cinema of CINEMA_IDENTITIES) {
      expect(
        translateHebrewText(cinema.displayName),
        cinema.displayName,
      ).not.toBe(cinema.displayName);
    }
  });

  it("keeps English movie titles when no Hebrew title is present", () => {
    expect(getLocalizedMovieTitle({ title: "English title" }, "he")).toBe(
      "English title",
    );
    expect(
      getLocalizedMovieTitle(
        { title: "English title", hebrewTitle: "שם הסרט" },
        "he",
      ),
    ).toBe("שם הסרט");
  });
});
