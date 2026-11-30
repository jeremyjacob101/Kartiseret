begin;

create table public.ticket_link_clicks (
  id uuid primary key default gen_random_uuid(),
  clicked_at timestamptz not null default now(),
  tmdb_id bigint,
  title text not null,
  city text not null,
  cinema text not null,
  screening_date date not null,
  screening_time time(0) without time zone not null,
  screening_tech text,
  screening_type text,
  dub_language text,
  constraint ticket_link_clicks_tmdb_id_check check (tmdb_id is null or tmdb_id > 0),
  constraint ticket_link_clicks_title_check check (length(btrim(title)) between 1 and 200),
  constraint ticket_link_clicks_city_check check (length(btrim(city)) between 1 and 200),
  constraint ticket_link_clicks_cinema_check check (length(btrim(cinema)) between 1 and 200)
);

comment on table public.ticket_link_clicks is
  'Anonymous append-only ticket booking link clicks. Deliberately stores no user, session, IP, destination URL, or ticket QR identifiers.';

create index ticket_link_clicks_clicked_at_idx
  on public.ticket_link_clicks (clicked_at);

create index ticket_link_clicks_screening_idx
  on public.ticket_link_clicks (screening_date, cinema, screening_time);

alter table public.ticket_link_clicks enable row level security;
revoke all on public.ticket_link_clicks from public, anon, authenticated, service_role, kartiseret_runtime;
grant insert (tmdb_id, title, city, cinema, screening_date, screening_time, screening_tech, screening_type, dub_language)
  on public.ticket_link_clicks to kartiseret_runtime;

create policy ticket_link_clicks_runtime_insert
  on public.ticket_link_clicks
  for insert to kartiseret_runtime
  with check (true);

commit;
