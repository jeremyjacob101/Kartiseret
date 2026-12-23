import { localizePathname } from "../i18n/localeRouting";
import type { Movie } from "../data/movieCatalog";
import { useLocale } from "../i18n/locale";

export function FilmTitleLinks({
  movies,
  label,
}: {
  movies: readonly Pick<
    Movie,
    "title" | "hebrewTitle" | "movieCode" | "year"
  >[];
  label: string;
}) {
  const { language, movieTitle } = useLocale();
  const links = movies.flatMap((movie) =>
    movie.movieCode
      ? [
          <li key={movie.movieCode}>
            <a href={localizePathname("/" + movie.movieCode, language)}>
              <bdi>{movieTitle(movie)}</bdi>
              {movie.year ? ` (${movie.year})` : ""}
            </a>
          </li>,
        ]
      : []);
  if (!links.length) return null;
  return (
    <details className="film-title-links">
      <summary>
        {label} ({links.length})
      </summary>
      <ul>{links}</ul>
    </details>
  );
}
