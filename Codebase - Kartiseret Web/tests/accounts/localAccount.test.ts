import { preferencesResponseSchema, accountResponseSchema } from "@kartiseret/contracts/private-data";
import { authResponse, accountResponse, login } from "../../src/lib/localAccount";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("keeps a non-admin session and saved preferences local across sign-out", async () => {
  vi.stubGlobal("window", { localStorage, location: { reload: vi.fn() } });
  expect(login("wrong", "password")).toBe(false);
  expect(login("username", "wrong")).toBe(false);
  const session = () => authResponse("/api/auth/get-session").json();
  expect(await session()).toBeNull();
  expect(login("username", "password")).toBe(true);
  const { user } = await session();
  const account = accountResponseSchema.parse(
    await accountResponse("/api/v1/account", {})?.json(),
  );
  expect(account.data.isAdmin).toBe(false);
  expect(account.data.user.id).toBe(user.id);
  const pref = "/api/v1/preferences";
  const saved = accountResponse(pref, {
    method: "PATCH",
    body: JSON.stringify({ language: "he" }),
  });
  expect(
    preferencesResponseSchema.parse(await saved?.json()).data.language,
  ).toBe("he");
  expect(
    accountResponse("/api/v1/ticket-alerts", { method: "POST" })?.status,
  ).toBe(403);
  expect(authResponse("/api/auth/delete-user").status).toBe(403);
  authResponse("/api/auth/sign-out");
  expect(await session()).toBeNull();
  expect(login("username", "password")).toBe(true);
  expect(
    (await accountResponse(pref + "/initialize", { method: "POST" })?.json())
      .data.language,
  ).toBe("he");
});
