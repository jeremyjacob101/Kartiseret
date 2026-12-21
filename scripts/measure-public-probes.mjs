// Never serialize a requested URL, share, cookie, document title or DOM text.
export function routeProbe(pathname) {
  const language = /^\/he(?:\/|$)/.test(pathname) ? "he" : "en";
  const path = pathname.replace(/^\/he(?=\/|$)/, "").replace(/\/$/, "") || "/";
  const schedule = ".all-showtimes-movie-row, .details-showtime-card";
  if (path === "/")
    return {
      language,
      family: "home",
      selector: ".home-poster-row a, .movie-scroller-card",
    };
  if (path === "/movies" || path === "/soons")
    return {
      language,
      family: path.slice(1),
      selector: ".poster-grid-page-tile-link",
    };
  if (path === "/showtimes" || path.startsWith("/showtimes/"))
    return {
      language,
      family: path === "/showtimes" ? "showtimes" : "city",
      selector: schedule,
    };
  if (path === "/cinematheques" || path.startsWith("/cinemas/"))
    return {
      language,
      family: path === "/cinematheques" ? "program" : "cinema",
      selector: schedule,
    };
  if (["/robots.txt", "/sitemap.xml", "/support", "/user"].includes(path))
    return { language, family: path.slice(1), selector: "main h1" };
  return {
    language,
    family: "detail-or-other",
    selector: ".details-title, .details-showtime-card",
  };
}

export async function measureAction(page, base, family, language) {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) return {};
  const destination = family === "movies" ? "showtimes" : "movies";
  const path = (language === "he" ? "/he" : "") + "/" + destination;
  const link = page.locator('a.topnav-link[href="' + path + '"]').first();
  // Capture click and painted destination on the same browser clock. A
  // Playwright polling interval can otherwise dominate short transitions.
  await page.evaluate(
    ({ path, selector }) => {
      document.addEventListener(
        "click",
        () => {
          const firstActionMs = performance.now();
          window.kartiseretTransition = new Promise((resolve) => {
            function check() {
              const target =
                location.pathname === path && document.querySelector(selector);
              if (
                target &&
                target.getClientRects().length &&
                !target.matches(":disabled,[aria-disabled=true]") &&
                getComputedStyle(target).visibility === "visible"
              ) {
                requestAnimationFrame(() =>
                  resolve({
                    firstActionMs,
                    transitionMs: performance.now() - firstActionMs,
                    action: "complete",
                  }),
                );
              } else if (performance.now() - firstActionMs < 4500)
                requestAnimationFrame(check);
              else resolve({ action: "unavailable" });
            }
            requestAnimationFrame(check);
          });
        },
        { once: true, capture: true },
      );
    },
    { path, selector: routeProbe(path).selector },
  );
  try {
    await link.click({ timeout: 3500 });
    return await page.evaluate(
      () => window.kartiseretTransition ?? { action: "document-navigation" },
    );
  } catch {
    return { action: "unavailable" };
  }
}
