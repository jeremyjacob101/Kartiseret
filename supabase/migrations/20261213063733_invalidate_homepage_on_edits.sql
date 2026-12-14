-- Invalidate tagged public pages on committed editorial and theater changes.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['homepage_featured_weekly_lineups','homepage_movie_highlights','homepage_promotions','theaters'] LOOP
    EXECUTE format('CREATE TRIGGER publication_revision AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION pipeline_internal.bump_catalog_revision()', relation);
  END LOOP;
END;
$$;
