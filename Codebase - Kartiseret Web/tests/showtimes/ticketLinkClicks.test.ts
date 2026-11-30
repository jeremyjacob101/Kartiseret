import { recordTicketLinkClick } from "../../src/data/ticketLinkClicks";
import { afterEach, describe, expect, it, vi } from "vitest";

const click = {
  tmdbId: "550",
  title: "Drive My Car",
  city: "Jerusalem",
  cinema: "Lev Cinema",
  screeningDate: "2026-11-30",
  screeningTime: "20:15",
  screeningTech: "IMAX",
  screeningType: "Regular",
  dubLanguage: null,
};

afterEach(() => vi.unstubAllGlobals());

describe("ticket link click tracking", () => {
  it("sends anonymous metadata without waiting for the booking link", () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 204 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    recordTicketLinkClick(click);

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/ticket-link-clicks",
      expect.objectContaining({
        method: "POST",
        credentials: "omit",
        keepalive: true,
        referrerPolicy: "no-referrer",
      }),
    );
    const options = fetchMock.mock.calls[0]![1]!;
    expect(JSON.parse(String(options.body))).toEqual(click);
    expect(String(options.body)).not.toContain("userId");
    expect(String(options.body)).not.toContain("href");
  });

  it("drops malformed or identifying payloads without sending them", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    recordTicketLinkClick({ ...click, userId: "private-user-id" });
    recordTicketLinkClick({ ...click, screeningTime: "not a time" });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
