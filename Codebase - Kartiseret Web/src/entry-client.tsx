import { initializeUserPreferencesStore, preparePublicPagePreferenceState } from "./stores/userPreferencesStore";
import { privatePageDisplaySchema, type PrivatePageDisplay } from "@kartiseret/contracts/public-render";
import { parsePublicPageBootstrap, seedPublicPageQueries } from "./publicRenderBootstrap";
import { initializeAccessibilityPreferences } from "./prefs/accessibilityPreferences";
import { preloadPublicRouteModules } from "./routing/preloadPublicRouteModules";
import { getRouteLanguage, stripHebrewRoutePrefix } from "./i18n/localeRouting";
import { loadGuestLanguage } from "./prefs/definitions/language";
import { hydrateRoot, createRoot } from "react-dom/client";
import { EntryApplication } from "./entry-application";
import { queryClient } from "./lib/queryClient";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("The application root element is missing.");
const root: HTMLElement = rootElement;
initializeAccessibilityPreferences();

const initialUrl = new URL(window.location.href);
let bootstrapUrl: URL | null = null;
const bootstrapElement = document.getElementById("kartiseret-bootstrap");
let bootstrap: ReturnType<typeof parsePublicPageBootstrap> = null;
if (bootstrapElement?.textContent) {
  try {
    bootstrap = parsePublicPageBootstrap(
      window.__KARTISERET_BOOTSTRAP__ === undefined
        ? JSON.parse(bootstrapElement.textContent)
        : window.__KARTISERET_BOOTSTRAP__,
    );
    if (bootstrap)
      bootstrapUrl = new URL(bootstrap.pathname, initialUrl.origin);
  } catch {
    bootstrap = null;
  }
}

const requestedDate = initialUrl.searchParams.getAll("date").at(-1);
const canHydrate =
  root.dataset.ssr === "true" &&
  bootstrapUrl?.origin === initialUrl.origin &&
  bootstrapUrl.pathname === initialUrl.pathname &&
  (!requestedDate ||
    !bootstrapUrl.searchParams.has("date") ||
    requestedDate === bootstrapUrl.searchParams.get("date"));

let display: PrivatePageDisplay | undefined;
const displayElement = document.getElementById("kartiseret-display");
if (canHydrate && displayElement?.textContent) {
  try {
    const result = privatePageDisplaySchema.safeParse(
      JSON.parse(displayElement.textContent),
    );
    if (result.success) display = result.data;
  } catch {
    // A malformed snapshot should not prevent the public application loading.
  }
}
displayElement?.remove();
if (
  (canHydrate || root.dataset.ssr !== "true") &&
  initialUrl.pathname !== "/unsubscribe/letterboxd"
) {
  initializeUserPreferencesStore(display);
}

document.documentElement.classList.remove(
  "no-js",
  "ssr-pending",
  "ssr-poster-entrance",
);
document.documentElement.classList.add("js");

function showReloadControl(): void {
  if (root.dataset.ssr === "true") {
    document.documentElement.classList.remove("js");
    document.documentElement.classList.add("no-js");
    if (document.documentElement.dataset.homeIntro === "pending")
      document.documentElement.dataset.homeIntro = "fallback";
  }
  if (root.querySelector('[data-route-load-error="true"]')) return;

  const notice = document.createElement("p");
  notice.className = "app-inline-note";
  notice.setAttribute("role", "alert");
  notice.dataset.routeLoadError = "true";
  const hebrew = document.documentElement.lang === "he";
  notice.append(
    document.createTextNode(
      hebrew ? "טעינת הדף לא הושלמה. " : "This page could not finish loading. ",
    ),
  );

  const reloadButton = document.createElement("button");
  reloadButton.type = "button";
  reloadButton.className = "app-button";
  reloadButton.textContent = hebrew ? "טעינה מחדש" : "Reload page";
  reloadButton.addEventListener("click", () => window.location.reload());
  notice.append(reloadButton);
  // Keep the schedule still if the movie module fails after first paint.
  const pickerSpace = root.querySelector(".details-day-picker-reserve");
  pickerSpace?.classList.add("has-reload");
  (pickerSpace ?? root).append(notice);
}

async function startClientApplication() {
  if (canHydrate && bootstrap) {
    try {
      const initialLanguage =
        bootstrap.language ?? getRouteLanguage(bootstrap.pathname);
      const [publicRouteComponents, dictionary] = await Promise.all([
        preloadPublicRouteModules(
          bootstrap.resolvedRoute?.renderPath ??
            stripHebrewRoutePrefix(window.location.pathname),
        ),
        initialLanguage === "he" || display?.preferences.language === "he"
          ? import("./i18n/hebrewDictionary")
          : undefined,
      ]);
      const initialHebrewTranslator = dictionary?.translateHebrewText;
      const publicPreferenceSnapshot =
        preparePublicPagePreferenceState(display);
      seedPublicPageQueries(queryClient, bootstrap);
      hydrateRoot(
        root,
        <EntryApplication
          publicPreferenceSnapshot={publicPreferenceSnapshot}
          renderedAt={bootstrap.renderedAt}
          initialLanguage={initialLanguage}
          initialHebrewTranslator={initialHebrewTranslator}
          publicRouteComponents={publicRouteComponents}
          publicRoutePaths={bootstrap.publicRoutePaths}
        />,
      );
    } catch {
      // Retain the rendered page and give the visitor a deliberate recovery path.
      showReloadControl();
    }
    return;
  }

  // A damaged or newer document still has usable server-rendered content.
  // Never replace it with a second application or retry automatically.
  if (root.dataset.ssr === "true") {
    showReloadControl();
    return;
  }

  const initialLanguage = getRouteLanguage(window.location.pathname);
  const storedGuestLanguage = loadGuestLanguage();
  const initialHebrewTranslator =
    initialLanguage === "he" || storedGuestLanguage === "he"
      ? (await import("./i18n/hebrewDictionary")).translateHebrewText
      : undefined;
  createRoot(root).render(
    <EntryApplication
      publicPreferenceSnapshot={null}
      initialLanguage={initialLanguage}
      initialHebrewTranslator={initialHebrewTranslator}
    />,
  );
}

void startClientApplication();
