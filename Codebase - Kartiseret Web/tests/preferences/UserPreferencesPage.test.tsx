import { useUserPreferencesStore } from "../../src/stores/userPreferencesStore";
import { UserPreferencesPage } from "../../src/components/UserPreferencesPage";
import type { RatingSource } from "../../src/prefs/definitions/ratingSources";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";

const { signOut } = vi.hoisted(() => ({ signOut: vi.fn() }));

vi.mock("../../src/lib/authClient", () => ({
  getAuthClient: () => ({
    signOut,
    getSession: async () => ({ data: { user: null }, error: null }),
    listAccounts: async () => ({ data: [], error: null }),
    useSession: { subscribe: () => () => {} },
  }),
}));
vi.mock("../../src/components/maps/loadCityLocationPicker", () => ({
  loadCityLocationPicker: async () => ({ CityLocationPicker: () => null }),
}));
vi.mock("../../src/components/UserMovieDisplayPreferences", () => ({
  UserMovieDisplayPreferences: () => null,
}));
vi.mock("../../src/components/UserTicketAlerts", () => ({
  UserTicketAlerts: () => null,
}));
vi.mock("../../src/components/PasswordSecurityForm", () => ({
  PasswordSecurityForm: () => null,
}));
vi.mock("../../src/components/DeleteAccountSection", () => ({
  DeleteAccountSection: () => null,
}));

afterEach(() => {
  useUserPreferencesStore.setState(
    useUserPreferencesStore.getInitialState(),
    true,
  );
});

