-- Team sponsor ads on team pages.
--
-- team_sponsor_ads        sponsor spots a team sells (jerseys, costs): sponsor
--                         name, photo, optional link, optional start and end.
--                         Owned by exactly one of an app team (team_id) or a
--                         league-owned team (opponent_team_id).
-- teams.sponsor_ads_display / opponent_teams.sponsor_ads_display
--                         'hidden' (off), 'constant' (everything at once) or
--                         'slideshow' (one at a time, rotating); changed only
--                         through the service role.
-- insert_team_sponsor_ad / move_team_sponsor_ad
--                         add and reorder under a per-owner advisory lock.
--
-- Every read goes through the service-role league loaders and every write
-- through the web services after the coach / league admin and plan checks, so
-- RLS is on with no policies. Photos use the existing league-media bucket.
--
-- Apply before deploying the web code that reads these.

-- 1) Sponsor ads ----------------------------------------------------------------
create table public.team_sponsor_ads (
  id               uuid primary key default gen_random_uuid(),
  team_id          uuid references public.teams (id) on delete cascade,
  opponent_team_id uuid references public.opponent_teams (id) on delete cascade,
  sponsor_name     text not null check (char_length(sponsor_name) between 1 and 80),
  image_path       text not null check (image_path <> ''),
  link_url         text check (link_url is null or (char_length(link_url) <= 2048 and link_url ~* '^https?://')),
  starts_at        timestamptz,
  ends_at          timestamptz,
  time_zone        text not null check (time_zone <> ''),
  sort_order       integer not null default 0,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint team_sponsor_ads_one_owner
    check ((team_id is null) <> (opponent_team_id is null)),
  constraint team_sponsor_ads_ends_after_start
    check (starts_at is null or ends_at is null or ends_at > starts_at)
);

comment on table public.team_sponsor_ads is
  'Sold sponsor spots shown on a team page from starts_at until ends_at (exclusive). One owner: an app team or a league-owned team. Service role only.';
comment on column public.team_sponsor_ads.image_path is
  'Object path in the league-media bucket (teams/<team_id>/ads/<uuid>.<ext> or opponent-teams/<opponent_team_id>/ads/<uuid>.<ext>).';
comment on column public.team_sponsor_ads.time_zone is
  'IANA zone the start and end dates were entered in.';

create index idx_team_sponsor_ads_team_order
  on public.team_sponsor_ads (team_id, sort_order) where team_id is not null;
create index idx_team_sponsor_ads_opponent_team_order
  on public.team_sponsor_ads (opponent_team_id, sort_order) where opponent_team_id is not null;

create trigger trg_team_sponsor_ads_touch_updated_at
  before update on public.team_sponsor_ads
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.team_sponsor_ads enable row level security;
revoke all on public.team_sponsor_ads from anon, authenticated;

-- 2) Display settings -----------------------------------------------------------
alter table public.teams
  add column sponsor_ads_display text not null default 'hidden'
    check (sponsor_ads_display in ('hidden', 'constant', 'slideshow'));
alter table public.opponent_teams
  add column sponsor_ads_display text not null default 'hidden'
    check (sponsor_ads_display in ('hidden', 'constant', 'slideshow'));

comment on column public.teams.sponsor_ads_display is
  'How the team page shows sponsor ads: hidden, constant (all at once) or slideshow. Service role only.';
comment on column public.opponent_teams.sponsor_ads_display is
  'How a league-owned team''s page shows sponsor ads: hidden, constant (all at once) or slideshow. Service role only.';

-- 3) Display guard ----------------------------------------------------------------
-- RLS lets a team's coaches (teams) and a league's admins (opponent_teams)
-- update their rows, and Postgres has no column-level RLS, so a trigger
-- refuses a signed-in caller who changes the column. The web service checks
-- the seat and the plan before writing with the service role.
create or replace function public.guard_team_sponsor_display_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sponsor_ads_display is not distinct from old.sponsor_ads_display then
    return new;
  end if;
  -- The service role (no auth.uid()) is the only writer.
  if auth.uid() is null then
    return new;
  end if;
  raise exception 'Change how sponsors show from the team''s Sponsors page.'
    using errcode = 'P0001', hint = 'promotion_display_change_not_allowed';
end;
$$;

comment on function public.guard_team_sponsor_display_update() is
  'Trigger function: teams.sponsor_ads_display and opponent_teams.sponsor_ads_display change only through the service role.';

revoke execute on function public.guard_team_sponsor_display_update() from public, anon, authenticated;

