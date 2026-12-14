import { useMovieDisplayPreferences } from "../contexts/MovieDisplayPreferencesContext";
import { comingSoonDateWatchesQueryOptions } from "../data/comingSoonDateWatches";
import { letterboxdSourcesQueryOptions } from "../data/letterboxdSources";
import { LetterboxdSourceWatchlist } from "./LetterboxdSourceWatchlist";
import { ComingSoonDateWatchlist } from "./ComingSoonDateWatchlist";
import { CalendarDays, ListVideo, Ticket } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import type { Movie } from "../data/movieCatalog";
import { useQuery } from "@tanstack/react-query";
import { useLocale } from "../i18n/locale";

export function MovieAlertTabs({
  userId,
  previewMovies,
  ticketCount,
  children,
}: {
  userId: string;
  previewMovies?: ReadonlyMap<string, Movie>;
  ticketCount: number;
  children: ReactNode;
}) {
  const { t, direction } = useLocale();
  const id = useId();
  const [selected, setSelected] = useState(0);
  const { preferencesById } = useMovieDisplayPreferences();
  const watchesQuery = useQuery({
    ...comingSoonDateWatchesQueryOptions(userId),
    select: (watches) =>
      watches.filter(
        (watch) => preferencesById.get(watch.tmdbId)?.treatment !== "remove",
      ),
  });
  const sourcesQuery = useQuery(letterboxdSourcesQueryOptions(userId));
  const tabs = [
    {
      label: t("Tickets"),
      icon: Ticket,
      count: ticketCount,
      heading: t("Ticket alerts"),
      hint: t("When tickets go on sale"),
      content: children,
    },
    {
      label: t("Dates"),
      icon: CalendarDays,
      count: watchesQuery.data?.length,
      heading: t("Release dates"),
      hint: t("When an Israeli release date is announced"),
      content: (
        <ComingSoonDateWatchlist
          userId={userId}
          watchesQuery={watchesQuery}
          previewMovies={previewMovies}
        />
      ),
    },
    {
      label: t("Letterboxd"),
      icon: ListVideo,
      count: sourcesQuery.data?.length,
      heading: t("Letterboxd lists"),
      hint: t("Dates and tickets for films on your lists"),
      content: (
        <LetterboxdSourceWatchlist
          userId={userId}
          sourcesQuery={sourcesQuery}
          previewMovies={previewMovies}
        />
      ),
    },
  ];

  return (
    <>
      <div
        className="prefs-alert-tabs"
        role="tablist"
        aria-label={t("Movie alerts")}
      >
        {tabs.map(({ label, icon: Icon, count }, index) => (
          <button
            key={index}
            type="button"
            role="tab"
            id={`${id}-tab-${index}`}
            aria-selected={index === selected}
            aria-controls={`${id}-panel-${index}`}
            tabIndex={index === selected ? 0 : -1}
            onClick={() => setSelected(index)}
            onKeyDown={(event) => {
              const forward = direction === "rtl" ? "ArrowLeft" : "ArrowRight";
              const backward = direction === "rtl" ? "ArrowRight" : "ArrowLeft";
              let next: number;
              switch (event.key) {
                case forward:
                  next = (index + 1) % tabs.length;
                  break;
                case backward:
                  next = (index + tabs.length - 1) % tabs.length;
                  break;
                case "Home":
                  next = 0;
                  break;
                case "End":
                  next = tabs.length - 1;
                  break;
                default:
                  return;
              }
              event.preventDefault();
              setSelected(next);
              document.getElementById(`${id}-tab-${next}`)?.focus();
            }}
          >
            <Icon size={20} aria-hidden="true" />
            <span>
              {label}
              {count ? ` (${count})` : ""}
            </span>
          </button>
        ))}
      </div>
      {/* Keep each panel mounted so searches and unsaved criteria survive tab changes. */}
      {tabs.map(({ heading, hint, content }, index) => (
        <div
          key={index}
          role="tabpanel"
          className="prefs-alert-panel"
          id={`${id}-panel-${index}`}
          aria-labelledby={`${id}-tab-${index}`}
          hidden={index !== selected}
          tabIndex={0}
        >
          <h3>{heading}</h3>
          <p className="prefs-alert-hint">{hint}</p>
          {content}
        </div>
      ))}
      {import.meta.env.DEV_TEST_ACCOUNT && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
            marginBottom: 12,
          }}
        >
          <small>
            {direction === "rtl"
              ? "נתוני דוגמה בלבד · לא יישלחו התראות"
              : "Local samples · No alerts sent"}
          </small>
          <button
            type="button"
            className="ticket-alert-select-all"
            onClick={async () =>
              (await import("../lib/localMovieAlerts")).resetLocalAlerts()
            }
          >
            {direction === "rtl" ? "איפוס דוגמאות" : "Reset samples"}
          </button>
        </div>
      )}
    </>
  );
}
