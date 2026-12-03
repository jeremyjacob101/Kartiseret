import { ticketLinkClickRequestSchema } from "@kartiseret/contracts/public-data";

export function recordTicketLinkClick(value: unknown): void {
  const parsed = ticketLinkClickRequestSchema.safeParse(value);
  if (!parsed.success || typeof window === "undefined") return;

  try {
    void fetch("/api/v1/ticket-link-clicks", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      keepalive: true,
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed.data),
    }).catch(() => undefined);
  } catch {
    // Recording analytics must never interrupt the booking link.
  }
}
