CREATE TABLE app_auth.giveaways (
  slug text PRIMARY KEY,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  closed boolean NOT NULL DEFAULT false,
  completed boolean NOT NULL DEFAULT false CHECK (NOT completed OR closed),
  announcement_enabled boolean NOT NULL DEFAULT false
);

CREATE TABLE app_auth.giveaway_entries (
  giveaway_slug text NOT NULL REFERENCES app_auth.giveaways (slug),
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (giveaway_slug, email)
);

REVOKE ALL ON app_auth.giveaways, app_auth.giveaway_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON app_auth.giveaways TO kartiseret_runtime;
-- PostgreSQL requires UPDATE privilege on one column for SELECT FOR SHARE.
GRANT UPDATE (closed) ON app_auth.giveaways TO kartiseret_runtime;
GRANT INSERT ON app_auth.giveaway_entries TO kartiseret_runtime;
ALTER TABLE app_auth.giveaways ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_auth.giveaway_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY giveaway_status ON app_auth.giveaways FOR SELECT TO kartiseret_runtime USING (true);
CREATE POLICY giveaway_lock ON app_auth.giveaways FOR UPDATE TO kartiseret_runtime USING (true) WITH CHECK (false);
CREATE POLICY giveaway_entry ON app_auth.giveaway_entries FOR INSERT TO kartiseret_runtime WITH CHECK (true);

ALTER TABLE app_auth.public_routes
  ADD CONSTRAINT public_routes_giveaway_reserved CHECK (lower(code) <> 'giveaway');
