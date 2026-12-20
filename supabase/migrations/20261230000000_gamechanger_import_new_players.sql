-- GameChanger import: new players and the box score in one transaction.
--
-- The import used to call add_roster_players and then import_game_box_score,
-- two requests and so two transactions: when the game changed in between, the
-- box score was refused but its new players stayed on the roster. This
-- function runs both, so a refused import leaves the roster as it was.
--
-- The players are added first, because import_game_box_score takes pitch
-- counts and catcher innings only for players of the game's team. That also
-- locks the team row before the game's, the order update_league_game uses.
--
-- HINTs: those of add_roster_players (jersey_taken, save_id_conflict,
-- invalid_roster_input) and of import_game_box_score, unchanged. Service role
-- only: the web's import service authorizes the coach first.

create or replace function public.import_game_box_score_with_players(
  p_game_id uuid,
  p_actor uuid,
  p_device_id text,
  p_expected_updated_at timestamptz,
  p_events jsonb,
  p_home_score int,
  p_away_score int,
  p_pitch_counts jsonb,
  p_catcher_innings jsonb,
  p_new_players jsonb
)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_players jsonb := coalesce(p_new_players, '[]'::jsonb);
  v_team_id     uuid;
begin
  if jsonb_typeof(v_new_players) is distinct from 'array' then
    raise exception 'New players must be a list.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  if jsonb_array_length(v_new_players) > 0 then
    select g.team_id into v_team_id from public.games g where g.id = p_game_id;
    if not found then
      raise exception 'Game not found.'
        using errcode = 'P0002', hint = 'game_not_found';
    end if;
    perform public.add_roster_players(v_team_id, p_actor, v_new_players);
  end if;

  return public.import_game_box_score(
    p_game_id, p_actor, p_device_id, p_expected_updated_at, p_events,
    p_home_score, p_away_score, p_pitch_counts, p_catcher_innings);
end;
$$;

comment on function public.import_game_box_score_with_players(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb, jsonb) is
  'Adds p_new_players to the game''s team (add_roster_players; none when empty) and imports the box score (import_game_box_score) in one transaction, so a refused import adds no one. HINTs of both functions. Service role only.';

revoke all on function public.import_game_box_score_with_players(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.import_game_box_score_with_players(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb, jsonb)
  to service_role;
