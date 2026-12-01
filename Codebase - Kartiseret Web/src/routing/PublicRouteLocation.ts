import { useLocation, useNavigate, type NavigateOptions } from "react-router";
import { createContext, useCallback, useContext, useMemo } from "react";

export const PublicRouteLocationContext = createContext<string | null>(null);

export function usePublicRouteLocation() {
  const location = useLocation();
  const renderPath = useContext(PublicRouteLocationContext);
  if (!renderPath) return location;

  let parsed: URL;
  try {
    parsed = new URL(renderPath, "https://seret.site");
  } catch {
    return location;
  }
  if (parsed.origin !== "https://seret.site") return location;

  return { ...location, pathname: parsed.pathname, search: parsed.search };
}

type SearchParamsInput =
  string | URLSearchParams | Record<string, string> | Array<[string, string]>;

function copySearchParams(input: SearchParamsInput): URLSearchParams {
  if (typeof input === "string") {
    return new URLSearchParams(input.startsWith("?") ? input.slice(1) : input);
  }
  if (input instanceof URLSearchParams) return new URLSearchParams(input);
  return new URLSearchParams(input);
}

export function usePublicRouteSearchParams(): [
  URLSearchParams,
  (
    next: SearchParamsInput | ((current: URLSearchParams) => SearchParamsInput),
    options?: NavigateOptions,
  ) => void,
] {
  const location = usePublicRouteLocation();
  const navigate = useNavigate();
  const params = useMemo(
    () => new URLSearchParams(location.search),
    [location.search],
  );

  const setSearchParams = useCallback(
    (
      next:
        SearchParamsInput | ((current: URLSearchParams) => SearchParamsInput),
      options?: NavigateOptions,
    ) => {
      const resolved = copySearchParams(
        typeof next === "function"
          ? next(new URLSearchParams(location.search))
          : next,
      );
      const search = resolved.toString();

      navigate(
        {
          pathname: location.pathname,
          search: search ? `?${search}` : "",
          hash: location.hash,
        },
        options,
      );
    },
    [location.hash, location.pathname, location.search, navigate],
  );

  return [params, setSearchParams];
}
