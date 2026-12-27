import { inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/client";

function createBrowserClient() {
  return createAuthClient({
    ...(import.meta.env.DEV_TEST_ACCOUNT === true && {
      fetchOptions: {
        customFetchImpl: async (input: RequestInfo | URL) =>
          (await import("./localAccount")).authResponse(input),
      },
    }),
    basePath: "/api/auth",
    plugins: [
      inferAdditionalFields({
        user: { signupLocation: { type: "string", required: false } },
      }),
    ],
  });
}

let client: ReturnType<typeof createBrowserClient> | undefined;

export function getAuthClient() {
  // Public SSR uses the request's display snapshot. Keep the browser session
  // client and its fetch implementation out of the server render graph.
  if (import.meta.env.SSR)
    throw new Error("Browser authentication requires a browser.");
  return (client ??= createBrowserClient());
}
