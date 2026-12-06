-- Whether a league's players may be minors. When true, only signed-in people
-- who belong to the league (staff, organization and platform admins, members
-- of its teams) see its player pages (/l/[slug]/player/[playerId]).
--
-- Existing leagues: adult leagues (league type `adult`, level
-- `adult_recreation`) start as no minors; every other level, and leagues with
-- no level, start as possibly having minors. League admins change it.

alter table public.leagues add column players_may_be_minors boolean;

update public.leagues
   set players_may_be_minors = not (
     coalesce(level, '') = 'adult_recreation' or coalesce(league_type, '') = 'adult'
   );

alter table public.leagues
  alter column players_may_be_minors set default true,
  alter column players_may_be_minors set not null;

comment on column public.leagues.players_may_be_minors is
  'Players may be under 18: player pages are visible only to signed-in members of the league.';

-- Only league admins (organization admins hold a league_admin seat), platform
-- admins and the service role change it: RLS lets any league staff update
-- `leagues`, and this switch opens or closes minors' player pages.
create or replace function public.guard_league_players_may_be_minors_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := auth.uid();
begin
  if new.players_may_be_minors is not distinct from old.players_may_be_minors then
    return new;
  end if;
  if v_caller is null
     or public.is_platform_admin()
     or public.get_league_role(new.id, v_caller) = 'league_admin' then
    return new;
  end if;
  raise exception 'Only league admins change whether a league''s players may be minors.'
    using errcode = 'P0001', hint = 'players_may_be_minors_change_not_allowed';
end;
$$;

create trigger leagues_guard_players_may_be_minors_update
  before update of players_may_be_minors on public.leagues
  for each row execute function public.guard_league_players_may_be_minors_update();

revoke execute on function public.guard_league_players_may_be_minors_update() from public, anon, authenticated;
