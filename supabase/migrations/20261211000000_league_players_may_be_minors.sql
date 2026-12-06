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
