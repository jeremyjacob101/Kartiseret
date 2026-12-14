import { type CSSProperties, type MouseEventHandler, type RefObject, type ReactNode, useRef } from "react";
import { type Movie, type ShowtimeEntry, type TheaterShowtimes } from "../../data/movieCatalog";
import { getDubBadge, getScreeningTypeBadgeLabel, type MetricDisplay } from "./showtimeUtils";
import { getCompactTheaterName, getTheaterTheme, type TheaterTheme } from "./theaterTheme";
import { findCinemaIdentityForScreening } from "@kartiseret/contracts/cinema-identities";
import { useUserPreferencesStore } from "../../stores/userPreferencesStore";
import { getShowtimeBookingLink } from "../../data/showtimeBookingLink";
import { recordWalletShowtimeClick } from "../../data/walletTickets";
import { recordTicketLinkClick } from "../../data/ticketLinkClicks";
import { CinemaRouteLink } from "../../routing/CinemaRouteLink";
import { getShowtimeTechLabel } from "./showtimeTechLabels";
import { useModalFocus } from "../../hooks/useModalFocus";
import { ShowtimeBadges } from "./ShowtimeBadges";
import { useLocale } from "../../i18n/locale";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import "./ShowtimeShared.css";

export function ShowtimeTicketFace({
  time,
  colors,
  children,
}: {
  time: string;
  colors: TheaterTheme;
  children?: ReactNode;
}) {
  const showtimePillClassName = ["details-time-pill", colors.pillClassName]
    .filter(Boolean)
    .join(" ");
  const showtimeCardStyle = colors.pillClassName
    ? undefined
    : ({
        "--details-showtime-pill-background":
          colors.pillBackground ??
          `linear-gradient(180deg, color-mix(in srgb, ${colors.accent} 88%, white 12%), color-mix(in srgb, ${colors.accent} 72%, black 28%))`,
      } as CSSProperties);
  return (
    <span className="details-time-card-shell">
      <span className={showtimePillClassName} style={showtimeCardStyle}>
        {children}
        <span className="details-time-pill-label">{time}</span>
      </span>
    </span>
  );
}

function renderShowtimeCard(
  movieTitle: string,
  movieTmdbId: string,
  userId: string | null,
  city: string,
  screeningDate: string,
  theater: string,
  showtime: ShowtimeEntry,
  colors: TheaterTheme,
  href: string | null,
  localizedTitle: string,
  t: (text: string) => string,
) {
  const showtimeTech = getShowtimeTechLabel(showtime.screeningTech);
  const badge = getDubBadge(showtime.dubLanguage);
  const dub = badge && { ...badge, label: t(badge.label) };
  const type = getScreeningTypeBadgeLabel(showtime.screeningType);
  const screeningType = type && t(type);
  const showtimeCardClassName = [
    "details-showtime-card",
    href ? "details-showtime-card--link" : null,
  ]
    .filter(Boolean)
    .join(" ");
  const showtimeLabel = [
    `${t("Open")} ${localizedTitle} ${showtime.time} ${t("showtime at")} ${t(theater)}`,
    showtimeTech && t(showtimeTech),
    screeningType,
    dub?.label,
  ]
    .filter(Boolean)
    .join(", ");
  const showtimeBody = (
    <>
      {showtimeTech ? (
        <span className="details-showtime-tech" aria-hidden="true">
          {t(showtimeTech)}
        </span>
      ) : null}

      <ShowtimeTicketFace time={showtime.time} colors={colors}>
        <ShowtimeBadges dub={dub} screeningType={screeningType} />
      </ShowtimeTicketFace>
    </>
  );

  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={() => {
        const time = showtime.time.match(/^([01]\d|2[0-3]):[0-5]\d/)?.[0];
        recordTicketLinkClick({
          tmdbId: movieTmdbId,
          title: movieTitle,
          city,
          cinema: theater,
          screeningDate,
          screeningTime: time ?? showtime.time,
          screeningTech: showtime.screeningTech,
          screeningType: showtime.screeningType,
          dubLanguage: showtime.dubLanguage,
        });
        if (!time) return;
        recordWalletShowtimeClick(userId, {
          tmdbId: movieTmdbId,
          title: movieTitle,
          city,
          cinema: theater,
          screeningDate,
          screeningTime: time,
        });
      }}
      className={showtimeCardClassName}
      aria-label={showtimeLabel}
    >
      {showtimeBody}
    </a>
  ) : (
    <span className={showtimeCardClassName} aria-label={showtimeLabel}>
      {showtimeBody}
    </span>
  );
}

type MovieMetricsRowProps = {
  movie: Movie;
  metrics: readonly MetricDisplay[];
  trailerEmbedUrl: string | null;
  onTrailerClick?: MouseEventHandler<HTMLButtonElement>;
  className?: string;
  metadata?: ReactNode;
};

