import { getCinemaIdentityById, getCinemaIdentityFromPath } from "@kartiseret/contracts/cinema-identities";
import { publicCinemaKey, refreshPublicationCollections } from "../data/publicationRevision";
import { publicCinemaPageResponseSchema } from "@kartiseret/contracts/public-data";
import { getPublicationResponse, ApiRequestError } from "../data/apiClient";
import { usePublicationRevision } from "../hooks/usePublicationRevision";
import { ShowtimesCityLink } from "../routing/ShowtimesCityLink";
import { setSeoMetadata } from "../routing/seoMetadata";
import { AllShowtimesPage } from "./AllShowtimesPage";
import { cinemaSeo } from "../routing/publicSeo";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { useLocale } from "../i18n/locale";
import { useEffect } from "react";
import "./CinemaPage.css";

function useCinemaPage(cinemaId: string | undefined) {
  const revision = usePublicationRevision();
  return useQuery({
    queryKey: publicCinemaKey(cinemaId, revision),
    enabled: cinemaId !== undefined,
    staleTime: 90_000,
    queryFn: async ({ signal }) => {
      try {
        const { response } = await getPublicationResponse(
          `/api/v1/cinemas/${encodeURIComponent(cinemaId!)}`,
          publicCinemaPageResponseSchema,
          signal,
          revision,
        );
        return response.data;
      } catch (error) {
        if (
          error instanceof ApiRequestError &&
          error.code === "publication_changed"
        )
          await refreshPublicationCollections();
        throw error;
      }
    },
  });
}

export function CinemaPage() {
  const { cityName, language, t } = useLocale();
  const { cinemaId, cinemaSlug } = useParams();
  const identity = cinemaSlug
    ? getCinemaIdentityFromPath(`/cinemas/${cinemaSlug}`)
    : cinemaId
      ? getCinemaIdentityById(cinemaId)
      : null;
  const cinemaQuery = useCinemaPage(identity?.id);
  const cinema = cinemaQuery.data;
  const alias = identity?.cinemaNameKeys.find((name) =>
    /^Yes Planet\s/i.test(name));
  const localizedCinemaName = identity ? t(identity.displayName) : "";
  const localizedCity = identity ? cityName(identity.city) : "";

  useEffect(() => {
    if (!identity) {
      setSeoMetadata({
        title: `${t("Cinema not found")} | Kartiseret`,
        description: t("This cinema page is not available."),
        canonicalPath: window.location.pathname,
        robots: "noindex, nofollow",
      });
      return;
    }
    if (!cinema) return;
    setSeoMetadata({
      ...cinemaSeo(cinema, window.location.pathname, language, alias),
      robots:
        cinema.screenings.length || cinema.futureFilms?.length
          ? "index, follow"
          : "noindex, nofollow",
    });
  }, [
    alias,
    cinema,
    identity,
    language,
    localizedCity,
    localizedCinemaName,
    t,
  ]);

  if (!identity) {
    return (
      <section className="page-panel cinema-page-shell">
        <div className="cinema-page-state">
          <h1>{t("Cinema not found")}</h1>
          <p>{t("This cinema page is not available.")}</p>
          <Link to="/showtimes">{t("Browse movie showtimes")}</Link>
        </div>
      </section>
    );
  }

  if (cinemaQuery.isError && !cinema) {
    return (
      <section className="page-panel cinema-page-shell">
        <div className="cinema-page-state" role="alert">
          <h1>{localizedCinemaName}</h1>
          <p>{t("Cinema information is temporarily unavailable.")}</p>
          <ShowtimesCityLink city={identity.city}>
            {t("Browse more showtimes in")} {localizedCity}
          </ShowtimesCityLink>
        </div>
      </section>
    );
  }

  if (!cinema) {
    return (
      <section className="page-panel cinema-page-shell" aria-busy="true">
        <div className="cinema-page-state">
          <h1>{localizedCinemaName}</h1>
          <p role="status">{t("Loading showtimes…")}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="page-panel cinema-page-shell">
      <AllShowtimesPage cinema={cinema} />
    </section>
  );
}
