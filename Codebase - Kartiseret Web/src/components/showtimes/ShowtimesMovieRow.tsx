import { getMetricDisplays, getMovieInfoParts, getTrailerEmbedUrl } from "./showtimeUtils";
import { type RatingSource } from "../../prefs/definitions/ratingSources";
import type { Movie, TheaterShowtimes } from "../../data/movieCatalog";
import { MovieMetricsRow, ShowtimeTheaters } from "./ShowtimeShared";
import { MoviePosterArtwork } from "../MoviePosterArtwork";
import { useLocale } from "../../i18n/locale";
import { Link } from "react-router";

export function ShowtimesMovieRow({
  movie,
  theaters,
  city,
  verifiedCinemaIds,
  screeningDate,
  sources,
  onOpenTrailer,
  prioritizePoster = false,
}: {
  movie: Movie;
  prioritizePoster?: boolean;
  theaters: readonly TheaterShowtimes[];
  city?: string;
  verifiedCinemaIds?: ReadonlySet<string>;
  screeningDate: string;
  sources: readonly RatingSource[];
  onOpenTrailer: (movieId: string, trigger: HTMLButtonElement) => void;
}) {
  const { movieTitle, t } = useLocale();
  const title = movieTitle(movie);
  const infoParts = getMovieInfoParts(movie);
  const metaParts =
    movie.genres.length > 0
      ? [...infoParts, movie.genres.map((genre) => t(genre)).join(", ")]
      : infoParts;
  const metrics = getMetricDisplays(movie, sources);
  const trailerEmbedUrl = getTrailerEmbedUrl(movie.trailerKey);

  return (
    <article className="all-showtimes-movie-row">
      <div className="all-showtimes-movie-summary">
        <div className="all-showtimes-poster-shell">
          <MoviePosterArtwork
            title={title}
            tmdbId={movie.tmdbId}
            hebrewPosterSrc={movie.hebrewPosterSrc}
            hebrewPosterSrcSet={movie.hebrewPosterSrcSet}
            imageSrc={movie.imageSrc}
            imageSrcSet={movie.imageSrcSet}
            imageSizes="(max-width: 640px) 97px, 124px"
            alt={title}
            fetchPriority={prioritizePoster ? "high" : undefined}
            className="all-showtimes-poster"
            fallbackClassName="all-showtimes-poster"
            draggable={false}
          />
        </div>

        <div className="details-copy all-showtimes-copy">
          <h3 className="details-title all-showtimes-title">
            {movie.movieCode ? (
              <Link
                to={`/${movie.movieCode}`}
                title={`${t("Open")} ${title} ${t("movie page")}`}
                className="all-showtimes-title-link"
              >
                {title}
              </Link>
            ) : (
              title
            )}
          </h3>

          {metaParts.length > 0 ? (
            <div className="details-subtitle details-subtitle--meta-row">
              {metaParts.map((part) => (
                <span
                  key={`${movie.tmdbId}-showtimes-meta-${part}`}
                  className="details-subtitle-item"
                >
                  {part}
                </span>
              ))}
            </div>
          ) : null}

          <MovieMetricsRow
            movie={movie}
            metrics={metrics}
            trailerEmbedUrl={trailerEmbedUrl}
            onTrailerClick={
              trailerEmbedUrl
                ? (event) => {
                    onOpenTrailer(movie.tmdbId, event.currentTarget);
                  }
                : undefined
            }
            className="all-showtimes-metrics-row"
          />
        </div>
      </div>

      <div className="all-showtimes-theaters">
        <ShowtimeTheaters
          movie={movie}
          theaters={theaters}
          city={city}
          verifiedCinemaIds={verifiedCinemaIds}
          screeningDate={screeningDate}
        />
      </div>
    </article>
  );
}
