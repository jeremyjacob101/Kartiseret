import { useShowtimeViewPreferences } from "../../src/components/showtimes/useShowtimeViewPreferences";
import { DEFAULT_SHOWTIME_PREFERENCES } from "@kartiseret/contracts/showtime-preferences";
import { useUserPreferencesStore } from "../../src/stores/userPreferencesStore";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const savedPreferences = {
  screeningFilters: {
    version: 3 as const,
    unchecked: {
      showType: [],
      screenFormat: [],
      screeningTech: [],
      dubLanguage: ["Hebrew"],
    },
  },
  excludedCinemaIds: ["aK90TvH244M7"],
};

function installAccountPreferences(
  showtimePreferences = savedPreferences,
  location: "Jerusalem" | "Tel Aviv" = "Jerusalem",
) {
  useUserPreferencesStore.setState((current) => ({
    user: {
      id: "00000000-0000-4000-8000-000000000001",
      email: "qa@example.test",
    },
    loading: false,
    loadError: false,
    preferences: {
      ...current.preferences,
      location,
      showtimePreferences,
    },
    saveShowtimePreferences: vi.fn(async () => true),
  }));
}

afterEach(() => {
  useUserPreferencesStore.setState(
    useUserPreferencesStore.getInitialState(),
    true,
  );
});

describe("showtime view preferences", () => {
  it("follows the saved city immediately but keeps filters local until reopening", async () => {
    installAccountPreferences();
    const { result, unmount } = renderHook(() =>
      useShowtimeViewPreferences("all-showtimes"));

    const movie = renderHook(() => useShowtimeViewPreferences("movie:101"));
    expect(result.current.ready).toBe(true);
    const saveLocation = vi.fn(async (location: string) => {
      useUserPreferencesStore.setState((state) => ({
        preferences: { ...state.preferences, location },
      }));
      return true;
    });
    act(() => {
      useUserPreferencesStore.setState({ setLocationPreference: saveLocation });
    });
    await act(async () => {
      await result.current.setLocation("Haifa");
      result.current.setScreeningFilters({
        version: 3,
        unchecked: {
          showType: [],
          screenFormat: ["3D"],
          screeningTech: [],
          dubLanguage: ["French"],
        },
      });
      result.current.setExcludedCinemaIds([]);
    });

    expect(saveLocation).toHaveBeenCalledExactlyOnceWith("Haifa");
    expect(
      useUserPreferencesStore.getState().saveShowtimePreferences,
    ).not.toHaveBeenCalled();
    expect(result.current.location).toBe("Haifa");
    expect(movie.result.current.location).toBe("Haifa");
    expect(movie.result.current.screeningFilters).toEqual(
      savedPreferences.screeningFilters,
    );
    expect(movie.result.current.excludedCinemaIds).toEqual(
      savedPreferences.excludedCinemaIds,
    );
    expect(result.current.screeningFilters.unchecked).toEqual({
      showType: [],
      screenFormat: ["3D"],
      screeningTech: [],
      dubLanguage: ["French"],
    });
    expect(result.current.excludedCinemaIds).toEqual([]);

    act(() => {
      useUserPreferencesStore.setState((current) => ({
        preferences: {
          ...current.preferences,
          location: "Tel Aviv",
          showtimePreferences: DEFAULT_SHOWTIME_PREFERENCES,
        },
      }));
    });

    expect(result.current.location).toBe("Tel Aviv");
    expect(result.current.screeningFilters.unchecked.dubLanguage).toEqual([
      "French",
    ]);

    unmount();
    const reopened = renderHook(() =>
      useShowtimeViewPreferences("all-showtimes"));

    expect(reopened.result.current.location).toBe("Tel Aviv");
    expect(
      reopened.result.current.screeningFilters.unchecked.dubLanguage,
    ).toEqual([]);
    expect(reopened.result.current.excludedCinemaIds).toEqual([]);
  });
});
