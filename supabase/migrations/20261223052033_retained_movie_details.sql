BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.retained_movie_pages
  ADD COLUMN details jsonb,
  ADD COLUMN he_poster_path text,
  ADD COLUMN backdrop_path text;
GRANT SELECT (he_poster_path, backdrop_path) ON public.retained_movie_pages TO service_role;

-- Only the fields used in the detail view. Never copy credits, provider
-- diagnostics, alternative IDs, a social fingerprint or screening data.
CREATE FUNCTION pipeline_internal.movie_details(source jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT jsonb_object_agg(key,value) FROM jsonb_each(source)
  WHERE key IN ('runtime','genres','imdb_id','lb_id','rt_id','en_trailer',
    'imdbRating','imdbVotes','lbRating','lbVotes','tmdbRating','tmdbVotes',
    'rtCriticRating','rtCriticVotes','rtAudienceRating','rtAudienceVotes')
    AND value NOT IN ('null'::jsonb,'""'::jsonb,'[]'::jsonb)
$$;

-- Capture before the last published record disappears. The existing successful
-- publication sweep alone starts the inactivity clock. Rollbacks undo both.
CREATE FUNCTION pipeline_internal.save_movie_details() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  source jsonb;
BEGIN
  IF NOT OLD.solo_update AND (TG_OP='DELETE' OR NEW.solo_update)
    AND EXISTS (SELECT FROM public."movieCodes" WHERE tmdb_id=OLD.tmdb_id) THEN
    source := to_jsonb(OLD);
    INSERT INTO public.retained_movie_pages AS p
      (tmdb_id,title,hebrew_title,release_year,poster_path,he_poster_path,backdrop_path,details)
    VALUES (OLD.tmdb_id, nullif(trim(OLD.english_title),''), nullif(trim(OLD.hebrew_title),''),
      OLD.release_year, nullif(OLD.en_poster,''), nullif(source->>'he_poster',''),
      nullif(OLD.backdrop,''), pipeline_internal.movie_details(source))
    ON CONFLICT (tmdb_id) DO UPDATE SET
      title=coalesce(EXCLUDED.title,p.title),hebrew_title=coalesce(EXCLUDED.hebrew_title,p.hebrew_title),
      release_year=coalesce(EXCLUDED.release_year,p.release_year),
      poster_path=coalesce(EXCLUDED.poster_path,p.poster_path),
      he_poster_path=coalesce(EXCLUDED.he_poster_path,p.he_poster_path),
      backdrop_path=coalesce(EXCLUDED.backdrop_path,p.backdrop_path),
      details=coalesce(p.details,'{}') || coalesce(EXCLUDED.details,'{}')
    WHERE p.inactive_since IS NULL OR p.inactive_since > statement_timestamp()-interval '1440 hours';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER save_movie_details BEFORE DELETE OR UPDATE OF solo_update ON public."finalMovies"
FOR EACH ROW EXECUTE FUNCTION pipeline_internal.save_movie_details();
CREATE TRIGGER save_movie_details BEFORE DELETE OR UPDATE OF solo_update ON public."finalSoons"
FOR EACH ROW EXECUTE FUNCTION pipeline_internal.save_movie_details();
CREATE TRIGGER save_movie_details BEFORE DELETE OR UPDATE OF solo_update ON public."finalThequeMovies"
FOR EACH ROW EXECUTE FUNCTION pipeline_internal.save_movie_details();

-- A film can also lose its last screening while metadata is still published.
CREATE FUNCTION pipeline_internal.transition_movie_details() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  source jsonb;
BEGIN
  IF NEW.inactive_since <= statement_timestamp()-interval '1440 hours' THEN
    NEW.details := NULL;
    NEW.he_poster_path := NULL;
    NEW.backdrop_path := NULL;
  ELSIF NEW.inactive_since IS NOT NULL AND ((TG_OP='INSERT' AND NOT EXISTS
    (SELECT FROM public.retained_movie_pages WHERE tmdb_id=NEW.tmdb_id))
    OR (TG_OP='UPDATE' AND OLD.inactive_since IS NULL)) THEN
    source := coalesce(
      (SELECT to_jsonb(m) FROM public."finalMovies" m WHERE tmdb_id=NEW.tmdb_id AND NOT solo_update),
      (SELECT to_jsonb(m) FROM public."finalSoons" m WHERE tmdb_id=NEW.tmdb_id AND NOT solo_update ORDER BY release_date LIMIT 1),
      (SELECT to_jsonb(m) FROM public."finalThequeMovies" m WHERE tmdb_id=NEW.tmdb_id AND NOT solo_update));
    IF source IS NOT NULL THEN
      NEW.details := coalesce(NEW.details,'{}') || coalesce(pipeline_internal.movie_details(source),'{}');
      NEW.he_poster_path := coalesce(nullif(source->>'he_poster',''),NEW.he_poster_path);
      NEW.backdrop_path := coalesce(nullif(source->>'backdrop',''),NEW.backdrop_path);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER transition_movie_details BEFORE INSERT OR UPDATE ON public.retained_movie_pages
FOR EACH ROW EXECUTE FUNCTION pipeline_internal.transition_movie_details();

-- Narrow read-through for already inactive titles. No raw cache grants.
CREATE FUNCTION public.retained_movie_extras(movie_id bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'runtime',payload->'runtime','originalRelease',c.original_release_date,
    'genres',jsonb_path_query_array(payload,'$.genres[*].name'),
    'imdb_id',coalesce(payload#>>'{external_ids,imdb_id}',i.provider_identity),
    'rt_id',t.provider_identity,'lb_id',l.provider_identity,
    'backdrop_file',payload->>'backdrop_path','poster_file',payload->>'poster_path',
    'en_trailer',jsonb_path_query_first(payload,'$.videos.results[*] ? (@.site == "YouTube" && @.type == "Trailer").key'),
    'average',payload->'vote_average','tmdbVotes',payload->'vote_count',
    'imdbRating',i.rating_values->'imdbRating','imdbVotes',i.rating_values->'imdbVotes',
    'lbRating',l.rating_values->'lbRating','lbVotes',l.rating_values->'lbVotes',
    'rtCriticRating',t.rating_values->'rtCriticRating','rtCriticVotes',t.rating_values->'rtCriticVotes',
    'rtAudienceRating',t.rating_values->'rtAudienceRating','rtAudienceVotes',t.rating_values->'rtAudienceVotes'))
    || coalesce(p.details,'{}')
  FROM public.retained_movie_pages p
  LEFT JOIN public.tmdb_movie_details_cache c ON c.tmdb_id=p.tmdb_id
    AND c.response_profile='en-US:external_ids,credits,videos:v1' AND c.cache_format_version=1
  LEFT JOIN public.archived_movie_ratings_cache i ON i.tmdb_id=p.tmdb_id AND i.provider='imdb' AND i.outcome='success'
  LEFT JOIN public.archived_movie_ratings_cache t ON t.tmdb_id=p.tmdb_id AND t.provider='rotten_tomatoes' AND t.outcome='success'
  LEFT JOIN public.archived_movie_ratings_cache l ON l.tmdb_id=p.tmdb_id AND l.provider='letterboxd' AND l.outcome='success'
  WHERE p.tmdb_id=movie_id AND p.inactive_since > statement_timestamp()-interval '1440 hours'
    AND nullif(trim(p.title),'') IS NOT NULL
$$;
REVOKE ALL ON FUNCTION pipeline_internal.save_movie_details(),pipeline_internal.movie_details(jsonb),
  pipeline_internal.transition_movie_details(),public.retained_movie_extras(bigint)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.retained_movie_extras(bigint) TO kartiseret_runtime;
NOTIFY pgrst, 'reload schema';
COMMIT;
