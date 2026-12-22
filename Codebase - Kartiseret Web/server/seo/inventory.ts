import { isDiscoveryPath } from "../../src/routing/discovery.js";
import type { Movie } from "@kartiseret/contracts/movies";

type Film = Pick<Movie, "movieCode" | "tmdbId" | "releaseDate">;
export function filmInventory(
  current: readonly Film[],
  upcoming: readonly Film[],
  program: readonly string[],
  inactive: readonly {
    code: string;
    retained: boolean;
    hasCommercialScreening: boolean;
  }[],
  today: string,
) {
  const owners = new Map<string, string>();
  const exclusions = new Map(inactive.map((row) => [row.code, row]));
  const paths = new Map<
    string,
    "current" | "upcoming" | "program" | "retained"
  >();
  function add(
    code: string,
    family: "current" | "upcoming" | "program" | "retained",
  ) {
    if (!isDiscoveryPath("/" + code) || !/^[A-Za-z0-9]{3}$/.test(code))
      throw new Error("Invalid film code");
    if (!paths.has("/" + code)) paths.set("/" + code, family);
  }
  for (const [family, movies] of [
    ["current", current],
    ["upcoming", upcoming],
  ] as const) {
    for (const movie of movies) {
      const code = movie.movieCode;
      if (!code) continue;
      if (owners.has(code) && owners.get(code) !== movie.tmdbId)
        throw new Error("Conflicting movie owners");
      owners.set(code, movie.tmdbId);
      const state = exclusions.get(code);
      if (
        !state ||
        (family === "current"
          ? state.hasCommercialScreening
          : (movie.releaseDate ?? "") >= today)
      )
        add(code, family);
    }
  }
  for (const code of program) add(code, "program");
  for (const row of inactive) if (row.retained) add(row.code, "retained");
  return paths;
}
