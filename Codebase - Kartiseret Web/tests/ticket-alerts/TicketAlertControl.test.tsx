import { preparePublicPagePreferenceState, PublicPreferencesSnapshotProvider, useUserPreferencesStore } from "../../src/stores/userPreferencesStore";
import { decodeStructuredShowtimeShareCode, getJerusalemCinemaDate } from "@kartiseret/contracts/showtime-links";
import { ticketTargetsQueryOptions, ticketAlertQueryKeys } from "../../src/data/ticketAlerts";
import { TicketAlertControl } from "../../src/components/scroller/TicketAlertControl";
import { DEFAULT_TICKET_ALERT_CRITERIA } from "@kartiseret/contracts/private-data";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translateHebrewText } from "../../src/i18n/hebrewDictionary";
import { act, render, screen, waitFor } from "@testing-library/react";
import { OPEN_AUTH_MENU_EVENT } from "../../src/lib/authMenu";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "../../src/lib/queryClient";
import { LocaleProvider } from "../../src/i18n/locale";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { sampleMovie } from "../fixtures";

const { getAuthClientMock } = vi.hoisted(() => ({
  getAuthClientMock: vi.fn(),
}));

vi.mock("../../src/lib/authClient", () => ({
  getAuthClient: getAuthClientMock,
}));

function createAuthFixture() {
  return {
    getSession: vi.fn(async () => ({
      data: { user: { id: "00000000-0000-4000-8000-000000000001" } },
      error: null,
    })),
  };
}

function renderControl() {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <TicketAlertControl movie={sampleMovie} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

let targets: { city: string; date: string; showtime: string }[];
const discoveries = vi.fn();
beforeEach(() => {
  targets = [];
  discoveries.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-16T12:00:00.000Z"));
  queryClient.clear();
  const storageValues = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storageValues.get(key) ?? null,
      setItem: (key: string, value: string) => storageValues.set(key, value),
      removeItem: (key: string) => storageValues.delete(key),
      clear: () => storageValues.clear(),
    },
  });
  useUserPreferencesStore.setState({
    user: null,
    loading: false,
    preferences: {
      ...useUserPreferencesStore.getState().preferences,
      location: "Jerusalem",
    },
  });
  getAuthClientMock.mockReturnValue(createAuthFixture());
  vi.stubGlobal("fetch", async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const pathname = new URL(String(input), "https://kartiseret.test").pathname;
    if (pathname.endsWith("/discover")) discoveries(input, init);
    const data = pathname.endsWith("/discover")
      ? { version: 2, targets }
      : pathname.endsWith("/public-routes/shares")
        ? { path: "/wxyz9876" }
        : pathname.endsWith("/public-routes/legacy")
          ? { path: "/share1234" }
          : pathname.endsWith("/ticket-alerts/preferences")
            ? { preferences: DEFAULT_TICKET_ALERT_CRITERIA }
            : pathname.includes("/ticket-alerts")
              ? init?.method === "POST"
                ? {
                    kind: "account",
                    subscription: {
                      tmdbId: "101",
                      createdAt: "2026-09-16T12:00:00Z",
                      notifiedAt: null,
                      deliveryTitle: null,
                      deliveryDate: null,
                      criteriaOverrides: {},
                    },
                  }
                : { subscriptions: [], nextOffset: null }
              : { showtimes: [] };
    return new Response(JSON.stringify({ data, error: null }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "X-Kartiseret-Publication": "0",
      },
    });
  });
});

