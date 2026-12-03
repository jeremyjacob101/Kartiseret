import { getSiteColorVariables } from "../src/prefs/siteColorVariables.js";
import { defineConfig, loadEnv, type ViteDevServer } from "vite";
import { dirname, resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const configDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(configDir, "..");
const repoRoot = resolve(appRoot, "..");

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, "");
  const apiProxyTarget =
    process.env.VITE_API_PROXY_TARGET ?? env.VITE_API_PROXY_TARGET ?? "";
  return {
    envDir: repoRoot,
    plugins: [
      react(),
      {
        name: "navbar-first-paint",
        transformIndexHtml(html: string) {
          return html.replace(
            "/* NAVBAR_PALETTE */",
            () =>
              `var navbarColors = (${getSiteColorVariables.toString()})(color || "#a66ae3");
Object.entries(navbarColors).forEach(function(entry) { root.style.setProperty(entry[0], entry[1]); });`,
          );
        },
      },
      {
        name: "canonical-index",
        configureServer(server: ViteDevServer) {
          server.middlewares.use((request, response, next) => {
            const url = new URL(request.url ?? "/", "http://localhost");
            if (
              url.pathname !== "/index.html" &&
              url.pathname !== "/he/index.html"
            ) {
              next();
              return;
            }
            response.writeHead(308, {
              Location: `${url.pathname.startsWith("/he/") ? "/he" : "/"}${url.search}`,
            });
            response.end();
          });
        },
      },
    ],
    build: {
      license: { fileName: "third-party-licenses.txt" },
      // Public pages share one CSS file so route-chunk styles are present in
      // the HTML before client JavaScript loads.
      cssCodeSplit: false,
    },
    server: apiProxyTarget
      ? {
          proxy: {
            "/api": {
              target: apiProxyTarget,
              changeOrigin: true,
            },
          },
        }
      : undefined,
  };
});
