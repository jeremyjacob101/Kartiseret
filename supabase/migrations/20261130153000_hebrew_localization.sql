ALTER TABLE public."userPreferences"
  ADD COLUMN language text NOT NULL DEFAULT 'en',
  ADD CONSTRAINT user_preferences_language_check
    CHECK (language IN ('en', 'he'));

ALTER TABLE public."finalMovies"
  ADD COLUMN hebrew_title text;

ALTER TABLE public.cities
  ADD COLUMN hebrew_name text;

ALTER TABLE public.theaters
  ADD COLUMN hebrew_name text,
  ADD COLUMN hebrew_address text;
