create or replace function public.publication_snapshot_digests(p_table text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if p_table is null or p_table not in ('allShowtimes','allTheques','allSoons') then
    raise exception 'Unsupported publication input';
  end if;
  execute format($query$
    select coalesce(jsonb_agg(jsonb_build_array(sid, n, digest)), '[]'::jsonb)
    from (
      select snapshot_id sid, count(*) n,
        encode(sha256(string_agg(sha256(convert_to(t::text,'UTF8')), ''::bytea order by id)), 'hex') digest
      from public.%I t group by snapshot_id
    ) groups_by_snapshot
  $query$, p_table) into result;
  return result;
end;
$$;
revoke all on function public.publication_snapshot_digests(text) from public, anon, authenticated;
grant execute on function public.publication_snapshot_digests(text) to service_role;
