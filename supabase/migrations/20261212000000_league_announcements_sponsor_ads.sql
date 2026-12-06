-- League announcements and sponsor ads on the league home.
--
-- league_announcements   league news on the public league page and the mobile
--                        league home: title, text, optional photo, optional
--                        link, optional end date
-- league_sponsor_ads     sponsor spots the league sells: sponsor name, photo,
--                        optional link, optional start and end
-- leagues.announcements_display / sponsor_ads_display
--                        'hidden' (off), 'constant' (everything at once) or
--                        'slideshow' (one at a time, rotating)
-- storage bucket league-media
--                        the photos, public like league-logos
--
-- Dates are entered as plain dates in the admin's zone; starts_at / ends_at
-- hold the instants (end exclusive: midnight after the end date) and
-- time_zone the zone they were entered in, so a later edit from elsewhere
-- shows the same dates.
--
-- Every read goes through the service-role league home loaders, which apply
-- the league's visibility and plan; every write goes through the web services
-- after the league admin and plan checks. So RLS is on with no policies, and
-- the bucket has no write policies (as league-logos).
--
-- Apply before deploying the web code that reads these.

-- 1) Announcements ------------------------------------------------------------
create table public.league_announcements (
  id          uuid primary key default gen_random_uuid(),
  league_id   uuid not null references public.leagues (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 120),
  body        text not null default '' check (char_length(body) <= 2000),
  image_path  text,
  link_url    text check (link_url is null or (char_length(link_url) <= 2048 and link_url ~* '^https?://')),
  ends_at     timestamptz,
  time_zone   text not null check (time_zone <> ''),
  sort_order  integer not null default 0,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.league_announcements is
  'League news shown on the league home until ends_at (exclusive). Service role only.';
comment on column public.league_announcements.image_path is
  'Object path in the league-media bucket (<league_id>/announcements/<uuid>.<ext>).';
comment on column public.league_announcements.time_zone is
  'IANA zone the end date was entered in.';

create index idx_league_announcements_league_order
  on public.league_announcements (league_id, sort_order);

create trigger trg_league_announcements_touch_updated_at
  before update on public.league_announcements
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.league_announcements enable row level security;
revoke all on public.league_announcements from anon, authenticated;

-- 2) Sponsor ads --------------------------------------------------------------
create table public.league_sponsor_ads (
  id            uuid primary key default gen_random_uuid(),
  league_id     uuid not null references public.leagues (id) on delete cascade,
  sponsor_name  text not null check (char_length(sponsor_name) between 1 and 80),
  image_path    text not null check (image_path <> ''),
  link_url      text check (link_url is null or (char_length(link_url) <= 2048 and link_url ~* '^https?://')),
  starts_at     timestamptz,
  ends_at       timestamptz,
  time_zone     text not null check (time_zone <> ''),
  sort_order    integer not null default 0,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint league_sponsor_ads_ends_after_start
    check (starts_at is null or ends_at is null or ends_at > starts_at)
);

comment on table public.league_sponsor_ads is
  'Sold sponsor spots shown on the league home from starts_at until ends_at (exclusive). Service role only.';
comment on column public.league_sponsor_ads.image_path is
  'Object path in the league-media bucket (<league_id>/ads/<uuid>.<ext>).';
comment on column public.league_sponsor_ads.time_zone is
  'IANA zone the start and end dates were entered in.';

create index idx_league_sponsor_ads_league_order
  on public.league_sponsor_ads (league_id, sort_order);

create trigger trg_league_sponsor_ads_touch_updated_at
  before update on public.league_sponsor_ads
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.league_sponsor_ads enable row level security;
revoke all on public.league_sponsor_ads from anon, authenticated;

-- 3) Display settings ---------------------------------------------------------
alter table public.leagues
  add column announcements_display text not null default 'constant'
    check (announcements_display in ('hidden', 'constant', 'slideshow')),
  add column sponsor_ads_display text not null default 'constant'
    check (sponsor_ads_display in ('hidden', 'constant', 'slideshow'));

comment on column public.leagues.announcements_display is
  'How the league home shows announcements: hidden, constant (all at once) or slideshow.';
comment on column public.leagues.sponsor_ads_display is
  'How the league home shows sponsor ads: hidden, constant (all at once) or slideshow.';

-- 4) Photo bucket -------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'league-media',
  'league-media',
  true,
  5242880, -- 5 MB
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do nothing;
