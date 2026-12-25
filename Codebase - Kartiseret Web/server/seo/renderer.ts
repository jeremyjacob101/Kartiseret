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

let queued: NodeJS.Immediate | undefined;

function loadPublicRenderer() {
  if (queued) {
    clearImmediate(queued);
    queued = undefined;
  }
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
  if (publicRendererPromise || queued) return;
  // Let the first database operation start before the synchronous work of
  // loading SSR. A render that gets here first can start the import directly.
  queued = setImmediate(() => {
    queued = undefined;
    void loadPublicRenderer().catch(() => undefined);
  });
}

export function renderBuiltPublicApplication(
  bootstrap: PublicPageBootstrap,
  timeoutMs?: number,
  display?: PrivatePageDisplay,
): Promise<string> {
  return loadPublicRenderer().then((renderer) =>
    renderer.renderPublicApplication(bootstrap, timeoutMs, display));
}
