-- The app is now called InningLink. Renames it where the database holds the
-- name: the curated drills' source (shown on the drill page), the site name,
-- error messages two functions raise, and the comments that mention it.

update public.practice_drills
set source = 'InningLink curated library'
where source = 'BaseballCoachesApp curated library';

alter table public.site_settings alter column site_name set default 'InningLink';

update public.site_settings
set site_name = 'InningLink'
where site_name = 'DiamondOS';

-- Only the name inside each message changes, so the functions are re-created
-- from their current definitions. CREATE OR REPLACE keeps owner and grants.
do $$
declare
  v_function regprocedure;
begin
  foreach v_function in array array[
    'public.guard_league_organization_change()'::regprocedure,
    'public.import_game_box_score(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb)'::regprocedure
  ]
  loop
    execute replace(pg_get_functiondef(v_function), 'DiamondOS', 'InningLink');
  end loop;
end;
$$;

comment on table public.player_external_ids is
  'Maps an InningLink player to a vendor-side identifier (Rapsodo player id, Blast sensor serial, GameChanger player_id, etc.). Populated by CSV importers in later tiers; read-only surface in Tier 5.';
comment on table public.league_award_seasons is
  'Seasons a league admin added on League Admin → Awards for history with no data in InningLink. Service role only.';
comment on policy "authorized_viewers_view_live_game_events" on public.game_events is
  'Read access for authenticated viewers with a stake in the live game: platform admins, parents of either team, and team_members of the opponent''s linked InningLink team. Home team_members are covered by team_members_view_game_events.';
