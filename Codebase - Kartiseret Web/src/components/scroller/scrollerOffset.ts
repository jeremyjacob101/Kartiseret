/** Distance from the track's inline start, independent of DOM scrollLeft's sign. */
export function getScrollerOffset(scroller: HTMLElement): number {
  return Math.max(
    0,
    scroller.dir === "rtl" ? -scroller.scrollLeft : scroller.scrollLeft,
  );
}

export function setScrollerOffset(scroller: HTMLElement, offset: number): void {
  scroller.scrollLeft = scroller.dir === "rtl" ? -offset : offset;
}
