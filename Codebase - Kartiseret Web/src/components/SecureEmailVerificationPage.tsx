import { localizePathname } from "../i18n/localeRouting";
import { useEffect, useState } from "react";
import { useLocale } from "../i18n/locale";
import { Link } from "react-router";
import "./SecureEmailVerificationPage.css";

type VerificationState = "checking" | "verified" | "invalid";

export function SecureEmailVerificationPage({ token }: { token: string }) {
  const { language, t } = useLocale();
  const [state, setState] = useState<VerificationState>("checking");

  const pageTitle = `${t("Email verification")} · ${t("Kartiseret")}`;
  useEffect(() => {
    const previousTitle = document.title;
    document.title = pageTitle;
    return () => {
      document.title = previousTitle;
    };
  }, [pageTitle]);

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ token });
    void fetch(`/api/auth/verify-email?${query}`, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        if (!response.ok) return false;
        const body = (await response.json()) as { status?: unknown };
        return body.status === true;
      })
      .then((verified) => {
        if (active) setState(verified ? "verified" : "invalid");
      })
      .catch(() => {
        if (active) setState("invalid");
      });
    return () => {
      active = false;
    };
  }, [token]);

  const heading =
    state === "checking"
      ? t("Checking your email link…")
      : state === "verified"
        ? t("Email verified")
        : t("This email link is invalid or expired");
  const message =
    state === "checking"
      ? t("Please keep this page open for a moment.")
      : state === "verified"
        ? t("Your Kartiseret email address is confirmed.")
        : t("Request a new verification email and try again.");

  return (
    <main
      className="email-verification-page"
      aria-labelledby="email-verification-title"
    >
      <p className="section-kicker">{t("Account security")}</p>
      <h1 id="email-verification-title" className="section-title">
        {heading}
      </h1>
      <p className="email-verification-status" role="status">
        {message}
      </p>
      {state !== "checking" ? (
        <Link
          className="email-verification-link"
          to={localizePathname("/", language)}
        >
          {t("Continue to Kartiseret")}
        </Link>
      ) : null}
    </main>
  );
}
