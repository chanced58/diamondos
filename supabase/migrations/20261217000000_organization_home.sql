-- Organization home page: announcements, sponsor ads and hidden leagues.
--
-- organization_announcements / organization_sponsor_ads
--     the organization home's news and sponsor spots, like the league ones;
--     show_on_league_homes also shows an item on every league home of the
--     organization (ahead of the league's own)
-- organizations.announcements_display / sponsor_ads_display
--     'hidden', 'constant' or 'slideshow'; changed only through the service
--     role (organization admins may update their organization row under RLS)
-- organization_home_hidden_leagues
--     leagues the organization admin keeps off the organization home; a
--     league's row goes when the league moves to another organization
-- move_organization_promotion
--     reorders under a per-organization, per-kind advisory lock
--
-- Photos live in the league-media bucket under organizations/<id>/.
-- Every read goes through the service-role loaders and every write through
-- the web services, so RLS is on with no policies. Apply before deploying the
-- web code that reads these.

-- 1) Announcements ------------------------------------------------------------
create table public.organization_announcements (
  id          uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 120),
  body        text not null default '' check (char_length(body) <= 2000),
  image_path  text,
  link_url    text check (link_url is null or (char_length(link_url) <= 2048 and link_url ~* '^https?://')),
  ends_at     timestamptz,
  time_zone   text not null check (time_zone <> ''),
  sort_order  integer not null default 0,
  show_on_league_homes boolean not null default false,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.organization_announcements is
  'Organization news shown on the organization home (and, when show_on_league_homes, its league homes) until ends_at (exclusive). Service role only.';
comment on column public.organization_announcements.image_path is
  'Object path in the league-media bucket (organizations/<organization_id>/announcements/<uuid>.<ext>).';
comment on column public.organization_announcements.time_zone is
  'IANA zone the end date was entered in.';

create index idx_organization_announcements_organization_order
  on public.organization_announcements (organization_id, sort_order);

create trigger trg_organization_announcements_touch_updated_at
  before update on public.organization_announcements
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.organization_announcements enable row level security;
revoke all on public.organization_announcements from anon, authenticated;

-- 2) Sponsor ads --------------------------------------------------------------
create table public.organization_sponsor_ads (
  id            uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  sponsor_name  text not null check (char_length(sponsor_name) between 1 and 80),
  image_path    text not null check (image_path <> ''),
  link_url      text check (link_url is null or (char_length(link_url) <= 2048 and link_url ~* '^https?://')),
  starts_at     timestamptz,
  ends_at       timestamptz,
  time_zone     text not null check (time_zone <> ''),
  sort_order    integer not null default 0,
  show_on_league_homes boolean not null default false,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint organization_sponsor_ads_ends_after_start
    check (starts_at is null or ends_at is null or ends_at > starts_at)
);

comment on table public.organization_sponsor_ads is
  'Sold sponsor spots shown on the organization home (and, when show_on_league_homes, its league homes) from starts_at until ends_at (exclusive). Service role only.';
comment on column public.organization_sponsor_ads.image_path is
  'Object path in the league-media bucket (organizations/<organization_id>/ads/<uuid>.<ext>).';
comment on column public.organization_sponsor_ads.time_zone is
  'IANA zone the start and end dates were entered in.';

create index idx_organization_sponsor_ads_organization_order
  on public.organization_sponsor_ads (organization_id, sort_order);

create trigger trg_organization_sponsor_ads_touch_updated_at
  before update on public.organization_sponsor_ads
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.organization_sponsor_ads enable row level security;
revoke all on public.organization_sponsor_ads from anon, authenticated;

-- 3) Display settings ---------------------------------------------------------
alter table public.organizations
  add column announcements_display text not null default 'constant'
    check (announcements_display in ('hidden', 'constant', 'slideshow')),
  add column sponsor_ads_display text not null default 'constant'
    check (sponsor_ads_display in ('hidden', 'constant', 'slideshow'));

comment on column public.organizations.announcements_display is
  'How the organization home shows announcements: hidden, constant (all at once) or slideshow.';
comment on column public.organizations.sponsor_ads_display is
  'How the organization home shows sponsor ads: hidden, constant (all at once) or slideshow.';

