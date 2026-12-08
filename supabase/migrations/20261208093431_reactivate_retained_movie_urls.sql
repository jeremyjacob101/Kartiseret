BEGIN;

-- Cleanup needs only the keys used to scan live artwork references.
GRANT SELECT (tmdb_id, poster_path) ON public.retained_movie_pages TO service_role;

CREATE FUNCTION pipeline_internal.reactivate_retained_movie_urls() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  local_time timestamp := statement_timestamp() AT TIME ZONE 'Asia/Jerusalem';
BEGIN
  UPDATE public.retained_movie_pages AS page
  SET inactive_since = NULL
  WHERE page.inactive_since IS NOT NULL AND (
    (NEW.category = 'nowplayings' AND EXISTS (
      SELECT 1 FROM public."finalShowtimes" AS screening
      WHERE screening.tmdb_id = page.tmdb_id
        AND screening.date_of_showing >= local_time::date - 1
        AND public.is_visible_cinema_showtime(screening.date_of_showing, screening.showtime, local_time)
    )) OR
    (NEW.category = 'cinematheques' AND EXISTS (
      SELECT 1 FROM public."finalTheques" AS screening
      WHERE screening.tmdb_id = page.tmdb_id
        AND screening.date_of_showing >= local_time::date - 1
        AND public.is_visible_cinema_showtime(screening.date_of_showing, screening.showtime, local_time)
    )) OR
    (NEW.category = 'comingsoons' AND EXISTS (
      SELECT 1 FROM public."finalSoons" AS release
      WHERE release.tmdb_id = page.tmdb_id AND NOT release.solo_update
        AND release.release_date >= local_time::date
    ))
  );
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION pipeline_internal.reactivate_retained_movie_urls()
FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER reactivate_retained_movie_urls
AFTER UPDATE OF status ON public.pipeline_publications
FOR EACH ROW
WHEN (NEW.status = 'applied' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION pipeline_internal.reactivate_retained_movie_urls();

NOTIFY pgrst, 'reload schema';
COMMIT;
