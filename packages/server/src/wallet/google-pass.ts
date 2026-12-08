import { sign } from "node:crypto";
import type { WalletTicketDetail } from "@kartiseret/contracts/private-data";
import { HttpError } from "../http-errors.js";

function segment(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function googleWalletSaveUrl(
  ticket: WalletTicketDetail,
  admissionOrAdmissions:
    WalletTicketDetail["qrCodes"][number] | WalletTicketDetail["qrCodes"],
  env: NodeJS.ProcessEnv = process.env,
): string {
  const classId = env.GOOGLE_WALLET_CLASS_ID?.trim();
  const serviceAccount = env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL?.trim();
  const privateKey = env.GOOGLE_WALLET_PRIVATE_KEY?.replaceAll("\\n", "\n");
  if (
    !classId ||
    !/^\d+\.[A-Za-z0-9_.-]+$/.test(classId) ||
    !serviceAccount ||
    !privateKey
  ) {
    throw new HttpError(
      503,
      "google_wallet_unavailable",
      "Google Wallet is unavailable.",
    );
  }

  const issuerId = classId.split(".")[0];
  const localized = (value: string) => ({
    defaultValue: { language: "en-US", value },
  });
  const admissions = Array.isArray(admissionOrAdmissions)
    ? admissionOrAdmissions
    : [admissionOrAdmissions];
  if (admissions.length === 0) {
    throw new HttpError(
      422,
      "ticket_qr_code_required",
      "Add at least one ticket QR code.",
    );
  }
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = {
    iss: serviceAccount,
    aud: "google",
    typ: "savetowallet",
    iat: issuedAt,
    exp: issuedAt + 300,
    payload: {
      genericObjects: admissions.map((admission) => ({
        id: `${issuerId}.kartiseret-${admission.id}`,
        classId,
        state: "ACTIVE",
        cardTitle: localized("Kartiseret"),
        header: localized(ticket.title),
        subheader: localized(
          `${ticket.cinema} · ${ticket.city} · ${ticket.screeningDate} ${ticket.screeningTime}`,
        ),
        hexBackgroundColor: "#191321",
        barcode: { type: "QR_CODE", value: admission.qrMessage },
      })),
    },
  };

  const unsigned = `${segment({ alg: "RS256", typ: "JWT" })}.${segment(claims)}`;
  let signature: string;
  try {
    signature = sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString(
      "base64url",
    );
  } catch {
    throw new HttpError(
      503,
      "google_wallet_unavailable",
      "Google Wallet is unavailable.",
    );
  }
  const token = `${unsigned}.${signature}`;
  // Google's Generic Pass guide recommends keeping encoded JWTs below 1800
  // characters to avoid truncation by clients opening the save link.
  if (admissions.length > 1 && token.length > 1800) {
    throw new HttpError(
      413,
      "google_wallet_batch_too_large",
      "This booking is too large to add to Google Wallet at once. Add each admission separately.",
    );
  }
  return `https://pay.google.com/gp/v/save/${token}`;
}
