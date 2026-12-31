import { useCallback, useEffect, useLayoutEffect, type CSSProperties, type KeyboardEvent, type MouseEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getHardwareDeviceType, useDeviceStore } from "../../device/useDeviceType";
import { posterNeighbors, visiblePosters, POSTER_BUFFER } from "./artworkWindow";
import { prefersReducedMotion } from "../../prefs/accessibilityPreferences";
import { getHorizontalNavigationStep } from "../../i18n/keyboardDirection";
import { getScrollerOffset, setScrollerOffset } from "./scrollerOffset";
import { artworkKey, backdropPreloader } from "./backdropPreloader";
import { localizePathname } from "../../i18n/localeRouting";
import { MoviePosterArtwork } from "../MoviePosterArtwork";
import { useShelfVisibility } from "./useShelfVisibility";
import { type Movie } from "../../data/movieCatalog";
import { useLocale } from "../../i18n/locale";
import { ScrollArrow } from "../ScrollArrow";

export type PosterSourceRect = {
  top: number;
  left: number;
  width: number;
  height: number;
};

export type MovieScrollerScrollRequest = {
  scrollLeft: number;
  nonce: number;
};

export type MovieScrollerBaseProps = {
  shelfPosition?: {
    read: () => string | undefined;
    save: (id: string) => void;
  };
  movieItems?: readonly Movie[];
  skipIntro?: boolean;
  onIntroReady?: () => void;
  cardWidth?: number;
  cardHeight?: number;
  gap?: number;
  maxWidth?: number | string;
  showScrollArrows?: boolean;
  findableTitles?: boolean;
  className?: string;
  focusOffsetItemSpans?: number;
  anchorItemIndex?: number | null;
  scrollRequest?: MovieScrollerScrollRequest | null;
  onScrollRequestApplied?: (nonce: number) => void;
  onSelectMovie?: (
    movie: Movie,
    sourceRect: PosterSourceRect,
    itemIndex?: number,
    sourceOpacity?: number,
  ) => void;
  selectedItemIndex?: number | null;
  getCardClassName?: (state: MovieScrollerCardState) => string | undefined;
  getCardStyle?: (state: MovieScrollerCardState) => CSSProperties | undefined;
};

export type MovieScrollerCardState = {
  itemIndex: number;
  movieIndex: number;
  movie: Movie;
  isVisible: boolean;
  isSelected: boolean;
  selectedItemIndex: number | null;
  relativeIndex: number | null;
  positionalOpacity: number;
};

type WindowRange = {
  start: number;
  end: number;
  firstVisible: number;
  visibleCount: number;
};

type ViewportState = {
  itemSpan: number;
  scrollLeft: number;
  clientWidth: number;
};

type IntroPhase = "pre" | "animating" | "done";

const OVERSCAN_CARDS = POSTER_BUFFER;
const INTRO_START_DELAY_MS = 64;
const INTRO_DURATION_MS = 1120;
const INTRO_STAGGER_STEP_MS = 72;
const INTRO_MAX_STAGGER_MS = 320;
const INTRO_IMAGE_READY_TIMEOUT_MS = 1200;
const INTRO_OFFSCREEN_GUTTER_PX = 72;
export const INTRO_TARGET_CARD_COUNT = 5;
export const INTRO_LEADING_CARD_COUNT = 1;
const TARGET_ITEMS_PER_SIDE = 280;
const MIN_REPEAT_SETS = 5;
const MOBILE_COLLAPSED_RIGHT_BIAS_PX = 125;
const EMPTY_MOVIES: readonly Movie[] = Object.freeze([]);

function getRepeatSetCount(_itemSpan: number, movieCount: number): number {
  const safeMovieCount = Math.max(movieCount, 1);
  const setsPerSide = Math.max(
    Math.ceil(TARGET_ITEMS_PER_SIDE / safeMovieCount),
    Math.floor(MIN_REPEAT_SETS / 2),
  );

  return setsPerSide * 2 + 1;
}

function getFocusViewportCenter(
  clientWidth: number,
  cardWidth: number,
  itemSpan: number,
  gap: number,
  focusOffsetItemSpans: number,
  additionalOffsetPx = 0,
): number {
  const safeFocusOffsetItemSpans = Number.isFinite(focusOffsetItemSpans)
    ? Math.max(focusOffsetItemSpans, 0)
    : 0;
  const desiredCenter =
    clientWidth / 2 - itemSpan * safeFocusOffsetItemSpans + additionalOffsetPx;
  const minimumCenter = gap + cardWidth / 2;
  const maximumCenter = Math.max(
    minimumCenter,
    clientWidth - gap - cardWidth / 2,
  );

  return clamp(desiredCenter, minimumCenter, maximumCenter);
}

function getDirectionalDistance(value: number): number {
  return Math.max(value, 1);
}

