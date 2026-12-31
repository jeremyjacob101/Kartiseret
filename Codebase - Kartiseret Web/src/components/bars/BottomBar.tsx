import { usePublicRouteLocation } from "../../routing/PublicRouteLocation";
import { siteInformationPages } from "../../routing/siteInformation";
import { useLocale } from "../../i18n/locale";
import { Link } from "react-router";
import "./BottomBar.css";
import { useLayoutEffect, useSyncExternalStore, useState } from "react";

const noticeKey = "kartiseret:cookie-notice";
function subscribeNotice(refresh: () => void) {
  window.addEventListener("storage", refresh);
  return () => window.removeEventListener("storage", refresh);
}
function readNotice() {
  try {
    return localStorage.getItem(noticeKey) === "1";
  } catch {
    return false;
  }
}
export function CookieNotice() {
  const { t } = useLocale();
  const [dismissed, setDismissed] = useState(false);
  const acknowledged = useSyncExternalStore(
    subscribeNotice,
    readNotice,
    () => null,
  );
  useLayoutEffect(() => {
    // Hand off the safe-area reservation to the mounted notice in one paint.
    if (acknowledged !== null)
      document.documentElement.removeAttribute("data-notice-pending");
  }, [acknowledged]);
  if (dismissed || acknowledged !== false) return null;
  return (
    <section className="cookie-notice" aria-label={t("Cookie notice")}>
      <span>
        {t(
          "We use cookies for sign-in and preferences, plus cookieless analytics. By continuing to browse, you agree to these uses.",
        )}{" "}
        <Link to="/privacy">{t("Privacy Policy")}</Link>
      </span>
      <button
        type="button"
        onClick={() => {
          setDismissed(true);
          try {
            localStorage.setItem(noticeKey, "1");
          } catch {
            /* Dismiss for this session. */
          }
        }}
      >
        {t("Got it")}
      </button>
    </section>
  );
}

export function BottomBar() {
  const { pathname } = usePublicRouteLocation();
  const { t } = useLocale();
  // oxlint-disable-next-line react/purity -- Render the current copyright year in the site's timezone.
  const year = new Date().toLocaleString("en", {
    timeZone: "Asia/Jerusalem",
    year: "numeric",
  });

  return (
    <footer className="bottom-bar-shell">
      <div className="bottom-bar">
        <nav className="bottom-bar-links" aria-label={t("Footer")}>
          {siteInformationPages.map(({ path, label }) => (
            <Link
              key={path}
              className="bottom-bar-link"
              to={path}
              aria-current={pathname === path ? "page" : undefined}
            >
              {t(label)}
            </Link>
          ))}
        </nav>
        <div className="bottom-bar-identity">
          <p className="bottom-bar-credit">
            <bdi dir="ltr">©{year}</bdi> {t("Kartiseret")}
          </p>
          <a
            className="bottom-bar-profile"
            href="https://github.com/jeremyjacob101/"
            target="_blank"
            rel="noreferrer"
            aria-label={t("Jeremy Jacob on GitHub")}
          >
            <span
              className="bottom-bar-link-icon bottom-bar-link-icon-github"
              aria-hidden="true"
            />
          </a>
          <a
            className="bottom-bar-profile"
            href="https://www.linkedin.com/in/jeremyjacob101/"
            target="_blank"
            rel="noreferrer"
            aria-label={t("Jeremy Jacob on LinkedIn")}
          >
            <span
              className="bottom-bar-link-icon bottom-bar-link-icon-linkedin"
              aria-hidden="true"
            />
          </a>
        </div>
      </div>
    </footer>
  );
}
