import { findMovieByCode, type Movie, type TheaterShowtimes } from "../../data/movieCatalog";
import { getMetricDisplays, getMovieInfoParts, getTrailerEmbedUrl } from "./showtimeUtils";
import { type RatingSource } from "../../prefs/definitions/ratingSources";
import { MovieMetricsRow, ShowtimeTheaters } from "./ShowtimeShared";
import { MoviePosterArtwork } from "../MoviePosterArtwork";
import { useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale } from "../../i18n/locale";
import { Link } from "react-router";

export function ShowtimesMovieRow({
  movie,
  theaters,
  city,
  compactTheaterNames,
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
  compactTheaterNames?: boolean;
  verifiedCinemaIds?: ReadonlySet<string>;
  screeningDate: string;
  sources: readonly RatingSource[];
  onOpenTrailer: (movieId: string, trigger: HTMLButtonElement) => void;
}) {
  const { movieTitle, t } = useLocale();
  const queryClient = useQueryClient();
  const title = movieTitle(movie);
  const infoParts = getMovieInfoParts(movie);
  const metaParts =
    movie.genres.length > 0
      ? [...infoParts, movie.genres.map((genre) => t(genre)).join(", ")]
      : infoParts;
  const metrics = getMetricDisplays(movie, sources);
  const trailerEmbedUrl = getTrailerEmbedUrl(movie.trailerKey);

  const copyRef = useRef<HTMLDivElement>(null);
  const [trailerBesideMetadata, setTrailerBesideMetadata] = useState(false);
  const canMoveTrailer = Boolean(
    trailerEmbedUrl && metaParts.length && metrics.length,
  );
  const ratingCount = metrics.length;

  useLayoutEffect(() => {
    const copy = copyRef.current;
    if (!copy || !canMoveTrailer) return;
    const row = copy.querySelector<HTMLElement>(".all-showtimes-metrics-row");
    const trailer = row?.querySelector<HTMLElement>(".details-trailer-launch");
    const divider = row?.querySelector<HTMLElement>(".details-metrics-divider");
    const ratings = row?.querySelector<HTMLElement>(".details-metrics");
    if (!row || !trailer || !divider || !ratings) return;

    const updateLayout = () => {
      const availableWidth = row.getBoundingClientRect().width;
      if (!availableWidth) return;
      // Measure each item separately so the calculation also works after wrapping.
      const ratingsWidth = Array.from(ratings.children).reduce(
        (width, rating) => width + rating.getBoundingClientRect().width,
        0,
      );
      const requiredWidth =
        trailer.getBoundingClientRect().width +
        (parseFloat(getComputedStyle(trailer).marginInlineEnd) || 0) +
        divider.getBoundingClientRect().width +
        2 * (parseFloat(getComputedStyle(row).columnGap) || 0) +
        ratingsWidth +
        (ratingCount - 1) *
          (parseFloat(getComputedStyle(ratings).columnGap) || 0);
      setTrailerBesideMetadata(requiredWidth > availableWidth);
    };
    updateLayout();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateLayout);
    observer.observe(row);
    return () => observer.disconnect();
  }, [canMoveTrailer, ratingCount]);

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
            loading={prioritizePoster ? "eager" : "lazy"}
            fetchPriority={prioritizePoster ? "high" : undefined}
            className="all-showtimes-poster"
            fallbackClassName="all-showtimes-poster"
            draggable={false}
          />
        </div>

        <div className="details-copy all-showtimes-copy" ref={copyRef}>
          <h3 className="details-title all-showtimes-title">
            {movie.movieCode ? (
              <Link
                to={`/${movie.movieCode}`}
                reloadDocument={
                  findMovieByCode(movie.movieCode, queryClient)?.movie
                    .tmdbId !== movie.tmdbId
                }
                title={`${t("Open")} ${title} ${t("movie page")}`}
                className="all-showtimes-title-link"
              >
                {title}
              </Link>
            ) : (
              title
            )}
          </h3>

          <MovieMetricsRow
            metadata={
              metaParts.length > 0 ? (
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
              ) : null
            }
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
            className={[
              "all-showtimes-metrics-row",
              metaParts.length > 0
                ? "all-showtimes-metrics-row--with-meta"
                : null,
              canMoveTrailer && trailerBesideMetadata
                ? "all-showtimes-metrics-row--trailer-beside-meta"
                : null,
            ]
              .filter(Boolean)
              .join(" ")}
          />
        </div>
      </div>

      <div className="all-showtimes-theaters">
        <ShowtimeTheaters
          movie={movie}
          theaters={theaters}
          city={city}
          compactTheaterNames={compactTheaterNames}
          verifiedCinemaIds={verifiedCinemaIds}
          screeningDate={screeningDate}
        />
      </div>
    </article>
  );
}
