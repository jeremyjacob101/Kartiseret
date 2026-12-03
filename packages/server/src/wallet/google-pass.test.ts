import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { googleWalletSaveUrl } from "./google-pass.js";

const admission = { id: "a0fea8e7-0a2a-4d3b-b26e-f89f9382d253", qrMessage: "כרטיס + 42" };
const ticket = {
  id: "f87b9882-aece-4c0d-a89a-f4a986341c18",
  title: "Film",
  city: "Jerusalem",
  cinema: "Cinema",
  tmdbId: null,
  screeningDate: "2026-12-05",
  screeningTime: "20:30",
  reminderEnabled: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  qrMessage: "legacy",
  qrCodes: [admission],
};

describe("Google Wallet save links", () => {
  it("signs a pass for the exact requested admission", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const url = new URL(googleWalletSaveUrl(ticket, admission, {
      GOOGLE_WALLET_CLASS_ID: "101.kartiseret",
      GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: "test@example.com",
      GOOGLE_WALLET_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    }));
    expect(url.origin).toBe("https://pay.google.com");
    const [header, claims, signature] = url.pathname.split("/").at(-1)!.split(".");
    expect(verify("RSA-SHA256", Buffer.from(`${header}.${claims}`), publicKey,
      Buffer.from(signature, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({
      aud: "google",
      typ: "savetowallet",
      payload: { genericObjects: [{
        id: `101.kartiseret-${admission.id}`,
        classId: "101.kartiseret",
        barcode: { value: admission.qrMessage },
      }] },
    });
  });

  it("does not issue passes without configuration", () => {
    expect(() => googleWalletSaveUrl(ticket, admission, {})).toThrow("Google Wallet is unavailable.");
  });
});
