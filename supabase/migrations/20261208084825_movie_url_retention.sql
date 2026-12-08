BEGIN;

CREATE TABLE public.movie_code_assignments (
  tmdb_id bigint NOT NULL,
  movie_code text NOT NULL,
  assigned_at timestamptz NOT NULL,
  PRIMARY KEY (tmdb_id, assigned_at)
);

ALTER TABLE public.movie_code_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.movie_code_assignments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.movie_code_assignments TO service_role;

INSERT INTO public.movie_code_assignments (tmdb_id, movie_code, assigned_at)
SELECT tmdb_id, movie_code, created_at FROM public."movieCodes";

CREATE FUNCTION pipeline_internal.record_movie_code_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.movie_code_assignments VALUES (NEW.tmdb_id, NEW.movie_code, clock_timestamp());
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION pipeline_internal.record_movie_code_assignment()
FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER record_movie_code_assignment
AFTER INSERT ON public."movieCodes"
FOR EACH ROW EXECUTE FUNCTION pipeline_internal.record_movie_code_assignment();

CREATE TABLE public.retained_movie_pages (
  tmdb_id bigint PRIMARY KEY,
  title text,
  hebrew_title text,
  poster_path text,
  release_year integer,
  inactive_since timestamptz
);

ALTER TABLE public.retained_movie_pages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.retained_movie_pages FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.retained_movie_pages TO kartiseret_runtime;
CREATE POLICY read_retained_movie_pages ON public.retained_movie_pages
FOR SELECT TO kartiseret_runtime USING (true);

-- Match the cinema-day cutoff and grace period in contracts/src/showtime-day.ts.
CREATE FUNCTION public.is_visible_cinema_showtime(
  cinema_day date, screening_time time, local_now timestamp
) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = ''
AS $$
  SELECT screening_time < time '24:00'
    AND cinema_day + date_trunc('minute', screening_time - time '00:00')
      + CASE WHEN screening_time < time '01:05' THEN interval '1 day' ELSE interval '0' END
      >= greatest(local_now::date::timestamp, date_trunc('minute', local_now) - interval '15 minutes');
$$;
REVOKE ALL ON FUNCTION public.is_visible_cinema_showtime(date, time, timestamp)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_visible_cinema_showtime(date, time, timestamp)
TO kartiseret_runtime;

-- Run after a successful full catalog publication, outside the category
-- workspaces. Freeze published inputs while calculating state and freeing codes.
CREATE FUNCTION public.refresh_movie_url_retention() RETURNS integer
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

  WITH expired AS (
    DELETE FROM public.retained_movie_pages
    WHERE inactive_since <= checked_at - interval '60 days'
    RETURNING tmdb_id
  )
  DELETE FROM public."movieCodes" codes USING expired WHERE codes.tmdb_id = expired.tmdb_id;
  GET DIAGNOSTICS released = ROW_COUNT;
  RETURN released;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_movie_url_retention() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_movie_url_retention() TO service_role;

-- Capture the current published catalog. Previously missing titles start their
-- grace period at deployment; their actual disappearance dates are unknown.
SELECT public.refresh_movie_url_retention();

-- Pin existing stored showtime shares before any short code can be recycled.
UPDATE app_auth.public_routes AS route
SET payload = route.payload || jsonb_build_object('tmdbId', codes.tmdb_id::text)
FROM public."movieCodes" codes
WHERE route.destination_type = 'share' AND route.destination_id = codes.movie_code
  AND NOT route.payload ? 'tmdbId';

NOTIFY pgrst, 'reload schema';
COMMIT;
