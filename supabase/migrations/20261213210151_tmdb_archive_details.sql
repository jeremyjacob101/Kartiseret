create function public.tmdb_archive_details(p_ids integer[], p_before date)
returns table(tmdb_id integer, response_profile text, payload jsonb,
              original_release_date date, fetched_at timestamptz, cache_format_version smallint)
language sql stable security invoker set search_path = '' as $$
  select c.tmdb_id, c.response_profile,
    jsonb_set(c.payload, '{credits}', jsonb_build_object('crew', coalesce((
      select jsonb_agg(jsonb_build_object('name', person->'name', 'job','Director') order by ord)
      from jsonb_array_elements(c.payload->'credits'->'crew') with ordinality as crew(person,ord)
      where person->>'job' = 'Director'
    ), '[]'::jsonb))),
    c.original_release_date, c.fetched_at, c.cache_format_version
  from public.tmdb_movie_details_cache c
  where c.tmdb_id = any(p_ids) and c.original_release_date < p_before
    and c.response_profile = 'en-US:external_ids,credits,videos:v1'
    and c.cache_format_version = 1
    -- Invalid source records must still miss the cache.
    and not exists (
      select from jsonb_array_elements(c.payload->'credits'->'crew') person
      where jsonb_typeof(person) <> 'object'
    );
$$;
revoke all on function public.tmdb_archive_details(integer[], date) from public, anon, authenticated;
grant execute on function public.tmdb_archive_details(integer[], date) to service_role;
