import { inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/client";

const client = createAuthClient({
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

export function getAuthClient() {
  return client;
}
