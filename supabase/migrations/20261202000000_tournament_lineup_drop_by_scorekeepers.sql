-- Dropping a batter (lineup contraction) mid-game: scorekeepers may drop
-- batters as coaches can, and the batter due up may be dropped (whoever
-- follows him is then due). Contraction is still refused mid plate
-- appearance, for a runner on base, for the last batter, and when the game's
-- frozen rules do not allow it. Lineup extension stays coach-only.
--
-- Skips and automatic outs (event types batter_skipped / automatic_out) are
-- not substitutions, so this guard never sees them.

CREATE OR REPLACE FUNCTION public.guard_tournament_lineup_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_game public.games%ROWTYPE;
  v_actor uuid := auth.uid();
  v_is_opponent boolean;
  v_substitution_type text;
  v_position_json jsonb;
  v_settings jsonb;
  v_max_batters integer;
  v_position integer;
  v_player_id uuid;
  v_removed_player_id uuid;
  v_state jsonb;
  v_max_recorded_position integer;
  v_effective_slot jsonb;
BEGIN
  IF NEW.event_type <> 'substitution' OR jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' THEN
    RETURN NEW;
  END IF;
  v_substitution_type := NEW.payload ->> 'substitutionType';
  IF v_substitution_type NOT IN ('lineup_extension', 'lineup_contraction') THEN
    RETURN NEW;
  END IF;

  SELECT g.* INTO v_game
  FROM public.games g
  WHERE g.id = NEW.game_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Game not found' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT 1 FROM public.game_events ge WHERE ge.id = NEW.id) THEN
    RETURN NEW; -- idempotent offline replay of the already accepted immutable event
  END IF;
  IF v_game.tournament_id IS NULL THEN RETURN NEW; END IF;
  IF v_game.status <> 'in_progress' OR v_game.scoring_settings_snapshot IS NULL THEN
    RAISE EXCEPTION 'Tournament lineup changes require a started game with frozen rules' USING ERRCODE = '23514';
  END IF;

  IF v_actor IS NULL THEN v_actor := NEW.created_by; END IF;
  IF auth.uid() IS NOT NULL AND NEW.created_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'A lineup event must be created by the signed-in user' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.team_members tm
    WHERE tm.team_id = v_game.team_id AND tm.user_id = v_actor AND tm.is_active
      AND (tm.role IN ('head_coach', 'assistant_coach', 'athletic_director')
        OR (v_substitution_type = 'lineup_contraction' AND tm.role = 'scorekeeper'))
  ) THEN
    RAISE EXCEPTION 'Only an active team coach or scorekeeper can change a tournament lineup' USING ERRCODE = '42501';
  END IF;
  -- A coach may explicitly cancel an unaccepted attempt. Both immutable
  -- facts are recorded atomically; the attempt never affects replay or rows.
  IF EXISTS (SELECT 1 FROM public.game_events cancelled WHERE cancelled.game_id = NEW.game_id
    AND cancelled.event_type = 'event_voided' AND cancelled.payload ->> 'voidedEventId' = NEW.id::text
    AND cancelled.payload ->> 'cancelledBeforeSync' = 'true' AND cancelled.created_by = NEW.created_by) THEN
    RETURN NEW;
  END IF;
  IF NEW.sequence_number <> (SELECT coalesce(max(ge.sequence_number), 0) + 1 FROM public.game_events ge WHERE ge.game_id = NEW.game_id
    AND NOT (ge.sequence_number > NEW.sequence_number AND ge.event_type = 'event_voided'
      AND ge.payload ->> 'cancelledBeforeSync' = 'true')) THEN
    RAISE EXCEPTION 'Tournament lineup changes must sync after all earlier game events' USING ERRCODE = '40001';
  END IF;

  v_settings := v_game.scoring_settings_snapshot -> 'lineup';
  IF jsonb_typeof(v_settings) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_settings -> 'maxBatters') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Tournament lineup settings are invalid' USING ERRCODE = '23514';
  END IF;
  v_max_batters := (v_settings ->> 'maxBatters')::integer;
  IF jsonb_typeof(NEW.payload -> 'isOpponentSubstitution') IS NOT NULL
     AND jsonb_typeof(NEW.payload -> 'isOpponentSubstitution') <> 'boolean' THEN
    RAISE EXCEPTION 'The lineup side must be a boolean' USING ERRCODE = '23514';
  END IF;
  v_is_opponent := coalesce((NEW.payload ->> 'isOpponentSubstitution')::boolean, false);
  v_state := public.tournament_lineup_state_before_event(NEW.game_id, v_is_opponent, NEW.sequence_number);
  IF coalesce((v_state ->> 'betweenPlateAppearances')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Tournament lineup changes are only allowed between plate appearances' USING ERRCODE = '23514';
  END IF;

  v_position_json := CASE WHEN v_substitution_type = 'lineup_contraction'
    THEN coalesce(NEW.payload -> 'removedBattingOrderPosition', NEW.payload -> 'battingOrderPosition')
    ELSE NEW.payload -> 'battingOrderPosition' END;
  IF jsonb_typeof(v_position_json) IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'A stable batting-order position is required' USING ERRCODE = '23514';
  END IF;
  IF (v_position_json #>> '{}')::numeric <> trunc((v_position_json #>> '{}')::numeric) THEN
    RAISE EXCEPTION 'The stable batting-order position must be an integer' USING ERRCODE = '23514';
  END IF;
  v_position := (v_position_json #>> '{}')::integer;

  IF v_substitution_type = 'lineup_extension' THEN
    IF coalesce((v_settings ->> 'allowMidGameExtension')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'Tournament rules do not allow lineup expansion' USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(NEW.payload -> 'inPlayerId') IS DISTINCT FROM 'string'
       OR NEW.payload ? 'outPlayerId'
       OR v_position NOT BETWEEN 1 AND 30 THEN
      RAISE EXCEPTION 'Lineup expansion details are invalid' USING ERRCODE = '23514';
    END IF;
    v_player_id := (NEW.payload ->> 'inPlayerId')::uuid;
    IF (v_state ->> 'activeCount')::integer >= v_max_batters THEN
      RAISE EXCEPTION 'The tournament lineup has reached its % batter limit', v_max_batters USING ERRCODE = '23514';
    END IF;
    IF v_is_opponent THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.opponent_players op
        JOIN public.games g ON g.opponent_team_id = op.opponent_team_id
        WHERE g.id = NEW.game_id AND op.id = v_player_id AND op.is_active
      ) THEN RAISE EXCEPTION 'Opponent batter is not on this game roster' USING ERRCODE = '23514'; END IF;
      SELECT greatest(
        coalesce((SELECT max(ogl.batting_order) FROM public.opponent_game_lineups ogl WHERE ogl.game_id = NEW.game_id), 0),
        coalesce((SELECT max((ge.payload ->> 'battingOrderPosition')::integer)
          FROM public.game_events ge WHERE ge.game_id = NEW.game_id AND ge.event_type = 'substitution'
            AND ge.payload ->> 'substitutionType' = 'lineup_extension'
            AND coalesce((ge.payload ->> 'isOpponentSubstitution')::boolean, false)
            AND NOT EXISTS (SELECT 1 FROM public.game_events cancelled WHERE cancelled.game_id = ge.game_id
              AND cancelled.event_type = 'event_voided' AND cancelled.payload ->> 'voidedEventId' = ge.id::text
              AND cancelled.payload ->> 'cancelledBeforeSync' = 'true')), 0)
      ) INTO v_max_recorded_position;
      IF EXISTS (SELECT 1 FROM public.opponent_game_lineups ogl WHERE ogl.game_id = NEW.game_id AND ogl.opponent_player_id = v_player_id AND ogl.batting_order IS NOT NULL) THEN
        RAISE EXCEPTION 'This opponent batter already has a historical lineup slot' USING ERRCODE = '23514';
      END IF;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.players p WHERE p.id = v_player_id AND p.team_id = v_game.team_id AND p.is_active) THEN
        RAISE EXCEPTION 'Batter is not on this tournament team roster' USING ERRCODE = '23514';
      END IF;
      SELECT greatest(
        coalesce((SELECT max(gl.batting_order) FROM public.game_lineups gl WHERE gl.game_id = NEW.game_id), 0),
        coalesce((SELECT max((ge.payload ->> 'battingOrderPosition')::integer)
          FROM public.game_events ge WHERE ge.game_id = NEW.game_id AND ge.event_type = 'substitution'
            AND ge.payload ->> 'substitutionType' = 'lineup_extension'
            AND NOT coalesce((ge.payload ->> 'isOpponentSubstitution')::boolean, false)
            AND NOT EXISTS (SELECT 1 FROM public.game_events cancelled WHERE cancelled.game_id = ge.game_id
              AND cancelled.event_type = 'event_voided' AND cancelled.payload ->> 'voidedEventId' = ge.id::text
              AND cancelled.payload ->> 'cancelledBeforeSync' = 'true')), 0)
      ) INTO v_max_recorded_position;
      IF EXISTS (SELECT 1 FROM public.game_lineups gl WHERE gl.game_id = NEW.game_id AND gl.player_id = v_player_id AND gl.batting_order IS NOT NULL) THEN
        RAISE EXCEPTION 'This batter already has a historical lineup slot' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF v_position <> v_max_recorded_position + 1 THEN
      RAISE EXCEPTION 'New batting-order slots must append after the last recorded slot' USING ERRCODE = '23514';
    END IF;

  ELSE
    IF coalesce((v_settings ->> 'allowMidGameContraction')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'Tournament rules do not allow lineup contraction' USING ERRCODE = '23514';
    END IF;
    v_removed_player_id := nullif(NEW.payload ->> 'outPlayerId', '')::uuid;
    IF v_removed_player_id IS NULL OR (NEW.payload ? 'removedBattingOrderPosition'
      AND (NEW.payload ->> 'removedBattingOrderPosition')::integer <> v_position) THEN
      RAISE EXCEPTION 'Lineup contraction details are invalid' USING ERRCODE = '23514';
    END IF;
    SELECT slot.value INTO v_effective_slot
    FROM jsonb_array_elements(v_state -> 'slots') slot(value)
    WHERE (slot.value ->> 'battingOrder')::integer = v_position
      AND slot.value ->> 'playerId' = v_removed_player_id::text
    LIMIT 1;
    IF v_effective_slot IS NULL THEN
      RAISE EXCEPTION 'The requested player does not occupy that active stable slot' USING ERRCODE = '23514';
    END IF;
    IF (v_state ->> 'activeCount')::integer <= 1 THEN
      RAISE EXCEPTION 'At least one batter must remain in the lineup' USING ERRCODE = '23514';
    END IF;
    IF (v_state -> 'runnerIds') @> to_jsonb(ARRAY[v_removed_player_id::text]) THEN
      RAISE EXCEPTION 'A player on base cannot be removed from the lineup' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_tournament_lineup_event() IS
  'Serializes and validates tournament lineup extension/contraction events against frozen rules, active slots, baserunners, and team coach (or, for contraction, scorekeeper) membership.';
