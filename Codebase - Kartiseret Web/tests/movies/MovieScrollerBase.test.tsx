import { backdropPreloader, createBackdropPreloader } from "../../src/components/scroller/backdropPreloader";
import { MovieScrollerBase } from "../../src/components/scroller/MovieScrollerBase";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { act } from "@testing-library/react";
import { sampleMovie } from "../fixtures";

afterEach(() => vi.useRealTimers());

// Each test supplies a fresh fake browser image cache.
beforeEach(() => Object.assign(backdropPreloader, createBackdropPreloader()));

function configureReducedMotion(matches: boolean) {
  vi.mocked(window.matchMedia).mockImplementation(
    (query) =>
      ({
        matches: query === "(prefers-reduced-motion: reduce)" ? matches : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

describe("MovieScrollerBase virtualization and interaction", () => {
  it("keeps untouched loop shelves to the five opening posters, even after landing", async () => {
    configureReducedMotion(true);
    vi.useFakeTimers();
    vi.stubGlobal(
      "Image",
      class {
        complete = true;
        naturalWidth = 100;
        src = "";
        fetchPriority = "";
      },
    );
    const movies = Array.from({ length: 24 }, (_, index) => ({
      ...sampleMovie,
      tmdbId: String(index),
      imageSrc: "/open-" + index + ".webp",
      backdropSrc: "/detail-" + index + ".webp",
    }));
    const warm = vi.spyOn(backdropPreloader, "warmPosters");
    const details = vi.spyOn(backdropPreloader, "warmBackdrops");
    const { container } = render(
      <MovieScrollerBase findableTitles movieItems={movies} />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1800);
    });
    expect(
      new Set(
        Array.from(container.querySelectorAll("img[src]"), (el) =>
          el.getAttribute("src")),
      ),
    ).toEqual(new Set([23, 0, 1, 2, 3].map((i) => movies[i].imageSrc)));
    expect(warm).not.toHaveBeenCalled();
    expect(details).not.toHaveBeenCalled();
  });
  it("scrolls one poster span in either direction without selecting a movie", () => {
    configureReducedMotion(true);
    const onSelectMovie = vi.fn();
    const { container } = render(
      <MovieScrollerBase
        movieItems={[sampleMovie, { ...sampleMovie, tmdbId: "2" }]}
        showScrollArrows
        cardWidth={200}
        gap={12}
        skipIntro
        onSelectMovie={onSelectMovie}
      />,
    );
    const viewport = container.querySelector("section")!;
    const scrollBy = vi.fn();
    viewport.scrollBy = scrollBy;
    expect(viewport).toHaveAttribute("data-edge-mask", "true");
    expect(
      viewport.querySelector("[data-movie-scroller-item-index]"),
    ).toHaveAttribute("data-movie-scroller-positional-opacity", "1.000000");
    fireEvent.click(
      screen.getByRole("button", { name: "Scroll posters right" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Scroll posters left" }),
    );
    expect(scrollBy.mock.calls).toEqual([
      [{ left: 212, behavior: "instant" }],
      [{ left: -212, behavior: "instant" }],
    ]);
    expect(onSelectMovie).not.toHaveBeenCalled();
  });

  it("withholds offscreen sources and promotes them immediately after scrolling", async () => {
    configureReducedMotion(true);
    vi.useFakeTimers();
    const images: { src: string; fetchPriority: string }[] = [];
    vi.stubGlobal(
      "Image",
      class {
        complete = false;
        src = "";
        fetchPriority = "";
        constructor() {
          images.push(this);
        }
      },
    );
    const movies = Array.from({ length: 30 }, (_, index) => ({
      ...sampleMovie,
      tmdbId: String(index),
      title: `Movie ${index}`,
      imageSrc: `/poster-${index}.jpg`,
      backdropSrc: `/backdrop-${index}.jpg`,
    }));
    const { container, unmount } = render(
      <MovieScrollerBase movieItems={movies} />,
    );
    const withheld = [
      ...container.querySelectorAll<HTMLImageElement>("img:not([src])"),
    ];
    expect(withheld.length).toBeGreaterThan(0);
    // Promotion from a sourceless lazy image duplicates the download in WebKit.
    expect(withheld.every((image) => !image.hasAttribute("loading"))).toBe(
      true,
    );
    const withheldSources = withheld.map((image) => {
      const index = Number(
        image
          .closest("[data-movie-scroller-item-index]")
          ?.getAttribute("data-movie-scroller-item-index"),
      );
      return movies[index % movies.length].imageSrc;
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5);
    });
    expect(images.every((image) => image.fetchPriority === "high")).toBe(true);
    expect(images.some((image) => withheldSources.includes(image.src))).toBe(
      false,
    );
    const scroller = container.querySelector("section")!;
    await act(async () => {
      scroller.scrollLeft += 242 * 5;
      fireEvent.scroll(scroller);
      await vi.advanceTimersByTimeAsync(40);
    });
    expect(
      images.some(
        (image) =>
          withheldSources.includes(image.src) && image.fetchPriority === "high",
      ),
    ).toBe(true);
    unmount();
  });
  it("keeps scheduler-started offscreen poster elements at low priority", async () => {
    configureReducedMotion(true);
    vi.useFakeTimers();
    vi.stubGlobal(
      "Image",
      class {
        complete = true;
        naturalWidth = 100;
        src = "";
        fetchPriority = "";
      },
    );
    const movies = Array.from({ length: 30 }, (_, index) => ({
      ...sampleMovie,
      tmdbId: String(index),
      title: `Movie ${index}`,
      imageSrc: `/poster-${index}.jpg`,
      backdropSrc: `/backdrop-${index}.jpg`,
    }));
    const { container } = render(<MovieScrollerBase movieItems={movies} />);
    const withheldSources = [
      ...container.querySelectorAll<HTMLImageElement>("img:not([src])"),
    ].map((image) => {
      const index = Number(
        image
          .closest("[data-movie-scroller-item-index]")
          ?.getAttribute("data-movie-scroller-item-index"),
      );
      return movies[index % movies.length].imageSrc;
    });

    const row = container.querySelector("section")!;
    await act(async () => {
      row.scrollLeft += 256;
      fireEvent.scroll(row);
      await vi.advanceTimersByTimeAsync(40);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });

    const scheduled = [
      ...container.querySelectorAll<HTMLImageElement>(
        'img[src][fetchpriority="low"]',
      ),
    ];
    expect(
      scheduled.some((image) =>
        withheldSources.includes(image.getAttribute("src") ?? "")),
    ).toBe(true);
    expect(scheduled.length).toBeLessThanOrEqual(10);
    for (const image of scheduled) {
      expect(image).not.toHaveAttribute("loading");
      expect(image).toHaveAttribute("fetchpriority", "low");
    }
    expect(container.querySelectorAll("img:not([src])").length).toBeGreaterThan(
      0,
    );
  });

  it("starts the hydrated home entrance on image readiness without a timer or frame delay", async () => {
    configureReducedMotion(false);
    vi.useFakeTimers();
    vi.stubGlobal(
      "Image",
      class {
        complete = true;
        src = "";
        decoding = "";
        fetchPriority = "";
      },
    );
    const root = document.documentElement;
    const prior = root.dataset.homeIntro;
    root.dataset.homeIntro = "pending";
    try {
      const ready = vi.fn();
      const { container } = render(
        <MovieScrollerBase movieItems={[sampleMovie]} onIntroReady={ready} />,
      );
      const track = container.querySelector("section");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(ready).toHaveBeenCalledOnce();
      expect(track).toHaveAttribute("data-scroller-intro-phase", "animating");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1439);
      });
      expect(track).toHaveAttribute("data-scroller-intro-phase", "animating");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(track).toHaveAttribute("data-scroller-intro-phase", "done");
    } finally {
      if (prior === undefined) delete root.dataset.homeIntro;
      else root.dataset.homeIntro = prior;
    }
  });

  it("retains entrance timing without warming detail images, and releases the buffer on unmount", async () => {
    configureReducedMotion(false);
    vi.useFakeTimers();
    vi.stubGlobal(
      "Image",
      class {
        complete = true;
        src = "";
        decoding = "";
        fetchPriority = "";
      },
    );
    const cancel = vi.fn();
    const warm = vi.spyOn(backdropPreloader, "warmBackdrops");
    const buffer = vi
      .spyOn(backdropPreloader, "warmPosters")
      .mockReturnValue(cancel);
    const { container, unmount } = render(
      <MovieScrollerBase movieItems={[sampleMovie]} onSelectMovie={() => {}} />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(warm).not.toHaveBeenCalled();
    expect(container.querySelector("section")).toHaveAttribute(
      "data-scroller-intro-phase",
      "animating",
    );
    expect(container.querySelector("section")).not.toHaveStyle({
      pointerEvents: "none",
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1450);
    });
    expect(warm).not.toHaveBeenCalled();
    expect(container.querySelector("section")).not.toHaveStyle({
      pointerEvents: "none",
    });
    const row = container.querySelector("section")!;
    expect(row).toHaveAttribute("data-scroller-intro-phase", "done");
    expect(buffer).not.toHaveBeenCalled();
    await act(async () => {
      row.scrollLeft += 256;
      fireEvent.scroll(row);
      await vi.advanceTimersByTimeAsync(40);
    });
    expect(buffer).toHaveBeenCalledOnce();
    unmount();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([0, 100, 600, 1199, 1600])(
    "opens exactly once on first input at %i ms, even with a stalled image",
    async (ms) => {
      configureReducedMotion(false);
      vi.useFakeTimers();
      vi.stubGlobal(
        "Image",
        class {
          complete = false;
          src = "";
        },
      );
      const onSelectMovie = vi.fn();
      const { container } = render(
        <MovieScrollerBase
          movieItems={[{ ...sampleMovie, movieCode: "Ab1" }]}
          onSelectMovie={onSelectMovie}
        />,
      );
      await act(async () => vi.advanceTimersByTimeAsync(ms).then(() => {}));
      const link =
        container.querySelector<HTMLAnchorElement>('a[tabindex="0"]')!;
      expect(link).toHaveAttribute("href", "/Ab1");
      fireEvent.pointerDown(link, { isPrimary: true, pointerId: 1, button: 0 });
      fireEvent.click(link, { detail: 1 });
      expect(container.querySelector("section")).toHaveAttribute(
        "data-scroller-intro-phase",
        "done",
      );
      await act(async () => vi.advanceTimersByTimeAsync(3000).then(() => {}));
      expect(container.querySelector("section")).toHaveAttribute(
        "data-scroller-intro-phase",
        "done",
      );
      expect(onSelectMovie).toHaveBeenCalledOnce();
    },
  );

  it("accepts keyboard focus during the entrance and preserves modified links", () => {
    configureReducedMotion(false);
    const onSelectMovie = vi.fn();
    const { container } = render(
      <MovieScrollerBase
        movieItems={[{ ...sampleMovie, movieCode: "Ab1" }]}
        onSelectMovie={onSelectMovie}
      />,
    );
    const link = container.querySelector<HTMLAnchorElement>('a[tabindex="0"]')!;
    act(() => link.focus());
    expect(link).toHaveFocus();
    expect(container.querySelector("section")).toHaveAttribute(
      "data-scroller-intro-phase",
      "done",
    );
    const nativeClick = vi.fn((event: Event) => {
      expect(event.defaultPrevented).toBe(false);
      event.preventDefault();
    });
    document.addEventListener("click", nativeClick, { once: true });
    fireEvent.click(link, { ctrlKey: true });
    expect(nativeClick).toHaveBeenCalledOnce();
    expect(onSelectMovie).not.toHaveBeenCalled();
  });

  it("registers critical poster readiness even when the entrance image timeout fires", async () => {
    configureReducedMotion(false);
    vi.useFakeTimers();
    vi.stubGlobal(
      "Image",
      class {
        complete = false;
        src = "";
        decoding = "";
        fetchPriority = "";
      },
    );
    const protect = vi.spyOn(backdropPreloader, "protectPosters");
    const warm = vi
      .spyOn(backdropPreloader, "warmBackdrops")
      .mockReturnValue(() => {});
    render(
      <MovieScrollerBase movieItems={[sampleMovie]} onSelectMovie={() => {}} />,
    );
    let ready = false;
    void protect.mock.calls[0][1].then(() => {
      ready = true;
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2800);
    });
    expect(warm).not.toHaveBeenCalled();
    expect(ready).toBe(false);
    expect(protect).toHaveBeenCalledWith(
      [sampleMovie.imageSrc],
      expect.any(Promise),
    );
  });

  it("keeps cards interactive immediately when reduced motion is requested", () => {
    configureReducedMotion(true);
    const onSelectMovie = vi.fn();
    const movie = {
      ...sampleMovie,
      movieCode: "Ab1",
      publicRouteCode: "movie123",
    };
    const { container } = render(
      <MovieScrollerBase
        movieItems={[movie]}
        cardWidth={160}
        cardHeight={240}
        gap={12}
        onSelectMovie={onSelectMovie}
        getCardClassName={({ isVisible }) =>
          isVisible ? "is-visible" : "is-hidden"
        }
      />,
    );

    const card = screen
      .getAllByRole("link", { name: "Open Sample Movie details" })
      .find((element) => element.classList.contains("is-visible"));
    expect(card).toBeDefined();
    expect(card).toHaveClass("is-visible");
    expect(card).toHaveAttribute("href", "/Ab1");
    expect(container.querySelector("section")).not.toHaveStyle({
      pointerEvents: "none",
    });
    fireEvent.click(card!);
    expect(onSelectMovie).toHaveBeenCalledWith(
      movie,
      { top: 0, left: 0, width: 0, height: 0 },
      expect.any(Number),
      expect.any(Number),
    );
  });

  it("keeps code-less scroller cards keyboard-operable as buttons", () => {
    configureReducedMotion(true);
    const onSelectMovie = vi.fn();
    const codeLessMovie = { ...sampleMovie };
    delete codeLessMovie.movieCode;
    render(
      <MovieScrollerBase
        movieItems={[codeLessMovie]}
        onSelectMovie={onSelectMovie}
        getCardClassName={({ isVisible }) =>
          isVisible ? "is-visible" : "is-hidden"
        }
      />,
    );
    const card = screen
      .getAllByRole("button", { name: "Open Sample Movie details" })
      .find((element) => element.classList.contains("is-visible"));
    expect(card).toBeDefined();

    fireEvent.keyDown(card!, { key: "Enter", repeat: true });
    fireEvent.keyDown(card!, { key: "Escape" });
    expect(onSelectMovie).not.toHaveBeenCalled();
    fireEvent.keyDown(card!, { key: " " });
    expect(onSelectMovie).toHaveBeenCalledOnce();
  });

  it("applies scroll requests once and exposes custom card state styling", () => {
    configureReducedMotion(true);
    const onScrollRequestApplied = vi.fn();
    const { container, rerender } = render(
      <MovieScrollerBase
        movieItems={[
          sampleMovie,
          { ...sampleMovie, tmdbId: "202", title: "Second Movie" },
        ]}
        scrollRequest={{ scrollLeft: 240, nonce: 7 }}
        onScrollRequestApplied={onScrollRequestApplied}
        getCardStyle={({ isSelected }) => ({ opacity: isSelected ? 0.5 : 1 })}
        selectedItemIndex={0}
      />,
    );

    expect(onScrollRequestApplied).toHaveBeenCalledWith(7);
    expect(
      container.querySelector('[data-movie-scroller-item-index="0"]'),
    ).toHaveStyle({ opacity: "0.5" });
    rerender(
      <MovieScrollerBase
        movieItems={[]}
        scrollRequest={null}
        onScrollRequestApplied={onScrollRequestApplied}
      />,
    );
    expect(
      container.querySelectorAll("[data-movie-scroller-item-index]"),
    ).toHaveLength(0);
  });
});
