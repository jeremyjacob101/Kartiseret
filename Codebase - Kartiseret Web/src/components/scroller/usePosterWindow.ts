import { useLayoutEffect, type RefObject } from "react";
import { backdropPreloader } from "./backdropPreloader";
import { posterNeighbors } from "./artworkWindow";

// Observe stable tiles, including those with a placeholder or no artwork.
// Keep the complete schedule, Find targets and links in the document.
export function usePosterWindow(
  root: RefObject<HTMLElement | null>,
  items: unknown,
) {
  useLayoutEffect(() => {
    const list = root.current;
    if (!list) return;
    const tiles = Array.from(
      list.querySelectorAll(
        ".poster-grid-page-tile-link, .cinematheques-poster-button, .all-showtimes-poster-shell",
      ),
    );
    if (!tiles.length) return;
    const slots = new Map(tiles.map((tile, i) => [tile, i]));
    const poster = (i: number) =>
      tiles[i].querySelector<HTMLImageElement>(
        "img.poster-grid-page-image, img.cinematheques-poster, img.all-showtimes-poster",
      );
    const reveal = (i: number) => {
      const img = poster(i);
      if (img && !img.hasAttribute("data-poster-ready"))
        img.setAttribute("data-poster-ready", "");
    };
    if (typeof IntersectionObserver === "undefined") {
      tiles.forEach((_, i) => reveal(i));
      return;
    }
    const visible = new Set<number>();
    let cancel: (() => void) | undefined;
    let previous = window.scrollY;
    let direction = Math.sign(previous);
    const update = () => {
      cancel?.();
      if (!visible.size) return;
      for (const i of visible) reveal(i);
      if (!direction) return;
      const first = Math.min(...visible),
        last = Math.max(...visible);
      const pending = new Map<string, HTMLImageElement>();
      for (const i of posterNeighbors(first, last, tiles.length, direction)) {
        const img = poster(i);
        if (img?.src && !img.hasAttribute("data-poster-ready"))
          pending.set(img.src, img);
      }
      if (pending.size)
        cancel = backdropPreloader.warmPosters([...pending.keys()], (src) => {
          const img = pending.get(src)!;
          return { srcSet: img.srcset, sizes: img.sizes };
        });
    };
    // A first step or reversal inside the same row may have no intersection
    // changes. Never warm the old range during a jump to a different row.
    const scroll = () => {
      const delta = window.scrollY - previous;
      if (!delta) return;
      previous = window.scrollY;
      if (direction === Math.sign(delta)) return;
      direction = Math.sign(delta);
      cancel?.();
      if (
        visible.size &&
        tiles[Math.max(...visible)].getBoundingClientRect().bottom > 0 &&
        tiles[Math.min(...visible)].getBoundingClientRect().top <
          window.innerHeight
      )
        update();
    };
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const i = slots.get(e.target);
        if (i === undefined) continue;
        if (e.isIntersecting) visible.add(i);
        else visible.delete(i);
      }
      update();
    });
    for (const tile of tiles) observer.observe(tile);
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", scroll);
      cancel?.();
    };
  }, [root, items]);
}