create or replace function public.guard_organization_promotion_display_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.announcements_display is not distinct from old.announcements_display
     and new.sponsor_ads_display is not distinct from old.sponsor_ads_display then
    return new;
  end if;
  -- The service role (no auth.uid()) is the only writer: the web service
  -- checks the admin seat and the plan first.
  if auth.uid() is null then
    return new;
  end if;
  raise exception 'Change how announcements and sponsor ads show from the organization''s Home page.'
    using errcode = 'P0001', hint = 'promotion_display_change_not_allowed';
end;
$$;

comment on function public.guard_organization_promotion_display_update() is
  'Trigger function: organizations.announcements_display and sponsor_ads_display change only through the service role.';

revoke execute on function public.guard_organization_promotion_display_update() from public, anon, authenticated;

create trigger organizations_guard_promotion_display_update
  before update of announcements_display, sponsor_ads_display on public.organizations
  for each row
  execute function public.guard_organization_promotion_display_update();

-- 4) Hidden leagues -----------------------------------------------------------
create table public.organization_home_hidden_leagues (
  league_id        uuid primary key references public.leagues (id) on delete cascade,
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  hidden_by        uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now()
);

comment on table public.organization_home_hidden_leagues is
  'Leagues kept off their organization''s home page. Service role only.';

create index idx_organization_home_hidden_leagues_organization
  on public.organization_home_hidden_leagues (organization_id);

alter table public.organization_home_hidden_leagues enable row level security;
revoke all on public.organization_home_hidden_leagues from anon, authenticated;

create or replace function public.clear_organization_home_hidden_league()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.organization_home_hidden_leagues where league_id = new.id;
  return new;
end;
$$;

comment on function public.clear_organization_home_hidden_league() is
  'Trigger function: a league that changes organization is no longer hidden on any organization home.';

revoke execute on function public.clear_organization_home_hidden_league() from public, anon, authenticated;

create trigger leagues_clear_organization_home_hidden
  after update of organization_id on public.leagues
  for each row
  when (old.organization_id is distinct from new.organization_id)
  execute function public.clear_organization_home_hidden_league();

-- 5) Atomic reorder -----------------------------------------------------------
create or replace function public.move_organization_promotion(
  p_kind text,
  p_organization_id uuid,
  p_id uuid,
  p_direction text
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_table text;
  v_ids uuid[];
  v_from integer;
  v_to integer;
  v_swap uuid;
begin
  v_table := case p_kind
    when 'announcements' then 'organization_announcements'
    when 'sponsorAds' then 'organization_sponsor_ads'
  end;
  if v_table is null or p_direction is null or p_direction not in ('up', 'down') then
    raise exception 'Unknown promotion kind or direction.'
      using errcode = '22023', hint = 'invalid_promotion_move';
  end if;

  -- One move at a time per organization and kind; released at the end of the transaction.
  perform pg_advisory_xact_lock(hashtextextended('organization_promotion:' || v_table || ':' || p_organization_id::text, 0));

  execute format(
    'select array_agg(id order by sort_order, created_at, id) from public.%I where organization_id = $1',
    v_table
  ) into v_ids using p_organization_id;

  v_from := array_position(v_ids, p_id);
  if v_from is null then
    return false;
  end if;

  v_to := case p_direction when 'up' then v_from - 1 else v_from + 1 end;
  if v_to between 1 and cardinality(v_ids) then
    v_swap := v_ids[v_from];
    v_ids[v_from] := v_ids[v_to];
    v_ids[v_to] := v_swap;
  end if;

  -- Renumber the whole list 0..n-1 in one statement.
  execute format(
    'update public.%I t set sort_order = (o.ordinality - 1)::integer
       from unnest($1::uuid[]) with ordinality as o(id, ordinality)
      where t.id = o.id and t.organization_id = $2 and t.sort_order is distinct from (o.ordinality - 1)::integer',
    v_table
  ) using v_ids, p_organization_id;

  return true;
end;
$$;

comment on function public.move_organization_promotion(text, uuid, uuid, text) is
  'Moves an organization announcement or sponsor ad up or down and renumbers the list, one move at a time per organization and kind. '
  'False when the organization has no such item. Service role only.';

revoke all on function public.move_organization_promotion(text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.move_organization_promotion(text, uuid, uuid, text) to service_role;
