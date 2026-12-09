import { getShowtimeDateLabel, getTrailerEmbedUrl, getMetricDisplays, getMovieInfoParts } from "./showtimes/showtimeUtils";
import { MovieMetricsRow, MovieTrailerModal, ShowtimeTicketFace } from "./showtimes/ShowtimeShared";
import { usePublicRenderClock, usePublicRenderInstant } from "../contexts/PublicRenderClock";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMovieDisplayPreferences } from "../contexts/MovieDisplayPreferencesContext";
import { applyMovieDisplayPreferences } from "../data/movieDisplayPreferences";
import { usePublicationRevision } from "../hooks/usePublicationRevision";
import { useUserPreferencesStore } from "../stores/userPreferencesStore";
import { cinemathequeQueryOptions } from "../data/cinemathequeCatalog";
import { getShowtimeBookingLink } from "../data/showtimeBookingLink";
import { findMovieByCode, type Movie } from "../data/movieCatalog";
import { buildCinemathequeSchedule } from "../data/cinematheques";
import { recordTicketLinkClick } from "../data/ticketLinkClicks";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getTheaterTheme } from "./showtimes/theaterTheme";
import { TheaterMapDialog } from "./maps/TheaterMapDialog";
import { MoviePosterArtwork } from "./MoviePosterArtwork";
import { setSeoMetadata } from "../routing/seoMetadata";
import { useShallow } from "zustand/react/shallow";
import { useLocale } from "../i18n/locale";
import { Link } from "react-router";
import "./AllShowtimesPage.css";
import "./CinemathequesPage.css";

