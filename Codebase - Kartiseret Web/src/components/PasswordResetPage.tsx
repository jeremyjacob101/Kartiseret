import { PasswordSecurityForm } from "./PasswordSecurityForm";
import { PublicRouteLink } from "../routing/PublicRouteLink";
import { useSearchParams } from "react-router";
import { useLocale } from "../i18n/locale";
import "./PasswordResetPage.css";

export function PasswordResetPage({ resetToken }: { resetToken?: string }) {
  const { t } = useLocale();
  const [query] = useSearchParams();
  const token = resetToken ?? query.get("token");
  const hasToken = Boolean(
    token && token.length <= 4096 && !query.has("error"),
  );

  return (
    <section className="password-reset-page" aria-label={t("Password reset")}>
      <div className="password-reset-page-header">
        <p className="section-kicker">{t("Account")}</p>
        <h1 className="section-title">{t("Password reset")}</h1>
      </div>

      <div className="password-reset-page-card">
        {hasToken ? (
          <PasswordSecurityForm
            resetToken={token ?? undefined}
            requireCurrentPassword={false}
            description={t(
              "Choose a new password for your Kartiseret account.",
            )}
            successMessage={t(
              "Password updated. You can now return to Kartiseret.",
            )}
            title={t("Create a new password")}
            variant="embedded"
          />
        ) : (
          <>
            <div className="password-reset-page-copy">
              <h2 className="password-reset-page-title">
                {t("This reset link is invalid or expired")}
              </h2>
              <p className="password-reset-page-note">
                {t("Request a new reset link from the login menu.")}
              </p>
            </div>
            <PublicRouteLink className="password-reset-page-link" to="/">
              {t("Return to Home")}
            </PublicRouteLink>
          </>
        )}
      </div>
    </section>
  );
}
