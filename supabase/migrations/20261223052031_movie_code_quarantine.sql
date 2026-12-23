BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keep the authoritative unique pair in place. Old allocation workers already
-- exclude all assigned codes and reuse the current pair for returning IDs.
REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER ON public."movieCodes" FROM service_role;
CREATE FUNCTION pipeline_internal.guard_movie_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR EXISTS (
    SELECT FROM public.retained_movie_pages r WHERE r.tmdb_id = OLD.tmdb_id
      AND (r.inactive_since IS NULL OR r.inactive_since > statement_timestamp() - interval '2160 hours')
  ) THEN
    RAISE EXCEPTION 'Movie ownership is reserved' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION pipeline_internal.guard_movie_owner() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_movie_owner BEFORE DELETE OR UPDATE OF tmdb_id, movie_code ON public."movieCodes"
  FOR EACH ROW EXECUTE FUNCTION pipeline_internal.guard_movie_owner();

-- Keep the existing RPC signature, locking order and post-publication hook.
CREATE OR REPLACE FUNCTION public.refresh_movie_url_retention() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
SET lock_timeout = '5s'
AS $$
DECLARE
  checked_at timestamptz := statement_timestamp();
  local_time timestamp := checked_at AT TIME ZONE 'Asia/Jerusalem';
  released integer;
BEGIN
  LOCK TABLE public."finalMovies", public."finalSoons", public."finalThequeMovies",
    public."finalShowtimes", public."finalTheques" IN SHARE MODE;
  LOCK TABLE public."movieCodes", public.retained_movie_pages IN SHARE ROW EXCLUSIVE MODE;

  WITH metadata AS (
    SELECT DISTINCT ON (tmdb_id) tmdb_id, title, hebrew_title, poster_path, release_year
    FROM (
      SELECT tmdb_id, english_title AS title, hebrew_title, en_poster AS poster_path,
        release_year::integer, 1 AS priority, NULL::date AS release_date
      FROM public."finalMovies" WHERE NOT solo_update
      UNION ALL
      SELECT tmdb_id, english_title, hebrew_title, en_poster, release_year, 2, release_date
      FROM public."finalSoons" WHERE NOT solo_update
      UNION ALL
      SELECT tmdb_id, english_title, hebrew_title, en_poster, release_year, 3, NULL::date
      FROM public."finalThequeMovies" WHERE NOT solo_update
    ) sources
    ORDER BY tmdb_id, priority, release_date, title, hebrew_title, poster_path, release_year
  ), available AS (
    SELECT tmdb_id FROM public."finalShowtimes"
    WHERE date_of_showing >= local_time::date - 1
      AND public.is_visible_cinema_showtime(date_of_showing, showtime, local_time)
    UNION
    SELECT tmdb_id FROM public."finalTheques"
    WHERE date_of_showing >= local_time::date - 1
      AND public.is_visible_cinema_showtime(date_of_showing, showtime, local_time)
    UNION
    SELECT tmdb_id FROM public."finalSoons"
    WHERE NOT solo_update AND release_date >= local_time::date
  )
  INSERT INTO public.retained_movie_pages AS retained
    (tmdb_id, title, hebrew_title, poster_path, release_year, inactive_since)
  SELECT codes.tmdb_id,
    coalesce(metadata.title, previous.title, cache.payload->>'title'),
    coalesce(metadata.hebrew_title, previous.hebrew_title),
    coalesce(metadata.poster_path, previous.poster_path,
      'https://image.tmdb.org/t/p/w500' || (cache.payload->>'poster_path')),
    coalesce(metadata.release_year, previous.release_year, extract(year FROM cache.original_release_date)::integer),
    CASE WHEN available.tmdb_id IS NULL THEN checked_at END
  FROM public."movieCodes" codes
  LEFT JOIN metadata ON metadata.tmdb_id = codes.tmdb_id
  LEFT JOIN available ON available.tmdb_id = codes.tmdb_id
  LEFT JOIN public.retained_movie_pages previous ON previous.tmdb_id = codes.tmdb_id
  LEFT JOIN public.tmdb_movie_details_cache cache ON cache.tmdb_id = codes.tmdb_id
    AND previous.title IS NULL AND metadata.title IS NULL
  WHERE previous.inactive_since IS NULL OR available.tmdb_id IS NOT NULL
     OR previous.inactive_since > checked_at - interval '1440 hours'
  ON CONFLICT (tmdb_id) DO UPDATE SET
    title = coalesce(EXCLUDED.title, retained.title),
    hebrew_title = coalesce(EXCLUDED.hebrew_title, retained.hebrew_title),
    poster_path = coalesce(EXCLUDED.poster_path, retained.poster_path),
    release_year = coalesce(EXCLUDED.release_year, retained.release_year),
    inactive_since = CASE WHEN EXCLUDED.inactive_since IS NULL THEN NULL
      ELSE coalesce(retained.inactive_since, EXCLUDED.inactive_since) END
  WHERE (retained.title, retained.hebrew_title, retained.poster_path, retained.release_year)
        IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.hebrew_title, EXCLUDED.poster_path, EXCLUDED.release_year)
    OR (retained.inactive_since IS NULL) <> (EXCLUDED.inactive_since IS NULL);

  -- Elapsed hours avoid a DST shift at either boundary. A reservation
  -- still needs its inactivity timestamp even after its public page expires.
  UPDATE public.retained_movie_pages SET title=NULL, hebrew_title=NULL,
    release_year=NULL, poster_path=NULL
  WHERE inactive_since <= checked_at - interval '1440 hours'
    AND (title IS NOT NULL OR hebrew_title IS NOT NULL OR release_year IS NOT NULL OR poster_path IS NOT NULL);

  DELETE FROM public."movieCodes" codes USING public.retained_movie_pages expired
  WHERE codes.tmdb_id=expired.tmdb_id AND expired.inactive_since <= checked_at - interval '2160 hours';
  GET DIAGNOSTICS released = ROW_COUNT;
  DELETE FROM public.retained_movie_pages WHERE inactive_since <= checked_at - interval '2160 hours';
  RETURN released;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_movie_url_retention() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_movie_url_retention() TO service_role;
COMMIT;
