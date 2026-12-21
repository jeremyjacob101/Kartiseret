import { createEmptyShowtimeCityData, selectBroadMovieShowtimeDays, setAppRenderInstant } from "../../src/data/movieCatalog";
import { getNearbyCityChoices, getMetricDisplays, getTrailerEmbedUrl } from "../../src/components/showtimes/showtimeUtils";
import { MovieMetricsRow, MovieTrailerModal, ShowtimeTheaters } from "../../src/components/showtimes/ShowtimeShared";
import { PublicRenderClockProvider, usePublicRenderClock } from "../../src/contexts/PublicRenderClock";
import { createShowtimeInclusionPredicate } from "@kartiseret/contracts/showtime-day";
import { fireEvent, render, screen } from "@testing-library/react";
import { sampleMovie, sampleShowtimes } from "../fixtures";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

describe("showtime shared rendered surfaces", () => {
  it("renders theater links, technology badges, dub flags, and safe fallback colors", () => {
    render(
      <ShowtimeTheaters
        movie={sampleMovie}
        theaters={sampleShowtimes}
        screeningDate="2026-11-27"
      />,
    );

    expect(screen.getByText("Cinema City")).toBeInTheDocument();
    expect(screen.getByText("Unknown Cinema")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /19:30 showtime/ }),
    ).toHaveAttribute("target", "_blank");
    expect(
      screen
        .getByText("19:30")
        .closest<HTMLElement>(".details-time-pill")
        ?.querySelector(".details-time-pill-label"),
    ).toHaveTextContent("19:30");
    expect(screen.getByText("IMAX")).toBeInTheDocument();
    expect(screen.getAllByAltText("")[0]).toHaveAttribute(
      "src",
      "/flags/israel.svg",
    );
    expect(screen.getByText("Premium")).toBeInTheDocument();
    expect(
      screen
        .getByText("22:15")
        .closest<HTMLElement>(".details-time-pill")
        ?.style.getPropertyValue("--details-showtime-pill-background"),
    ).toContain("linear-gradient");
  });

  it.each([
    ["Infinity Vision", "InfVis"],
    ["2D 4DX Infinity Vision", "4DX InfVis"],
    ["3D Infinity Vision", "3D InfVis"],
    ["2D ScreenX Infinity vision", "ScreenX InfVis"],
  ])("abbreviates %s on the showtime badge", (screeningTech, label) => {
    const theater = sampleShowtimes[0];
    const showtime = { ...theater.showtimes[0], screeningTech };
    render(
      <ShowtimeTheaters
        movie={sampleMovie}
        screeningDate="2026-11-27"
        theaters={[{ ...theater, showtimes: [showtime] }]}
      />,
    );

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("renders metrics only when there is useful content", () => {
    const metrics = getMetricDisplays(sampleMovie, ["imdbRating"]);
    const onTrailerClick = vi.fn();
    const { rerender } = render(
      <MovieMetricsRow
        movie={sampleMovie}
        metrics={metrics}
        trailerEmbedUrl={getTrailerEmbedUrl(sampleMovie.trailerKey)}
        onTrailerClick={onTrailerClick}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Watch Sample Movie trailer" }),
    );
    expect(onTrailerClick).toHaveBeenCalledOnce();
    expect(screen.getByText(/IMDb rating/)).toBeInTheDocument();

    rerender(
      <MovieMetricsRow
        movie={sampleMovie}
        metrics={[]}
        trailerEmbedUrl={null}
      />,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("locks body scroll, closes by escape, and restores the page for trailer modal", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { rerender } = render(
      <MovieTrailerModal
        movieTitle={sampleMovie.title}
        embedUrl={getTrailerEmbedUrl(sampleMovie.trailerKey)}
        isOpen
        onClose={onClose}
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "Sample Movie trailer" }),
    ).toBeInTheDocument();
    expect(screen.getByTitle("Sample Movie trailer")).toHaveAttribute(
      "src",
      `${getTrailerEmbedUrl(sampleMovie.trailerKey)}&autoplay=1`,
    );
    expect(document.body.style.overflow).toBe("hidden");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.mouseDown(screen.getByRole("button", { name: "Close trailer" }));

    rerender(
      <MovieTrailerModal
        movieTitle={sampleMovie.title}
        embedUrl={getTrailerEmbedUrl(sampleMovie.trailerKey)}
        isOpen={false}
        onClose={onClose}
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("");
  });
});

it("updates cinema date and grace on focus after sleeping through the cutoff", () => {
  function Probe() {
    const { cinemaDate, include } = usePublicRenderClock();
    return (
      <output>
        {cinemaDate} {String(include("2026-12-31", "00:49"))}
      </output>
    );
  }
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-31T23:04:59Z"));
    const view = render(
      <PublicRenderClockProvider>
        <Probe />
      </PublicRenderClockProvider>,
    );
    expect(view.container).toHaveTextContent("2026-12-31 true");
    vi.setSystemTime(new Date("2026-12-31T23:06:00Z"));
    fireEvent.focus(window);
    expect(view.container).toHaveTextContent("2027-01-01 false");
    view.unmount();
  } finally {
    vi.useRealTimers();
    setAppRenderInstant(new Date());
  }
});

it("skips clock construction without city data", () => {
  const spy = vi.spyOn(Intl, "DateTimeFormat");
  try {
    expect(selectBroadMovieShowtimeDays(undefined, "101")).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

it("keeps neighbor order, skips fallback work and deduplicates both paths", () => {
  const cities = ["Home", "A", "B", "A", "Other"].map((name) => ({ name }));
  const visible = vi.fn((name: string) => name === "A" || name === "B");
  expect(
    getNearbyCityChoices(cities, ["B", "A", "B"], "Home", visible),
  ).toEqual([{ name: "B" }, { name: "A" }]);
  expect(visible).not.toHaveBeenCalledWith("Other");
  expect(getNearbyCityChoices(cities, ["Other"], "Home", visible)).toEqual([
    { name: "A" },
    { name: "B" },
  ]);
  expect(visible).not.toHaveBeenCalledWith("Home");
});

it("uses each supplied clock on the same cached city without changing booking links", () => {
  const city = createEmptyShowtimeCityData("Tel Aviv");
  city.broadVisibleDayCount = 1;
  city.movieShowtimesByTmdbId["101"] = [
    { date: "2026-09-16", theaters: [sampleShowtimes[0]] },
  ];
  const first = createShowtimeInclusionPredicate(
    new Date("2026-09-16T16:45:59Z"),
  );
  const second = createShowtimeInclusionPredicate(
    new Date("2026-09-16T16:46:00Z"),
  );
  const bookings = (include: typeof first) =>
    selectBroadMovieShowtimeDays(
      city,
      "101",
      include,
    )[0].theaters[0].showtimes.map((entry) => entry.href);
  expect(bookings(first)).toEqual([
    "https://tickets.example.test/sample",
    null,
  ]);
  expect(bookings(second)).toEqual([null]);
  expect(bookings(first)).toEqual([
    "https://tickets.example.test/sample",
    null,
  ]);
});
