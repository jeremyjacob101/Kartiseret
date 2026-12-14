import { getShowtimesCityPath } from "@kartiseret/contracts/showtime-routes";
import { useUserPreferencesStore } from "../stores/userPreferencesStore";
import type { ReactNode } from "react";
import { Link } from "react-router";

// Save explicit city choices here. Visiting a shared URL or using history
// must never overwrite the visitor's preferred city.
export function ShowtimesCityLink({
  city,
  className,
  children,
}: {
  city: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      className={className}
      to={getShowtimesCityPath(city)}
      onClick={(event) => {
        if (
          !event.defaultPrevented &&
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          const { preferences, setLocationPreference } =
            useUserPreferencesStore.getState();
          if (preferences.location !== city) void setLocationPreference(city);
        }
      }}
    >
      {children}
    </Link>
  );
}
