import { fileURLToPath } from "node:url";
import { resolve, sep } from "node:path";
import { rm } from "node:fs/promises";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = resolve(root, "packages/server/dist");
const outdir = resolve(server, "site");

// One graph gives HTML, Open Graph, private preferences and the API a single
// database runtime. Keep the same directory depth as dist/wallet/pass.js
// because its icons are resolved from import.meta.url.
await rm(outdir, { recursive: true, force: true });
const result = await build({
  absWorkingDir: root,
  entryPoints: {
    seo: "Codebase - Kartiseret Web/server/seo/handler.ts",
    og: "Codebase - Kartiseret Web/server/og/handler.ts",
    image: "Codebase - Kartiseret Web/server/og/imageHandler.ts",
    production: "packages/server/dist/production.js",
  },
  outdir,
  bundle: true,
  splitting: true,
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
