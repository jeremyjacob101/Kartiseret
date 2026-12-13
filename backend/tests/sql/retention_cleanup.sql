-- Run against development after the migration. Every fixture change rolls back.
BEGIN;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  relation text; date_col text; source boolean; sid uuid;
  cutoff date := '1900-01-01'; day date; result jsonb; i integer; remaining integer; expected integer; before_revision bigint; after_revision bigint;
BEGIN
  IF has_function_privilege('anon','public.retire_expired_rows(text,date,boolean,integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.retire_expired_rows(text,date,boolean,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Retention RPC exposed to public roles';
  END IF;
  SELECT revision INTO before_revision FROM public.pipeline_catalog_revision WHERE singleton;
  PERFORM public.retire_expired_rows('finalShowtimes',cutoff,true,1);
  SELECT revision INTO after_revision FROM public.pipeline_catalog_revision WHERE singleton;
  IF before_revision<>after_revision THEN RAISE EXCEPTION 'Empty cleanup changed revision'; END IF;
  FOREACH relation IN ARRAY ARRAY['allShowtimes','allSoons','allTheques','finalShowtimes','finalSoons','finalTheques'] LOOP
    result := public.retire_expired_rows(relation,cutoff,false,1);
    IF (result->>'eligible')::integer <> 0 THEN RAISE EXCEPTION 'Test date has existing rows'; END IF;
    date_col := CASE WHEN relation IN ('allSoons','finalSoons') THEN 'release_date' ELSE 'date_of_showing' END;
    expected := CASE WHEN relation IN ('allShowtimes','finalShowtimes') THEN 3 ELSE 2 END;
    source := relation LIKE 'all%'; sid := gen_random_uuid();
    IF source THEN
      INSERT INTO public.pipeline_scrape_snapshots(snapshot_id,run_id,table_name,source_name,cinema,status,row_count)
        VALUES(sid,0,relation,'retention-fixture','retention-fixture','complete',4);
    END IF;
    FOR i IN 1..4 LOOP
      day := CASE i WHEN 1 THEN cutoff-1 WHEN 2 THEN cutoff WHEN 3 THEN cutoff+1 ELSE NULL END;
      IF source THEN
        EXECUTE format('INSERT INTO public.%I(%I,snapshot_id,cleaned,added) VALUES($1,$2,true,true)',relation,date_col) USING day,sid;
      ELSIF relation='finalSoons' THEN
        IF day IS NOT NULL THEN
          INSERT INTO public."finalSoons"(english_title,hebrew_title,release_date,tmdb_id)
            VALUES('retention-fixture','retention-fixture',day,2147000000+i);
        END IF;
      ELSIF relation='finalTheques' THEN
        IF day IS NOT NULL THEN
          INSERT INTO public."finalTheques"(english_title,date_of_showing,showtime,screening_city,cinema,run_id)
            VALUES('retention-fixture',day,'12:00','retention-fixture','retention-fixture',0);
        END IF;
      ELSE
        EXECUTE format('INSERT INTO public.%I(%I) VALUES($1)',relation,date_col) USING day;
      END IF;
    END LOOP;
    result := public.retire_expired_rows(relation,cutoff,false,1);
    IF (result->>'eligible')::integer <> expected OR (result->>'deleted')::integer <> 0 THEN RAISE EXCEPTION 'Dry run mismatch: %',result; END IF;
    result := public.retire_expired_rows(relation,cutoff,true,1);
    IF (result->>'deleted')::integer <> 1 OR NOT (result->>'has_more')::boolean THEN RAISE EXCEPTION 'Bounded batch mismatch'; END IF;
    result := public.retire_expired_rows(relation,cutoff,true,10);
    IF (result->>'deleted')::integer <> expected-1 OR (result->>'has_more')::boolean THEN RAISE EXCEPTION 'Second batch mismatch'; END IF;
    result := public.retire_expired_rows(relation,cutoff,true,10);
    IF (result->>'deleted')::integer <> 0 THEN RAISE EXCEPTION 'Retry not idempotent'; END IF;
    IF source THEN
      SELECT row_count INTO remaining FROM public.pipeline_scrape_snapshots WHERE snapshot_id=sid;
      IF remaining<>4-expected THEN RAISE EXCEPTION 'Manifest row count mismatch'; END IF;
    END IF;
  END LOOP;
  sid := gen_random_uuid();
  INSERT INTO public.pipeline_scrape_snapshots(snapshot_id,run_id,table_name,source_name,cinema,status,row_count)
    VALUES(sid,0,'allShowtimes','retention-zero-fixture','retention-fixture','complete',1);
  INSERT INTO public."allShowtimes"(date_of_showing,snapshot_id,cleaned,added) VALUES(cutoff,sid,true,true);
  PERFORM public.retire_expired_rows('allShowtimes',cutoff,true,10);
  IF (SELECT row_count FROM public.pipeline_scrape_snapshots WHERE snapshot_id=sid)<>0 THEN
    RAISE EXCEPTION 'Empty snapshot count was not repaired';
  END IF;
  BEGIN
    PERFORM public.retire_expired_rows('utilRunLogs',cutoff,true,1);
    RAISE EXCEPTION 'Unknown table accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.retire_expired_rows('allShowtimes',current_date+2,true,1);
    RAISE EXCEPTION 'Future cutoff accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.retire_expired_rows('allShowtimes',cutoff,true,1001);
    RAISE EXCEPTION 'Unbounded batch accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END;
$$;
DO $$
DECLARE
  cutoff date := '1900-01-01';
  oldest uuid := '00000000-0000-0000-0000-000000000004';
  first_on_cutoff uuid := '00000000-0000-0000-0000-000000000002';
  second_on_cutoff uuid := '00000000-0000-0000-0000-000000000003';
  first_undated uuid := '00000000-0000-0000-0000-000000000001';
  second_undated uuid := '00000000-0000-0000-0000-000000000005';
  future_showtime uuid := gen_random_uuid();
  result jsonb;
BEGIN
  INSERT INTO public."allShowtimes"(id,date_of_showing)
    VALUES(second_on_cutoff,cutoff), (first_on_cutoff,cutoff), (oldest,cutoff-1),
          (second_undated,NULL), (first_undated,NULL), (future_showtime,cutoff+1);
  result := public.retire_expired_rows('allShowtimes',cutoff,false,2);
  IF (result->>'eligible')::integer <> 5 OR (result->>'deleted')::integer <> 0
     OR (result->>'has_more')::boolean THEN
    RAISE EXCEPTION 'Dry run must count both date ranges: %',result;
  END IF;

  result := public.retire_expired_rows('allShowtimes',cutoff,true,2);
  IF (result->>'deleted')::integer <> 2 OR NOT (result->>'has_more')::boolean
     OR EXISTS(SELECT 1 FROM public."allShowtimes" WHERE id IN (oldest,first_on_cutoff)) THEN
    RAISE EXCEPTION 'Dated batch must use date and ID order: %',result;
  END IF;

  result := public.retire_expired_rows('allShowtimes',cutoff,true,2);
  IF (result->>'deleted')::integer <> 2 OR NOT (result->>'has_more')::boolean
     OR EXISTS(SELECT 1 FROM public."allShowtimes" WHERE id IN (second_on_cutoff,first_undated)) THEN
    RAISE EXCEPTION 'Undated rows must fill only the spare capacity in ID order: %',result;
  END IF;

  result := public.retire_expired_rows('allShowtimes',cutoff,true,2);
  IF (result->>'deleted')::integer <> 1 OR (result->>'has_more')::boolean
     OR EXISTS(SELECT 1 FROM public."allShowtimes" WHERE id=second_undated)
     OR NOT EXISTS(SELECT 1 FROM public."allShowtimes" WHERE id=future_showtime) THEN
    RAISE EXCEPTION 'Undated-only batch must preserve future showtimes: %',result;
  END IF;
END;
$$;
DO $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  sid uuid := gen_random_uuid();
  expired uuid := gen_random_uuid();
  pending uuid := gen_random_uuid();
  unresolved uuid := gen_random_uuid();
  processed uuid := gen_random_uuid();
  pending_undated uuid := gen_random_uuid();
  processed_undated uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.pipeline_scrape_snapshots(snapshot_id,run_id,table_name,source_name,cinema,status,row_count)
    VALUES(sid,0,'allShowtimes','retention-policy-fixture','retention-policy-fixture','complete',3);
  INSERT INTO public.pipeline_publication_checkpoints(category,snapshot_id,input_fingerprint,phase,has_unresolved)
    VALUES('nowplayings',sid,'retention-policy-fixture','published',true);
  INSERT INTO public."allShowtimes"(id,date_of_showing,snapshot_id,cleaned,added)
    VALUES(expired,today-5,sid,false,false),
          (pending,today-2,sid,true,false),
          (unresolved,today-2,sid,true,true),
          (processed,today-2,NULL,true,true);

  PERFORM public.retire_expired_rows('allShowtimes',today-5,false,1000);
  IF NOT EXISTS(SELECT 1 FROM public."allShowtimes" WHERE id=expired) THEN
    RAISE EXCEPTION 'Dry run deleted an expired row';
  END IF;
  PERFORM public.retire_expired_rows('allShowtimes',today-5,true,1000);
  IF EXISTS(SELECT 1 FROM public."allShowtimes" WHERE id=expired)
     OR (SELECT count(*) FROM public."allShowtimes" WHERE id IN (pending,unresolved,processed))<>3
     OR (SELECT row_count FROM public.pipeline_scrape_snapshots WHERE snapshot_id=sid)<>2 THEN
    RAISE EXCEPTION 'Daily sweep did not apply the date cutoff and repair the manifest';
  END IF;
  INSERT INTO public."allShowtimes"(id,date_of_showing,cleaned,added)
    VALUES(pending_undated,NULL,true,false), (processed_undated,NULL,true,true);
  PERFORM public.retire_expired_rows('allShowtimes',today-2,true,1000);
  PERFORM public.retire_expired_rows('allShowtimes',today-1,true,1000);
  IF EXISTS(SELECT 1 FROM public."allShowtimes" WHERE id IN (processed,processed_undated))
     OR (SELECT count(*) FROM public."allShowtimes" WHERE id IN (pending,unresolved,pending_undated))<>3 THEN
    RAISE EXCEPTION 'Pressure sweep did not preserve unfinished publication inputs';
  END IF;
END;
$$;
-- Counts can already be stale. Repair only affected complete manifests.
DO $$
DECLARE a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); untouched uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.pipeline_scrape_snapshots(snapshot_id,run_id,table_name,source_name,cinema,status,row_count)
    SELECT sid,0,'allShowtimes','skew',sid::text,'complete',99 FROM unnest(ARRAY[a,b,untouched]) sid;
  INSERT INTO public."allShowtimes"(date_of_showing,snapshot_id)
    VALUES ('1800-01-01',a),('1800-01-01',a),('1800-01-01',b),(current_date,b);
  PERFORM public.retire_expired_rows('allShowtimes','1800-01-01',true,50);
  IF (SELECT row_count FROM public.pipeline_scrape_snapshots WHERE snapshot_id=a) IS DISTINCT FROM 0
     OR (SELECT row_count FROM public.pipeline_scrape_snapshots WHERE snapshot_id=b) IS DISTINCT FROM 1
     OR (SELECT row_count FROM public.pipeline_scrape_snapshots WHERE snapshot_id=untouched) IS DISTINCT FROM 99 THEN
    RAISE EXCEPTION 'Grouped manifest repair failed';
  END IF;
