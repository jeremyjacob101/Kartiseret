import { DEFAULT_TICKET_ALERT_CRITERIA, type TicketAlertCriteria } from "@kartiseret/contracts/private-data";
import { TicketAlertCriteriaEditor } from "../../src/components/TicketAlertCriteriaEditor";
import { useUserPreferencesStore } from "../../src/stores/userPreferencesStore";
import { ALL_LOCATIONS } from "@kartiseret/contracts/preferences";
import { render, screen, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

function TestEditor(props: ComponentProps<typeof TicketAlertCriteriaEditor>) {
  const [value, setValue] = useState(props.value);
  return (
    <TicketAlertCriteriaEditor
      {...props}
      value={value}
      onSave={(next) => {
        setValue(next);
        props.onSave(next);
      }}
    />
  );
}

describe("TicketAlertCriteriaEditor", () => {
  it("saves account city selections and filter exclusions", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const value: TicketAlertCriteria = {
      notificationMode: "first_any_city",
      cities: ["Jerusalem"],
      filters: {
        showType: ["Premium"],
        screenFormat: [],
        screeningTech: [],
        dubLanguage: [],
      },
    };
    render(
      <TestEditor
        mode="defaults"
        value={value}
        defaults={value}
        onSave={onSave}
      />,
    );

    await user.click(screen.getByText("Choose cities"));
    await user.click(screen.getByRole("checkbox", { name: "Haifa" }));
    expect(
      screen.queryByRole("button", { name: "Save criteria" }),
    ).not.toBeInTheDocument();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      ...value,
      cities: ["Jerusalem", "Haifa"],
    });
    const types = within(screen.getByRole("group", { name: "Show type" }));
    const all = types.getByRole("button", { name: "All", pressed: false });
    await user.click(
      types.getByRole("button", { name: "Premium", pressed: false }),
    );
    expect(all).toHaveAttribute("aria-pressed", "true");

    expect(onSave).toHaveBeenCalledWith({
      notificationMode: "first_any_city",
      cities: ["Jerusalem", "Haifa"],
      filters: {
        showType: [],
        screenFormat: [],
        screeningTech: [],
        dubLanguage: [],
      },
    });
  });

  it("stores only fields changed for a title so other fields inherit", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const defaults: TicketAlertCriteria = {
      notificationMode: "first_any_city",
      cities: ["Haifa", "Jerusalem"],
      filters: {
        showType: ["Premium"],
        screenFormat: [],
        screeningTech: ["IMAX"],
        dubLanguage: [],
      },
    };
    render(
      <TestEditor
        mode="title"
        value={{}}
        defaults={defaults}
        onSave={onSave}
      />,
    );

    expect(
      screen.queryByRole("checkbox", { name: /Use account/ }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByText("Choose cities"));
    await user.click(screen.getByRole("checkbox", { name: "Haifa" }));

    expect(onSave).toHaveBeenCalledWith({ cities: ["Jerusalem"] });
    expect(defaults.cities).toEqual(["Haifa", "Jerusalem"]);
    await user.click(
      screen.getByRole("button", { name: "Use account defaults" }),
    );
    expect(screen.getByRole("checkbox", { name: "Haifa" })).toBeChecked();
    expect(onSave).toHaveBeenLastCalledWith({});
  });
  it("defaults to the preferred city and saves explicit all-city selection and notification mode", async () => {
    useUserPreferencesStore.setState((state) => ({
      preferences: { ...state.preferences, location: "Haifa" },
    }));
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <TestEditor
        mode="defaults"
        value={DEFAULT_TICKET_ALERT_CRITERIA}
        defaults={DEFAULT_TICKET_ALERT_CRITERIA}
        onSave={onSave}
      />,
    );
    expect(screen.getByRole("checkbox", { name: "Haifa" })).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Jerusalem" }),
    ).not.toBeChecked();
    await user.click(screen.getByText("Choose cities"));
    await user.click(
      screen.getByRole("radio", { name: /First in each selected city/ }),
    );
    await user.click(screen.getByRole("button", { name: "All cities" }));
    expect(onSave).toHaveBeenLastCalledWith({
      ...DEFAULT_TICKET_ALERT_CRITERIA,
      cities: [...ALL_LOCATIONS],
      notificationMode: "first_per_city",
    });
    await user.click(
      screen.getByRole("button", { name: "Use preferred city (Haifa)" }),
    );
    expect(onSave).toHaveBeenLastCalledWith({
      ...DEFAULT_TICKET_ALERT_CRITERIA,
      notificationMode: "first_per_city",
    });
    useUserPreferencesStore.setState((state) => ({
      preferences: { ...state.preferences, location: "Jerusalem" },
    }));
  });
  it("edits inherited filters directly and restores one group at a time", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const defaults = {
      ...DEFAULT_TICKET_ALERT_CRITERIA,
      filters: {
        ...DEFAULT_TICKET_ALERT_CRITERIA.filters,
        showType: ["Premium", "VIP"],
      },
    };
    render(
      <TestEditor
        mode="title"
        value={{}}
        defaults={defaults}
        onSave={onSave}
      />,
    );
    const showType = within(screen.getByRole("group", { name: "Show type" }));
    expect(showType.queryByText("Using account defaults")).toBeNull();
    const premium = showType.getByRole("button", {
      name: "Premium",
      pressed: false,
    });
    await user.click(premium);
    await user.click(screen.getByRole("button", { name: "3D", pressed: true }));
    expect(onSave).toHaveBeenLastCalledWith({
      filters: { showType: ["VIP"], screenFormat: ["3D"] },
    });
    const reset = { name: "Use account defaults" };
    await user.click(showType.getByRole("button", reset));
    expect(premium).toHaveAttribute("aria-pressed", "false");
    expect(onSave).toHaveBeenLastCalledWith({
      filters: { screenFormat: ["3D"] },
    });
    await user.click(screen.getByRole("button", reset));
    expect(onSave).toHaveBeenLastCalledWith({});
    await user.click(showType.getByRole("button", { name: "All" }));
    expect(onSave).toHaveBeenLastCalledWith({ filters: { showType: [] } });
    expect(defaults.filters.showType).toEqual(["Premium", "VIP"]);
  });

  it("toggles each filter column independently and keeps All in sync", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <TestEditor
        mode="title"
        value={{}}
        defaults={DEFAULT_TICKET_ALERT_CRITERIA}
        onSave={onSave}
      />,
    );
    expect(
      screen.getAllByRole("button", { name: "All", pressed: true }),
    ).toHaveLength(4);
    const format = within(screen.getByRole("group", { name: "Screen format" }));
    expect(format.queryByRole("checkbox")).not.toBeInTheDocument();
    const all = format.getByRole("button", { name: "All" });
    await user.click(all);
    expect(
      format.getByRole("button", { name: "2D", pressed: false }),
    ).toBeVisible();
    expect(
      format.getByRole("button", { name: "3D", pressed: false }),
    ).toBeVisible();
    await user.click(format.getByRole("button", { name: "2D" }));
    expect(all).toHaveAttribute("aria-pressed", "false");
    await user.click(all);
    expect(all).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "IMAX" }));
    await user.click(screen.getByRole("button", { name: "French" }));
    expect(onSave).toHaveBeenCalledWith({
      filters: {
        screenFormat: [],
        screeningTech: ["IMAX"],
        dubLanguage: ["French"],
      },
    });
  });

  it("stores a title mode override and can restore inheritance", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <TestEditor
        mode="title"
        value={{}}
        defaults={DEFAULT_TICKET_ALERT_CRITERIA}
        onSave={onSave}
      />,
    );
    await user.click(
      screen.getByRole("radio", { name: /First in each selected city/ }),
    );
    expect(onSave).toHaveBeenLastCalledWith({
      notificationMode: "first_per_city",
    });
    await user.click(
      screen.getByRole("button", { name: "Use account defaults" }),
    );
    expect(onSave).toHaveBeenLastCalledWith({});
  });
});
