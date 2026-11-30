import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { normalizeAppLanguage } from "@kartiseret/contracts/preferences";
import { useUserPreferencesStore } from "../stores/userPreferencesStore";
import type { AppLanguage } from "@kartiseret/contracts/preferences";
import { loadGuestLanguage } from "../prefs/definitions/language";
import type { translateHebrewText } from "./hebrewDictionary";
import { localizePathname } from "./localeRouting";

// eslint-disable-next-line react-refresh/only-export-components
export function getLocalizedMovieTitle(
  movie: { title: string; hebrewTitle?: string | null },
  language: AppLanguage,
): string {
  return language === "he" && movie.hebrewTitle?.trim()
    ? movie.hebrewTitle.trim()
    : movie.title;
}

type HebrewTranslator = typeof translateHebrewText;

type LocaleContextValue = {
  language: AppLanguage;
  direction: "ltr" | "rtl";
  t: (text: string) => string;
  movieTitle: (movie: { title: string; hebrewTitle?: string | null }) => string;
  cityName: (city: string, hebrewName?: string | null) => string;
  setLanguage: (language: AppLanguage) => Promise<void>;
};

const LocaleContext = createContext<LocaleContextValue | null>(null);
const DEFAULT_LOCALE_CONTEXT: LocaleContextValue = {
  language: "en",
  direction: "ltr",
  t: (text) => text,
  movieTitle: (movie) => movie.title,
  cityName: (city) => city,
  setLanguage: async () => undefined,
};

export function LocaleProvider({
  initialLanguage,
  children,
  initialHebrewTranslator,
}: {
  initialLanguage: AppLanguage;
  initialHebrewTranslator?: HebrewTranslator;
  children: ReactNode;
}) {
  const user = useUserPreferencesStore((state) => state.user);
  const savedLanguage = useUserPreferencesStore(
    (state) => state.preferences.language,
  );
  const documentDisplay = useUserPreferencesStore(
    (state) => state.documentDisplay,
  );
  const saveLanguage = useUserPreferencesStore((state) => state.saveLanguage);
  const [guestLanguage, setGuestLanguage] = useState<AppLanguage | null>(null);
  const [hebrewTranslator, setHebrewTranslator] =
    useState<HebrewTranslator | null>(() => initialHebrewTranslator ?? null);
  const language = user
    ? normalizeAppLanguage(savedLanguage)
    : documentDisplay
      ? normalizeAppLanguage(documentDisplay.preferences.language)
      : (guestLanguage ?? initialLanguage);
  const direction = language === "he" ? "rtl" : "ltr";

  useEffect(() => {
    // Load the browser-only guest preference after hydration to keep SSR markup stable.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGuestLanguage(loadGuestLanguage());
  }, []);

  useEffect(() => {
    if (language !== "he" || hebrewTranslator) return;
    let active = true;
    void import("./hebrewDictionary").then((dictionary) => {
      if (active) setHebrewTranslator(() => dictionary.translateHebrewText);
    });
    return () => {
      active = false;
    };
  }, [hebrewTranslator, language]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = language;
    root.dir = direction;
  }, [direction, language]);

  const value = useMemo<LocaleContextValue>(
    () => ({
      language,
      direction,
      t: (text) =>
        language === "he" ? (hebrewTranslator?.(text) ?? text) : text,
      movieTitle: (movie) => getLocalizedMovieTitle(movie, language),
      cityName: (city, hebrewName) =>
        language === "he"
          ? hebrewName?.trim() || hebrewTranslator?.(city) || city
          : city,
      setLanguage: async (nextLanguage) => {
        const normalizedLanguage = normalizeAppLanguage(nextLanguage);
        const saved = await saveLanguage(normalizedLanguage);
        if (!saved) return;
        const url = new URL(window.location.href);
        url.pathname = localizePathname(url.pathname, normalizedLanguage);
        window.location.assign(`${url.pathname}${url.search}${url.hash}`);
      },
    }),
    [direction, hebrewTranslator, language, saveLanguage],
  );

  return (
    <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext) ?? DEFAULT_LOCALE_CONTEXT;
}