export function CinemathequesPage() {
  const { cityName, language, movieTitle, t } = useLocale();
  const { cinemaDate } = usePublicRenderClock();
  const instant = usePublicRenderInstant();
  const publicationRevision = usePublicationRevision();
  const queryClient = useQueryClient();
  const displayPreferences = useMovieDisplayPreferences();
  const { preferenceLocation, sources } = useUserPreferencesStore(
    useShallow((state) => ({
      preferenceLocation: state.preferences.location,
      sources: state.preferences.ratingSources,
    })),
  );
  const [location, setLocation] = useState(preferenceLocation);
  const detailTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [resumeTrailerTrigger, setResumeTrailerTrigger] = useState(false);
  const [detailMovie, setDetailMovie] = useState<Movie | null>(null);
  const [openTrailerMovieId, setOpenTrailerMovieId] = useState<string | null>(
    null,
  );
  const cinemathequeQuery = useQuery({
    ...cinemathequeQueryOptions(location, publicationRevision),
  });
  const rawMovies = cinemathequeQuery.data?.movies;
  const nowPlayingMovies = useMemo(
    () =>
      applyMovieDisplayPreferences(
        rawMovies ?? [],
        displayPreferences.preferencesById,
      ),
    [displayPreferences.preferencesById, rawMovies],
  );
  const dayPanels = useMemo(
    () =>
      cinemathequeQuery.data
        ? buildCinemathequeSchedule(
            nowPlayingMovies,
            cinemathequeQuery.data.showtimes,
            instant,
          ).map((day) => ({
            ...day,
            cinemas: day.cinemas.map((venue) => ({
              ...venue,
              colors: getTheaterTheme(venue.cinema, 0, location),
            })),
          }))
        : [],
    [cinemathequeQuery.data, instant, location, nowPlayingMovies],
  );
  const openTrailerMovie = useMemo(
    () =>
      openTrailerMovieId
        ? nowPlayingMovies.find((movie) => movie.tmdbId === openTrailerMovieId)
        : null,
    [nowPlayingMovies, openTrailerMovieId],
  );
  const openTrailerEmbedUrl = getTrailerEmbedUrl(openTrailerMovie?.trailerKey);

  const handleLocationChange = useCallback(async (
    nextLocation: typeof location,
  ) => {
    setLocation(nextLocation);
    return true;
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  const isLoading = cinemathequeQuery.isPending;

  useLayoutEffect(() => {
    if (isLoading || !cinemathequeQuery.data) return;
    const hasPublicMovieLinks = cinemathequeQuery.data.movies.some((movie) =>
      Boolean(movie.movieCode));
    setSeoMetadata({
      title: `${t("Cinematheque showtimes in")} ${cityName(location)} | Kartiseret`,
      description: `${t("Browse upcoming cinematheque movie screenings in")} ${cityName(location)}.`,
      canonicalPath: "/cinematheques",
      robots:
        cinemathequeQuery.data.movieCodesStatus === "ready" &&
        hasPublicMovieLinks
          ? "index, follow"
          : "noindex, nofollow",
    });
  }, [cinemathequeQuery.data, cityName, isLoading, location, t]);

  return (
    <section
      className="all-showtimes-page cinematheques-page"
      aria-label={t("Cinematheque showtimes")}
    >
      <header className="catalog-page-header">
        <div>
          <p className="section-kicker">{t("All Showtimes in Israel")}</p>
          <h1 className="section-title">{t("Cinematheque Showtimes")}</h1>
        </div>
      </header>

      <div
        className="details-showtimes all-showtimes-day-picker-shell"
        aria-label={t("Choose city")}
      >
        <TheaterMapDialog
          className="all-showtimes-page-city city-map-trigger"
          locationOverride={location}
          onLocationOverrideChange={handleLocationChange}
          triggerLabel={cityName(location)}
        />
      </div>

      <section
        className="details-showtimes all-showtimes-browser"
        aria-label={`${t("Cinematheque showtimes in")} ${cityName(location)}`}
      >
        {isLoading ? (
          <p className="details-day-empty" role="status">
            {t("Loading cinematheque showtimes…")}
          </p>
        ) : cinemathequeQuery.isError ? (
          <p className="details-day-empty" role="alert">
            {t("Could not load cinematheque showtimes.")}
          </p>
        ) : dayPanels.length ? (
          dayPanels.map((day) => (
            <section
              className="details-day-panel all-showtimes-day-panel cinematheques-day"
              data-showtime-date={day.date}
              key={day.date}
            >
              <h2 className="cinematheques-date">
                {getShowtimeDateLabel(day.date, cinemaDate, language)}
              </h2>
              {day.cinemas.map(({ cinema, movies, colors }) => (
                <section
                  className="cinematheques-cinema"
                  key={cinema}
                  aria-label={t(cinema)}
                >
                  <h3 className="cinematheques-cinema-title">{t(cinema)}</h3>
                  <div className="cinematheques-poster-grid">
                    {movies.map(({ movie, theaters }) => (
                      <article
                        className="cinematheques-poster-tile"
                        key={movie.tmdbId}
                      >
                        {movie.movieCode ? (
                          <Link
                            className="cinematheques-poster-button"
                            to={`/${movie.movieCode}`}
                            reloadDocument={
                              findMovieByCode(movie.movieCode, queryClient)
                                ?.movie.tmdbId !== movie.tmdbId
                            }
                            aria-label={`${t("View details for")} ${movieTitle(movie)}`}
                          >
                            <span
                              className="poster-find-title"
                              aria-hidden="true"
                            >
                              {movieTitle(movie)}
                            </span>
                            <MoviePosterArtwork
                              title={movieTitle(movie)}
                              tmdbId={movie.tmdbId}
                              imageSrc={movie.imageSrc}
                              imageSrcSet={movie.imageSrcSet}
                              imageSizes="(max-width: 600px) calc((100vw - 48px) / 3), 160px"
                              alt=""
                              className="cinematheques-poster"
                              fallbackClassName="cinematheques-poster"
                              loading="lazy"
                            />
                          </Link>
                        ) : (
                          <button
                            className="cinematheques-poster-button"
                            type="button"
                            aria-label={`${t("View details for")} ${movieTitle(movie)}`}
                            onClick={(event) => {
                              detailTriggerRef.current = event.currentTarget;
                              setResumeTrailerTrigger(false);
                              setDetailMovie(movie);
                            }}
                          >
                            <span
                              className="poster-find-title"
                              aria-hidden="true"
                            >
                              {movieTitle(movie)}
                            </span>
                            <MoviePosterArtwork
                              title={movieTitle(movie)}
                              tmdbId={movie.tmdbId}
                              imageSrc={movie.imageSrc}
                              imageSrcSet={movie.imageSrcSet}
                              imageSizes="(max-width: 600px) calc((100vw - 48px) / 3), 160px"
                              alt=""
                              className="cinematheques-poster"
                              fallbackClassName="cinematheques-poster"
                              loading="lazy"
                            />
                          </button>
                        )}
                        <div
                          className="details-time-grid showtime-theaters"
                          aria-label={`${t("Showtimes for")} ${movieTitle(movie)}`}
                        >
                          {theaters[0]?.showtimes.map((showtime, index) => {
                            const label = `${movieTitle(movie)} ${showtime.time} ${t("showtime at")} ${t(cinema)}`;
                            const key = `${showtime.time}-${showtime.screeningTech}-${showtime.screeningType}-${showtime.dubLanguage}-${index}`;
                            const href = getShowtimeBookingLink(
                              showtime,
                              language,
                            );
                            const ticket = (
                              <ShowtimeTicketFace
                                time={showtime.time}
                                colors={colors}
                              />
                            );
                            return (
                              <div key={key} className="details-showtime-slot">
                                {href ? (
                                  <a
                                    className="details-showtime-card details-showtime-card--link"
                                    href={href}
                                    target="_blank"
                                    rel="noreferrer"
                                    onClick={() =>
                                      recordTicketLinkClick({
                                        tmdbId: movie.tmdbId,
                                        title: movie.title,
                                        city: location,
                                        cinema,
                                        screeningDate: day.date,
                                        screeningTime: showtime.time,
                                        screeningTech: showtime.screeningTech,
                                        screeningType: showtime.screeningType,
                                        dubLanguage: showtime.dubLanguage,
                                      })
                                    }
                                    aria-label={`${t("Open")} ${label}`}
                                  >
                                    {ticket}
                                  </a>
                                ) : (
                                  <span
                                    className="details-showtime-card"
                                    aria-label={`${label}, ${t("ticket link unavailable")}`}
                                  >
                                    {ticket}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </section>
          ))
        ) : (
          <div className="details-empty-state all-showtimes-empty-state">
            <div className="details-empty-state-panel">
              <p className="details-empty-state-title">
                {t("No cinematheque showtimes listed in")} {cityName(location)}
              </p>
            </div>
          </div>
        )}
      </section>

      {detailMovie ? (
        <CinemathequeMovieDialog
          movie={detailMovie}
          returnFocusRef={detailTriggerRef}
          focusTrailer={resumeTrailerTrigger}
          sources={sources}
          onClose={() => setDetailMovie(null)}
          onOpenTrailer={(id) => {
            setDetailMovie(null);
            setOpenTrailerMovieId(id);
          }}
        />
      ) : null}

      <MovieTrailerModal
        movieTitle={openTrailerMovie ? movieTitle(openTrailerMovie) : ""}
        embedUrl={openTrailerEmbedUrl}
        isOpen={Boolean(openTrailerMovie && openTrailerEmbedUrl)}
        triggerRef={detailTriggerRef}
        onClose={() => {
          setOpenTrailerMovieId(null);
          setResumeTrailerTrigger(true);
          setDetailMovie(openTrailerMovie ?? null);
        }}
      />
    </section>
  );
}

function CinemathequeMovieDialog({
  movie,
  sources,
  onClose,
  onOpenTrailer,
  returnFocusRef,
  focusTrailer,
}: {
  movie: Movie;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
  focusTrailer: boolean;
  sources: Parameters<typeof getMetricDisplays>[1];
  onClose: () => void;
  onOpenTrailer: (id: string) => void;
}) {
  const { movieTitle, t } = useLocale();
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const returnFocus = returnFocusRef.current;
    if (dialog && typeof dialog.showModal === "function") dialog.showModal();
    else dialog?.setAttribute("open", "");
    if (focusTrailer)
      dialog
        ?.querySelector<HTMLButtonElement>(".details-trailer-launch")
        ?.focus();
    return () => {
      returnFocus?.focus();
    };
  }, [focusTrailer, returnFocusRef]);
  const info = [...getMovieInfoParts(movie), ...movie.genres];
  const trailer = getTrailerEmbedUrl(movie.trailerKey);
  return (
    <dialog
      className="cinematheques-dialog"
      aria-label={`${movieTitle(movie)} ${t("details")}`}
      ref={dialogRef}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="cinematheques-dialog-content">
        <button
          className="cinematheques-dialog-close"
          type="button"
          onClick={onClose}
          aria-label={t("Close movie details")}
          autoFocus
        >
          ×
        </button>
        <h2>{movieTitle(movie)}</h2>
        {info.length ? <p>{info.join(" · ")}</p> : null}
        <MovieMetricsRow
          movie={movie}
          metrics={getMetricDisplays(movie, sources)}
          trailerEmbedUrl={trailer}
          onTrailerClick={
            trailer ? () => onOpenTrailer(movie.tmdbId) : undefined
          }
        />
      </div>
    </dialog>
  );
}
