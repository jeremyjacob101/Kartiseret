import type { PrivatePageDisplay, PublicPageBootstrap } from "@kartiseret/contracts/public-render";
import { timeSampledStage } from "@kartiseret/server/catalog-timing";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

type PublicRendererModule = {
  renderPublicApplication: (
    bootstrap: PublicPageBootstrap,
    timeoutMs?: number,
    display?: PrivatePageDisplay,
  ) => Promise<string>;
};

let publicRendererPromise: Promise<PublicRendererModule> | null = null;

function loadPublicRenderer() {
  if (!publicRendererPromise) {
    const entryPath = resolve(
      process.cwd(),
      "Codebase - Kartiseret Web/dist-ssr/entry-server.js",
    );
    publicRendererPromise = timeSampledStage(
      "ssr_load",
      () => import(pathToFileURL(entryPath).href),
    )
      .then((module) => module as PublicRendererModule)
      .catch((error: unknown) => {
        publicRendererPromise = null;
        throw error;
      });
  }
  return publicRendererPromise;
}

// A page can still resolve to a 404 or time out before it needs the renderer.
// Observe an early rejection and let the normal render path retry the import.
export function preloadPublicRenderer(): void {
  void loadPublicRenderer().catch(() => undefined);
}

export function renderBuiltPublicApplication(
  bootstrap: PublicPageBootstrap,
  timeoutMs?: number,
  display?: PrivatePageDisplay,
): Promise<string> {
  return loadPublicRenderer().then((renderer) =>
    renderer.renderPublicApplication(bootstrap, timeoutMs, display));
}