describe("UserPreferencesPage", () => {
  it("opens Account from the header URL and reports sign-out errors", async () => {
    const user = userEvent.setup();
    useUserPreferencesStore.setState({
      user: { id: "user-a", email: "user@example.com" } as never,
    });
    signOut.mockResolvedValueOnce({ error: { message: "Session expired" } });

    render(
      <MemoryRouter initialEntries={["/user?tab=account"]}>
        <UserPreferencesPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: "Account" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.queryByRole("link", { name: "Back to Home" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Session expired");
  });

  it("starts compact and reveals showtime settings in their disclosures", async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <UserPreferencesPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: "User Preferences", level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Showtimes", level: 2 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change city" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      screen.queryByText("Changes save automatically"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Loading city map...")).not.toBeInTheDocument();
    expect(screen.getByText("All screening options shown")).toBeInTheDocument();

    const cinemas = screen.getByLabelText("Default cinemas");
    expect(cinemas).not.toHaveAttribute("open");
    expect(
      within(cinemas).getByRole("combobox", { name: "City" }),
    ).not.toBeVisible();
    within(cinemas)
      .getAllByRole("checkbox")
      .forEach((checkbox) => expect(checkbox).not.toBeVisible());

    await user.click(screen.getByText("My cinemas"));
    expect(within(cinemas).getByRole("combobox", { name: "City" })).toHaveValue(
      "Jerusalem",
    );
    expect(
      within(cinemas).getByRole("checkbox", {
        name: "Cinema City Jerusalem",
      }),
    ).toBeVisible();

    const filters = screen.getByLabelText("Default screening filters");
    await user.click(screen.getByText("My screening filters"));
    expect(
      within(filters).getAllByRole("button", { name: "All" }),
    ).toHaveLength(4);
    expect(
      within(filters).getByRole("button", { name: "Regular" }),
    ).toBeVisible();

    const categoryNav = screen.getByRole("navigation", {
      name: "Preference categories",
    });
    await user.click(
      within(categoryNav).getByRole("button", { name: "Discovery" }),
    );
    expect(
      screen.getByRole("heading", { name: "Discovery", level: 2 }),
    ).toBeInTheDocument();
    expect(
      within(categoryNav).getByRole("button", { name: "Discovery" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("group", { name: "Rating sources" })).toBeVisible();
  });

  it("toggles rating logos independently, including turning off all sources", async () => {
    const user = userEvent.setup();
    const saveSources = vi.fn(async (sources: readonly RatingSource[]) => {
      useUserPreferencesStore.setState((state) => ({
        preferences: { ...state.preferences, ratingSources: [...sources] },
      }));
      return true;
    });
    useUserPreferencesStore.setState({
      preferences: {
        ...useUserPreferencesStore.getState().preferences,
        ratingSources: ["imdbRating"],
      },
      loading: false,
      syncing: false,
      saveSources,
    });
    render(
      <MemoryRouter initialEntries={["/user?tab=discovery"]}>
        <UserPreferencesPage />
      </MemoryRouter>,
    );

    const group = within(screen.getByRole("group", { name: "Rating sources" }));
    expect(group.queryByRole("checkbox")).not.toBeInTheDocument();
    const buttons = group.getAllByRole("button");
    expect(buttons).toHaveLength(5);
    for (const button of buttons) {
      expect(button).toHaveAccessibleName();
      expect(button).toHaveTextContent(/^$/);
      expect(within(button).getByRole("presentation")).toBeVisible();
    }
    const imdb = group.getByRole("button", { name: "IMDb", pressed: true });
    const audience = group.getByRole("button", {
      name: "Rotten Tomatoes Audience",
      pressed: false,
    });
    await user.click(audience);
    expect(saveSources).toHaveBeenLastCalledWith([
      "imdbRating",
      "rtAudienceRating",
    ]);
    expect(audience).toHaveAttribute("aria-pressed", "true");
    await user.keyboard(" ");
    expect(saveSources).toHaveBeenLastCalledWith(["imdbRating"]);
    expect(audience).toHaveAttribute("aria-pressed", "false");
    await user.click(imdb);
    expect(saveSources).toHaveBeenLastCalledWith([]);
    expect(group.getAllByRole("button", { pressed: false })).toHaveLength(5);
  });

  it("saves the preference to hide Re-Releases from the three listings", async () => {
    const user = userEvent.setup();
    const state = useUserPreferencesStore.getState();
    const saveHideReReleases = vi.fn(async (hide: boolean) => {
      useUserPreferencesStore.setState((current) => ({
        preferences: { ...current.preferences, hideReReleases: hide },
      }));
      return true;
    });
    useUserPreferencesStore.setState({
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        email: "qa@example.test",
      },
      preferences: { ...state.preferences, hideReReleases: false },
      syncing: false,
      saveHideReReleases,
    });

    render(
      <MemoryRouter>
        <UserPreferencesPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: "Discovery" }));

    const checkbox = screen.getByRole("switch", {
      name: /hide re-releases/i,
    });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);

    expect(saveHideReReleases).toHaveBeenCalledWith(true);
    expect(checkbox).toBeChecked();
  });

  it("saves default showtime filters and excluded cinemas", async () => {
    const user = userEvent.setup();
    const state = useUserPreferencesStore.getState();
    const saveShowtimePreferences = vi.fn(async (showtimePreferences) => {
      useUserPreferencesStore.setState((current) => ({
        preferences: { ...current.preferences, showtimePreferences },
      }));
      return true;
    });
    useUserPreferencesStore.setState({
      user: {
        id: "00000000-0000-4000-8000-000000000001",
        email: "qa@example.test",
      },
      preferences: { ...state.preferences },
      loading: false,
      syncing: false,
      saveShowtimePreferences,
    });

    render(
      <MemoryRouter>
        <UserPreferencesPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByText("My screening filters"));
    const hebrew = screen.getByRole("button", { name: "Hebrew" });
    expect(hebrew).toHaveAttribute("aria-pressed", "true");
    await user.click(hebrew);

    expect(saveShowtimePreferences).toHaveBeenCalledWith(
      expect.objectContaining({
        screeningFilters: expect.objectContaining({
          unchecked: expect.objectContaining({ dubLanguage: ["Hebrew"] }),
        }),
      }),
    );
    expect(hebrew).toHaveAttribute("aria-pressed", "false");

    await user.click(screen.getByText("My cinemas"));
    const jerusalemCinema = screen.getByRole("checkbox", {
      name: "Cinema City Jerusalem",
    });
    await user.click(jerusalemCinema);
    expect(saveShowtimePreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ excludedCinemaIds: ["aK90TvH244M7"] }),
    );
  });
});
