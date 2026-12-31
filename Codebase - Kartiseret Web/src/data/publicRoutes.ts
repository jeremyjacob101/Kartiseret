import { encodeStructuredShowtimeShareCode, movieShowtimeShareStateSchema } from "@kartiseret/contracts/showtime-links";
import type { PublicRoute } from "@kartiseret/contracts/public-routes";
import { requestApiResponse } from "./apiClient.js";
import { z } from "zod";

const opaquePathResponseSchema = z.object({
  data: z.object({ path: z.string().regex(/^\/[a-z0-9]{8}$/) }),
  error: z.null(),
});

export type PublicShowtimeShare = z.input<typeof movieShowtimeShareStateSchema>;

export async function createPublicShowtimeSharePath(
  state: PublicShowtimeShare,
): Promise<string> {
  const payload = movieShowtimeShareStateSchema.parse(state);
  const response = await requestApiResponse(
    "/api/v1/public-routes/shares",
    opaquePathResponseSchema,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  return response.data.path;
}

// A view-showtimes link is a selection for the current page. Explicit Share
// actions use the server so the generated link can be pinned to a movie ID.
export async function getShowtimeSelectionPath(
  state: PublicShowtimeShare,
): Promise<string> {
  const code = state.excludedCinemaIds?.length
    ? null
    : encodeStructuredShowtimeShareCode(state);
  return code ? `/${code}` : createPublicShowtimeSharePath(state);
}

// Match the registry API's public max-age. Shares still need their movie ID checked.
export function isFreshScheduleRoute(
  route: PublicRoute | undefined,
  updatedAt: number,
) {
  const age = Date.now() - updatedAt;
  return (
    age >= 0 &&
    age < 60_000 &&
    (route?.kind === "city" ||
      (route?.kind === "page" &&
        (route.destinationId === "/showtimes" ||
          route.destinationId === "/cinematheques")))
  );
}
