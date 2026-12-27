import { beforeEach, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("better-auth/client", () => ({ createAuthClient: create }));

beforeEach(() => {
  vi.resetModules();
  create.mockReset();
});

it("imports the public page and account controls without starting a session", async () => {
  await import("../../src/entry-server");
  await import("../../src/components/UserMenu");
  await import("../../src/components/AccountSecuritySettings");
  await import("../../src/components/DeleteAccountSection");
  expect(create).not.toHaveBeenCalled();
});

it("creates one shared browser client on demand and can retry a failed initialization", async () => {
  const client = {};
  create
    .mockImplementationOnce(() => {
      throw new Error("unavailable");
    })
    .mockReturnValue(client);
  const { getAuthClient } = await import("../../src/lib/authClient");
  expect(create).not.toHaveBeenCalled();
  expect(getAuthClient).toThrow("unavailable");
  expect(getAuthClient()).toBe(client);
  expect(getAuthClient()).toBe(client);
  expect(create).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({
      basePath: "/api/auth",
      plugins: [expect.any(Object)],
    }),
  );
});
