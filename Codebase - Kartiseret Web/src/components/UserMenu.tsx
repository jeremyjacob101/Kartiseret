import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "@kartiseret/contracts/private-data";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Apple, ArrowUpRight, Clapperboard, User, X } from "lucide-react";
import { usePublicRouteLocation } from "../routing/PublicRouteLocation";
import { Link, useNavigate } from "react-router";
import { createPortal } from "react-dom";
import { z } from "zod";
import "./UserMenu.css";
import { DEFAULT_LOCATION, loadGuestLocation } from "../prefs/definitions/locations";
import { loadSocialProviders, type SocialProvider } from "../lib/socialProviders";
import { useUserPreferencesStore } from "../stores/userPreferencesStore";
import { getPasswordResetRedirectUrl } from "../lib/authRoutes";
import { OPEN_AUTH_MENU_EVENT } from "../lib/authMenu";
import { getAuthClient } from "../lib/authClient";
import { useLocale } from "../i18n/locale";

type AuthMode = "login" | "signup" | "forgotPassword";
const authClient = getAuthClient();
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid email address.");
const authCredentialsSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter both email and password."),
});

const providerLabels: Record<SocialProvider, string> = {
  google: "Google",
  apple: "Apple",
};

function GoogleMark() {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      className="user-menu-brand-icon"
    >
      <path
        fill="#4285f4"
        d="M47.5 24.55c0-1.57-.14-3.09-.4-4.55H24v9.02h13.22a11.3 11.3 0 0 1-4.9 7.42v6.03h7.95c4.65-4.29 7.23-10.61 7.23-17.92Z"
      />
      <path
        fill="#34a853"
        d="M24 48c6.65 0 12.23-2.2 16.3-5.96l-7.96-6.03c-2.2 1.48-5.02 2.35-8.34 2.35-6.43 0-11.87-4.33-13.82-10.15H2v6.22A24 24 0 0 0 24 48Z"
      />
      <path
        fill="#fbbc05"
        d="M10.18 28.21A14.4 14.4 0 0 1 9.42 24c0-1.46.26-2.87.76-4.21v-6.22H2A24 24 0 0 0 0 24c0 3.87.93 7.54 2.58 10.78l7.6-5.93Z"
      />
      <path
        fill="#ea4335"
        d="M24 9.64c3.62 0 6.86 1.24 9.42 3.68l7.06-7.06C36.22 2.4 30.65 0 24 0A24 24 0 0 0 2 13.57l8.18 6.22C12.13 13.97 17.57 9.64 24 9.64Z"
      />
    </svg>
  );
}

function getAuthErrorMessage(code?: string | null, message?: string | null) {
  const normalized = code?.toLowerCase();
  if (normalized === "account_not_linked") {
    return "Sign in to your existing Kartiseret account using your original method, then connect this provider in User Preferences.";
  }
  if (normalized === "social_account_already_linked") {
    return "That provider is already attached to a Kartiseret account. Sign in with your linked method.";
  }
  return (
    message ?? "The account request could not be completed. Please try again."
  );
}

