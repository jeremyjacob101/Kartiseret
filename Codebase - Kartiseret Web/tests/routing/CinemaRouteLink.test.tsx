import { CINEMA_IDENTITIES, getCinemaPath, getCinemaIdentityFromPath } from "@kartiseret/contracts/cinema-identities";
import { CinemaRouteLink } from "../../src/routing/CinemaRouteLink";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";

it("links directly to a readable cinema URL under the Hebrew prefix", () => {
  render(
    <MemoryRouter basename="/he" initialEntries={["/he"]}>
      <CinemaRouteLink cinemaId="fBSh_YN0e5Iz">
        Cinema showtimes
      </CinemaRouteLink>
    </MemoryRouter>,
  );
  expect(screen.getByRole("link")).toHaveAttribute(
    "href",
    "/he/cinemas/movieland-afula",
  );
});

it("assigns each verified cinema a unique readable path", () => {
  const paths = CINEMA_IDENTITIES.map(getCinemaPath);
  expect(new Set(paths).size).toBe(CINEMA_IDENTITIES.length);
  for (const identity of CINEMA_IDENTITIES) {
    expect(getCinemaIdentityFromPath(getCinemaPath(identity))).toBe(identity);
  }
});
