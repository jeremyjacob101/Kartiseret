import { copyShowtimePreferences, DEFAULT_SHOWTIME_PREFERENCES, normalizeShowtimePreferences, type ShowtimePreferences } from "@kartiseret/contracts/showtime-preferences";
import { useUserPreferencesStore } from "../../stores/userPreferencesStore";
import type { ShowtimeFilterState } from "./showtimeFilters";
import { useCallback, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";

type ShowtimeViewSession = {
  identity: string;
  viewKey: string;
  ready: boolean;
  value: ShowtimePreferences;
};

export function useShowtimeViewPreferences(viewKey: string) {
  const {
    userId,
    loading,
    loadError,
    error,
    retryPreferenceLoad,
    preferences,
    location,
    setLocation,
  } = useUserPreferencesStore(
    useShallow((state) => ({
      userId: state.user?.id ?? null,
      loading: state.loading && !state.documentDisplay,
      loadError: state.loadError && !state.documentDisplay,
      error: state.error,
      retryPreferenceLoad: state.retryPreferenceLoad,
      preferences: state.preferences.showtimePreferences,
      location: state.preferences.location,
      setLocation: state.setLocationPreference,
    })),
  );
  const identity = userId ?? "guest";
  const savedSnapshot = useMemo(
    () => copyShowtimePreferences(preferences),
    [preferences],
  );
  const [session, setSession] = useState<ShowtimeViewSession>(() => ({
    identity,
    viewKey,
    ready: !loading && !loadError,
    value: savedSnapshot,
  }));
  if (
    session.identity !== identity ||
    session.viewKey !== viewKey ||
    (!session.ready && !loading && !loadError)
  ) {
    setSession({
      identity,
      viewKey,
      ready: !loading && !loadError,
      value: savedSnapshot,
    });
  }
  const sessionMatches =
    session.identity === identity &&
    session.viewKey === viewKey &&
    session.ready;
  const value = sessionMatches ? session.value : savedSnapshot;

  const update = useCallback(
    (next: Partial<ShowtimePreferences>) => {
      setSession((current) => {
        const currentMatches =
          current.identity === identity &&
          current.viewKey === viewKey &&
          current.ready;
        const base = currentMatches ? current.value : savedSnapshot;
        const normalized = normalizeShowtimePreferences({
          screeningFilters: next.screeningFilters ?? base.screeningFilters,
          excludedCinemaIds: next.excludedCinemaIds ?? base.excludedCinemaIds,
        });
        return {
          identity,
          viewKey,
          ready: !loading && !loadError,
          value: normalized,
        };
      });
    },
    [identity, loadError, loading, savedSnapshot, viewKey],
  );

  const setScreeningFilters = useCallback(
    (screeningFilters: ShowtimeFilterState) => update({ screeningFilters }),
    [update],
  );
  const setExcludedCinemaIds = useCallback(
    (excludedCinemaIds: readonly string[]) =>
      update({ excludedCinemaIds: [...excludedCinemaIds] }),
    [update],
  );
  const restoreDefaults = useCallback(
    () => update(preferences),
    [preferences, update],
  );
  const showEverything = useCallback(
    () =>
      update({
        screeningFilters: DEFAULT_SHOWTIME_PREFERENCES.screeningFilters,
        excludedCinemaIds: [],
      }),
    [update],
  );
  const retry = useCallback(() => {
    setSession((current) => ({ ...current, ready: false }));
    retryPreferenceLoad();
  }, [retryPreferenceLoad]);

  return {
    ...value,
    location,
    ready: !loading && !loadError && sessionMatches,
    loadError: loadError ? error : null,
    retry,
    setScreeningFilters,
    setExcludedCinemaIds,
    setLocation,
    restoreDefaults,
    showEverything,
  };
}