afterEach(() => {
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("TicketAlertControl", () => {
  it("communicates the preference-loading state without firing network queries", () => {
    useUserPreferencesStore.setState({ loading: true });
    renderControl();

    expect(
      screen.getByRole("button", { name: /Checking tickets/ }),
    ).toBeDisabled();
    expect(
      screen.getByText("Checking ticket availability."),
    ).toBeInTheDocument();
  });

  it.each(["guest", "account"])(
    "waits through the public snapshot and pending %s session before requesting targets",
    async (session) => {
      useUserPreferencesStore.setState({ loading: true });
      render(
        <MemoryRouter>
          <QueryClientProvider client={queryClient}>
            <PublicPreferencesSnapshotProvider
              snapshot={preparePublicPagePreferenceState()}
            >
              <TicketAlertControl movie={sampleMovie} />
            </PublicPreferencesSnapshotProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      );

      // The provider releases the server snapshot on the first animation frame.
      await act(async () => {
        await new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => resolve());
        });
      });
      expect(discoveries).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: /Checking tickets/ }),
      ).toBeDisabled();

      const user =
        session === "account"
          ? { id: "550e8400-e29b-41d4-a716-446655440000", email: null }
          : null;
      if (user) {
        queryClient.setQueryData(ticketAlertQueryKeys.preferences(user.id), {
          ...DEFAULT_TICKET_ALERT_CRITERIA,
          cities: ["Haifa"],
        });
        queryClient.setQueryData(
          ticketAlertQueryKeys.subscriptions(user.id),
          [],
        );
      }
      act(() => {
        useUserPreferencesStore.setState((state) => ({
          loading: false,
          user,
          preferences: { ...state.preferences, location: "Tel Aviv" },
        }));
      });
      await waitFor(() => expect(discoveries).toHaveBeenCalledTimes(1));
      expect(
        JSON.parse(discoveries.mock.calls[0]![1].body).alert.cities,
      ).toEqual([user ? "Haifa" : "Tel Aviv"]);
    },
  );

  it("sends only resolved criteria in the private body", async () => {
    renderControl();
    await screen.findByRole("button", { name: /Create an account/ });
    expect(discoveries).toHaveBeenCalledTimes(1);
    const [path, init] = discoveries.mock.calls[0]!;
    expect(path).toBe("/api/v2/ticket-availability/discover");
    expect(init).toMatchObject({
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
    expect(JSON.parse(init.body)).toEqual({
      kind: "status",
      client: "web",
      tmdbId: "101",
      fromDate: getJerusalemCinemaDate(),
      alert: { ...DEFAULT_TICKET_ALERT_CRITERIA, cities: ["Jerusalem"] },
    });
  });
  it.each([false, true])(
    "uses completed cities instead of current availability for a saved per-city alert (%s)",
    async (complete) => {
      const id = "550e8400-e29b-41d4-a716-446655440000";
      useUserPreferencesStore.setState({ user: { id } as never });
      const cities = ["Jerusalem", "Haifa"];
      queryClient.setQueryData(
        ticketAlertQueryKeys.preferences(id),
        DEFAULT_TICKET_ALERT_CRITERIA,
      );
      queryClient.setQueryData(ticketAlertQueryKeys.subscriptions(id), [
        {
          tmdbId: "101",
          createdAt: "2026-09-01T12:00:00Z",
          notifiedAt: null,
          criteriaOverrides: { cities, notificationMode: "first_per_city" },
          completedCities: complete ? cities : ["Jerusalem"],
        },
      ]);
      targets = [
        { city: "Haifa", date: getJerusalemCinemaDate(), showtime: "22:10" },
      ];
      renderControl();
      if (complete) {
        expect(
          await screen.findByRole("link", { name: "View showtimes" }),
        ).toBeInTheDocument();
        expect(
          JSON.parse(discoveries.mock.calls[0]![1].body).alert.cities,
        ).toEqual(cities);
      } else {
        expect(
          await screen.findByRole("button", { name: /Cancel ticket alert/ }),
        ).toBeInTheDocument();
        expect(discoveries).not.toHaveBeenCalled();
      }
    },
  );
  it.each([false, true])(
    "requires every requested city before creating an unsaved per-city link (%s)",
    async (complete) => {
      const id = "550e8400-e29b-41d4-a716-446655440000";
      useUserPreferencesStore.setState({ user: { id } as never });
      queryClient.setQueryData(ticketAlertQueryKeys.preferences(id), {
        ...DEFAULT_TICKET_ALERT_CRITERIA,
        notificationMode: "first_per_city",
        cities: ["Haifa", "Jerusalem"],
      });
      queryClient.setQueryData(ticketAlertQueryKeys.subscriptions(id), []);
      targets = [
        {
          city: "Jerusalem",
          date: getJerusalemCinemaDate(),
          showtime: "23:59",
        },
      ];
      if (complete) targets.push({ ...targets[0]!, city: "Haifa" });
      renderControl();
      if (complete) {
        const link = await screen.findByRole("link", {
          name: "View showtimes",
        });
        expect(
          decodeStructuredShowtimeShareCode(link.getAttribute("href")!.slice(1))
            ?.city,
        ).toBe("Haifa");
      } else
        expect(
          await screen.findByRole("button", { name: /Notify me/ }),
        ).toBeInTheDocument();
    },
  );
  it.each([404, 429, 500, 200, 501])(
    "only falls back for an explicitly unsupported version (%i)",
    async (status) => {
      const criteria = {
        ...DEFAULT_TICKET_ALERT_CRITERIA,
        cities: ["Jerusalem" as const],
      };
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              data: null,
              error: {
                code: status === 501 ? "unsupported_version" : "not_found",
                message: "Missing film",
              },
            }),
            { status },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ data: { showtimes: [] }, error: null }),
            { headers: { "X-Kartiseret-Publication": "0" } },
          ),
        );
      vi.stubGlobal("fetch", fetch);
      const operation = queryClient.fetchQuery({
        ...ticketTargetsQueryOptions("101", null, criteria),
        retry: false,
      });
      if (status === 501) {
        await expect(operation).resolves.toEqual([]);
        expect(fetch.mock.calls[1]![0]).toContain(
          "/api/v1/ticket-availability?",
        );
      } else {
        await expect(operation).rejects.toBeDefined();
        expect(fetch).toHaveBeenCalledTimes(1);
      }
    },
  );
  it("prioritizes live ticket availability over alert controls", async () => {
    const date = getJerusalemCinemaDate();
    targets = [{ city: "Jerusalem", date, showtime: "23:59" }];
    renderControl();

    const link = await screen.findByRole("link", { name: "View showtimes" });
    const shareCode = link.getAttribute("href")?.slice(1) ?? "";
    expect(shareCode).toHaveLength(10);
    expect(decodeStructuredShowtimeShareCode(shareCode)).toMatchObject({
      movieCode: "Ab1",
      city: "Jerusalem",
      date,
      filterMask: 0,
    });
    expect(
      screen.getByText("Tickets are available in Jerusalem."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Notify me/ }),
    ).not.toBeInTheDocument();
  });

  it("localizes the available-ticket action and uses the Hebrew city and URL", async () => {
    const date = getJerusalemCinemaDate();
    targets = [{ city: "Jerusalem", date, showtime: "23:59" }];
    const { unmount } = render(
      <LocaleProvider
        initialLanguage="he"
        initialHebrewTranslator={translateHebrewText}
      >
        <QueryClientProvider client={queryClient}>
          <TicketAlertControl movie={sampleMovie} />
        </QueryClientProvider>
      </LocaleProvider>,
    );
    try {
      const link = await screen.findByRole("link", { name: "צפייה בהקרנות" });
      expect(link.getAttribute("href")).toMatch(/^\/he\/[A-Za-z0-9]{10}$/);
      expect(screen.getByText("יש כרטיסים זמינים בירושלים.")).toBeVisible();
    } finally {
      unmount();
      document.documentElement.lang = "en";
      document.documentElement.dir = "ltr";
    }
  });

  it("directs logged-out users to account auth instead of a guest alert form", async () => {
    const user = userEvent.setup();
    const authMenuRequest = vi.fn();
    window.addEventListener(OPEN_AUTH_MENU_EVENT, authMenuRequest);
    renderControl();
    try {
      await user.click(
        await screen.findByRole("button", {
          name: /Create an account to get a ticket alert/,
        }),
      );

      expect(authMenuRequest).toHaveBeenCalledTimes(1);
      expect(
        screen.getByText(
          "Create an account or log in to receive a ticket alert.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByLabelText("Email for this alert"),
      ).not.toBeInTheDocument();
    } finally {
      window.removeEventListener(OPEN_AUTH_MENU_EVENT, authMenuRequest);
    }
  });

  it("renders already-notified account alerts as terminal and disabled", async () => {
    const userId = "550e8400-e29b-41d4-a716-446655440000";
    useUserPreferencesStore.setState({
      user: { id: userId } as never,
    });
    const date = getJerusalemCinemaDate();
    queryClient.setQueryData(ticketAlertQueryKeys.subscriptions(userId), [
      {
        tmdbId: "101",
        createdAt: "2026-09-01T12:00:00Z",
        notifiedAt: "2026-09-15T12:00:00Z",
        deliveryTitle: "Sample Movie",
        deliveryDate: date,
        criteriaOverrides: {},
      },
    ]);
    queryClient.setQueryData(
      ticketAlertQueryKeys.preferences(userId),
      DEFAULT_TICKET_ALERT_CRITERIA,
    );
    renderControl();

    expect(
      await screen.findByRole("button", { name: "Alert sent" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "Your selected ticket availability alerts are complete.",
      ),
    ).toBeInTheDocument();
  });
});
