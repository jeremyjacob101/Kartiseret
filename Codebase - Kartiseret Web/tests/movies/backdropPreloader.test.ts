import { createBackdropPreloader } from "../../src/components/scroller/backdropPreloader";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class TestImage {
  static instances: TestImage[] = [];
  static cached = new Set<string>();
  decoding = "";
  fetchPriority = "";
  srcset = "";
  sizes = "";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = "";
  get naturalWidth() {
    return TestImage.cached.has(this.src) ? 100 : 0;
  }
  get complete() {
    return TestImage.cached.has(this.src);
  }
  constructor() {
    TestImage.instances.push(this);
  }
}

function gate() {
  let resolve!: () => void;
  const ready = new Promise<void>((done) => {
    resolve = done;
  });
  return { ready, resolve };
}
const flush = () => vi.advanceTimersByTimeAsync(2);

beforeEach(() => {
  vi.useFakeTimers();
  TestImage.instances = [];
  TestImage.cached.clear();
  vi.stubGlobal("Image", TestImage);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("shared backdrop preload scheduling", () => {
  it("selects responsive variants from the same direct R2 origin", () => {
    const scheduler = createBackdropPreloader();
    const poster = `https://img-dev.seret.site/artwork/v1/poster/${"a".repeat(64)}`;
    const backdrop = `https://img.seret.site/artwork/v1/backdrop/${"b".repeat(64)}`;
    scheduler.requestPosterNow(`${poster}/342.webp`);
    scheduler.requestBackdropNow(`${backdrop}/1280.webp`);
    expect(TestImage.instances[0].srcset).toBe(
      `${poster}/185.webp 185w, ${poster}/342.webp 342w, ${poster}/780.webp 780w`,
    );
    expect(TestImage.instances[1].srcset).toBe(
      `${backdrop}/780.webp 780w, ${backdrop}/1280.webp 1280w`,
    );
  });

  it("keeps the exact single URL when a rendered R2 image has no srcset", async () => {
    const scheduler = createBackdropPreloader();
    const poster = `https://img.seret.site/artwork/v1/poster/${"a".repeat(64)}/342.webp`;
    const hero = `https://img.seret.site/artwork/v1/backdrop/${"b".repeat(64)}/1280.webp`;
    scheduler.warmPosters([poster], () => ({ srcSet: "", sizes: "" }));
    await flush();
    scheduler.requestPosterNow(poster, { srcSet: "", sizes: "" });
    scheduler.requestBackdropNow(hero, { sizes: "1100px" });
    expect(
      TestImage.instances.map(({ src, srcset, sizes }) => [src, srcset, sizes]),
    ).toEqual([
      [poster, "", ""],
      [hero, "", ""],
    ]);
  });

  it("preloads the browser-selected R2 variant for poster and backdrop sizes", async () => {
    const scheduler = createBackdropPreloader();
    scheduler.requestPosterNow(
      `https://seret.site/api/images/v1/poster/${"a".repeat(64)}/342.webp`,
    );
    scheduler.requestBackdropNow(
      `https://seret.site/api/images/v1/backdrop/${"b".repeat(64)}/1280.webp`,
    );

    expect(TestImage.instances[0].srcset).toContain("185.webp 185w");
    expect(TestImage.instances[0].srcset).toContain("780.webp 780w");
    expect(TestImage.instances[0].sizes).toContain("300px");
    expect(TestImage.instances[1].srcset).toContain("780.webp 780w");
    expect(TestImage.instances[1].sizes).toBe("100vw");
  });

  it("uses the card's published widths and sizes for immediate and queued posters", async () => {
    const scheduler = createBackdropPreloader();
    const src = "/poster/342.webp";
    const options = {
      srcSet:
        "/poster/240.webp 240w, /poster/300.webp 300w, /poster/342.webp 342w",
      sizes: "160px",
    };
    scheduler.warmPosters([src], () => options);
    scheduler.requestPosterNow(src, options);
    scheduler.warmPosters(["/another/342.webp"], () => ({
      ...options,
      sizes: "220px",
    }));
    await flush();
    expect(
      TestImage.instances.map(({ srcset, sizes }) => [srcset, sizes]),
    ).toEqual([
      [options.srcSet, "160px"],
      [options.srcSet, "220px"],
    ]);
  });

  it("shares two background slots, with overscan posters ahead of backdrops", async () => {
    const scheduler = createBackdropPreloader();
    const first = gate(),
      second = gate();
    scheduler.protectPosters(["p1", "p2", "p3"], first.ready);
    scheduler.protectPosters(["visible"], second.ready);
    scheduler.warmBackdrops(["b1", "b2"]);
    scheduler.warmPosters(["p1", "p2", "p3"]);
    first.resolve();
    await flush();
    expect(TestImage.instances).toHaveLength(0);
    second.resolve();
    await flush();
    expect(TestImage.instances.map((i) => i.src)).toEqual(["p1", "p2"]);
    TestImage.instances[0].onload?.();
    await flush();
    expect(TestImage.instances.map((i) => i.src)).toEqual(["p1", "p2", "p3"]);
    TestImage.instances[1].onerror?.();
    await flush();
    expect(TestImage.instances.map((i) => i.src)).toEqual([
      "p1",
      "p2",
      "p3",
      "b1",
    ]);
    expect(TestImage.instances.every((i) => i.fetchPriority === "low")).toBe(
      true,
    );
  });

  it("promotes queued and active posters without duplicate requests or budget waits", async () => {
    const scheduler = createBackdropPreloader();
    scheduler.warmPosters(["p1", "p2", "p3"]);
    await flush();
    const active = scheduler.requestPosterNow("p1");
    const queued = scheduler.requestPosterNow("p3");
    expect(TestImage.instances.map((i) => i.src)).toEqual(["p1", "p2", "p3"]);
    expect(TestImage.instances[0].fetchPriority).toBe("high");
    expect(TestImage.instances[2].fetchPriority).toBe("high");
    TestImage.instances[0].onload?.();
    TestImage.instances[2].onerror?.();
    await Promise.all([active, queued]);
    await flush();
    expect(TestImage.instances).toHaveLength(3);
    expect(scheduler.requestPosterNow("p3")).toBe(queued);
  });

  it("drops obsolete queued posters without removing another scroller's ownership", async () => {
    const scheduler = createBackdropPreloader();
    const critical = gate();
    scheduler.protectPosters([], critical.ready);
    const cancel = scheduler.warmPosters(["old", "shared"]);
    scheduler.warmPosters(["shared", "new"]);
    cancel();
    critical.resolve();
    await flush();
    expect(TestImage.instances.map((i) => i.src)).toEqual(["shared", "new"]);
  });

  it("lets cached or failed critical posters release optional work", async () => {
    const scheduler = createBackdropPreloader();
    TestImage.cached.add("cached");
    const cached = scheduler.requestPosterNow("cached");
    const failed = scheduler.requestPosterNow("failed");
    scheduler.protectPosters(
      ["cached", "failed"],
      Promise.all([cached, failed]),
    );
    const task = vi.fn();
    scheduler.afterCriticalPosters(task);
    await flush();
    expect(task).not.toHaveBeenCalled();
    TestImage.instances.find((i) => i.src === "failed")!.onerror?.();
    await flush();
    expect(task).toHaveBeenCalledOnce();
  });

  it("cancels optional work and rechecks guards between ready callbacks", async () => {
    const scheduler = createBackdropPreloader();
    const critical = gate();
    const abandoned = vi.fn(),
      next = vi.fn();
    scheduler.afterCriticalPosters(() =>
      scheduler.protectPosters([], critical.ready));
    const cancel = scheduler.afterCriticalPosters(abandoned);
    scheduler.afterCriticalPosters(next);
    cancel();
    await flush();
    expect(abandoned).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    critical.resolve();
    await flush();
    expect(next).toHaveBeenCalledOnce();
  });

  it("exposes stable snapshots and unsubscribes DOM-source listeners", async () => {
    const scheduler = createBackdropPreloader();
    const initial = scheduler.getStartedPosters();
    const listener = vi.fn();
    const unsubscribe = scheduler.subscribe(listener);
    scheduler.requestPosterNow("urgent");
    expect(initial.has("urgent")).toBe(false);
    expect(scheduler.getStartedPosters().has("urgent")).toBe(true);
    const started = scheduler.getStartedPosters();
    scheduler.requestPosterNow("urgent");
    expect(scheduler.getStartedPosters()).toBe(started);
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    scheduler.warmPosters(["background"]);
    await flush();
    expect(listener).toHaveBeenCalledOnce();
  });
  it("waits for both scrollers, then limits speculative downloads to two", async () => {
    const scheduler = createBackdropPreloader();
    const first = gate();
    const second = gate();
    scheduler.protectPosters(["p1"], first.ready);
    scheduler.protectPosters(["p2"], second.ready);
    scheduler.warmBackdrops(["b1", "b2", "b3"]);
    first.resolve();
    await flush();
    expect(TestImage.instances).toHaveLength(0);
    second.resolve();
    await flush();
    expect(TestImage.instances.map((i) => i.src)).toEqual(["b1", "b2"]);
    expect(TestImage.instances.every((i) => i.fetchPriority === "low")).toBe(
      true,
    );
    TestImage.instances[0].onload?.();
    await flush();
    expect(TestImage.instances.map((i) => i.src)).toEqual(["b1", "b2", "b3"]);
  });
  it("pauses new background starts when another critical load begins", async () => {
    const scheduler = createBackdropPreloader();
    scheduler.warmBackdrops(["b1", "b2", "b3"]);
    await flush();
    const poster = gate();
    scheduler.protectPosters(["p"], poster.ready);
    TestImage.instances[0].onload?.();
    await flush();
    expect(TestImage.instances).toHaveLength(2);
    poster.resolve();
    await flush();
    expect(TestImage.instances).toHaveLength(3);
  });
  it("deduplicates owners and cancels only obsolete queued work", async () => {
    const scheduler = createBackdropPreloader();
    const poster = gate();
    scheduler.protectPosters(["p"], poster.ready);
    const cancel = scheduler.warmBackdrops(["shared", "obsolete"]);
    scheduler.warmBackdrops(["shared"]);
    cancel();
    poster.resolve();
    await flush();
    expect(TestImage.instances.map((i) => i.src)).toEqual(["shared"]);
    scheduler.warmBackdrops(["shared"]);
    await flush();
    expect(TestImage.instances).toHaveLength(1);
  });
  it("never schedules poster URLs as low-priority backdrops", async () => {
    const scheduler = createBackdropPreloader();
    scheduler.warmBackdrops(["poster"]);
    scheduler.protectPosters(["poster"], Promise.resolve());
    await flush();
    expect(TestImage.instances).toHaveLength(0);
  });
  it("starts the requested detail immediately despite critical loads and a full budget", async () => {
    const scheduler = createBackdropPreloader();
    scheduler.warmBackdrops(["b1", "b2", "selected"]);
    await flush();
    scheduler.protectPosters(["p"], gate().ready);
    scheduler.requestBackdropNow("selected");
    expect(TestImage.instances.map((i) => i.src)).toEqual([
      "b1",
      "b2",
      "selected",
    ]);
    expect(TestImage.instances[2].fetchPriority).toBe("high");
    scheduler.requestBackdropNow("b1");
    expect(TestImage.instances[0].fetchPriority).toBe("high");
    expect(TestImage.instances).toHaveLength(3);
  });
  it("releases the budget on failure and cached completion, and retries failed detail images", async () => {
    const scheduler = createBackdropPreloader();
    TestImage.cached.add("cached");
    scheduler.warmBackdrops(["bad", "cached", "next"]);
    await flush();
    expect(TestImage.instances.map((i) => i.src)).toEqual([
      "bad",
      "cached",
      "next",
    ]);
    TestImage.instances[0].onerror?.();
    await flush();
    scheduler.requestBackdropNow("bad");
    expect(TestImage.instances.at(-1)?.src).toBe("bad");
    expect(TestImage.instances.at(-1)?.fetchPriority).toBe("high");
  });
  it("releases an unmounted poster guard and cancels an unmounted backdrop owner", async () => {
    const scheduler = createBackdropPreloader();
    const release = scheduler.protectPosters(["p"], gate().ready);
    const cancel = scheduler.warmBackdrops(["obsolete"]);
    scheduler.warmBackdrops(["live"]);
    cancel();
    release();
    await flush();
    expect(TestImage.instances.map((i) => i.src)).toEqual(["live"]);
  });
});

describe("responsive scheduling", () => {
  it("shares matching sizes but allows two variants of one source", async () => {
    const scheduler = createBackdropPreloader();
    const srcSet = "/s.webp 160w, /l.webp 480w";
    const small = { srcSet, sizes: "160px" };
    const ready = scheduler.requestPosterNow("/s.webp", small);
    expect(scheduler.requestPosterNow("/s.webp", small)).toBe(ready);
    expect(
      scheduler.requestPosterNow("/s.webp", { srcSet, sizes: "480px" }),
    ).not.toBe(ready);
    expect(TestImage.instances.map((i) => i.sizes)).toEqual(["160px", "480px"]);
  });
  it("bounds settled metadata without losing an in-flight request", async () => {
    const scheduler = createBackdropPreloader();
    const active = scheduler.requestPosterNow("active");
    for (let i = 0; i < 180; i++) {
      const src = "cached" + i;
      TestImage.cached.add(src);
      await scheduler.requestPosterNow(src);
    }
    expect(scheduler.requestPosterNow("active")).toBe(active);
    expect(scheduler.getStartedPosters().size).toBeLessThanOrEqual(128);
    expect(scheduler.getStartedPosters().has("cached179")).toBe(true);
    expect(scheduler.getStartedPosters().has("cached0")).toBe(false);
  });
});
