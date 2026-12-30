import { preparePublicPagePreferenceState, PublicPreferencesSnapshotProvider } from "./stores/userPreferencesStore.js";
import type { PrivatePageDisplay, PublicPageDocument } from "@kartiseret/contracts/public-render";
import { MovieDisplayPreferencesProvider } from "./contexts/MovieDisplayPreferencesProvider.js";
import { parsePublicPageBootstrap, seedPublicPageQueries } from "./publicRenderBootstrap.js";
import { PublicRouteComponentsProvider } from "./routing/PublicRouteComponentsProvider.js";
import type { PublicRouteComponents } from "./routing/PublicRouteComponentsContext.js";
import { preloadPublicRouteModules } from "./routing/preloadPublicRouteModules.js";
import { PublicRoutePathsProvider } from "./routing/PublicRoutePathsProvider.js";
import { getRouteBasename, getRouteLanguage } from "./i18n/localeRouting.js";
import { PublicRenderClockProvider } from "./contexts/PublicRenderClock.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AppLanguage } from "@kartiseret/contracts/preferences";
import { stripHebrewRoutePrefix } from "./i18n/localeRouting.js";
import { renderToPipeableStream } from "react-dom/server";
import { LocaleProvider } from "./i18n/locale.js";
import { StaticRouter } from "react-router";
import { PassThrough } from "node:stream";
import { App } from "./App.js";

function withTimeout<Value>(
  operation: Promise<Value>,
  timeoutMs: number,
): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Public page rendering exceeded its deadline.")),
        timeoutMs,
      );
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function createRequestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function createApplication(
  pathname: string,
  renderedAt: string,
  queryClient: QueryClient,
  preferenceSnapshot: ReturnType<typeof preparePublicPagePreferenceState>,
  routeComponents: PublicRouteComponents,
  publicRoutePaths: Record<string, string>,
  initialLanguage: AppLanguage,
  initialHebrewTranslator?: typeof import("./i18n/hebrewDictionary.js").translateHebrewText,
) {
  return (
    <PublicRenderClockProvider initialInstant={renderedAt}>
      <PublicPreferencesSnapshotProvider snapshot={preferenceSnapshot}>
        <QueryClientProvider client={queryClient}>
          <StaticRouter
            basename={getRouteBasename(pathname)}
            location={pathname}
          >
            <LocaleProvider
              initialLanguage={initialLanguage}
              initialHebrewTranslator={initialHebrewTranslator}
            >
              <MovieDisplayPreferencesProvider>
                <PublicRoutePathsProvider paths={publicRoutePaths}>
                  <PublicRouteComponentsProvider components={routeComponents}>
                    <App />
                  </PublicRouteComponentsProvider>
                </PublicRoutePathsProvider>
              </MovieDisplayPreferencesProvider>
            </LocaleProvider>
          </StaticRouter>
        </QueryClientProvider>
      </PublicPreferencesSnapshotProvider>
    </PublicRenderClockProvider>
  );
}

export async function renderPublicApplication(
  document: PublicPageDocument,
  timeoutMs = 12_000,
  display?: PrivatePageDisplay,
): Promise<string> {
  const startedAt = Date.now();
  // The page handler has already parsed v1. Do not traverse the entire
  // catalog a second time on every request.
  const bootstrap =
    document.version === 1 ? document : parsePublicPageBootstrap(document);
  if (!bootstrap) throw new Error("Invalid public page bootstrap.");
  const routeLanguage =
    bootstrap.language ?? getRouteLanguage(bootstrap.pathname);
  const routeComponents = await withTimeout(
    preloadPublicRouteModules(
      bootstrap.resolvedRoute?.renderPath ??
        stripHebrewRoutePrefix(bootstrap.pathname),
    ),
    timeoutMs,
  );
  const remainingTimeoutMs = timeoutMs - (Date.now() - startedAt);
  if (remainingTimeoutMs <= 0) {
    throw new Error("Public page rendering exceeded its deadline.");
  }
  const preferenceSnapshot = preparePublicPagePreferenceState(display);
  const initialHebrewTranslator =
    routeLanguage === "he" || display?.preferences.language === "he"
      ? (await import("./i18n/hebrewDictionary.js")).translateHebrewText
      : undefined;

  const queryClient = createRequestQueryClient();
  seedPublicPageQueries(queryClient, bootstrap);
  const application = createApplication(
    bootstrap.pathname,
    bootstrap.renderedAt,
    queryClient,
    preferenceSnapshot,
    routeComponents,
    bootstrap.publicRoutePaths ?? {},
    routeLanguage,
    initialHebrewTranslator,
  );

  return new Promise((resolve, reject) => {
    let completed = false;
    const rendererHandle: {
      current: ReturnType<typeof renderToPipeableStream> | null;
    } = { current: null };
    let renderError: unknown;
    const stream = new PassThrough();
    const fail = (error: unknown) => {
      if (completed) return;
      completed = true;
      clearTimeout(timer);
      queryClient.clear();
      reject(error);
    };
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    stream.on("error", fail);
    stream.on("end", () => {
      if (completed) return;
      completed = true;
      clearTimeout(timer);
      queryClient.clear();
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    const timer = setTimeout(() => {
      rendererHandle.current?.abort();
      fail(new Error("Public page rendering exceeded its deadline."));
    }, remainingTimeoutMs);

    rendererHandle.current = renderToPipeableStream(application, {
      onAllReady() {
        if (renderError !== undefined) {
          fail(renderError);
          return;
        }
        if (!completed) rendererHandle.current?.pipe(stream);
      },
      onShellError: fail,
      onError(error) {
        renderError = error;
      },
    });
  });
}
