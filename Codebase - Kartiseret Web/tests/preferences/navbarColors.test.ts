import { getSiteColorVariables } from "../../src/prefs/siteColorVariables";
import { SITE_COLOR_OPTIONS } from "@kartiseret/contracts/preferences";
import { describe, expect, it } from "vitest";

function luminance(hex: string) {
  const rgb = [1, 3, 5].map(
    (start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255,
  );
  return rgb.reduce(
    (sum, channel, index) =>
      sum +
      (channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4) *
        [0.2126, 0.7152, 0.0722][index]!,
    0,
  );
}

describe("site color contrast", () => {
  it.each([
    ...SITE_COLOR_OPTIONS.map((option) => option.value),
    "#000000",
    "#171717",
    "#ff0000",
    "#0000ff",
    "#ffffff",
  ])("keeps both labels readable and the selected label darker for %s", (
    accent,
  ) => {
    const colors = getSiteColorVariables(accent);
    const background = luminance(colors["--navbar-surface"]!);
    const selected = luminance(colors["--navbar-current-foreground"]!);
    const unselected = luminance(colors["--navbar-inactive-foreground"]!);
    expect((background + 0.05) / (selected + 0.05)).toBeGreaterThanOrEqual(4.5);
    expect((background + 0.05) / (unselected + 0.05)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(selected).toBeLessThan(unselected);
  });

  it.each([
    ...SITE_COLOR_OPTIONS.map((option) => option.value),
    "#000000",
    "#757575",
    "#777777",
    "#ffffff",
  ])("keeps text readable directly on accent %s", (accent) => {
    const foreground = getSiteColorVariables(accent)["--accent-foreground"]!;
    const [dark, light] = [luminance(accent), luminance(foreground)].sort(
      (first, second) => first - second,
    );
    expect((light! + 0.05) / (dark! + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(SITE_COLOR_OPTIONS.map(({ value }) => value))(
    "keeps header icons readable on %s",
    (accent) => {
      const colors = getSiteColorVariables(accent);
      const surface = [245, 239, 251].map((channel, index) => {
        const start = 1 + index * 2;
        return Math.floor(
          channel * 0.96 +
            Number.parseInt(
              colors["--navbar-surface"]!.slice(start, start + 2),
              16,
            ) *
              0.04,
        );
      });
      const hex =
        "#" +
        surface
          .map((channel) => channel.toString(16).padStart(2, "0"))
          .join("");
      expect(
        (luminance(hex) + 0.05) /
          (luminance(colors["--navbar-icon-foreground"]!) + 0.05),
      ).toBeGreaterThanOrEqual(3);
    },
  );

  it("keeps the existing selected color and surface when contrast permits", () => {
    expect(getSiteColorVariables("#69b0e2")).toMatchObject({
      "--navbar-surface": "#69b0e2",
      "--navbar-current-foreground": "#212121",
    });
  });
});
