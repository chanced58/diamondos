-- Adds "Adult Recreation" as a competitive level, chosen in the league setup
-- wizard. A league's level is copied onto the teams the league creates
-- (createLeagueManagedTeam), so teams accept it too.

alter table public.leagues drop constraint leagues_level_check;
alter table public.leagues
  add constraint leagues_level_check
  check (level in ('youth', 'middle_school', 'high_school', 'college', 'adult_recreation', 'pro'));

alter table public.teams drop constraint teams_level_check;
alter table public.teams
  add constraint teams_level_check
  check (level in ('youth', 'middle_school', 'high_school', 'college', 'adult_recreation', 'pro'));

comment on column public.teams.level is
  'Competitive level: youth (8-12), middle_school (13-14), high_school (NFHS), college (NCAA), adult_recreation, pro';