export function MovieMetricsRow({
  movie,
  metrics,
  trailerEmbedUrl,
  onTrailerClick,
  className,
  metadata,
}: MovieMetricsRowProps) {
  const { t, movieTitle } = useLocale();
  const hasTrailerLaunch = Boolean(trailerEmbedUrl) && Boolean(onTrailerClick);
  const hasMetrics = metrics.length > 0;

  if (!metadata && !hasTrailerLaunch && !hasMetrics) {
    return null;
  }

  return (
    <div
      className={["details-metrics-row", className].filter(Boolean).join(" ")}
    >
      {metadata}
      {hasTrailerLaunch ? (
        <button
          type="button"
          className="details-trailer-launch details-trailer-launch--metrics"
          aria-label={`${t("Watch")} ${movieTitle(movie)} ${t("trailer")}`}
          onClick={onTrailerClick}
        >
          <img
            src="/logos/youtube.svg"
            alt=""
            className="details-trailer-launch-logo"
            width={28}
            height={20}
            decoding="async"
          />
        </button>
      ) : null}

      {hasTrailerLaunch && hasMetrics ? (
        <span className="details-metrics-divider" aria-hidden="true" />
      ) : null}

      {hasMetrics ? (
        <div className="details-metrics">
          {metrics.map((metric) => (
            <div key={metric.key} className="details-metric">
              <div className="details-metric-marker">
                {metric.href ? (
                  <a
                    href={metric.href}
                    target="_blank"
                    rel="noreferrer"
                    className="details-metric-link"
                    aria-label={metric.linkAriaLabel}
                  >
                    <img
                      src={metric.logoSrc}
                      alt=""
                      className={metric.logoClassName}
                      decoding="async"
                    />
                  </a>
                ) : (
                  <img
                    src={metric.logoSrc}
                    alt=""
                    className={metric.logoClassName}
                    decoding="async"
                  />
                )}
              </div>
              <strong>
                <span className="visually-hidden">{metric.ariaLabel}</span>
                <span aria-hidden="true">{metric.value}</span>
              </strong>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type MovieTrailerModalProps = {
  movieTitle: string;
  embedUrl: string | null;
  isOpen: boolean;
  triggerRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
};

export function MovieTrailerModal({
  movieTitle,
  embedUrl,
  isOpen,
  triggerRef,
  onClose,
}: MovieTrailerModalProps) {
  const { t } = useLocale();
  const trailerLabel = `${movieTitle} ${t("trailer")}`;

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useModalFocus(isOpen && Boolean(embedUrl), dialogRef, triggerRef, onClose);

  if (!(isOpen && embedUrl) || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      className="movie-trailer-modal"
      data-movie-scroller-detail-overlay="true"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="movie-trailer-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={trailerLabel}
      >
        <button
          type="button"
          ref={closeRef}
          className="movie-trailer-modal-close"
          aria-label={t("Close trailer")}
          onClick={onClose}
        >
          <X size={20} strokeWidth={2.6} />
        </button>
        <div className="movie-trailer-modal-frame">
          <iframe
            src={`${embedUrl}&autoplay=1`}
            title={trailerLabel}
            loading="eager"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
        {/* The embedded player handles its own Tab events. Catch focus as it exits. */}
        <span
          className="visually-hidden"
          data-modal-focus-guard=""
          tabIndex={0}
          onFocus={() => closeRef.current?.focus()}
        />
      </div>
    </div>,
    document.body,
  );
}

type ShowtimeTheatersProps = {
  movie: Movie;
  theaters: readonly TheaterShowtimes[];
  city?: string;
  compactTheaterNames?: boolean;
  verifiedCinemaIds?: ReadonlySet<string>;
  screeningDate: string;
};

export function ShowtimeTheaters({
  movie,
  theaters,
  city,
  compactTheaterNames,
  verifiedCinemaIds,
  screeningDate,
}: ShowtimeTheatersProps) {
  const userId = useUserPreferencesStore((state) => state.user?.id ?? null);
  const defaultCity = useUserPreferencesStore(
    (state) => state.preferences.location,
  );
  const screeningCity = city ?? defaultCity;
  const { language, movieTitle, t } = useLocale();
  return (
    <div className="details-theaters showtime-theaters">
      {theaters.map((theater, theaterIndex) => {
        const colors = getTheaterTheme(theater.theater, theaterIndex, city);
        const cinema = verifiedCinemaIds
          ? findCinemaIdentityForScreening(screeningCity, theater.theater)
          : null;

        return (
          <section className="details-theater" key={theater.theater}>
            <div className="details-theater-name">
              <span
                className="details-theater-dot"
                style={{
                  backgroundColor: colors.accent,
                  boxShadow: `0 0 18px ${colors.glow}`,
                }}
              />
              {cinema && verifiedCinemaIds?.has(cinema.id) ? (
                <CinemaRouteLink
                  className="details-cinema-link"
                  cinemaId={cinema.id}
                >
                  {t(theater.theater)}
                </CinemaRouteLink>
              ) : (
                <span>
                  {t(
                    compactTheaterNames
                      ? getCompactTheaterName(theater.theater)
                      : theater.theater,
                  )}
                </span>
              )}
            </div>

            <div className="details-time-grid">
              {theater.showtimes.map((showtime) => {
                const showtimeTech = getShowtimeTechLabel(
                  showtime.screeningTech,
                );
                const dub = getDubBadge(showtime.dubLanguage);
                const showtimeSlotClassName = [
                  "details-showtime-slot",
                  showtimeTech ? "details-showtime-slot--with-tech" : null,
                  dub ? "details-showtime-slot--with-flag" : null,
                ]
                  .filter(Boolean)
                  .join(" ");
                const key = [
                  theater.theater,
                  showtime.time,
                  showtime.screeningTech,
                  showtime.screeningType,
                  showtime.dubLanguage ?? "original",
                ].join("-");

                return (
                  <div key={key} className={showtimeSlotClassName}>
                    {renderShowtimeCard(
                      movie.title,
                      movie.tmdbId,
                      userId,
                      screeningCity,
                      screeningDate,
                      theater.theater,
                      showtime,
                      colors,
                      getShowtimeBookingLink(showtime, language),
                      movieTitle(movie),
                      t,
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
