import { comingSoonDateWatchQueryKeys } from "../../src/data/comingSoonDateWatches";
import { DEFAULT_TICKET_ALERT_CRITERIA } from "@kartiseret/contracts/private-data";
import { letterboxdSourceQueryKeys } from "../../src/data/letterboxdSources";
import { UserTicketAlerts } from "../../src/components/UserTicketAlerts";
import { render, screen, within, waitFor } from "@testing-library/react";
import { movieCatalogQueryKeys } from "../../src/data/movieCatalog";
import { ticketAlertQueryKeys } from "../../src/data/ticketAlerts";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "../../src/lib/queryClient";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";

const userId = "00000000-0000-4000-8000-000000000001";
const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../src/data/privateApi", () => ({ privateApiResponse: request }));

afterEach(() => queryClient.clear());

function renderAlerts() {
  request.mockReset();
  const alerts = ["First movie", "Second movie"].map((
    deliveryTitle,
    index,
  ) => ({
    tmdbId: String(index + 1),
    deliveryTitle,
    deliveryDate: null,
    notifiedAt: null,
    createdAt: "2026-12-14T12:00:00Z",
    criteriaOverrides: {},
    completedCities: [],
  }));
  queryClient.setQueryData(ticketAlertQueryKeys.subscriptions(userId), alerts);
  queryClient.setQueryData(
    ticketAlertQueryKeys.preferences(userId),
    DEFAULT_TICKET_ALERT_CRITERIA,
  );
  queryClient.setQueryData(comingSoonDateWatchQueryKeys.titles(userId), []);
  queryClient.setQueryData(letterboxdSourceQueryKeys.list(userId), []);
  for (const mode of ["nowPlaying", "comingSoon"] as const) {
    queryClient.setQueryData(movieCatalogQueryKeys.collection(mode), {
      movies: [],
    });
  }

  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <UserTicketAlerts userId={userId} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return alerts;
}

it("edits and removes only the selected movie's ticket alert", async () => {
  const user = userEvent.setup();
  const alerts = renderAlerts();
  const edited = {
    ...alerts[1],
    criteriaOverrides: { notificationMode: "first_per_city" },
  };
  request
    .mockResolvedValueOnce({ data: { kind: "account", subscription: edited } })
    .mockResolvedValueOnce({
      data: { subscriptions: [alerts[0], edited], nextOffset: null },
    })
    .mockResolvedValueOnce({ data: { kind: "account", subscription: null } })
    .mockResolvedValueOnce({
      data: { subscriptions: [alerts[0]], nextOffset: null },
    });

  const panel = within(screen.getByRole("tabpanel"));
  const edit = panel.getByRole("button", {
    name: "Edit alert for Second movie",
    expanded: false,
  });
  expect(edit).toHaveTextContent(/^$/);
  await user.click(edit);
  expect(edit).toHaveAttribute("aria-expanded", "true");
  expect(
    panel.getByRole("button", { name: "Edit alert for First movie" }),
  ).toHaveAttribute("aria-expanded", "false");
  expect(
    panel.queryByRole("checkbox", { name: /Use account/ }),
  ).not.toBeInTheDocument();
  await user.click(
    panel.getByRole("radio", { name: /First in each selected city/ }),
  );
  expect(
    panel.queryByRole("button", { name: "Save criteria" }),
  ).not.toBeInTheDocument();
  expect(await panel.findByText(/· Watching Jerusalem$/)).toBeVisible();
  expect(request).toHaveBeenCalledWith(
    "/api/v1/ticket-alerts/2/criteria",
    expect.anything(),
    {
      method: "PATCH",
      userId,
      body: { criteriaOverrides: edited.criteriaOverrides },
    },
  );
  expect(panel.getByText(/· Watching$/)).toBeVisible();
  expect(
    await panel.findByRole("button", { name: "Use account defaults" }),
  ).toBeEnabled();
  await user.click(edit);
  expect(edit).toHaveAttribute("aria-expanded", "false");
  const remove = panel.getByRole("button", {
    name: "Cancel ticket alert for Second movie",
  });
  expect(remove).toHaveTextContent(/^$/);
  await user.click(remove);
  expect(await screen.findByRole("tab", { name: "Tickets (1)" })).toBeVisible();
  expect(
    panel.getByRole("button", { name: "Edit alert for First movie" }),
  ).toBeVisible();
  expect(panel.queryByText("Second movie")).not.toBeInTheDocument();
});

it("queues rapid default changes and rolls a failed save back to the last confirmed choice", async () => {
  const user = userEvent.setup();
  const alerts = renderAlerts();
  const first = {
    ...DEFAULT_TICKET_ALERT_CRITERIA,
    filters: { ...DEFAULT_TICKET_ALERT_CRITERIA.filters, showType: ["VIP"] },
  };
  let finishFirst!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishFirst = resolve;
  });
  request
    .mockImplementationOnce(async () => {
      await pending;
      return { data: { preferences: first } };
    })
    .mockResolvedValueOnce({
      data: { subscriptions: alerts, nextOffset: null },
    })
    .mockRejectedValueOnce(new Error("Could not save criteria"));

  const summary = screen.getByText("Ticket alert settings");
  await user.click(summary);
  const settings = within(summary.closest("details")!);
  const vip = settings.getByRole("button", { name: "VIP", pressed: true });
  const imax = settings.getByRole("button", { name: "IMAX", pressed: true });
  await user.click(vip);
  await user.click(imax);
  expect(vip).toHaveAttribute("aria-pressed", "false");
  expect(imax).toHaveAttribute("aria-pressed", "false");
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(
    "/api/v1/ticket-alerts/preferences",
    expect.anything(),
    { userId, method: "PATCH", body: first },
  );
  finishFirst();
  expect(await settings.findByRole("alert")).toHaveTextContent(
    "Could not save criteria",
  );
  expect(request).toHaveBeenLastCalledWith(
    "/api/v1/ticket-alerts/preferences",
    expect.anything(),
    {
      method: "PATCH",
      userId,
      body: {
        ...first,
        filters: { ...first.filters, screeningTech: ["IMAX"] },
      },
    },
  );
  await waitFor(() => expect(imax).toHaveAttribute("aria-pressed", "true"));
  expect(vip).toHaveAttribute("aria-pressed", "false");
});
