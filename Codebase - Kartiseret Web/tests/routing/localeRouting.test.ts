import { getRouteBasename, getRouteLanguage, localizePathname, stripHebrewRoutePrefix } from "../../src/i18n/localeRouting";
import { describe, expect, it } from "vitest";

describe("Hebrew route helpers", () => {
  it("recognizes the exact Hebrew prefix without matching similar paths", () => {
    expect(getRouteLanguage("/he")).toBe("he");
    expect(getRouteLanguage("/he/abcd1234")).toBe("he");
    expect(getRouteLanguage("/hello")).toBe("en");
    expect(getRouteBasename("/he/movies")).toBe("/he");
    expect(getRouteBasename("/movies")).toBeUndefined();
  });

  it("adds and removes the prefix idempotently for page and movie routes", () => {
    expect(localizePathname("/", "he")).toBe("/he");
    expect(localizePathname("/movies", "he")).toBe("/he/movies");
    expect(localizePathname("/he/abcd1234", "he")).toBe("/he/abcd1234");
    expect(localizePathname("/he/abcd1234", "en")).toBe("/abcd1234");
    expect(stripHebrewRoutePrefix("/he")).toBe("/");
    expect(stripHebrewRoutePrefix("/he/movies")).toBe("/movies");
  });
});