END; $$;
RESET ROLE;
-- Force manifest repair to fail after DELETE. The function's batch must roll back.
CREATE FUNCTION pg_temp.retention_fixture_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'retention fixture forced failure'; END; $$;
CREATE TRIGGER retention_fixture_failure BEFORE UPDATE ON public.pipeline_scrape_snapshots
FOR EACH ROW EXECUTE FUNCTION pg_temp.retention_fixture_failure();
SET LOCAL ROLE service_role;
DO $$
DECLARE sid uuid; row_id uuid; failed boolean := false;
BEGIN
  SELECT snapshot_id INTO sid FROM public.pipeline_scrape_snapshots
    WHERE source_name='retention-fixture' AND table_name='allShowtimes';
  INSERT INTO public."allShowtimes"(date_of_showing,snapshot_id,cleaned,added) VALUES('1900-01-01',sid,true,true) RETURNING id INTO row_id;
  BEGIN
    PERFORM public.retire_expired_rows('allShowtimes','1900-01-01',true,10);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'retention fixture forced failure' THEN RAISE; END IF;
    failed := true;
  END;
  IF NOT failed OR NOT EXISTS(SELECT 1 FROM public."allShowtimes" WHERE id=row_id) THEN
    RAISE EXCEPTION 'Manifest failure did not roll deletion back';
  END IF;
END; $$;
ROLLBACK;
