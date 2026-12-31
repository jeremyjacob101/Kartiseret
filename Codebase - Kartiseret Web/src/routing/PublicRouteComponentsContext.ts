import { createContext, useContext, type ComponentType } from "react";

export type PublicRouteComponents = {
  allShowtimesPage?: ComponentType;
  cinemaPage?: ComponentType;
  posterGridPage?: typeof import("../components/PosterGridPage.js").PosterGridPage;
  moviePage?: typeof import("../components/MoviePage.js").MoviePage;
  cinemathequesPage?: ComponentType;
};

export const PublicRouteComponentsContext =
  createContext<PublicRouteComponents>({});

export function usePublicRouteComponents() {
  return useContext(PublicRouteComponentsContext);
}
