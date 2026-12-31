import { useLayoutEffect, useState, type RefObject } from "react";

// Only start a row once. Keep the bounded window intact when scrolling
// away, including the visitor's position when they come back.
export function useShelfVisibility(ref: RefObject<HTMLElement | null>) {
  const [started, setStarted] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row || typeof IntersectionObserver === "undefined") {
      setStarted(true);
      return;
    }
    const box = row.getBoundingClientRect();
    if (box.top < window.innerHeight && box.bottom > 0) {
      setStarted(true);
      return;
    }
    setStarted(false);
    let observer: IntersectionObserver;
    const stop = () => {
      observer?.disconnect();
      window.removeEventListener("scroll", prepare);
    };
    const observe = (margin: number) => {
      observer?.disconnect();
      observer = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) {
            setStarted(true);
            stop();
          }
        },
        { rootMargin: margin + "px 0px" },
      );
      observer.observe(row);
    };
    // Before the first vertical scroll use the real viewport. Afterwards
    // give the next row roughly one desktop card of lead time.
    const prepare = () => observe(220);
    window.addEventListener("scroll", prepare, { once: true, passive: true });
    observe(window.scrollY ? 220 : 0);
    return stop;
  }, [ref]);
  return started;
}
