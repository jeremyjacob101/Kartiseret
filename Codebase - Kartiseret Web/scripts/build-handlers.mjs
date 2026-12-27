import { rm, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, sep } from "node:path";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = resolve(root, "packages/server/dist");
const ssr = resolve(root, "Codebase - Kartiseret Web/dist-ssr");
const outdir = resolve(server, "site");

// One graph gives HTML, Open Graph, private preferences and the API a single
// database runtime. Keep the same directory depth as dist/wallet/pass.js
// because its icons are resolved from import.meta.url.
await rm(outdir, { recursive: true, force: true });
const result = await build({
  absWorkingDir: root,
  entryPoints: {
    renderer: resolve(ssr, "server-input.js"),
    seo: "Codebase - Kartiseret Web/server/seo/handler.ts",
    og: "Codebase - Kartiseret Web/server/og/handler.ts",
    image: "Codebase - Kartiseret Web/server/og/imageHandler.ts",
    production: "packages/server/dist/production.js",
  },
  outdir,
  bundle: true,
  splitting: true,
  // Vite can retain empty imports for type-only dependencies. Their package
  // explicitly declares sideEffects false. Keep all other diagnostics.
  logOverride: { "ignored-bare-import": "silent" },
  platform: "node",
  target: "node24",
  format: "esm",
  metafile: true,
  // Keep CommonJS, the database driver and native dependencies in Node.
  // Auth shares the app's Drizzle and Zod modules, behind the private import.
  plugins: [
    {
      name: "shared-server-modules",
      setup(builder) {
        // Preserve tree shaking of the validation helpers. If Vite changes
        // the import shape the guest dependency guard below fails the build.
        builder.onLoad({ filter: /[\\/]dist-ssr[\\/].*\.js$/ }, async ({
          path,
        }) => ({
          contents: (await readFile(path, "utf8")).replaceAll(
            'import { z } from "zod";',
            'import * as z from "zod";',
          ),
        }));
        builder.onResolve(
          {
            filter:
              /^(\.\.?\/|@kartiseret\/server\/)(catalog-timing|logging)(\.js)?$/,
          },
          ({ path, importer }) => {
            if (!path.startsWith("@") && !importer.startsWith(server + sep))
              return;
            const name = path.split("/").at(-1).replace(/\.js$/, "");
            return { path: "@kartiseret/server/" + name, external: true };
          },
        );
        builder.onResolve({ filter: /^[^./]/ }, ({ path }) => {
          if (
            /^(@kartiseret\/|@better-auth\/|better-auth(\/|$)|better-call(\/|$)|jose(\/|$)|drizzle-orm(\/|$)|zod(\/|$))/.test(
              path,
            )
          )
            return;
          return { path, external: true };
        });
      },
    },
  ],
});
const inputs = Object.keys(result.metafile.inputs);
if (
  inputs.some((p) =>
    /packages\/server\/dist\/(catalog-timing|logging)\.js$/.test(p))
)
  throw new Error(
    "Server bundles must share the dispatcher's timing and logging contexts.",
  );

// A static import from the guest entry to auth would silently regress every
// first visit. Inspect the actual split output, following static edges only.
const visited = new Set();
function checkGuestChunk(chunk) {
  if (visited.has(chunk)) return;
  visited.add(chunk);
  const { inputs, imports } = result.metafile.outputs[chunk];
  // The named { z } namespace keeps the entire locale registry in esbuild's
  // shared server chunk. Use import * as z so static accesses can be pruned.
  // The site translations are independent of Zod's validation messages.
  if (
    Object.keys(inputs).some((p) =>
      /\/zod\/v4\/locales\/(?!en\.js$|he\.js$)/.test(p))
  )
    throw new Error("Guest pages must not load the full Zod locale registry.");
  if (
    Object.keys(inputs).some((p) =>
      /(?:better-auth|packages\/server\/dist\/(?:production\.js|auth\/auth\.js))/.test(
        p,
      ))
  )
    throw new Error("Guest pages must not load the private API.");
  for (const edge of imports) {
    if (edge.kind !== "dynamic-import" && !edge.external)
      checkGuestChunk(edge.path);
  }
}
const guest = Object.keys(result.metafile.outputs).find((path) =>
  path.endsWith("/site/seo.js"));
checkGuestChunk(guest);
const pageInputs = new Set(
  [...visited].flatMap((k) => Object.keys(result.metafile.outputs[k].inputs)),
);
visited.clear();
const renderer = Object.keys(result.metafile.outputs).find((p) =>
  p.endsWith("/site/renderer.js"));
checkGuestChunk(renderer);
const renderInputs = [...visited].flatMap((k) =>
  Object.keys(result.metafile.outputs[k].inputs));
if (
  renderInputs.some(
    (p) => p.startsWith("packages/server/") || p.includes("/drizzle-orm/"),
  )
) {
  throw new Error("The renderer must remain independent of the database.");
}
if ([...pageInputs].some((p) => p.includes("/dist-ssr/"))) {
  throw new Error("Keep the renderer lazy on the page path.");
}
if (
  !renderInputs.some(
    (p) => p.startsWith("packages/contracts/") && pageInputs.has(p),
  )
) {
  throw new Error(
    "Expected SSR and page handlers to reuse the same contracts.",
  );
}
if (
  Object.keys(result.metafile.inputs).some(
    (p) =>
      p.includes("/dist-ssr/") &&
      result.metafile.inputs[p].imports.some(
        (i) =>
          i.external &&
          (i.path === "zod" || i.path.startsWith("@kartiseret/contracts/")),
      ),
  )
) {
  throw new Error("An SSR schema dependency escaped the shared server build.");
}

// Keep the entry used by runtime loading, fixtures and SSR hydration tests.
await writeFile(
  resolve(ssr, "entry-server.js"),
  'export { renderPublicApplication } from "../../packages/server/dist/site/renderer.js";\n',
);
