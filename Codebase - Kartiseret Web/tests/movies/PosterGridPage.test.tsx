import { PosterGridPage } from "../../src/components/PosterGridPage";
import { render, screen, waitFor } from "@testing-library/react";
import type { Movie } from "../../src/data/movieCatalog";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

function createMovie(): Movie {
  return {
    tmdbId: "101",
    movieCode: "Ab1",
    publicRouteCode: "movie123",
    title: "Original Movie",
    year: 2026,
    genres: ["Drama"],
    imageSrc: "/original.jpg",
    imdbRating: null,
    lbRating: null,
    lbVotes: null,
    tmdbRating: null,
    tmdbVotes: null,
    rtCriticRating: null,
    rtCriticVotes: null,
    rtAudienceRating: null,
    rtAudienceVotes: null,
    runtime: 100,
    popularity: 10,
    altOptions: [
      {
        tmdbId: "202",
        title: "Mapped Alternative",
        year: 2027,
        posterUrl: "/alternative.jpg",
      },
    ],
  };
}

describe("PosterGridPage", () => {
  it.each([true, false])(
    "prioritizes only the first poster (public shortlink: %s)",
    (hasShortlink) => {
      const first = {
        ...createMovie(),
        publicRouteCode: hasShortlink ? "movie123" : undefined,
      };
      const next = {
        ...createMovie(),
        tmdbId: "202",
        publicRouteCode: "movie456",
        title: "Next Movie",
      };
      render(
        <PosterGridPage
          title="Now Playing"
          movies={[first, next]}
          onPosterSelect={vi.fn()}
        />,
      );

      const firstPoster = screen.getByRole("img", { name: first.title });
      const nextPoster = screen.getByRole("img", { name: next.title });
      expect(firstPoster).toHaveAttribute("loading", "eager");
      expect(firstPoster).toHaveAttribute("fetchpriority", "high");
      expect(nextPoster).toHaveAttribute("loading", "lazy");
      expect(nextPoster).not.toHaveAttribute("fetchpriority");
    },
  );

  it("defaults a new homepage feature rating to five and saves the selected rating", async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockResolvedValue(undefined);
    render(
      <PosterGridPage
        title="Now Playing"
        movies={[createMovie()]}
        onPosterSelect={vi.fn()}
        isAdmin
        onAdminSaveHomepageHighlight={save}
        onAdminRemoveHomepageHighlight={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await user.click(
      screen.getByRole("button", {
        name: "Feature Original Movie on homepage",
      }),
    );
    const rating = screen.getByRole("spinbutton", { name: "Feature rating" });
    expect(rating).toHaveValue(5);
    expect(rating).toHaveAttribute("min", "0");
    expect(rating).toHaveAttribute("max", "10");
    await user.clear(rating);
    await user.type(rating, "8");
    await user.click(screen.getByRole("button", { name: "Save highlight" }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ tmdbId: "101", priority: 8 }),
    );
  });

  it("keeps movie shortlinks crawlable and opens selected movies in the scroller", async () => {
    const user = userEvent.setup();
    const onPosterSelect = vi.fn();
    const movie = createMovie();
    render(
      <PosterGridPage
        title="Now Playing"
        movies={[movie]}
        onPosterSelect={onPosterSelect}
      />,
    );

    const tile = screen.getByRole("link", {
      name: "Open Original Movie movie page",
    });
    expect(tile).toHaveAttribute("href", "/movie123");
    expect(tile).toHaveAttribute("title", "Original Movie");
    await user.click(tile);
    expect(onPosterSelect).toHaveBeenCalledWith(movie);
  });

  it("preserves modified clicks so the shortlink can open separately", () => {
    const onPosterSelect = vi.fn();
    render(
      <PosterGridPage
        title="Now Playing"
        movies={[createMovie()]}
        onPosterSelect={onPosterSelect}
      />,
    );

    const link = screen.getByRole("link", {
      name: "Open Original Movie movie page",
    });
    let wasPreventedBeforeTestCleanup: boolean | undefined;
    const cleanupNativeNavigation = (event: Event) => {
      wasPreventedBeforeTestCleanup = event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener("click", cleanupNativeNavigation, { once: true });
    link.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        ctrlKey: true,
      }),
    );
    expect(wasPreventedBeforeTestCleanup).toBe(false);
    expect(onPosterSelect).not.toHaveBeenCalled();
  });

  it("saves a selected admin mapping and exposes the post-save refresh action", async () => {
    const user = userEvent.setup();
    const onAdminSaveEdit = vi.fn().mockResolvedValue(undefined);
    const onRefreshRequested = vi.fn().mockResolvedValue(undefined);
    render(
      <PosterGridPage
        title="Now Playing"
        movies={[createMovie()]}
        onPosterSelect={vi.fn()}
        isAdmin
        onAdminSaveEdit={onAdminSaveEdit}
        onRefreshRequested={onRefreshRequested}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Edit mapping for Original Movie" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Edit Original Movie" }),
    ).toBeInTheDocument();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    await user.click(radios[1]!);
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onAdminSaveEdit).toHaveBeenCalledWith({
        currentTmdbId: "101",
        selectedTmdbId: "202",
        selectedTitle: "Mapped Alternative",
        selectedYear: 2027,
        selectedPosterUrl: "https://image.tmdb.org/t/p/w342/alternative.jpg",
        isManualEntry: false,
      }));
    expect(
      screen.getByRole("button", { name: "Refresh data" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refresh data" }));
    await waitFor(() => expect(onRefreshRequested).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("validates and normalizes manual TMDB ids", async () => {
    const user = userEvent.setup();
    const onAdminSaveEdit = vi.fn().mockResolvedValue(undefined);
    render(
      <PosterGridPage
        title="Now Playing"
        movies={[createMovie()]}
        onPosterSelect={vi.fn()}
        isAdmin
        onAdminSaveEdit={onAdminSaveEdit}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Edit mapping for Original Movie" }),
    );
    const manualInput = screen.getByPlaceholderText("e.g. 693134");
    await user.type(manualInput, "abc-0042x");
    expect(manualInput).toHaveValue("0042");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(onAdminSaveEdit).toHaveBeenCalledWith({
        currentTmdbId: "101",
        selectedTmdbId: "42",
        selectedTitle: null,
        selectedYear: null,
        selectedPosterUrl: null,
        isManualEntry: true,
      }));
  });

  it("keeps the modal open on save and refresh failures so the admin can recover", async () => {
    const user = userEvent.setup();
    const onAdminSaveEdit = vi.fn().mockRejectedValue(new Error("Save failed"));
    render(
      <PosterGridPage
        title="Now Playing"
        movies={[createMovie()]}
        onPosterSelect={vi.fn()}
        isAdmin
        onAdminSaveEdit={onAdminSaveEdit}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Edit mapping for Original Movie" }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Save failed")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
