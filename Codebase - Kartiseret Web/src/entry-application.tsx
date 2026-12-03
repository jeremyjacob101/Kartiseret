import { preparePublicPagePreferenceState, PublicPreferencesSnapshotProvider } from "./stores/userPreferencesStore";
import { applyBootstrappedDeviceTypeToDocument, initializeDeviceStore } from "./device/useDeviceType";
import { MovieDisplayPreferencesProvider } from "./contexts/MovieDisplayPreferencesProvider";
import { PublicRouteComponentsProvider } from "./routing/PublicRouteComponentsProvider";
import type { PublicRouteComponents } from "./routing/PublicRouteComponentsContext";
import { PublicRoutePathsProvider } from "./routing/PublicRoutePathsProvider";
import { getRouteBasename, getRouteLanguage } from "./i18n/localeRouting";
import { PublicRenderClockProvider } from "./contexts/PublicRenderClock";
import type { AppLanguage } from "@kartiseret/contracts/preferences";
import type { translateHebrewText } from "./i18n/hebrewDictionary";
import { StrictMode, useEffect, useLayoutEffect } from "react";
import { filterAnalyticsEvent } from "./lib/analyticsPrivacy";
import { QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, useLocation } from "react-router";
import { Analytics } from "@vercel/analytics/react";
import { queryClient } from "./lib/queryClient";
import { LocaleProvider } from "./i18n/locale";
import { App } from "./App";

function ApplicationRoutes() {
  const location = useLocation();
  if (location.pathname === "/unsubscribe/letterboxd") return <App />;
  return (
    <MovieDisplayPreferencesProvider>
      <App />
      <ClientStartup />
    </MovieDisplayPreferencesProvider>
  );
}

function ClientStartup() {
  useLayoutEffect(() => {
    const root = document.getElementById("root");
    const hasIntroCards = root?.querySelector(
      '.movie-scroller-card[data-movie-scroller-intro-card="true"]',
    );
    if (!hasIntroCards) {
      document.documentElement.classList.remove("no-js");
      document.documentElement.classList.add("js");
    }
  }, []);

  useEffect(() => {
    initializeDeviceStore();
    applyBootstrappedDeviceTypeToDocument();
  }, []);

  return null;
}

export function EntryApplication({
  publicPreferenceSnapshot,
  renderedAt,
  initialLanguage,
  initialHebrewTranslator,
  publicRouteComponents = {},
  publicRoutePaths = {},
}: {
  publicPreferenceSnapshot: ReturnType<
    typeof preparePublicPagePreferenceState
  > | null;
  renderedAt?: string;
  initialLanguage?: AppLanguage;
  initialHebrewTranslator?: typeof translateHebrewText;
  publicRouteComponents?: PublicRouteComponents;
  publicRoutePaths?: Record<string, string>;
}) {
  const app = (
    <PublicRenderClockProvider initialInstant={renderedAt}>
      <StrictMode>
        <PublicRoutePathsProvider paths={publicRoutePaths}>
          <PublicRouteComponentsProvider components={publicRouteComponents}>
            <QueryClientProvider client={queryClient}>
              <BrowserRouter
                basename={getRouteBasename(window.location.pathname)}
              >
                <LocaleProvider
                  initialLanguage={
                    initialLanguage ??
                    getRouteLanguage(window.location.pathname)
                  }
                  initialHebrewTranslator={initialHebrewTranslator}
                >
                  <ApplicationRoutes />
                </LocaleProvider>
                <Analytics beforeSend={filterAnalyticsEvent} />
              </BrowserRouter>
            </QueryClientProvider>
          </PublicRouteComponentsProvider>
        </PublicRoutePathsProvider>
      </StrictMode>
    </PublicRenderClockProvider>
  );

  if (publicPreferenceSnapshot) {
    return (
      <PublicPreferencesSnapshotProvider snapshot={publicPreferenceSnapshot}>
        {app}
      </PublicPreferencesSnapshotProvider>
    );
  }

  return app;
}
