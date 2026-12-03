import { accountPasswordSchema, PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "@kartiseret/contracts/private-data";
import { getPasswordResetRedirectUrl } from "../lib/authRoutes";
import { getAuthClient } from "../lib/authClient";
import { useState, type FormEvent } from "react";
import { useLocale } from "../i18n/locale";
import { z } from "zod";
import "./PasswordSecurityForm.css";

type PasswordSecurityFormProps = {
  description?: string;
  resetToken?: string;
  setupEmail?: string;
  requireCurrentPassword?: boolean;
  submitLabel?: string;
  successMessage?: string;
  title?: string;
  variant?: "card" | "embedded";
};

const passwordChangeSchema = z
  .object({
    currentPassword: z.string().optional(),
    password: accountPasswordSchema,
    confirmPassword: z.string().min(1, "Confirm your new password."),
  })
  .superRefine((values, context) => {
    if (values.password !== values.confirmPassword) {
      context.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "Passwords do not match.",
      });
    }
  });

const authClient = getAuthClient();

export function PasswordSecurityForm({
  description = "Choose a new password for your account.",
  requireCurrentPassword = true,
  resetToken,
  setupEmail,
  submitLabel = "Update password",
  successMessage = "Password updated.",
  title = "Change password",
  variant = "card",
}: PasswordSecurityFormProps) {
  const { t } = useLocale();
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function sendPasswordSetupLink() {
    if (!setupEmail) return;
    setPending(true);
    setError(null);
    setMessage(null);
    const result = await authClient.requestPasswordReset({
      email: setupEmail,
      redirectTo: getPasswordResetRedirectUrl(),
    });
    setPending(false);
    if (result.error) {
      setError(
        result.error.message ?? "The email could not be sent. Try again.",
      );
      return;
    }
    setMessage(
      "If this account can receive email, a secure setup link is on its way.",
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);

    const result = passwordChangeSchema.safeParse({
      currentPassword: requireCurrentPassword ? currentPassword : undefined,
      password,
      confirmPassword,
    });

    if (!result.success) {
      setError(result.error.issues[0]?.message ?? "Enter a valid password.");
      return;
    }

    if (requireCurrentPassword && !result.data.currentPassword) {
      setError("Enter your current password.");
      return;
    }

    setPending(true);
    const updateResult = resetToken
      ? await authClient.resetPassword({
          token: resetToken,
          newPassword: result.data.password,
        })
      : await authClient.changePassword({
          currentPassword: result.data.currentPassword ?? "",
          newPassword: result.data.password,
          revokeOtherSessions: true,
        });

    setPending(false);

    if (updateResult.error) {
      setError(updateResult.error.message ?? "Password update failed.");
      return;
    }

    setCurrentPassword("");
    setPassword("");
    setConfirmPassword("");
    setMessage(successMessage);
  }

  return (
    <section
      className={`password-security-section password-security-section--${variant}`}
      aria-label={t(title)}
    >
      <div className="password-security-header">
        <h2 className="password-security-title">{t(title)}</h2>
        <p className="password-security-description">{t(description)}</p>
      </div>

      <form className="password-security-form" onSubmit={handleSubmit}>
        {setupEmail ? (
          <button
            type="button"
            className="password-security-submit"
            disabled={pending}
            onClick={() => void sendPasswordSetupLink()}
          >
            {pending ? t("Sending…") : t(submitLabel)}
          </button>
        ) : null}
        {!setupEmail && requireCurrentPassword ? (
          <label className="password-security-field">
            <span>{t("Current password")}</span>
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => {
                setCurrentPassword(event.target.value);
              }}
              required
            />
          </label>
        ) : null}

        {!setupEmail ? (
          <label className="password-security-field">
            <span>{t("New password")}</span>
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              required
            />
          </label>
        ) : null}

        {!setupEmail ? (
          <label className="password-security-field">
            <span>{t("Confirm new password")}</span>
            <input
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
              }}
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              required
            />
          </label>
        ) : null}

        {!setupEmail ? (
          <button
            type="submit"
            className="password-security-submit"
            disabled={pending}
          >
            {pending ? t("Updating...") : t(submitLabel)}
          </button>
        ) : null}
      </form>

      {message ? (
        <p className="password-security-feedback" role="status">
          {t(message)}
        </p>
      ) : null}
      {error ? (
        <p
          className="password-security-feedback password-security-feedback--error"
          role="alert"
        >
          {t(error)}
        </p>
      ) : null}
    </section>
  );
}
