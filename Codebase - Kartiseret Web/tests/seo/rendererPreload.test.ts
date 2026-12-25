import type { PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const load = vi.hoisted(() => vi.fn());
vi.mock("@kartiseret/server/catalog-timing", () => ({
  timeSampledStage: load,
}));

const bootstrap = {} as PublicPageBootstrap;
const render = vi.fn().mockResolvedValue("rendered");

describe("server renderer scheduling", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["setImmediate", "clearImmediate"] });
    load.mockReset().mockResolvedValue({ renderPublicApplication: render });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lets data work start first and coalesces concurrent preloads", async () => {
    const { preloadPublicRenderer, renderBuiltPublicApplication } =
      await import("../../server/seo/renderer.js");
    preloadPublicRenderer();
    preloadPublicRenderer();
    await Promise.resolve();
    expect(load).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(load).toHaveBeenCalledExactlyOnceWith(
      "ssr_load",
      expect.any(Function),
    );
    await expect(renderBuiltPublicApplication(bootstrap, 500)).resolves.toBe(
      "rendered",
    );
    expect(render).toHaveBeenCalledWith(bootstrap, 500, undefined);
    preloadPublicRenderer();
    expect(vi.getTimerCount()).toBe(0);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("starts immediately when a render beats the queued import", async () => {
    const { preloadPublicRenderer, renderBuiltPublicApplication } =
      await import("../../server/seo/renderer.js");
    preloadPublicRenderer();
    await Promise.all([
      renderBuiltPublicApplication(bootstrap),
      renderBuiltPublicApplication(bootstrap),
    ]);
    expect(vi.getTimerCount()).toBe(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("allows a retry after an early import failure", async () => {
    const { preloadPublicRenderer, renderBuiltPublicApplication } =
      await import("../../server/seo/renderer.js");
    load.mockRejectedValueOnce(new Error("preload unavailable"));
    preloadPublicRenderer();
    await vi.runAllTimersAsync();
    await expect(renderBuiltPublicApplication(bootstrap)).resolves.toBe(
      "rendered",
    );
    expect(load).toHaveBeenCalledTimes(2);
  });
});
