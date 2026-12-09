import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getCinemaDayDate, SHOWTIME_TIME_ZONE } from "@kartiseret/contracts/showtime-day";
import { setAppRenderInstant } from "../data/movieCatalog";

export type PublicRenderClock = {
  cinemaDate: string;
};

const PublicRenderClockContext = createContext<PublicRenderClock | null>(null);
const PublicRenderInstantContext = createContext<Date | null>(null);

function parseInstant(value: string | Date | undefined): Date {
  const parsed =
    value instanceof Date ? new Date(value) : new Date(value ?? NaN);
  return Number.isFinite(parsed.getTime()) ? parsed : new Date();
}

export function PublicRenderClockProvider({
  initialInstant,
  children,
}: {
  initialInstant?: string | Date;
  children: ReactNode;
}) {
  const [instant, setInstant] = useState(() => parseInstant(initialInstant));

  useEffect(() => {
    const refresh = () => {
      const currentInstant = new Date();
      setAppRenderInstant(currentInstant);
      setInstant(currentInstant);
    };
    refresh();
    const interval = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const cinemaDate = getCinemaDayDate(instant, SHOWTIME_TIME_ZONE);
  const value = useMemo(() => ({ cinemaDate }), [cinemaDate]);

  return (
    <PublicRenderClockContext.Provider value={value}>
      <PublicRenderInstantContext.Provider value={instant}>
        {children}
      </PublicRenderInstantContext.Provider>
    </PublicRenderClockContext.Provider>
  );
}

// oxlint-disable-next-line react/only-export-components
export function usePublicRenderClock(): PublicRenderClock {
  const clock = useContext(PublicRenderClockContext);
  if (clock) return clock;
  // oxlint-disable-next-line react/purity -- Consumers outside the provider fall back to the current cinema day.
  const instant = new Date();
  return {
    cinemaDate: getCinemaDayDate(instant, SHOWTIME_TIME_ZONE),
  };
}

// oxlint-disable-next-line react/only-export-components
export function usePublicRenderInstant(): Date {
  const instant = useContext(PublicRenderInstantContext);
  // oxlint-disable-next-line react/purity -- Standalone consumers use the current instant.
  return instant ?? new Date();
}