export function UserMenu() {
  const { language, t } = useLocale();
  const location = usePublicRouteLocation();
  const navigate = useNavigate();
  const user = useUserPreferencesStore((state) => state.user);
  const callback = new URLSearchParams(
    location.pathname === "/" ? location.search : "",
  );
  const verified = callback.get("verified") === "1";
  const oauthError = callback.get("error");
  const accountDeleted = callback.get("accountDeleted") === "1";
  const verificationError = callback.has("error") || callback.has("authError");
  const [isOpen, setIsOpen] = useState(
    verified || verificationError || accountDeleted,
  );
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authPending, setAuthPending] = useState(false);
  const [pendingProvider, setPendingProvider] = useState<SocialProvider | null>(
    null,
  );
  const [socialProviders, setSocialProviders] = useState<SocialProvider[]>([]);
  const [authMessage, setAuthMessage] = useState<string | null>(
    accountDeleted
      ? "Your Kartiseret account has been deleted."
      : verified
        ? "Email confirmed. You can now log in."
        : null,
  );
  const [authError, setAuthError] = useState<string | null>(
    oauthError === "account_not_linked"
      ? getAuthErrorMessage(oauthError)
      : verificationError
        ? "This sign-in link could not be completed. Check the link or sign in with your original method."
        : null,
  );
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const authId = useId();
  const loginTabRef = useRef<HTMLButtonElement>(null);
  const recoveryBackRef = useRef<HTMLButtonElement>(null);
  const focusAfterModeChange = useRef(false);

  useLayoutEffect(() => {
    if (!focusAfterModeChange.current) return;
    focusAfterModeChange.current = false;
    (authMode === "forgotPassword"
      ? recoveryBackRef
      : loginTabRef
    ).current?.focus();
  }, [authMode]);

  function selectAuthTab(mode: "login" | "signup") {
    setAuthMode(mode);
    setAuthMessage(null);
    setAuthError(null);
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadSocialProviders(controller.signal).then(setSocialProviders);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    if (!user) {
      const previousFocus =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const firstFocusable =
        dialogRef.current?.querySelector<HTMLElement>("input:not(:disabled)") ??
        dialogRef.current?.querySelector<HTMLElement>("button:not(:disabled)");
      firstFocusable?.focus();

      function handleDialogKeyDown(event: KeyboardEvent) {
        if (event.key === "Escape") {
          setIsOpen(false);
          return;
        }
        if (event.key !== "Tab" || !dialogRef.current) return;
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input:not(:disabled), a[href]",
          ),
        ).filter((element) => element.tabIndex >= 0);
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
      document.addEventListener("keydown", handleDialogKeyDown);
      return () => {
        document.removeEventListener("keydown", handleDialogKeyDown);
        document.body.style.overflow = previousOverflow;
        previousFocus?.focus();
      };
    }
  }, [isOpen, user]);

  useEffect(() => {
    const handleAuthMenuRequest = () => {
      if (user) return;
      setAuthMode("login");
      setAuthMessage(null);
      setAuthError(null);
      setIsOpen(true);
    };
    window.addEventListener(OPEN_AUTH_MENU_EVENT, handleAuthMenuRequest);
    return () => {
      window.removeEventListener(OPEN_AUTH_MENU_EVENT, handleAuthMenuRequest);
    };
  }, [user]);

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthMessage(null);
    setAuthError(null);

    const emailResult = emailSchema.safeParse(email);
    if (!emailResult.success) {
      setAuthError(
        emailResult.error.issues[0]?.message ?? "Enter a valid email address.",
      );
      return;
    }

    if (authMode === "forgotPassword") {
      setAuthPending(true);
      const { error } = await authClient.requestPasswordReset({
        email: emailResult.data,
        redirectTo: getPasswordResetRedirectUrl(),
      });
      setAuthPending(false);
      if (error) {
        setAuthError(getAuthErrorMessage(error.code, error.message));
        return;
      }
      setPassword("");
      setAuthMessage(
        "If an account exists for that email, you’ll receive a reset link.",
      );
      return;
    }

    const credentials = authCredentialsSchema.safeParse({
      email: emailResult.data,
      password,
    });
    if (!credentials.success) {
      setAuthError(
        credentials.error.issues[0]?.message ?? "Enter valid credentials.",
      );
      return;
    }
    const { email: trimmedEmail, password: validatedPassword } =
      credentials.data;

    if (authMode === "signup") {
      const trimmedName = name.trim();
      if (!trimmedName) {
        setAuthError("Enter your name.");
        return;
      }
      if (validatedPassword.length < PASSWORD_MIN_LENGTH) {
        setAuthError("Password must be between 8 and 128 characters.");
        return;
      }
      const signupLocation = loadGuestLocation() ?? DEFAULT_LOCATION;
      setAuthPending(true);
      const { error } = await authClient.signUp.email({
        name: trimmedName,
        email: trimmedEmail,
        password: validatedPassword,
        signupLocation,
        callbackURL: new URL("/?verified=1", window.location.origin).href,
      });
      setAuthPending(false);
      if (error) {
        setAuthError(getAuthErrorMessage(error.code, error.message));
        return;
      }
      setName("");
      setPassword("");
      setAuthMessage("Check your email to confirm your account, then log in.");
      return;
    }

    setAuthPending(true);
    const { error } = await authClient.signIn.email({
      email: trimmedEmail,
      password: validatedPassword,
    });
    setAuthPending(false);
    if (error) {
      setAuthError(getAuthErrorMessage(error.code, error.message));
      return;
    }
    setPassword("");
    setAuthMessage("Signed in.");
  }

  async function handleSocialSignIn(provider: SocialProvider) {
    setAuthMessage(null);
    setAuthError(null);
    setPendingProvider(provider);
    const callbackURL = new URL(window.location.href);
    callbackURL.searchParams.delete("error");
    callbackURL.searchParams.delete("authError");
    const errorCallbackURL = new URL(callbackURL.href);
    errorCallbackURL.searchParams.set("authError", "1");
    try {
      const result = await authClient.signIn.social({
        provider,
        callbackURL: callbackURL.href,
        errorCallbackURL: errorCallbackURL.href,
      });
      if (result.error) {
        setAuthError(
          getAuthErrorMessage(result.error.code, result.error.message),
        );
      }
    } catch {
      setAuthError(
        "The provider sign-in could not be started. Please try again.",
      );
    } finally {
      setPendingProvider(null);
    }
  }

  const privacyNote = (
    <p className="user-menu-privacy-note">
      {t(
        authMode === "forgotPassword"
          ? "Jeremy Jacob uses the email address you enter to send a password reset link."
          : authMode === "signup"
            ? "Creating an account is optional. Jeremy Jacob uses the information you provide to run your account. Anyone can browse listings. You need an account to sync preferences and receive movie alerts."
            : "Kartiseret uses the information you provide to sign you in. You can browse listings without an account.",
      )}{" "}
      {language === "he" ? (
        <>
          <Link to="/privacy" onClick={() => setIsOpen(false)}>
            {t("Privacy Policy")}
          </Link>{" "}
          {t(
            "explains who receives it and how to request access or correction.",
          )}
        </>
      ) : (
        <>
          The{" "}
          <Link to="/privacy" onClick={() => setIsOpen(false)}>
            Privacy Policy
          </Link>{" "}
          explains who receives it and how to request access or correction.
        </>
      )}
    </p>
  );

  const authDialog =
    isOpen && !user && typeof document !== "undefined"
      ? createPortal(
          <div
            className="user-menu-scrim"
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) setIsOpen(false);
            }}
          >
            <div
              ref={dialogRef}
              className="user-menu-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="user-menu-dialog-title"
              aria-describedby="user-menu-dialog-description"
              tabIndex={-1}
            >
              <header className="user-menu-dialog-header">
                <div className="user-menu-brand">
                  <span className="user-menu-brand-mark">
                    <Clapperboard
                      size={19}
                      strokeWidth={2.1}
                      aria-hidden="true"
                    />
                  </span>
                  <span className="user-menu-brand-copy">
                    <strong>KARTISERET</strong>
                    <span>{t("YOUR CINEMA, YOUR WAY")}</span>
                  </span>
                </div>
                <button
                  type="button"
                  className="user-menu-close"
                  aria-label={t("Close sign in")}
                  onClick={() => setIsOpen(false)}
                >
                  <X size={19} aria-hidden="true" />
                </button>
              </header>

              <div className="user-menu-dialog-heading">
                <p className="user-menu-dialog-kicker">
                  {authMode === "signup"
                    ? t("Join the community")
                    : t("Welcome to Kartiseret")}
                </p>
                <h2 id="user-menu-dialog-title">
                  {authMode === "forgotPassword"
                    ? t("Reset your password")
                    : authMode === "signup"
                      ? t("Create your account")
                      : t("Welcome back")}
                </h2>
                <p id="user-menu-dialog-description">
                  {authMode === "forgotPassword"
                    ? t(
                        "We’ll email you a secure link to choose a new password.",
                      )
                    : authMode === "signup"
                      ? t(
                          "Save the cinemas, films, and showtimes you care about.",
                        )
                      : t(
                          "Sign in to pick up where your next movie night begins.",
                        )}
                </p>
              </div>

              {authMode !== "login" ? privacyNote : null}

              {authMode !== "forgotPassword" && socialProviders.length > 0 ? (
                <div
                  className="user-menu-social-options"
                  aria-label={t("Social sign-in")}
                >
                  {socialProviders.map((provider) => (
                    <button
                      type="button"
                      key={provider}
                      className={`user-menu-social-button user-menu-social-button--${provider}`}
                      disabled={pendingProvider !== null || authPending}
                      onClick={() => void handleSocialSignIn(provider)}
                    >
                      {provider === "google" ? (
                        <GoogleMark />
                      ) : (
                        <Apple size={19} strokeWidth={2.1} aria-hidden="true" />
                      )}
                      <span>
                        {pendingProvider === provider
                          ? `${t("Opening")} ${providerLabels[provider]}…`
                          : `${t("Continue with")} ${providerLabels[provider]}`}
                      </span>
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              ) : null}

              {authMode !== "forgotPassword" && socialProviders.length > 0 ? (
                <div className="user-menu-or-divider" aria-hidden="true">
                  <span />
                  <small>{t("OR CONTINUE WITH EMAIL")}</small>
                  <span />
                </div>
              ) : null}

              {!user && import.meta.env.DEV_TEST_ACCOUNT ? (
                <div className="user-menu-auth-form">
                  <p>
                    Local test account. Preferences stay in this browser. Live
                    account actions are disabled.
                  </p>
                  <form
                    className="user-menu-auth-fields"
                    autoComplete="off"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      const fields = new FormData(event.currentTarget);
                      const { login } = await import("../lib/localAccount");
                      if (
                        !login(
                          String(fields.get("username")),
                          String(fields.get("password")),
                        )
                      ) {
                        setAuthError("Incorrect test username or password.");
                      }
                    }}
                  >
                    <label className="user-menu-field">
                      <span>Username</span>
                      <input
                        name="username"
                        type="text"
                        autoCapitalize="none"
                        required
                      />
                    </label>
                    <label className="user-menu-field">
                      <span>Password</span>
                      <input name="password" type="password" required />
                    </label>
                    <button type="submit" className="user-menu-submit">
                      Log in as Test User
                    </button>
                  </form>
                </div>
              ) : !user ? (
                <div className="user-menu-auth-form">
                  {authMode === "forgotPassword" ? (
                    <button
                      ref={recoveryBackRef}
                      type="button"
                      className="user-menu-back-link"
                      onClick={() => {
                        focusAfterModeChange.current = true;
                        selectAuthTab("login");
                      }}
                    >
                      {t("Back to log in")}
                    </button>
                  ) : (
                    <div
                      className="user-menu-auth-toggle"
                      role="tablist"
                      aria-label={t("Account action")}
                      onKeyDown={(event) => {
                        if (
                          !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                            event.key,
                          )
                        )
                          return;
                        event.preventDefault();
                        const tabs = Array.from(
                          event.currentTarget.querySelectorAll<HTMLButtonElement>(
                            '[role="tab"]',
                          ),
                        );
                        // With two tabs, either arrow wraps to the other one in both directions.
                        const index =
                          event.key === "Home"
                            ? 0
                            : event.key === "End" || authMode === "login"
                              ? 1
                              : 0;
                        selectAuthTab(index === 0 ? "login" : "signup");
                        tabs[index]?.focus();
                      }}
                    >
                      <button
                        type="button"
                        className={`user-menu-mode${authMode === "login" ? " is-active" : ""}`}
                        ref={loginTabRef}
                        role="tab"
                        id={`${authId}-login-tab`}
                        aria-controls={`${authId}-login-panel`}
                        aria-selected={authMode === "login"}
                        tabIndex={authMode === "login" ? 0 : -1}
                        onClick={() => selectAuthTab("login")}
                      >
                        {t("Log in")}
                      </button>
                      <button
                        type="button"
                        className={`user-menu-mode${authMode === "signup" ? " is-active" : ""}`}
                        role="tab"
                        id={`${authId}-signup-tab`}
                        aria-controls={`${authId}-signup-panel`}
                        aria-selected={authMode === "signup"}
                        tabIndex={authMode === "signup" ? 0 : -1}
                        onClick={() => selectAuthTab("signup")}
                      >
                        {t("Create account")}
                      </button>
                    </div>
                  )}

                  {authMode !== "forgotPassword" ? (
                    <div
                      role="tabpanel"
                      hidden
                      id={`${authId}-${authMode === "login" ? "signup" : "login"}-panel`}
                      aria-labelledby={`${authId}-${authMode === "login" ? "signup" : "login"}-tab`}
                    />
                  ) : null}
                  <div
                    role={
                      authMode === "forgotPassword" ? undefined : "tabpanel"
                    }
                    id={
                      authMode === "forgotPassword"
                        ? undefined
                        : `${authId}-${authMode}-panel`
                    }
                    aria-labelledby={
                      authMode === "forgotPassword"
                        ? undefined
                        : `${authId}-${authMode}-tab`
                    }
                  >
                    <form
                      className="user-menu-auth-fields"
                      onSubmit={handleAuthSubmit}
                    >
                      {authMode === "signup" ? (
                        <label className="user-menu-field">
                          <span>{t("Name")}</span>
                          <input
                            type="text"
                            autoComplete="name"
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            required
                          />
                        </label>
                      ) : null}

                      <label className="user-menu-field">
                        <span>{t("Email address")}</span>
                        <input
                          type="email"
                          autoComplete="email"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          placeholder="you@example.com"
                          required
                        />
                      </label>

                      {authMode === "forgotPassword" ? (
                        <p className="user-menu-form-note">
                          {t(
                            "Enter your email and we’ll send a reset link if an account exists.",
                          )}
                        </p>
                      ) : (
                        <label className="user-menu-field">
                          <span>{t("Password")}</span>
                          <input
                            minLength={
                              authMode === "signup" ? PASSWORD_MIN_LENGTH : 1
                            }
                            maxLength={PASSWORD_MAX_LENGTH}
                            type="password"
                            autoComplete={
                              authMode === "signup"
                                ? "new-password"
                                : "current-password"
                            }
                            value={password}
                            onChange={(event) =>
                              setPassword(event.target.value)
                            }
                            placeholder={t("At least 8 characters")}
                            required
                          />
                        </label>
                      )}

                      <button
                        type="submit"
                        className="user-menu-submit"
                        disabled={authPending || pendingProvider !== null}
                      >
                        {authPending
                          ? authMode === "signup"
                            ? t("Creating account…")
                            : authMode === "forgotPassword"
                              ? t("Sending link…")
                              : t("Signing in…")
                          : authMode === "signup"
                            ? t("Create account")
                            : authMode === "forgotPassword"
                              ? t("Send reset link")
                              : t("Log in")}
                      </button>

                      {authMode === "login" ? (
                        <button
                          type="button"
                          className="user-menu-forgot-link"
                          onClick={() => {
                            focusAfterModeChange.current = true;
                            setAuthMode("forgotPassword");
                            setPassword("");
                            setAuthMessage(null);
                            setAuthError(null);
                          }}
                        >
                          {t("Forgot password?")}
                        </button>
                      ) : null}
                      {authMode === "login" ? privacyNote : null}
                    </form>
                  </div>
                </div>
              ) : null}

              {authMessage ? (
                <p className="user-menu-feedback" role="status">
                  {t(authMessage)}
                </p>
              ) : null}
              {authError ? (
                <p
                  className="user-menu-feedback user-menu-feedback--error"
                  role="alert"
                >
                  {t(authError)}
                </p>
              ) : null}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="user-menu">
      <button
        type="button"
        className={`user-menu-trigger${isOpen ? " is-open" : ""}`}
        aria-haspopup={user ? undefined : "dialog"}
        aria-expanded={user ? undefined : isOpen}
        aria-label={t(user ? "Open User Preferences" : "Sign up or log in")}
        onClick={() => {
          if (user) {
            setIsOpen(false);
            navigate("/user?tab=account");
            return;
          }
          setAuthError(null);
          setAuthMessage(null);
          setIsOpen((open) => !open);
        }}
      >
        <User size={20} strokeWidth={2.75} className="app-accent-icon" />
      </button>

      {authDialog}
    </div>
  );
}
