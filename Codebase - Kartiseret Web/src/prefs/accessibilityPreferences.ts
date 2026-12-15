import { useSyncExternalStore } from "react";

const preferenceKeys = [
  "larger-text",
  "reduce-motion",
  "high-contrast",
  "highlight-links",
] as const;
type AccessibilityPreference = (typeof preferenceKeys)[number];

const changeEvent = "kartiseret:accessibility-preferences";
const storageKey = (key: AccessibilityPreference) => `kartiseret:${key}`;

function isEnabled(key: AccessibilityPreference): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.hasAttribute(`data-${key}`)
  );
}

export function initializeAccessibilityPreferences(): void {
  try {
    for (const key of preferenceKeys) {
      document.documentElement.toggleAttribute(
        `data-${key}`,
        window.localStorage.getItem(storageKey(key)) === "true",
      );
    }
  } catch {
    // Browsers can block storage while still allowing changes for the page.
  }
}

export function setAccessibilityPreference(
  key: AccessibilityPreference,
  enabled: boolean,
): void {
  document.documentElement.toggleAttribute(`data-${key}`, enabled);
  try {
    if (enabled) window.localStorage.setItem(storageKey(key), "true");
    else window.localStorage.removeItem(storageKey(key));
  } catch {
    // The active document still reflects the new preference.
  }
  window.dispatchEvent(new Event(changeEvent));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
}

function getServerSnapshot(): boolean {
  return false;
}

export function useAccessibilityPreference(
  key: AccessibilityPreference,
): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isEnabled(key),
    getServerSnapshot,
  );
}

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    (isEnabled("reduce-motion") ||
      window.matchMedia(reducedMotionQuery).matches)
  );
}

export function subscribeToReducedMotion(listener: () => void): () => void {
  const media = window.matchMedia(reducedMotionQuery);
  const unsubscribe = subscribe(listener);
  media.addEventListener("change", listener);
  return () => {
    unsubscribe();
    media.removeEventListener("change", listener);
  };
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeToReducedMotion,
    prefersReducedMotion,
    getServerSnapshot,
  );
}
