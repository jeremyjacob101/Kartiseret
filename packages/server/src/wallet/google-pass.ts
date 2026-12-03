import { sign } from "node:crypto";
import type { WalletTicketDetail } from "@kartiseret/contracts/private-data";
import { HttpError } from "../http-errors.js";

function segment(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function googleWalletSaveUrl(
  ticket: WalletTicketDetail,
  admission: WalletTicketDetail["qrCodes"][number],
  env: NodeJS.ProcessEnv = process.env,
): string {
  const classId = env.GOOGLE_WALLET_CLASS_ID?.trim();
  const serviceAccount = env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL?.trim();
  const privateKey = env.GOOGLE_WALLET_PRIVATE_KEY?.replaceAll("\\n", "\n");
  if (!classId || !/^\d+\.[A-Za-z0-9_.-]+$/.test(classId) || !serviceAccount || !privateKey) {
    throw new HttpError(503, "google_wallet_unavailable", "Google Wallet is unavailable.");
  }

  const issuerId = classId.split(".")[0];
  const localized = (value: string) => ({ defaultValue: { language: "en-US", value } });
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = {
    iss: serviceAccount,
    aud: "google",
    typ: "savetowallet",
    iat: issuedAt,
    exp: issuedAt + 300,
    payload: {
      genericObjects: [{
        id: `${issuerId}.kartiseret-${admission.id}`,
        classId,
        state: "ACTIVE",
        cardTitle: localized("Kartiseret"),
        header: localized(ticket.title),
        subheader: localized(`${ticket.cinema} · ${ticket.city}`),
        hexBackgroundColor: "#191321",
        textModulesData: [{
          id: "screening",
          header: "Screening (Israel time)",
          body: `${ticket.screeningDate} · ${ticket.screeningTime}`,
        }],
        barcode: { type: "QR_CODE", value: admission.qrMessage },
      }],
    },
  };

  const unsigned = `${segment({ alg: "RS256", typ: "JWT" })}.${segment(claims)}`;
  try {
    const signature = sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url");
    return `https://pay.google.com/gp/v/save/${unsigned}.${signature}`;
  } catch {
    throw new HttpError(503, "google_wallet_unavailable", "Google Wallet is unavailable.");
  }
}