function getInitialIntroPhase(): IntroPhase {
  if (typeof window === "undefined") {
    return "done";
  }

  return prefersReducedMotion() ? "done" : "pre";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function easeInQuad(value: number): number {
  return value ** 2;
}

function getCenteredScrollLeft(
  anchorIndex: number,
  clientWidth: number,
  cardWidth: number,
  itemSpan: number,
  gap: number,
  focusOffsetItemSpans: number,
  additionalOffsetPx = 0,
): number {
  const targetFocusCenter = getFocusViewportCenter(
    clientWidth,
    cardWidth,
    itemSpan,
    gap,
    focusOffsetItemSpans,
    additionalOffsetPx,
  );

  return Math.max(
    0,
    gap + anchorIndex * itemSpan - (targetFocusCenter - cardWidth / 2),
  );
}

export function MovieScrollerBase({
  shelfPosition,
  movieItems,
  skipIntro = false,
  onIntroReady,
  cardWidth = 240,
  cardHeight = 360,
  gap = 16,
  maxWidth = "100%",
  showScrollArrows = false,
  findableTitles = false,
  className,
  focusOffsetItemSpans = 1,
  anchorItemIndex = null,
  scrollRequest = null,
  onScrollRequestApplied,
  onSelectMovie,
  selectedItemIndex = null,
  getCardClassName,
  getCardStyle,
}: MovieScrollerBaseProps) {
  const { direction, language, movieTitle, t } = useLocale();
  const isMobile = useDeviceStore((state) => state.isMobile);
  const showDesktopArrows =
    showScrollArrows && getHardwareDeviceType() === "desktop";
  const useEdgeMask = showDesktopArrows && selectedItemIndex === null;
  const allMovies = movieItems ?? EMPTY_MOVIES;
  const posterSizes = `${cardWidth}px`;
  const posterSource = useCallback(
    (movie?: Movie) =>
      (language === "he" && movie?.hebrewPosterSrc?.trim()) ||
      movie?.imageSrc?.trim() ||
      "",
    [language],
  );
  const posterSrcSets = useMemo(
    () =>
      new Map(
        allMovies.map((movie) => [
          posterSource(movie),
          language === "he" && movie.hebrewPosterSrc?.trim()
            ? movie.hebrewPosterSrcSet
            : movie.imageSrcSet,
        ]),
      ),
    [allMovies, language, posterSource],
  );
  const posterOptions = useCallback(
    (src: string) => ({
      srcSet: posterSrcSets.get(src)?.trim(),
      sizes: posterSizes,
    }),
    [posterSizes, posterSrcSets],
  );
  const movieCount = allMovies.length;
  const scrollerRef = useRef<HTMLElement | null>(null);
  const near = useShelfVisibility(scrollerRef);
  const previousOffset = useRef(0);
  const [restored] = useState(() => shelfPosition?.read());
  const anchor = useRef<{
    id: string;
    fraction: number;
    original: number | null;
  } | null>(
    restored ? { id: restored, fraction: 0, original: anchorItemIndex } : null,
  );
  const [travel, setTravel] = useState(restored ? 1 : 0);
  const rafRef = useRef<number | null>(null);
  const introStartFrameRef = useRef<number | null>(null);
  const introCommitFrameRef = useRef<number | null>(null);
  const introDelayTimeoutRef = useRef<number | null>(null);
  const introCompleteTimeoutRef = useRef<number | null>(null);
  const introReadyTimeoutRef = useRef<number | null>(null);
  const startedPosters = useSyncExternalStore(
    backdropPreloader.subscribe,
    backdropPreloader.getStartedPosters,
    backdropPreloader.getStartedPosters,
  );
  const focusedScaleBoost = 0.15;
  const maxCardHeight = Math.ceil(cardHeight * (1 + focusedScaleBoost));

  const itemSpan = cardWidth + gap;

  const repeatSets = useMemo(() => {
    return getRepeatSetCount(itemSpan, movieCount);
  }, [itemSpan, movieCount]);

  // Keep layout math finite when a route has no movies yet. The rendered card
  // list remains empty, but derived ranges should not produce -1 indices.
  const totalItems = Math.max(movieCount * repeatSets, 1);
  const middleSetStartIndex = Math.floor(repeatSets / 2) * movieCount;
  const centeredAnchorIndex = clamp(
    anchorItemIndex ?? middleSetStartIndex,
    0,
    totalItems - 1,
  );
  const trackWidth = gap + totalItems * itemSpan;

  const [range, setRange] = useState<WindowRange>(() => {
    const start = clamp(
      centeredAnchorIndex - OVERSCAN_CARDS,
      0,
      totalItems - 1,
    );
    const end = clamp(centeredAnchorIndex + OVERSCAN_CARDS, 0, totalItems - 1);
    return {
      start,
      end,
      firstVisible: centeredAnchorIndex,
      visibleCount: 1,
    };
  });
  const [viewport, setViewport] = useState<ViewportState>({
    itemSpan,
    scrollLeft: 0,
    clientWidth: 0,
  });
  const [introPhase, setIntroPhase] = useState<IntroPhase>(() =>
    skipIntro || restored ? "done" : getInitialIntroPhase());
  const [focusedCardIndex, setFocusedCardIndex] = useState<number | null>(null);
  const shouldPlayIntroRef = useRef(introPhase !== "done");
  const introFallbackViewportWidth =
    typeof window === "undefined"
      ? cardWidth * INTRO_TARGET_CARD_COUNT +
        gap * (INTRO_TARGET_CARD_COUNT - 1)
      : Math.min(
          window.innerWidth,
          typeof maxWidth === "number"
            ? maxWidth
            : Number.parseFloat(maxWidth) || window.innerWidth,
        );
  const effectiveViewportWidth =
    viewport.clientWidth || introFallbackViewportWidth;
  const collapsedMobileRightBiasPx =
    isMobile && selectedItemIndex === null ? MOBILE_COLLAPSED_RIGHT_BIAS_PX : 0;
  const focusViewportCenter = getFocusViewportCenter(
    effectiveViewportWidth,
    cardWidth,
    itemSpan,
    gap,
    focusOffsetItemSpans,
    collapsedMobileRightBiasPx,
  );
  const centeredScrollLeft = getCenteredScrollLeft(
    centeredAnchorIndex,
    effectiveViewportWidth,
    cardWidth,
    itemSpan,
    gap,
    focusOffsetItemSpans,
    collapsedMobileRightBiasPx,
  );
  const effectiveScrollLeft =
    typeof scrollRequest?.scrollLeft === "number"
      ? scrollRequest.scrollLeft
      : viewport.clientWidth > 0 || travel !== 0
        ? viewport.scrollLeft
        : centeredScrollLeft;

  const calculateRange = useCallback(
    (scrollLeft: number, clientWidth: number): WindowRange => {
      const adjustedLeft = Math.max(scrollLeft - gap, 0);
      const firstVisible = clamp(
        Math.floor(adjustedLeft / itemSpan),
        0,
        totalItems - 1,
      );
      const visibleCount = Math.max(
        1,
        Math.ceil((clientWidth + gap) / itemSpan) + 1,
      );
      const start = clamp(firstVisible - OVERSCAN_CARDS, 0, totalItems - 1);
      const end = clamp(
        firstVisible + visibleCount + OVERSCAN_CARDS - 1,
        0,
        totalItems - 1,
      );
      return { start, end, firstVisible, visibleCount };
    },
    [gap, itemSpan, totalItems],
  );

  const effectiveRange =
    typeof scrollRequest?.scrollLeft === "number"
      ? calculateRange(effectiveScrollLeft, effectiveViewportWidth)
      : range;

  const updateWindowFromScroller = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }

    const scrollLeft = getScrollerOffset(scroller);
    const next = calculateRange(scrollLeft, scroller.clientWidth);
    setViewport((prev) => {
      if (
        prev.itemSpan === itemSpan &&
        prev.scrollLeft === scrollLeft &&
        prev.clientWidth === scroller.clientWidth
      ) {
        return prev;
      }
      return {
        itemSpan,
        scrollLeft,
        clientWidth: scroller.clientWidth,
      };
    });
    setRange((prev) => {
      if (
        prev.start === next.start &&
        prev.end === next.end &&
        prev.firstVisible === next.firstVisible &&
        prev.visibleCount === next.visibleCount
      ) {
        return prev;
      }
      return next;
    });
  }, [calculateRange, itemSpan]);

  const centerAnchorMovie = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }
    // A resize or reordered catalog must not turn the old pixel offset
    // into a different movie. A deliberate detail jump takes precedence.
    const saved = anchor.current;
    const index =
      saved && saved.original === anchorItemIndex
        ? allMovies.findIndex((movie) => movie.tmdbId === saved.id)
        : -1;
    if (index < 0) anchor.current = null;
    const position =
      index >= 0 && saved
        ? middleSetStartIndex + index + saved.fraction
        : centeredAnchorIndex;
    const centeredScrollLeft = getCenteredScrollLeft(
      position,
      scroller.clientWidth,
      cardWidth,
      itemSpan,
      gap,
      focusOffsetItemSpans,
      collapsedMobileRightBiasPx,
    );

    if (Math.abs(getScrollerOffset(scroller) - centeredScrollLeft) > 0.5) {
      setScrollerOffset(scroller, centeredScrollLeft);
    }

    previousOffset.current = getScrollerOffset(scroller);
    updateWindowFromScroller();
  }, [
    cardWidth,
    centeredAnchorIndex,
    allMovies,
    anchorItemIndex,
    middleSetStartIndex,
    collapsedMobileRightBiasPx,
    focusOffsetItemSpans,
    gap,
    itemSpan,
    updateWindowFromScroller,
  ]);

  const scheduleWindowUpdate = useCallback(() => {
    if (rafRef.current !== null) {
      return;
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const row = scrollerRef.current;
      if (row) {
        const offset = getScrollerOffset(row);
        const delta = offset - previousOffset.current;
        if (Math.abs(delta) > 0.5) {
          previousOffset.current = offset;
          const position =
            (offset +
              getFocusViewportCenter(
                row.clientWidth,
                cardWidth,
                itemSpan,
                gap,
                focusOffsetItemSpans,
                collapsedMobileRightBiasPx,
              ) -
              gap -
              cardWidth / 2) /
            itemSpan;
          const index = Math.max(0, Math.round(position));
          const movie = allMovies[index % movieCount];
          if (movie && selectedItemIndex === null) {
            anchor.current = {
              id: movie.tmdbId,
              fraction: position - index,
              original: anchorItemIndex,
            };
            shelfPosition?.save(movie.tmdbId);
          }
          setTravel(Math.sign(delta));
        }
      }
      updateWindowFromScroller();
    });
  }, [
    updateWindowFromScroller,
    allMovies,
    anchorItemIndex,
    gap,
    cardWidth,
    itemSpan,
    focusOffsetItemSpans,
    collapsedMobileRightBiasPx,
    shelfPosition,
    movieCount,
    selectedItemIndex,
  ]);

  const clearScheduledIntro = useCallback(() => {
    if (introStartFrameRef.current !== null) {
      window.cancelAnimationFrame(introStartFrameRef.current);
      introStartFrameRef.current = null;
    }

    if (introCommitFrameRef.current !== null) {
      window.cancelAnimationFrame(introCommitFrameRef.current);
      introCommitFrameRef.current = null;
    }

    if (introDelayTimeoutRef.current !== null) {
      window.clearTimeout(introDelayTimeoutRef.current);
      introDelayTimeoutRef.current = null;
    }

    if (introCompleteTimeoutRef.current !== null) {
      window.clearTimeout(introCompleteTimeoutRef.current);
      introCompleteTimeoutRef.current = null;
    }

    if (introReadyTimeoutRef.current !== null) {
      window.clearTimeout(introReadyTimeoutRef.current);
      introReadyTimeoutRef.current = null;
    }
  }, []);

  // Input takes precedence over pending decodes, both frames and the stagger.
  // Keep the native event and target; replaying a click would break modifiers.
  const interruptIntro = () => {
    if (introPhase === "done") return;
    shouldPlayIntroRef.current = false;
    clearScheduledIntro();
    setIntroPhase("done");
  };
  const pressed = useRef<{
    id: number;
    x: number;
    y: number;
    dragged: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    if (introPhase !== "pre") onIntroReady?.();
  }, [introPhase, onIntroReady]);

  const preloadImageSource = useCallback(
    (src: string): Promise<void> =>
      backdropPreloader.requestPosterNow(src, posterOptions(src)),
    [posterOptions],
  );
  const prepareRenderedPoster = useCallback(
    (index: number, src: string) => {
      const image = scrollerRef.current?.querySelector<HTMLImageElement>(
        `[data-movie-scroller-item-index="${index}"] img`,
      );
      return image?.decode ? image.decode() : preloadImageSource(src);
    },
    [preloadImageSource],
  );

  const startIntroAnimation = useCallback(() => {
    const begin = () => {
      setIntroPhase("animating");
      introCompleteTimeoutRef.current = window.setTimeout(() => {
        setIntroPhase("done");
        introCompleteTimeoutRef.current = null;
      }, INTRO_DURATION_MS + INTRO_MAX_STAGGER_MS);
    };

    // The home scroller has already been laid out behind the server row.
    // Start as soon as the opening images settle. Never replay an entrance
    // over links exposed by the HTML deadline during a slow decode.
    if (onIntroReady) {
      if (
        document.documentElement.dataset.homeIntro !== "pending" ||
        prefersReducedMotion()
      ) {
        setIntroPhase("done");
        return;
      }
      begin();
      return;
    }

    introStartFrameRef.current = window.requestAnimationFrame(() => {
      introStartFrameRef.current = null;
      introCommitFrameRef.current = window.requestAnimationFrame(() => {
        introCommitFrameRef.current = null;
        introDelayTimeoutRef.current = window.setTimeout(() => {
          introDelayTimeoutRef.current = null;
          begin();
        }, INTRO_START_DELAY_MS);
      });
    });
  }, [onIntroReady]);

  useLayoutEffect(() => {
    centerAnchorMovie();
  }, [centerAnchorMovie, direction]);

  useLayoutEffect(() => {
    if (!scrollRequest) {
      return;
    }

    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }

    if (
      Math.abs(getScrollerOffset(scroller) - scrollRequest.scrollLeft) > 0.5
    ) {
      setScrollerOffset(scroller, scrollRequest.scrollLeft);
    }

    updateWindowFromScroller();
    onScrollRequestApplied?.(scrollRequest.nonce);
  }, [onScrollRequestApplied, scrollRequest, updateWindowFromScroller]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      return;
    }

    let width = scroller.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width !== scroller.clientWidth) {
        width = scroller.clientWidth;
        centerAnchorMovie();
      } else updateWindowFromScroller();
    });
    observer.observe(scroller);

    return () => {
      observer.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [centerAnchorMovie, updateWindowFromScroller]);

  useEffect(() => {
    if (near === null || !shouldPlayIntroRef.current) {
      return;
    }

    let isActive = true;
    const introAnimatedStart = clamp(
      centeredAnchorIndex - INTRO_LEADING_CARD_COUNT,
      0,
      totalItems - 1,
    );
    const introAnimatedEnd = clamp(
      introAnimatedStart + INTRO_TARGET_CARD_COUNT - 1,
      0,
      totalItems - 1,
    );
    const openingPosters = new Map<string, number>();

    for (let i = introAnimatedStart; i <= introAnimatedEnd; i += 1) {
      const movie = allMovies[i % movieCount];

      const src = movie && posterSource(movie);
      if (src && !openingPosters.has(src)) {
        openingPosters.set(src, i);
      }
    }

    const finishIntroSetup = () => {
      if (!isActive || !shouldPlayIntroRef.current) {
        return;
      }

      shouldPlayIntroRef.current = false;

      if (introReadyTimeoutRef.current !== null) {
        window.clearTimeout(introReadyTimeoutRef.current);
        introReadyTimeoutRef.current = null;
      }

      clearScheduledIntro();
      startIntroAnimation();
    };

    if (!near || openingPosters.size === 0) {
      finishIntroSetup();
    } else {
      void Promise.allSettled(
        [...openingPosters].map(([src, index]) =>
          prepareRenderedPoster(index, src)),
      ).then(finishIntroSetup);

      introReadyTimeoutRef.current = window.setTimeout(() => {
        finishIntroSetup();
      }, INTRO_IMAGE_READY_TIMEOUT_MS);
    }

    return () => {
      isActive = false;
      if (shouldPlayIntroRef.current) {
        clearScheduledIntro();
      }
    };
  }, [
    allMovies,
    clearScheduledIntro,
    centeredAnchorIndex,
    movieCount,
    prepareRenderedPoster,
    near,
    posterSource,
    startIntroAnimation,
    totalItems,
  ]);

  useEffect(() => {
    return () => {
      clearScheduledIntro();
    };
  }, [clearScheduledIntro]);

  // Keep render overscan for focus and motion. It does not determine what
  // the browser is allowed to fetch, even on a reduced-motion first visit.
  const { first, last } = visiblePosters(
    effectiveScrollLeft,
    effectiveViewportWidth,
    itemSpan,
    gap,
    totalItems,
  );
  const openingStart = centeredAnchorIndex - INTRO_LEADING_CARD_COUNT;
  const opening =
    !travel &&
    first < openingStart + INTRO_TARGET_CARD_COUNT &&
    last >= openingStart;
  const firstPoster = opening ? Math.min(first, openingStart) : first;
  const lastPoster = opening
    ? Math.max(last, openingStart + INTRO_TARGET_CARD_COUNT - 1)
    : last;

  useEffect(() => {
    // Resizing across a breakpoint changes the card span before the browser
    // recenters the track. Never queue movies from the stale pixel offset.
    if (!near || !movieCount || viewport.itemSpan !== itemSpan) return;
    const critical = new Set<string>();
    for (
      let i = Math.max(0, firstPoster);
      i <= Math.min(lastPoster, totalItems - 1);
      i++
    ) {
      const src = posterSource(allMovies[i % movieCount]);
      if (src) critical.add(src);
    }
    const release = backdropPreloader.protectPosters(
      [...critical],
      Promise.all([...critical].map(preloadImageSource)),
    );
    const cancel = travel
      ? backdropPreloader.warmPosters(
          posterNeighbors(first, last, totalItems, travel)
            .map((i) => posterSource(allMovies[i % movieCount]))
            .filter((src) => src && !critical.has(src)),
          posterOptions,
        )
      : undefined;
    return () => {
      cancel?.();
      release();
    };
  }, [
    near,
    itemSpan,
    viewport.itemSpan,
    allMovies,
    firstPoster,
    lastPoster,
    first,
    last,
    totalItems,
    travel,
    movieCount,
    posterOptions,
    posterSource,
    preloadImageSource,
  ]);

  const visibleStart = effectiveRange.firstVisible;
  const visibleEnd =
    effectiveRange.firstVisible + effectiveRange.visibleCount - 1;
  const focusTrackCenter = effectiveScrollLeft + focusViewportCenter;
  const fullOpacityRadius =
    effectiveViewportWidth > 0
      ? clamp(effectiveViewportWidth * 0.12, 52, 96)
      : 96;
  const fadeEndDistance =
    effectiveViewportWidth > 0
      ? Math.max(effectiveViewportWidth / 2 + cardWidth * 0.5, cardWidth)
      : cardWidth;
  const focusPlateau = Math.max(itemSpan * 0.16, 28);
  const waveRadius = Math.max(itemSpan * 1.8, cardWidth * 1.55);
  const hasIntroPhase = introPhase !== "done" && selectedItemIndex === null;
  const isIntroPre = introPhase === "pre" && selectedItemIndex === null;
  const introAnimatedStart = clamp(
    centeredAnchorIndex - INTRO_LEADING_CARD_COUNT,
    0,
    totalItems - 1,
  );
  const introAnimatedEnd = clamp(
    introAnimatedStart + INTRO_TARGET_CARD_COUNT - 1,
    0,
    totalItems - 1,
  );
  const introLeadCardScreenLeft =
    gap + introAnimatedStart * itemSpan - effectiveScrollLeft;
  const introTravelDistance =
    Math.max(0, introLeadCardScreenLeft) +
    cardWidth +
    INTRO_OFFSCREEN_GUTTER_PX;
  const leftFadeEndDistance = getDirectionalDistance(
    Math.max(fadeEndDistance * 0.56, focusViewportCenter + cardWidth * 0.32),
  );
  const rightFadeEndDistance = getDirectionalDistance(
    Math.max(
      fadeEndDistance * 1.48,
      effectiveViewportWidth - focusViewportCenter + cardWidth * 0.72,
    ),
  );
  const leftWaveRadius = getDirectionalDistance(
    Math.max(waveRadius * 0.72, itemSpan * 1.18),
  );
  const rightWaveRadius = getDirectionalDistance(
    Math.max(waveRadius * 1.72, itemSpan * 3.2),
  );

  function getWaveLift(signedDistance: number): number {
    const radius = signedDistance < 0 ? leftWaveRadius : rightWaveRadius;
    if (effectiveViewportWidth <= 0 || radius <= focusPlateau) return 0;
    const progress = clamp(
      1 -
        Math.max(Math.abs(signedDistance) - focusPlateau, 0) /
          (radius - focusPlateau),
      0,
      1,
    );
    return Math.sin((progress * Math.PI) / 2);
  }

  function fitsInViewport(index: number): boolean {
    const center = gap + index * itemSpan + cardWidth / 2;
    const scale =
      1 + focusedScaleBoost * getWaveLift(center - focusTrackCenter);
    const halfWidth = (cardWidth * scale) / 2;
    return (
      center - halfWidth >= effectiveScrollLeft - 1 &&
      center + halfWidth <= effectiveScrollLeft + effectiveViewportWidth + 1
    );
  }

  // Keep the render overscan out of the tab order so focusing a card doesn't scroll the shelf.
  // One copy per visible movie is exposed even when the shelf repeats a short lineup.
  const accessibleCards = new Map<string, number>();
  for (
    let i = effectiveRange.start;
    movieCount > 0 && i <= effectiveRange.end;
    i += 1
  ) {
    if (!fitsInViewport(i)) continue;
    const movie = allMovies[i % movieCount];
    const current = accessibleCards.get(movie.tmdbId);
    const distance = (index: number) =>
      Math.abs(gap + index * itemSpan + cardWidth / 2 - focusTrackCenter);
    if (current === undefined || distance(i) < distance(current)) {
      accessibleCards.set(movie.tmdbId, i);
    }
  }
  let fallbackTabCard: number | null = null;
  if (movieCount > 0 && accessibleCards.size === 0) {
    fallbackTabCard = clamp(
      Math.round(
        (effectiveScrollLeft +
          effectiveViewportWidth / 2 -
          gap -
          cardWidth / 2) /
          itemSpan,
      ),
      effectiveRange.start,
      effectiveRange.end,
    );
    accessibleCards.set(
      allMovies[fallbackTabCard % movieCount].tmdbId,
      fallbackTabCard,
    );
  }
  if (
    movieCount > 0 &&
    focusedCardIndex !== null &&
    focusedCardIndex >= effectiveRange.start &&
    focusedCardIndex <= effectiveRange.end
  ) {
    accessibleCards.set(
      allMovies[focusedCardIndex % movieCount].tmdbId,
      focusedCardIndex,
    );
  }

  const cards =
    movieCount === 0
      ? []
      : Array.from({ length: effectiveRange.end - effectiveRange.start + 1 }, (
          _,
          offset,
        ) => {
          const i = effectiveRange.start + offset;
          const movie = allMovies[i % movieCount];
          const movieIndex = i % movieCount;
          const isVisible = i >= visibleStart && i <= visibleEnd;
          const isSelected = selectedItemIndex === i;
          const relativeIndex =
            selectedItemIndex === null ? null : i - selectedItemIndex;
          const left = gap + i * itemSpan;
          const cardCenter = left + cardWidth / 2;
          const signedDistanceFromFocus = cardCenter - focusTrackCenter;
          const distanceFromCenter = Math.abs(signedDistanceFromFocus);
          // Distances run from the inline start in both languages.
          const isBeforeFocusOnTrack = signedDistanceFromFocus < 0;
          const directionalFadeEndDistance = isBeforeFocusOnTrack
            ? leftFadeEndDistance
            : rightFadeEndDistance;
          const fadeProgress =
            directionalFadeEndDistance > fullOpacityRadius
              ? clamp(
                  (distanceFromCenter - fullOpacityRadius) /
                    (directionalFadeEndDistance - fullOpacityRadius),
                  0,
                  1,
                )
              : 1;
          const opacity =
            effectiveViewportWidth > 0 ? 1 - easeInQuad(fadeProgress) : 1;
          const shouldAnimateIntroCard =
            hasIntroPhase && i >= introAnimatedStart && i <= introAnimatedEnd;
          const introOrder = shouldAnimateIntroCard
            ? i - introAnimatedStart
            : 0;
          const introDelayMs = Math.min(
            INTRO_MAX_STAGGER_MS,
            introOrder * INTRO_STAGGER_STEP_MS,
          );
          const introTranslateX =
            isIntroPre && shouldAnimateIntroCard ? -introTravelDistance : 0;
          const renderedOpacity =
            useEdgeMask || (selectedItemIndex === null && isMobile)
              ? 1
              : opacity;
          const introOpacity =
            isIntroPre && shouldAnimateIntroCard ? 0 : renderedOpacity;
          const waveLift = getWaveLift(signedDistanceFromFocus);
          const scale = 1 + focusedScaleBoost * waveLift;
          const cardState: MovieScrollerCardState = {
            itemIndex: i,
            movieIndex,
            movie,
            isVisible,
            isSelected,
            selectedItemIndex,
            relativeIndex,
            positionalOpacity: opacity,
          };
          const cardClassName = getCardClassName?.(cardState);
          const cardStyle = getCardStyle?.(cardState);
          const isKeyboardInteractive =
            Boolean(onSelectMovie) && selectedItemIndex === null;
          const isAccessibleCard = accessibleCards.get(movie.tmdbId) === i;
          const isTabbable =
            isKeyboardInteractive &&
            isAccessibleCard &&
            (i === fallbackTabCard || fitsInViewport(i));
          const activateMovie = (target: HTMLElement) => {
            const rect = target.getBoundingClientRect();

            onSelectMovie?.(
              movie,
              {
                top: rect.top,
                left: rect.left,
                width: rect.width,
                height: rect.height,
              },
              i,
              renderedOpacity,
            );
          };

          const handleSelectMovie = (
            event: MouseEvent<HTMLAnchorElement | HTMLDivElement>,
          ) => {
            if (event.currentTarget.tagName === "A") {
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                !onSelectMovie
              ) {
                return;
              }
              event.preventDefault();
            }
            activateMovie(event.currentTarget);
          };

          const handleCardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
            if (
              !isKeyboardInteractive ||
              event.repeat ||
              (event.key !== "Enter" &&
                event.key !== " " &&
                event.key !== "Spacebar")
            ) {
              return;
            }

            event.preventDefault();
            activateMovie(event.currentTarget);
          };

          const className = ["movie-scroller-card", cardClassName]
            .filter(Boolean)
            .join(" ");
          const style: CSSProperties = {
            position: "absolute",
            insetInlineStart: left,
            bottom: 0,
            width: cardWidth,
            height: cardHeight,
            padding: 0,
            border: "none",
            borderRadius: 14,
            overflow: "hidden",
            opacity: introOpacity,
            background: "transparent",
            cursor: onSelectMovie ? "pointer" : "grab",
            WebkitTapHighlightColor: "transparent",
            transform:
              `translateZ(0) ` +
              `translateX(calc((${introTranslateX}px + var(--card-translate-x, 0px)) * ${direction === "rtl" ? -1 : 1})) ` +
              `translateY(var(--card-translate-y, 0px)) ` +
              `rotate(calc(var(--card-rotate, 0deg) * ${direction === "rtl" ? -1 : 1})) ` +
              `scale(calc(${scale} * var(--card-scale, 1)))`,
            transformOrigin: "center bottom",
            transition: shouldAnimateIntroCard
              ? `transform ${INTRO_DURATION_MS}ms cubic-bezier(0.22, 0.86, 0.24, 1) ${introDelayMs}ms, ` +
                `opacity 540ms ease ${introDelayMs}ms`
              : selectedItemIndex === null && isMobile
                ? "transform 72ms cubic-bezier(0.22, 0.9, 0.34, 1)"
                : "transform 72ms cubic-bezier(0.22, 0.9, 0.34, 1), opacity 80ms linear",
            willChange:
              selectedItemIndex === null && isMobile
                ? "transform"
                : "transform, opacity",
            zIndex: Math.round(waveLift * 100),
            ...cardStyle,
          };
          const criticalPoster = near && i >= firstPoster && i <= lastPoster;
          const src = posterSource(movie);
          const buffered =
            travel !== 0 &&
            i >= first - POSTER_BUFFER &&
            i <= last + POSTER_BUFFER &&
            startedPosters.has(artworkKey(src, posterOptions(src)));
          const poster = (
            <MoviePosterArtwork
              title={movieTitle(movie)}
              tmdbId={movie.tmdbId}
              hebrewPosterSrc={movie.hebrewPosterSrc}
              hebrewPosterSrcSet={movie.hebrewPosterSrcSet}
              imageSrc={movie.imageSrc}
              imageSrcSet={movie.imageSrcSet}
              imageSizes={posterSizes}
              alt={movieTitle(movie)}
              // Offscreen sources are already gated by the low-priority
              // queue. Native lazy loading here can refetch a cached variant
              // when it returns as a loop clone in WebKit.
              loading={criticalPoster ? "eager" : undefined}
              fetchPriority={criticalPoster ? "high" : "low"}
              decoding="async"
              draggable={false}
              showFallbackWhileLoading
              deferRequest={!criticalPoster && !(near && buffered)}
              className="movie-scroller-card-media"
            />
          );
          const cardData = {
            "data-movie-scroller-item-index": i,
            "data-movie-scroller-positional-opacity":
              renderedOpacity.toFixed(6),
            className,
            style,
            "aria-hidden": !isAccessibleCard || undefined,
            onFocus: () => setFocusedCardIndex(i),
            onBlur: () => setFocusedCardIndex(null),
          };

          return movie.movieCode ? (
            <a
              key={`${i}:${movie.tmdbId}`}
              {...cardData}
              href={localizePathname(`/${movie.movieCode}`, language)}
              onClick={handleSelectMovie}
              tabIndex={isTabbable ? 0 : -1}
              aria-label={`${t("Open")} ${movieTitle(movie)} ${t("details")}`}
            >
              <span className="movie-scroller-card-content">{poster}</span>
            </a>
          ) : (
            <div
              key={`${i}:${movie.tmdbId}`}
              {...cardData}
              onClick={handleSelectMovie}
              onKeyDown={handleCardKeyDown}
              role={isKeyboardInteractive ? "button" : undefined}
              tabIndex={isTabbable ? 0 : undefined}
              aria-label={
                isKeyboardInteractive
                  ? `${t("Open")} ${movieTitle(movie)} ${t("details")}`
                  : undefined
              }
            >
              <span className="movie-scroller-card-content">{poster}</span>
            </div>
          );
        });

  const scrollByPoster = (step: -1 | 1) => {
    interruptIntro();
    const element = scrollerRef.current;
    if (!element) return;
    element.scrollBy({
      left: step * itemSpan * (direction === "rtl" ? -1 : 1),
      behavior: prefersReducedMotion() ? "instant" : "smooth",
    });
  };

  const scroller = (
    <section
      ref={scrollerRef}
      dir={direction}
      tabIndex={movieCount > 1 && !showDesktopArrows ? 0 : -1}
      onFocusCapture={interruptIntro}
      onKeyDownCapture={interruptIntro}
      onWheelCapture={interruptIntro}
      onPointerDownCapture={(event) => {
        if (!event.isPrimary) return;
        pressed.current = null;
        if (introPhase === "done") return;
        // The card can move between down and up as the fly-in finishes.
        // Capture on the original link without disabling native touch scroll.
        const card = (event.target as Element).closest<HTMLElement>(
          ".movie-scroller-card",
        );
        if (card && event.button === 0) {
          card.setPointerCapture?.(event.pointerId);
          pressed.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            dragged: false,
          };
        }
        interruptIntro();
      }}
      onPointerMoveCapture={(event) => {
        const down = pressed.current;
        if (
          down &&
          event.pointerId === down.id &&
          Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8
        )
          down.dragged = true;
      }}
      onPointerCancelCapture={() => {
        pressed.current = null;
      }}
      onClickCapture={(event) => {
        interruptIntro();
        const down = pressed.current;
        pressed.current = null;
        if (
          event.detail > 0 &&
          down &&
          (down.dragged ||
            Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8)
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return;
        const step = getHorizontalNavigationStep(event.key, language);
        if (step === null) return;
        event.preventDefault();
        scrollByPoster(step);
      }}
      data-scroller-intro-phase={introPhase}
      onScroll={scheduleWindowUpdate}
      className={className}
      data-edge-mask={useEdgeMask || undefined}
      style={{
        position: "relative",
        width: "100%",
        margin: "0 auto",
        maxWidth,
        overflowX: "auto",
        overflowY: "hidden",
        WebkitOverflowScrolling: "touch",
        scrollbarWidth: "none",
        msOverflowStyle: "none",
      }}
    >
      <div
        style={{
          position: "relative",
          height: maxCardHeight,
          width: trackWidth,
        }}
      >
        {findableTitles
          ? allMovies.map((movie, index) => (
              <span
                key={`${index}:${movie.tmdbId}`}
                className="poster-find-title"
                aria-hidden="true"
                style={{
                  insetInlineStart:
                    gap + (middleSetStartIndex + index) * itemSpan + 8,
                  insetInlineEnd: "auto",
                  width: cardWidth - 16,
                }}
              >
                {movieTitle(movie)}
              </span>
            ))
          : null}
        {cards}
      </div>
    </section>
  );

  if (!showDesktopArrows) {
    return scroller;
  }

  const arrowDisabled = movieCount < 2;

  return (
    <div className="movie-scroller-arrow-row" style={{ maxWidth }}>
      <ScrollArrow
        direction={-1}
        label={t("Scroll posters left")}
        disabled={
          arrowDisabled ||
          (viewport.clientWidth > 0 &&
            (language === "he"
              ? viewport.scrollLeft + viewport.clientWidth >= trackWidth - 1
              : viewport.scrollLeft <= 1))
        }
        onClick={() => scrollByPoster(language === "he" ? 1 : -1)}
      />
      {scroller}
      <ScrollArrow
        direction={1}
        label={t("Scroll posters right")}
        disabled={
          arrowDisabled ||
          (viewport.clientWidth > 0 &&
            (language === "he"
              ? viewport.scrollLeft <= 1
              : viewport.scrollLeft + viewport.clientWidth >= trackWidth - 1))
        }
        onClick={() => scrollByPoster(language === "he" ? -1 : 1)}
      />
    </div>
  );
}
