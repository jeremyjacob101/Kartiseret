import { timeSampledStage } from "./catalog-timing.js";
export interface VercelDispatchRequest {
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, string | string[] | undefined>;
  url?: string;
}

export interface VercelDispatchResponse {
  status(statusCode: number): VercelDispatchResponse;
  setHeader(
    name: string,
    value: string | number | readonly string[],
  ): VercelDispatchResponse;
  send(body: unknown): VercelDispatchResponse;
}

export type VercelDispatchHandler = (
  request: VercelDispatchRequest,
  response: VercelDispatchResponse,
) => void | Promise<void>;

export interface VercelDispatchHandlers {
  api: VercelDispatchHandler;
  og: VercelDispatchHandler;
  ogImage: VercelDispatchHandler;
  seo: VercelDispatchHandler;
}

export function createLazyVercelHandler(
  load: () => Promise<{ default: VercelDispatchHandler }>,
): VercelDispatchHandler {
  let handlerPromise: Promise<VercelDispatchHandler> | undefined;

  return async (request, response) => {
    if (!handlerPromise) {
      handlerPromise = timeSampledStage("handler_load", load)
        .then((module) => module.default)
        .catch((error: unknown) => {
          handlerPromise = undefined;
          throw error;
        });
    }

    const handler = await handlerPromise;
    return handler(request, response);
  };
}

const INTERNAL_ROUTE_PARAMETER = "__vercel_route";
const API_PATH_PATTERN =
  /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/;

function getDispatchPath(
  request: VercelDispatchRequest,
  requestUrl: URL,
): string | null {
  const routeParameter = request.query[INTERNAL_ROUTE_PARAMETER];
  const routeFromQuery = requestUrl.searchParams.get(INTERNAL_ROUTE_PARAMETER);
  const route = Array.isArray(routeParameter)
    ? routeParameter.at(-1)
    : (routeParameter ?? routeFromQuery);

  if (typeof route !== "string") {
    return null;
  }

  const normalizedRoute = route.replace(/^\/+|\/+$/g, "");
  return API_PATH_PATTERN.test(normalizedRoute) ? normalizedRoute : null;
}

export function createVercelDispatchHandler({
  api,
  og,
  ogImage,
  seo,
}: VercelDispatchHandlers): VercelDispatchHandler {
  return (request, response) => {
    const requestUrl = new URL(request.url ?? "/", "http://vercel.internal");
    const dispatchPath = getDispatchPath(request, requestUrl);
    requestUrl.searchParams.delete(INTERNAL_ROUTE_PARAMETER);
    request.url = `/api/${dispatchPath ?? "dispatch"}${requestUrl.search}`;
    delete request.query[INTERNAL_ROUTE_PARAMETER];

    if (dispatchPath === "og") {
      return og(request, response);
    }
    if (dispatchPath === "og-image") {
      return ogImage(request, response);
    }
    if (
      [
        "movie",
        "cinema",
        "page",
        "private-movie",
        "legacy-movie",
        "private-legacy-movie",
        "private-cinema",
        "private-page",
        "localized-page",
        "private-localized-page",
        "route-code",
        "private-route-code",
        "email-action",
        "sitemap",
        "robots",
        "not-found",
      ].includes(dispatchPath ?? "")
    ) {
      return seo(request, response);
    }

    return api(request, response);
  };
}
