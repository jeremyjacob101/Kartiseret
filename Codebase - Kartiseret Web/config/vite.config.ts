import { getSiteColorVariables } from "../src/prefs/siteColorVariables.js";
import { defineConfig, loadEnv, type ViteDevServer } from "vite";
import { dirname, resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const configDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(configDir, "..");
const repoRoot = resolve(appRoot, "..");

// Match the raw path exactly so traversal and encoded paths cannot reach private routes.
export function isPublicRead(method?: string, url = "") {
  return (
    (method === "GET" || method === "HEAD") &&
    /^\/api\/(?:v1\/(?:catalog\/(?:now-playing|coming-soon)|showtimes(?:\/nearby)?|cinematheques|cinemas\/[\w-]+|theaters|ticket-availability|homepage\/featured)|images\/(?:[\w-]+\/)+[\w.-]+)$/.test(
      url.split("?")[0],
    )
  );
}

export default defineConfig(({ mode, command, isPreview, isSsrBuild }) => {
  const mock =
    command === "serve" &&
    !isPreview &&
    mode === "prod-data" &&
    process.env.npm_lifecycle_event === "dev:prod-data";
  const env = loadEnv(mode, repoRoot, "");
  const apiProxyTarget = mock
    ? "https://kartiseret.vercel.app"
    : (process.env.VITE_API_PROXY_TARGET ?? env.VITE_API_PROXY_TARGET ?? "");
  return {
    envDir: repoRoot,
    define: { "import.meta.env.DEV_TEST_ACCOUNT": JSON.stringify(mock) },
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
    // Keep React's Node renderer external. Bundle tree-shakable ESM dependencies
    // once in the SSR output so a cold page does not resolve hundreds of files.
    ssr: {
      noExternal: [
        /^@tanstack\//,
        /^@better-auth\//,
        "better-auth",
        "lucide-react",
        "react-router",
        "zustand",
        "zod",
      ],
    },
    build: {
      // For SSR the handler build links the common validation code once.
      // Keep the browser build and the normal development server unchanged.
      ...(isSsrBuild
        ? {
            rolldownOptions: {
              external: [/^@kartiseret\/contracts\//, /^zod$/],
              output: { entryFileNames: "server-input.js" },
            },
          }
        : {}),
      license: { fileName: "third-party-licenses.txt" },
      // Public pages share one CSS file so route-chunk styles are present in
      // the HTML before client JavaScript loads.
      cssCodeSplit: false,
    },
    server: apiProxyTarget
      ? {
          ...(mock && { port: 5174, strictPort: true }),
          proxy: {
            "/api": {
              target: apiProxyTarget,
              changeOrigin: true,
              ...(mock && {
                bypass: (request) => {
                  if (isPublicRead(request.method, request.url)) return;
                  return false;
                },
                configure(proxy) {
                  proxy.on("proxyReq", (outgoing) => {
                    for (const header of [
                      "cookie",
                      "authorization",
                      "x-kartiseret-account-id",
                    ])
                      outgoing.removeHeader(header);
                  });
                  proxy.on("proxyRes", (response) => {
                    delete response.headers["set-cookie"];
                  });
                },
              }),
            },
          },
        }
      : undefined,
  };
});