create trigger teams_guard_sponsor_display_update
  before update of sponsor_ads_display on public.teams
  for each row
  execute function public.guard_team_sponsor_display_update();

create trigger opponent_teams_guard_sponsor_display_update
  before update of sponsor_ads_display on public.opponent_teams
  for each row
  execute function public.guard_team_sponsor_display_update();

-- 4) Add a sponsor ad -----------------------------------------------------------------
create or replace function public.insert_team_sponsor_ad(
  p_owner_kind text,
  p_owner_id uuid,
  p_fields jsonb,
  p_max integer,
  p_actor uuid
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
  v_sort integer;
  v_id uuid;
  v_owner jsonb;
begin
  if p_owner_kind is null or p_owner_kind not in ('team', 'opponent_team') then
    raise exception 'Unknown sponsor owner.'
      using errcode = '22023', hint = 'invalid_promotion_owner';
  end if;

  -- The lock move_team_sponsor_ad takes: one add or move at a time per owner.
  perform pg_advisory_xact_lock(hashtextextended('team_sponsor_ad:' || p_owner_kind || ':' || p_owner_id::text, 0));

  select count(*)::integer, coalesce(max(sort_order) + 1, 0)
    into v_count, v_sort
    from public.team_sponsor_ads
   where case p_owner_kind
           when 'team' then team_id = p_owner_id
           else opponent_team_id = p_owner_id
         end;
  if v_count >= p_max then
    raise exception 'The team already has the most sponsors.'
      using errcode = 'P0001', hint = 'promotion_limit_reached';
  end if;

  v_owner := case p_owner_kind
    when 'team' then jsonb_build_object('team_id', p_owner_id, 'opponent_team_id', null)
    else jsonb_build_object('team_id', null, 'opponent_team_id', p_owner_id)
  end;

  -- The caller's columns, with the ones this function owns set last so they win.
  v_id := gen_random_uuid();
  insert into public.team_sponsor_ads
  select * from jsonb_populate_record(
    null::public.team_sponsor_ads,
    p_fields || v_owner || jsonb_build_object(
      'id', v_id,
      'sort_order', v_sort,
      'created_by', p_actor,
      'created_at', now(),
      'updated_at', now()
    )
  );
  return v_id;
end;
$$;

comment on function public.insert_team_sponsor_ad(text, uuid, jsonb, integer, uuid) is
  'Adds a team or league-owned team sponsor ad last in order, refusing past p_max (HINT promotion_limit_reached), '
  'under the per-owner lock move_team_sponsor_ad takes. Service role only.';

revoke all on function public.insert_team_sponsor_ad(text, uuid, jsonb, integer, uuid) from public, anon, authenticated;
grant execute on function public.insert_team_sponsor_ad(text, uuid, jsonb, integer, uuid) to service_role;

-- 5) Atomic reorder -----------------------------------------------------------------------
create or replace function public.move_team_sponsor_ad(
  p_owner_kind text,
  p_owner_id uuid,
  p_id uuid,
  p_direction text
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_from integer;
  v_to integer;
  v_swap uuid;
begin
  if p_owner_kind is null or p_owner_kind not in ('team', 'opponent_team')
     or p_direction is null or p_direction not in ('up', 'down') then
    raise exception 'Unknown sponsor owner or direction.'
      using errcode = '22023', hint = 'invalid_promotion_owner';
  end if;

  -- One move at a time per owner; released at the end of the transaction.
  perform pg_advisory_xact_lock(hashtextextended('team_sponsor_ad:' || p_owner_kind || ':' || p_owner_id::text, 0));

  select array_agg(id order by sort_order, created_at, id)
    into v_ids
    from public.team_sponsor_ads
   where case p_owner_kind
           when 'team' then team_id = p_owner_id
           else opponent_team_id = p_owner_id
         end;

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
  update public.team_sponsor_ads t
     set sort_order = (o.ordinality - 1)::integer
    from unnest(v_ids) with ordinality as o(id, ordinality)
   where t.id = o.id
     and t.sort_order is distinct from (o.ordinality - 1)::integer;

  return true;
end;
$$;

comment on function public.move_team_sponsor_ad(text, uuid, uuid, text) is
  'Moves a team or league-owned team sponsor ad up or down and renumbers the list, one move at a time per owner. '
  'False when the owner has no such ad. Service role only.';

revoke all on function public.move_team_sponsor_ad(text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.move_team_sponsor_ad(text, uuid, uuid, text) to service_role;
