type BackdropRequest = {
  image: HTMLImageElement | null;
  ready: Promise<void>;
  failed: boolean;
};

type ResponsiveImageOptions = { srcSet?: string; sizes: string };

// The fallback URL alone does not identify the browser-selected resource.
export function artworkKey(src: string, options?: ResponsiveImageOptions) {
  return options &&
    (options.srcSet ||
      src.includes("/artwork/v1/") ||
      src.includes("/api/images/v1/"))
    ? JSON.stringify([
        src,
        options.srcSet,
        options.sizes,
        window.innerWidth,
        window.devicePixelRatio,
      ])
    : src;
}

const MAX_RECENT = 128;

type QueuedImage = { src: string } & Record<
  "posters" | "backdrops",
  Map<symbol, ResponsiveImageOptions | undefined>
>;

export function setResponsiveImageSource(
  image: HTMLImageElement,
  src: string,
  options?: ResponsiveImageOptions,
) {
  if (options?.srcSet) {
    image.sizes = options.sizes;
    image.srcset = options.srcSet;
    image.src = src;
    return;
  }
  const match =
    /^(?:(?:https?:\/\/[^/]+)?(\/api\/images\/v1)|((?:https:\/\/img(?:-dev)?\.seret\.site)\/artwork\/v1))\/(poster|backdrop)\/([a-f0-9]{64})\/\d+\.webp$/.exec(
      src,
    );
  if (match) {
    const [, legacyPrefix, directPrefix, kind, hash] = match;
    // A direct R2 image with explicit options but no published srcset
    // renders only src. Guessing another width here would fetch both.
    if (directPrefix && options) {
      image.src = src;
      return;
    }
    const widths = kind === "poster" ? [185, 342, 780] : [780, 1280];
    image.srcset = widths
      .map(
        (width) =>
          `${directPrefix ?? legacyPrefix}/${kind}/${hash}/${width}.webp ${width}w`,
      )
      .join(", ");
    image.sizes =
      options?.sizes ??
      (kind === "poster"
        ? "(max-width: 640px) 38vw, (max-width: 1000px) 22vw, 300px"
        : "100vw");
  }
  image.src = src;
}

