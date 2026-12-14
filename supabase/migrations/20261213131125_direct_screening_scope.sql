-- A superset of Python's duplicate groups. Python still picks every winner.
-- Strip ASCII whitespace (including file separators), and retain the entire
-- snapshot for non-ASCII keys so Unicode case folding cannot hide a match.
create or replace function public.publication_screening_scope(p_table text, p_cutoff date)
returns jsonb language plpgsql stable security invoker set search_path = '' set work_mem = '24MB' as $$
declare
  result jsonb;
  space_chars constant text := E' \t\n\r\f\013\034\035\036\037';
begin
  if p_table is null or p_table not in ('allShowtimes','allTheques') or p_cutoff is null then
    raise exception 'Invalid screening scope';
  end if;
  -- A hash collision only selects more rows. Keep keys narrow to avoid disk sorts.
  with candidates as (
    select snapshot_id, date_of_showing, showtime, cleaned, added,
      coalesce(nullif(translate(english_href,space_chars,''),''),
        translate(hebrew_href,space_chars,''),'') as event_key
    from public."allShowtimes" where p_table='allShowtimes'
    union all
    -- Theque dedupe reads titles without booking URLs (THEQUE_COLUMNS).
    select snapshot_id, date_of_showing, showtime, cleaned, added, translate(coalesce(english_title,''),space_chars,'')
    from public."allTheques" where p_table='allTheques'
    offset 0
  ), buckets as (
    select snapshot_id, count(*) n,
      bool_or(cleaned is not true or octet_length(event_key)<>length(event_key)
        or (added is true and (date_of_showing is null or date_of_showing<=p_cutoff))) as needs_work
    from candidates
    group by snapshot_id, date_of_showing, showtime, hashtext(lower(event_key collate "C"))
  ), groups_to_check as (
    select snapshot_id, sum(n)::bigint as total, bool_or(needs_work or n>1) as work
    from buckets group by snapshot_id
  )
  select coalesce(jsonb_agg(jsonb_build_array(snapshot_id,total,work)),'[]'::jsonb)
  into result from groups_to_check;
  return result;
end;
$$;
revoke all on function public.publication_screening_scope(text,date) from public, anon, authenticated;
grant execute on function public.publication_screening_scope(text,date) to service_role;

-- Only a read-only summary crosses the publisher boundary. No raw table grants.
create function pipeline_internal.screening_scope(p_table text, p_cutoff date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.publication_screening_scope(p_table,p_cutoff);
$$;
revoke all on function pipeline_internal.screening_scope(text,date)
  from public, anon, authenticated, service_role, kartiseret_runtime;
grant execute on function pipeline_internal.screening_scope(text,date) to kartiseret_publisher;
