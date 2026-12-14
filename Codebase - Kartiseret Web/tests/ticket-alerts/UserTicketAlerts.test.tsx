import { comingSoonDateWatchQueryKeys } from "../../src/data/comingSoonDateWatches";
import { DEFAULT_TICKET_ALERT_CRITERIA } from "@kartiseret/contracts/private-data";
import { letterboxdSourceQueryKeys } from "../../src/data/letterboxdSources";
import { UserTicketAlerts } from "../../src/components/UserTicketAlerts";
import { movieCatalogQueryKeys } from "../../src/data/movieCatalog";
import { ticketAlertQueryKeys } from "../../src/data/ticketAlerts";
import { render, screen, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "../../src/lib/queryClient";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";

const userId = "00000000-0000-4000-8000-000000000001";
const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../src/data/privateApi", () => ({ privateApiResponse: request }));

afterEach(() => queryClient.clear());

it("edits and removes only the selected movie's ticket alert", async () => {
  const user = userEvent.setup();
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

  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <UserTicketAlerts userId={userId} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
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
  await user.click(
    panel.getByRole("checkbox", { name: "Use account notification mode" }),
  );
  await user.click(
    panel.getByRole("radio", { name: /First in each selected city/ }),
  );
  await user.click(panel.getByRole("button", { name: "Save criteria" }));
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
