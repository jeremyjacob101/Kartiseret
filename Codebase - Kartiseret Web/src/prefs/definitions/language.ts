import { APP_LANGUAGES, appLanguageSchema, DEFAULT_APP_LANGUAGE, LANGUAGE_PREFERENCE_COLUMN, LANGUAGE_PREFERENCE_KEY, normalizeAppLanguage } from "@kartiseret/contracts/preferences";
import type { AppLanguage } from "@kartiseret/contracts/preferences";
import type { UserPreferenceDefinition } from "./shared.js";

export {
  APP_LANGUAGES,
  appLanguageSchema,
  DEFAULT_APP_LANGUAGE,
  LANGUAGE_PREFERENCE_COLUMN,
  LANGUAGE_PREFERENCE_KEY,
  normalizeAppLanguage,
};
export type { AppLanguage };

const GUEST_LANGUAGE_KEY = "guest_language_v1";

export function loadGuestLanguage(): AppLanguage | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(GUEST_LANGUAGE_KEY);
    return raw ? appLanguageSchema.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveGuestLanguage(language: AppLanguage): void {
  try {
    window.localStorage.setItem(
      GUEST_LANGUAGE_KEY,
      normalizeAppLanguage(language),
    );
  } catch {
    // Keep the in-memory preference when local storage is unavailable.
  }
}

export const languagePreferenceDefinition: UserPreferenceDefinition<
  typeof LANGUAGE_PREFERENCE_KEY,
  AppLanguage,
  AppLanguage
> = {
  key: LANGUAGE_PREFERENCE_KEY,
  column: LANGUAGE_PREFERENCE_COLUMN,
  defaultValue: DEFAULT_APP_LANGUAGE,
  options: APP_LANGUAGES,
  copy: (value) => value,
  parse: (value) => normalizeAppLanguage(value),
  guestPersistence: {
    load: loadGuestLanguage,
    save: saveGuestLanguage,
  },
};
