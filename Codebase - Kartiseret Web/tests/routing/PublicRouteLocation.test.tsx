import { usePublicRouteLocation, usePublicRouteSearchParams } from "../../src/routing/PublicRouteLocation";
import { PublicRouteLocationProvider } from "../../src/routing/PublicRouteLocationProvider";
import { PublicRoutePathsProvider } from "../../src/routing/PublicRoutePathsProvider";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { describe, expect, it } from "vitest";

function LocationProbe() {
  const logicalLocation = usePublicRouteLocation();
  const actualLocation = useLocation();
  const [searchParams, setSearchParams] = usePublicRouteSearchParams();

  return (
    <>
      <output data-testid="logical-location">
        {logicalLocation.pathname}
        {logicalLocation.search}
      </output>
      <output data-testid="actual-location">
        {actualLocation.pathname}
        {actualLocation.search}
        {actualLocation.hash}
      </output>
      <output data-testid="selected-tab">{searchParams.get("tab")}</output>
      <button
        type="button"
        onClick={() =>
          setSearchParams((current) => {
            current.set("tab", "discovery");
            return current;
          })
        }
      >
        Open discovery
      </button>
    </>
  );
}

describe("PublicRouteLocationProvider", () => {
  it("exposes the internal page state while keeping browser navigation opaque", () => {
    render(
      <MemoryRouter initialEntries={["/abcd1234"]}>
        <PublicRoutePathsProvider paths={{}}>
          <PublicRouteLocationProvider renderPath="/user?linked=1">
            <LocationProbe />
          </PublicRouteLocationProvider>
        </PublicRoutePathsProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId("logical-location")).toHaveTextContent(
      "/user?linked=1",
    );
    expect(screen.getByTestId("actual-location")).toHaveTextContent(
      "/abcd1234",
    );
  });

  it("changes account tabs on a readable pathname while preserving its fragment", () => {
    render(
      <MemoryRouter initialEntries={["/user?tab=account#prefs"]}>
        <LocationProbe />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open discovery" }));

    expect(screen.getByTestId("actual-location")).toHaveTextContent(
      "/user?tab=discovery#prefs",
    );
    expect(screen.getByTestId("selected-tab")).toHaveTextContent("discovery");
  });
});
