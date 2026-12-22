import { filterMoviesByReleaseCategory } from "../../src/domain/movieRelease";
import { FilmTitleLinks } from "../../src/components/FilmTitleLinks";
import { renderToStaticMarkup } from "react-dom/server";
import { sampleMovie } from "../fixtures";
import { expect, it } from "vitest";

// Frozen revision 6347 only. These codes may now have different owners.
const archive = [
  ["yjz", "Hungry Hills", 2009],
  ["Ify", "1967", 2015],
  ["47k", "Werewolf by Night", 2022],
  ["17l", "Godzilla Minus One", 2023],
  ["v4k", "The Phantom of the Opera", 2004],
  ["yyv", "Star Wars", 1977],
  ["2kx", "The Thomas Crown Affair", 1999],
  ["5fT", "How to Train Your Dragon 2", 2014],
] as const;
it("exposes all eight former orphans without JavaScript or changing the default category", () => {
  const movies = archive.map(([movieCode, title, year]) => ({
    ...sampleMovie,
    movieCode,
    title,
    year,
  }));
  expect(filterMoviesByReleaseCategory(movies, "newReleases", 2026)).toEqual(
    [],
  );
  const returning = filterMoviesByReleaseCategory(movies, "reReleases", 2026);
  const html = renderToStaticMarkup(
    <FilmTitleLinks
      label="Back in Theaters"
      movies={[...returning, { ...sampleMovie, movieCode: undefined }]}
    />,
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.querySelectorAll("details:not([open]) a")).toHaveLength(8);
  for (const [code, title] of archive)
    expect(doc.querySelector(`a[href="/${code}"]`)?.textContent).toContain(
      title,
    );
});