/** Share the speculative download budget across all mounted scrollers. */
export function createBackdropPreloader() {
  const posterSources = new Set<string>();
  const criticalLoads = new Set<symbol>();
  const queued = new Map<string, QueuedImage>();
  const requests = new Map<string, BackdropRequest>();
  const listeners = new Set<() => void>();
  const afterPosters = new Map<symbol, () => void>();
  let startedPosters: ReadonlySet<string> = new Set();
  let activeBackgroundRequests = 0;
  let drainTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  const rememberPoster = (key: string) => {
    posterSources.add(key);
    if (posterSources.size > MAX_RECENT)
      posterSources.delete(posterSources.values().next().value!);
  };

  const markPosterStarted = (src: string) => {
    if (startedPosters.has(src)) return;
    startedPosters = new Set([...startedPosters, src].slice(-MAX_RECENT));
    for (const listener of listeners) listener();
  };

  const request = (
    src: string,
    priority: "high" | "low",
    retryFailed = false,
    options?: ResponsiveImageOptions,
  ): Promise<void> => {
    const key = artworkKey(src, options);
    let existing = requests.get(key);
    if (retryFailed && existing?.failed) {
      requests.delete(key);
      existing = undefined;
    }
    if (existing) {
      if (priority === "high" && existing.image)
        existing.image.fetchPriority = "high";
      return existing.ready;
    }

    const image = new Image();
    image.decoding = "async";
    image.fetchPriority = priority;
    let resolve!: () => void;
    const ready = new Promise<void>((done) => {
      resolve = done;
    });
    const record = {
      image: image as HTMLImageElement | null,
      ready,
      failed: false,
    };
    requests.set(key, record);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      image.onload = null;
      image.onerror = null;
      // Keep request deduplication without retaining decoded backdrop images.
      record.image = null;
      if (requests.size > MAX_RECENT) {
        for (const [id, item] of requests) {
          if (!item.image) requests.delete(id);
          if (requests.size <= MAX_RECENT) break;
        }
      }
      resolve();
    };
    image.onload = finish;
    image.onerror = () => {
      record.failed = true;
      finish();
    };
    setResponsiveImageSource(image, src, options);
    if (posterSources.has(key)) markPosterStarted(key);
    if (image.complete) {
      record.failed = image.naturalWidth === 0;
      finish();
    }
    return ready;
  };

  const scheduleDrain = () => {
    if (drainTimer !== null || (queued.size === 0 && afterPosters.size === 0))
      return;
    // Let the rest of this React commit register critical poster work first.
    drainTimer = globalThis.setTimeout(() => {
      drainTimer = null;
      if (criticalLoads.size > 0) return;
      // Offscreen posters use the shared budget before speculative backdrops.
      for (const kind of ["posters", "backdrops"] as const) {
        for (const [key, owners] of queued) {
          if (criticalLoads.size > 0 || activeBackgroundRequests >= 2) break;
          if (owners[kind].size === 0) continue;
          if (kind === "backdrops" && owners.posters.size > 0) continue;
          queued.delete(key);
          if (
            requests.has(key) ||
            (kind === "backdrops" && posterSources.has(key))
          )
            continue;
          activeBackgroundRequests += 1;
          void request(
            owners.src,
            "low",
            false,
            owners[kind].values().next().value,
          ).then(() => {
            activeBackgroundRequests -= 1;
            scheduleDrain();
          });
        }
      }
      for (const [token, task] of afterPosters) {
        if (criticalLoads.size > 0) break;
        afterPosters.delete(token);
        task();
      }
    }, 0);
  };

  const warmImages = (
    sources: readonly string[],
    kind: "posters" | "backdrops",
    optionsForSource?: (src: string) => ResponsiveImageOptions,
  ) => {
    const owner = Symbol();
    for (const src of sources) {
      if (!src) continue;
      const options = optionsForSource?.(src);
      const key = artworkKey(src, options);
      if (kind === "posters") rememberPoster(key);
      if (requests.has(key) || (kind === "backdrops" && posterSources.has(key)))
        continue;
      const owners = queued.get(key) ?? {
        src,
        posters: new Map(),
        backdrops: new Map(),
      };
      owners[kind].set(owner, options);
      queued.set(key, owners);
    }
    scheduleDrain();
    return () => {
      for (const [key, owners] of queued) {
        owners[kind].delete(owner);
        if (owners.posters.size === 0 && owners.backdrops.size === 0)
          queued.delete(key);
      }
    };
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getStartedPosters: () => startedPosters,
    requestPosterNow(src: string, options?: ResponsiveImageOptions) {
      const key = artworkKey(src, options);
      rememberPoster(key);
      queued.delete(key);
      const ready = request(src, "high", false, options);
      markPosterStarted(key);
      return ready;
    },
    warmPosters(
      sources: readonly string[],
      optionsForSource?: (src: string) => ResponsiveImageOptions,
    ) {
      return warmImages(sources, "posters", optionsForSource);
    },
    afterCriticalPosters(task: () => void) {
      const token = Symbol();
      afterPosters.set(token, task);
      scheduleDrain();
      return () => {
        afterPosters.delete(token);
      };
    },
    protectPosters(sources: readonly string[], ready: Promise<unknown>) {
      for (const src of sources) {
        if (src) {
          rememberPoster(src);
          const existing = requests.get(src);
          if (existing?.image && !startedPosters.has(src))
            existing.image.fetchPriority = "high";
          if (existing) markPosterStarted(src);
        }
      }
      const token = Symbol();
      criticalLoads.add(token);
      const release = () => {
        criticalLoads.delete(token);
        scheduleDrain();
      };
      void ready.then(release, release);
      return release;
    },
    warmBackdrops(
      sources: readonly string[],
      options?: ResponsiveImageOptions,
    ) {
      return warmImages(
        sources,
        "backdrops",
        options ? () => options : undefined,
      );
    },
    requestBackdropNow(src: string, options?: ResponsiveImageOptions) {
      if (!src) return;
      queued.delete(artworkKey(src, options));
      void request(src, "high", true, options);
    },
  };
}

export const backdropPreloader = createBackdropPreloader();
