import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
} from "@kartiseret/contracts/private-data";
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { betterAuth } from "better-auth/minimal";
import type { Auth, BetterAuthOptions } from "better-auth";
import {
  APIError,
  addOAuthServerContext,
  createAuthEndpoint,
  createAuthMiddleware,
  dispatchAuthEndpoint,
  getAuthoritativeSessionFromCtx,
  getOAuthState,
  getSession,
} from "better-auth/api";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { and, eq, gt, like, lt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import * as z from "zod";
import {
  account,
  authSchema,
  session as authSession,
  user,
  verification,
} from "./schema.js";
import type { AuthMailer } from "./mail.js";
import { getOpaqueEmailActionUrl } from "./email-links.js";
import { isDisposableEmail } from "./disposable-email.js";
import {
  createAppleClientSecret,
  exchangeNativeAppleCode,
  revokeAppleRefreshToken,
} from "./apple.js";
import type { SocialProviderEnvironment } from "./env.js";
import { bearer } from "better-auth/plugins";

const disposableEmailError = {
  code: "disposable_email_domain",
  message: "Use a permanent email address to sign up.",
};

export interface ApplicationAuthOptions {
  baseURL: string;
  secret: string;
  trustedOrigins: string[];
  cookiePrefix: string;
  mailer: AuthMailer;
  socialProviders?: SocialProviderEnvironment;
  backgroundTask?: (promise: Promise<unknown>) => void;
}

const NATIVE_HANDOFF_PREFIX = "android-native-handoff:";
const NATIVE_HANDOFF_TTL_MS = 2 * 60 * 1_000;

function createNativeHandoffPlugin(database: ReturnType<typeof drizzle>) {
  return {
    id: "kartiseret-android-handoff",
    endpoints: {
      createAndroidHandoff: createAuthEndpoint(
        "/native-handoff",
        {
          method: "POST",
          body: z.object({
            codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
          }),
        },
        async (ctx) => {
          const current = await getAuthoritativeSessionFromCtx(ctx);
          if (!current?.session)
            throw APIError.from("UNAUTHORIZED", {
              code: "UNAUTHORIZED",
              message: "Sign in before opening Kartiseret on Android.",
            });
          const now = new Date();
          const code = randomBytes(32).toString("base64url");
          const identifier =
            NATIVE_HANDOFF_PREFIX +
            createHash("sha256").update(code).digest("base64url");
          await database.transaction(async (tx) => {
            await tx
              .delete(verification)
              .where(
                and(
                  like(verification.identifier, `${NATIVE_HANDOFF_PREFIX}%`),
                  lt(verification.expiresAt, now),
                ),
              );
            await tx.insert(verification).values({
              id: randomUUID(),
              identifier,
              value: JSON.stringify({
                sessionId: current.session.id,
                codeChallenge: ctx.body.codeChallenge,
              }),
              expiresAt: new Date(now.getTime() + NATIVE_HANDOFF_TTL_MS),
            });
          });
          return ctx.json({
            code,
            expiresInSeconds: NATIVE_HANDOFF_TTL_MS / 1_000,
          });
        },
      ),
      exchangeAndroidHandoff: createAuthEndpoint(
        "/native-handoff/exchange",
        {
          method: "POST",
          body: z.object({
            code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
            codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
          }),
        },
        async (ctx) => {
          const identifier =
            NATIVE_HANDOFF_PREFIX +
            createHash("sha256").update(ctx.body.code).digest("base64url");
          const codeChallenge = createHash("sha256")
            .update(ctx.body.codeVerifier)
            .digest("base64url");
          const token = await database.transaction(async (tx) => {
            const [handoff] = await tx
              .select()
              .from(verification)
              .where(eq(verification.identifier, identifier))
              .for("update")
              .limit(1);
            if (!handoff || handoff.expiresAt <= new Date())
              throw APIError.from("BAD_REQUEST", {
                code: "ANDROID_HANDOFF_EXPIRED",
                message:
                  "This sign-in link expired. Start again in Kartiseret.",
              });
            const binding = z
              .object({
                sessionId: z.string().uuid(),
                codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
              })
              .safeParse(JSON.parse(handoff.value));
            if (
              !binding.success ||
              !timingSafeEqual(
                Buffer.from(binding.data.codeChallenge),
                Buffer.from(codeChallenge),
              )
            )
              throw APIError.from("BAD_REQUEST", {
                code: "ANDROID_HANDOFF_INVALID",
                message: "This sign-in could not be confirmed on this device.",
              });
            const [activeSession] = await tx
              .select({ token: authSession.token })
              .from(authSession)
              .where(
                and(
                  eq(authSession.id, binding.data.sessionId),
                  gt(authSession.expiresAt, new Date()),
                ),
              )
              .limit(1);
            if (!activeSession)
              throw APIError.from("UNAUTHORIZED", {
                code: "ANDROID_HANDOFF_SESSION_EXPIRED",
                message: "Your sign-in expired. Start again in Kartiseret.",
              });
            await tx
              .delete(verification)
              .where(eq(verification.id, handoff.id));
            return activeSession.token;
          });
          return ctx.json({ token });
        },
      ),
    },
  };
}

function createApplicationAuthOptions(
  database: ReturnType<typeof drizzle>,
  options: ApplicationAuthOptions,
  getSecretConfig: () => Promise<Parameters<typeof symmetricDecrypt>[0]["key"]>,
) {
  const apple = options.socialProviders?.apple;
  const manualAppleRevocation = new WeakSet<Request>();

  async function nativeAppleTokenData(
    accountData: { providerId?: string; idToken?: string | null },
    body: unknown,
    secretConfig: Parameters<typeof symmetricEncrypt>[0]["key"],
  ) {
    if (accountData.providerId !== "apple" || !accountData.idToken) return;
    const parsed = z
      .object({
        additionalData: z.object({
          appleAuthorizationCode: z.string().min(1).max(4096),
        }),
      })
      .safeParse(body);
    if (!parsed.success) return; // Older native builds have no code.
    try {
      if (!apple?.appBundleIdentifier) throw new Error("Apple App ID missing.");
      const token = await exchangeNativeAppleCode(
        { ...apple, clientId: apple.appBundleIdentifier },
        parsed.data.additionalData.appleAuthorizationCode,
        accountData.idToken,
      );
      return {
        data: {
          appleNativeRefreshToken: await symmetricEncrypt({
            key: secretConfig,
            data: token,
          }),
        },
      };
    } catch {
      throw APIError.from("BAD_REQUEST", {
        code: "APPLE_AUTHORIZATION_FAILED",
        message: "Apple sign-in could not be completed. Please try again.",
      });
    }
  }

  async function revokeAppleAccountTokens(linked: typeof account.$inferSelect) {
    const credentials = [
      {
        token: linked.appleNativeRefreshToken,
        clientId: apple?.appBundleIdentifier,
      },
      { token: linked.refreshToken, clientId: apple?.clientId },
    ].filter(({ token }) => token !== null);
    if (!credentials.length) return false;
    try {
      const key = await getSecretConfig();
      await Promise.all(
        credentials.map(async ({ clientId, token }) => {
          if (!apple || !clientId || !token)
            throw new Error("Missing Apple credentials.");
          await revokeAppleRefreshToken(
            { ...apple, clientId },
            await symmetricDecrypt({ key, data: token }),
          );
        }),
      );
      return true;
    } catch {
      throw APIError.from("SERVICE_UNAVAILABLE", {
        code: "APPLE_REVOCATION_FAILED",
        message: "Apple access could not be revoked. Please try again.",
      });
    }
  }

  return {
    appName: "Kartiseret",
    baseURL: options.baseURL,
    basePath: "/api/auth",
    secret: options.secret,
    plugins: [bearer(), createNativeHandoffPlugin(database)],
    trustedOrigins: [
      ...options.trustedOrigins,
      ...(options.socialProviders?.apple ? ["https://appleid.apple.com"] : []),
    ],
    database: drizzleAdapter(database, {
      provider: "pg",
      schema: authSchema,
      schemaName: "app_auth",
      transaction: true,
    }),
    advanced: {
      disableOriginCheck: false,
      disableCSRFCheck: false,
      database: { generateId: () => randomUUID() },
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
      cookiePrefix: options.cookiePrefix,
      useSecureCookies: new URL(options.baseURL).protocol === "https:",
      ...(options.backgroundTask
        ? { backgroundTasks: { handler: options.backgroundTask } }
        : {}),
    },
    account: {
      encryptOAuthTokens: true,
      additionalFields: {
        appleNativeRefreshToken: {
          type: "string",
          required: false,
          input: false,
          returned: false,
        },
      },
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        // An explicitly linked Apple account may use a private relay address.
        allowDifferentEmails: true,
        allowUnlinkingAll: false,
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (
          ctx.path === "/sign-up/email" &&
          typeof ctx.body?.email === "string" &&
          isDisposableEmail(ctx.body.email)
        ) {
          throw APIError.from("FORBIDDEN", disposableEmailError);
        }
        if (ctx.path === "/sign-in/social" && ctx.body?.provider === "apple") {
          const callbackURL = z.string().url().safeParse(ctx.body.callbackURL);
          if (callbackURL.success) {
            const callback = new URL(callbackURL.data);
            if (
              callback.origin === options.baseURL &&
              callback.pathname === "/android-auth-return.html" &&
              /^[A-Za-z0-9_-]{43}$/.test(
                callback.searchParams.get("challenge") ?? "",
              )
            ) {
              // Android keeps its PKCE verifier in Android Keystore. The OAuth
              // state row and the later one-time exchange bind this callback to
              // that app instance, so it does not depend on a browser state cookie.
              await addOAuthServerContext({ androidNativeSignIn: true });
            }
          }
          return;
        }
        if (ctx.path.startsWith("/callback/")) {
          const requestURL = ctx.request?.url ? new URL(ctx.request.url) : null;
          const state = requestURL?.searchParams.get("state");
          if (state) {
            const [storedState] = await database
              .select({ value: verification.value })
              .from(verification)
              .where(eq(verification.identifier, `auth-state:${state}`))
              .limit(1);
            let allowNativeStateWithoutCookie = false;
            if (storedState) {
              try {
                const nativeState = z
                  .object({
                    serverContext: z
                      .object({
                        androidNativeLink: z.literal(true).optional(),
                        androidNativeSignIn: z.literal(true).optional(),
                      })
                      .passthrough()
                      .optional(),
                  })
                  .safeParse(JSON.parse(storedState.value));
                allowNativeStateWithoutCookie =
                  nativeState.success &&
                  Boolean(
                    nativeState.data.serverContext?.androidNativeLink ||
                    nativeState.data.serverContext?.androidNativeSignIn,
                  );
              } catch {
                // A malformed state record must keep the normal browser check.
              }
            }
            if (allowNativeStateWithoutCookie) {
              // The mobile OAuth state is a random, one-use database record.
              // Linking also validates its active server session below, and
              // native sign-in requires a later PKCE-bound code exchange.
              // Avoid requiring a cookie from the OkHttp request to exist in
              // the separate Custom Tab cookie jar.
              ctx.context.oauthConfig = {
                ...ctx.context.oauthConfig,
                skipStateCookieCheck: true,
              };
            }
          }
          return;
        }
        if (ctx.path !== "/link-social") return;
        // A before hook runs before the bearer plugin's translated headers
        // reach this endpoint. Dispatch session lookup through its own hooks.
        const headers = ctx.request?.headers ?? ctx.headers;
        const session = headers?.get("authorization")
          ? ((await dispatchAuthEndpoint(getSession(), {
              context: { ...ctx.context, session: null },
              headers,
              method: "GET",
              query: { disableCookieCache: true, disableRefresh: true },
            })) as Awaited<ReturnType<typeof getAuthoritativeSessionFromCtx>>)
          : await getAuthoritativeSessionFromCtx(ctx);
        if (!session) {
          throw APIError.from("UNAUTHORIZED", {
            code: "UNAUTHORIZED",
            message: "Sign in before connecting a sign-in method.",
          });
        }
        const freshAge = ctx.context.sessionConfig.freshAge;
        if (
          freshAge > 0 &&
          Date.now() - new Date(session.session.createdAt).getTime() >=
            freshAge * 1_000
        ) {
          throw APIError.from("FORBIDDEN", {
            code: "SESSION_NOT_FRESH",
            message: "Sign in again before connecting a sign-in method.",
          });
        }
        // Only the Android Apple flow returns through a separate Custom Tab.
        // A browser session or an unrelated Authorization header must never
        // opt a web link out of the callback's session check.
        const androidNativeLink =
          !headers?.has("cookie") &&
          /^Bearer [^\s]+$/i.test(headers?.get("authorization") ?? "") &&
          ctx.body?.provider === "apple" &&
          ctx.body.disableRedirect === true &&
          ctx.body.callbackURL ===
            `${options.baseURL}/user?tab=account&linked=android` &&
          ctx.body.errorCallbackURL ===
            `${options.baseURL}/user?tab=account&linkError=android`;
        await addOAuthServerContext({
          linkingSessionId: session.session.id,
          ...(androidNativeLink ? { androidNativeLink: true } : {}),
        });
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (
          ctx.path === "/delete-user" &&
          ctx.request &&
          manualAppleRevocation.has(ctx.request)
        ) {
          ctx.setHeader("x-kartiseret-apple-revocation", "manual");
        }
      }),
    },
    databaseHooks: {
      account: {
        create: {
          before: async (data, ctx) => {
            if (
              ctx?.path === "/sign-in/social" ||
              ctx?.path === "/link-social"
            ) {
              return nativeAppleTokenData(
                data,
                ctx.body,
                ctx.context.secretConfig,
              );
            }
          },
        },
        update: {
          before: async (data, ctx) => {
            if (
              ctx?.path === "/sign-in/social" ||
              ctx?.path === "/link-social"
            ) {
              return nativeAppleTokenData(
                data,
                ctx.body,
                ctx.context.secretConfig,
              );
            }
          },
        },
        delete: {
          before: async (linkedAccount, ctx) => {
            if (ctx?.path !== "/unlink-account") return;
            // Serialize unlinks for this user so two tabs cannot remove both
            // remaining methods after each observed that there were two.
            await database.transaction(async (tx) => {
              await tx
                .select({ id: user.id })
                .from(user)
                .where(eq(user.id, linkedAccount.userId))
                .for("update");
              const remaining = await tx
                .select({ id: account.id })
                .from(account)
                .where(eq(account.userId, linkedAccount.userId))
                .limit(2);
              if (remaining.length < 2) {
                throw APIError.from("BAD_REQUEST", {
                  code: "FAILED_TO_UNLINK_LAST_ACCOUNT",
                  message:
                    "Connect another sign-in method before disconnecting this one.",
                });
              }
              if (linkedAccount.providerId === "apple") {
                const [currentAccount] = await tx
                  .select()
                  .from(account)
                  .where(eq(account.id, linkedAccount.id))
                  .for("update");
                if (currentAccount)
                  await revokeAppleAccountTokens(currentAccount);
              }
              await tx.delete(account).where(eq(account.id, linkedAccount.id));
            });
            return false; // The transaction already performed the unlink.
          },
        },
      },
    },
    user: {
      validateUserInfo: async ({ user: identity, source }, ctx) => {
        if (
          source.action === "create-user" &&
          identity.email !== undefined &&
          isDisposableEmail(identity.email)
        ) {
          return {
            error: disposableEmailError.code,
            errorDescription: disposableEmailError.message,
          };
        }
        if (source.action !== "link-account" || source.method !== "oauth")
          return;
        const state = await getOAuthState();
        const linkingSessionId = state?.serverContext?.linkingSessionId;
        const sessionChanged = {
          error: "link_session_changed",
          errorDescription:
            "Sign in again and restart the connection from your account settings.",
        };
        if (
          typeof linkingSessionId !== "string" ||
          typeof identity.id !== "string"
        )
          return sessionChanged;

        if (state?.serverContext?.androidNativeLink !== true) {
          const session = await getAuthoritativeSessionFromCtx(ctx);
          if (
            !session ||
            session.user.id !== identity.id ||
            session.session.id !== linkingSessionId
          )
            return sessionChanged;
          return;
        }

        // The Android browser has no app bearer token. The initiating app
        // session must still be live and belong to the account being linked.
        const [linkingSession] = await database
          .select({ id: authSession.id })
          .from(authSession)
          .where(
            and(
              eq(authSession.id, linkingSessionId),
              eq(authSession.userId, identity.id),
              gt(authSession.expiresAt, new Date()),
            ),
          )
          .limit(1);
        if (!linkingSession) return sessionChanged;
      },
      deleteUser: {
        enabled: true,
        beforeDelete: async (deletingUser, request) => {
          const appleAccounts = await database
            .select()
            .from(account)
            .where(
              and(
                eq(account.userId, deletingUser.id),
                eq(account.providerId, "apple"),
              ),
            );
          const results = await Promise.all(
            appleAccounts.map(revokeAppleAccountTokens),
          );
          if (request && results.includes(false))
            manualAppleRevocation.add(request);
        },
        sendDeleteAccountVerification: async ({ user, token }) => {
          await options.mailer({
            to: user.email,
            url: getOpaqueEmailActionUrl("deletion", token, options.baseURL),
            kind: "deletion",
          });
        },
      },
      additionalFields: {
        signupLocation: {
          type: "string",
          required: false,
          input: true,
          validator: { input: z.string().trim().min(1).max(200) },
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) =>
        options.mailer({
          to: user.email,
          url: getOpaqueEmailActionUrl("reset", token, options.baseURL),
          kind: "reset",
        }),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, token }) =>
        options.mailer({
          to: user.email,
          url: getOpaqueEmailActionUrl("verification", token, options.baseURL),
          kind: "verification",
        }),
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    rateLimit: { enabled: true, storage: "database", window: 60, max: 100 },
    ...(options.socialProviders &&
    (options.socialProviders.google || options.socialProviders.apple)
      ? {
          socialProviders: {
            ...(options.socialProviders.google
              ? {
                  google: {
                    clientId: options.socialProviders.google.iosClientId
                      ? [
                          options.socialProviders.google.clientId,
                          options.socialProviders.google.iosClientId,
                        ]
                      : options.socialProviders.google.clientId,
                    clientSecret: options.socialProviders.google.clientSecret,
                    requireEmailVerification: true,
                  },
                }
              : {}),
            ...(options.socialProviders.apple
              ? {
                  apple: async () => ({
                    clientId: options.socialProviders!.apple!.clientId,
                    clientSecret: await createAppleClientSecret(
                      options.socialProviders!.apple!,
                    ),
                    ...(options.socialProviders!.apple!.appBundleIdentifier
                      ? {
                          appBundleIdentifier:
                            options.socialProviders!.apple!.appBundleIdentifier,
                        }
                      : {}),
                    requireEmailVerification: true,
                  }),
                }
              : {}),
          },
        }
      : {}),
    logger: { disabled: true },
  } satisfies BetterAuthOptions;
}

type ApplicationAuthConfiguration = ReturnType<
  typeof createApplicationAuthOptions
>;

export function createApplicationAuth(
  pool: Pool,
  options: ApplicationAuthOptions,
): Auth<ApplicationAuthConfiguration> {
  const database = drizzle(pool, { schema: authSchema });
  const auth: ApplicationAuth = betterAuth(
    createApplicationAuthOptions(
      database,
      options,
      async () => (await auth.$context).secretConfig,
    ),
  );
  return auth;
}

export type ApplicationAuth = Auth<ApplicationAuthConfiguration>;
