-- Roster Player Pro: a team, league or organization plan can include Player
-- Pro for every player on the active rosters it covers (RosterPlayerPro in
-- CLAUDE.md, docs/superpowers/specs/2026-12-07-roster-player-pro-design.md).
--
--   * subscriptions.includes_player_pro / player_pro_grace_days: the add-on and
--     how long a player keeps Pro once they stop being covered.
--   * private.player_pro_covered_users: who a plan covers right now (the one
--     definition of live coverage).
--   * public.player_pro_coverage + private.stamp_player_pro_coverage, run
--     hourly by pg_cron: how long each covered player's grace lasts.
--   * public.player_pro_status: own subscription, roster, grace or none, read
--     by is_player_pro, the web's getPlayerPro and the admin Pro markers.

-- 1. The add-on on plans ----------------------------------------------------

alter table public.subscriptions
  add column if not exists includes_player_pro boolean not null default false,
  add column if not exists player_pro_grace_days smallint not null default 30;

alter table public.subscriptions
  add constraint subscriptions_player_pro_grace_days_check
    check (player_pro_grace_days between 0 and 365),
  add constraint subscriptions_player_pro_not_on_player_plans
    check (entity_type <> 'player' or not includes_player_pro);

comment on column public.subscriptions.includes_player_pro is
  'A team, league or organization plan that gives Player Pro to every player on the active rosters it covers.';
comment on column public.subscriptions.player_pro_grace_days is
  'Days a covered player keeps Player Pro after coverage ends (left the roster, add-on off, plan lapsed).';

-- 2. Grace stamps ---------------------------------------------------------------

create table public.player_pro_coverage (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  covered_until timestamptz not null,
  updated_at    timestamptz not null default now()
);

comment on table public.player_pro_coverage is
  'Until when a player keeps roster-granted Player Pro, written hourly by private.stamp_player_pro_coverage. Service role only.';

alter table public.player_pro_coverage enable row level security;
revoke all on public.player_pro_coverage from anon, authenticated;

-- 3. Live coverage --------------------------------------------------------------

create or replace function private.player_pro_covered_users(p_user_ids uuid[] default null)
returns table (
  user_id     uuid,
  grace_days  smallint,
  source_type text,
  source_id   uuid,
  source_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  with plans as (
    select s.entity_type, s.team_id, s.league_id, s.organization_id, s.player_pro_grace_days
    from public.subscriptions s
    where s.includes_player_pro
      and s.status in ('active', 'trial')
  ),
  covered_teams as (
    select p.team_id, p.player_pro_grace_days as grace_days,
           'team'::text as source_type, t.id as source_id, t.name as source_name
    from plans p
    join public.teams t on t.id = p.team_id
    where p.entity_type = 'team'
    union all
    select lm.team_id, p.player_pro_grace_days, 'league', l.id, l.name
    from plans p
    join public.leagues l on l.id = p.league_id
    join public.league_members lm on lm.league_id = l.id and lm.is_active
    where p.entity_type = 'league'
    union all
    select lm.team_id, p.player_pro_grace_days, 'organization', o.id, o.name
    from plans p
    join public.organizations o on o.id = p.organization_id
    join public.leagues l on l.organization_id = o.id
    join public.league_members lm on lm.league_id = l.id and lm.is_active
    where p.entity_type = 'organization'
  )
  select distinct pl.user_id, ct.grace_days, ct.source_type, ct.source_id, ct.source_name
  from covered_teams ct
  join public.player_team_memberships m on m.team_id = ct.team_id and m.is_active
  join public.players pl on pl.id = m.player_id
  where pl.user_id is not null
    and pl.is_active
    and not pl.is_guest_only
    and (p_user_ids is null or pl.user_id = any (p_user_ids));
$$;

comment on function private.player_pro_covered_users(uuid[]) is
  'Users on an active roster that an open plan including Player Pro covers, one row per covering plan. Null ids = everyone.';

revoke execute on function private.player_pro_covered_users(uuid[]) from public;

-- 4. Status ------------------------------------------------------------------------

create or replace function public.player_pro_status(p_user_ids uuid[])
returns table (
  user_id     uuid,
  is_pro      boolean,
  source      text,
  source_name text,
  grace_until timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with ids as (
    select distinct u.id from unnest(p_user_ids) as u(id) where u.id is not null
  ),
  covered as (
    select * from private.player_pro_covered_users(p_user_ids)
  ),
  resolved as (
    select
      ids.id,
      exists (
        select 1 from public.subscriptions s
        where s.user_id = ids.id
          and s.entity_type = 'player'
          and s.status in ('active', 'trial')
      ) as owns,
      (
        select c.source_name from covered c
        where c.user_id = ids.id
        order by case c.source_type when 'team' then 0 when 'league' then 1 else 2 end, c.source_name
        limit 1
      ) as roster_name,
      (
        select g.covered_until from public.player_pro_coverage g
        where g.user_id = ids.id and g.covered_until > now()
      ) as grace_until
    from ids
  )
  select
    r.id,
    r.owns or r.roster_name is not null or r.grace_until is not null,
    case
      when r.owns then 'own'
      when r.roster_name is not null then 'roster'
      when r.grace_until is not null then 'grace'
      else 'none'
    end,
    case when not r.owns then r.roster_name end,
    case when not r.owns and r.roster_name is null then r.grace_until end
  from resolved r;
$$;

comment on function public.player_pro_status(uuid[]) is
  'Player Pro per user: own (a player subscription), roster (a covering plan, named team first), grace (until grace_until) or none. Service role only.';

revoke execute on function public.player_pro_status(uuid[]) from public, anon, authenticated;
grant execute on function public.player_pro_status(uuid[]) to service_role;

create or replace function public.is_player_pro(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.is_pro from public.player_pro_status(array[uid]) s), false);
$$;

revoke execute on function public.is_player_pro(uuid) from public, anon, authenticated;
grant execute on function public.is_player_pro(uuid) to service_role;

-- 5. The hourly stamp ----------------------------------------------------------------

create or replace function private.stamp_player_pro_coverage()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stamped integer;
begin
  insert into public.player_pro_coverage as g (user_id, covered_until, updated_at)
  select c.user_id, now() + make_interval(days => max(c.grace_days)::int), now()
  from private.player_pro_covered_users() c
  group by c.user_id
  on conflict (user_id) do update
    set covered_until = greatest(g.covered_until, excluded.covered_until),
        updated_at    = now();
  get diagnostics v_stamped = row_count;

  delete from public.player_pro_coverage
  where covered_until < now() - interval '30 days';

  return v_stamped;
end;
$$;

comment on function private.stamp_player_pro_coverage() is
  'Moves each covered player''s grace end to now + the largest grace days of their covering plans (never earlier), and prunes stamps ended over 30 days ago.';

revoke execute on function private.stamp_player_pro_coverage() from public;

select cron.schedule(
  'stamp-player-pro-coverage',
  '7 * * * *',
  $$select private.stamp_player_pro_coverage()$$
);

-- A baseline, so coverage that exists today earns grace before the first run.
select private.stamp_player_pro_coverage();
