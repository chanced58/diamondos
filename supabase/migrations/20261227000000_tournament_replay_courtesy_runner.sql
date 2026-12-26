-- A courtesy runner (LL/HS) runs for the catcher or pitcher without
-- replacing him in the batting order. The tournament replay treated the
-- substitution as a lasting slot swap, so dropping the catcher later (after
-- his courtesy runner scored) was refused with "The requested player does not
-- occupy that active stable slot". The replay now moves only the runner on
-- base for a courtesy runner; every other substitution is unchanged.

CREATE OR REPLACE FUNCTION public.tournament_lineup_state_before_event(
  p_game_id uuid,
  p_is_opponent boolean,
  p_before_sequence integer
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_game record;
  v_is_home boolean;
  v_side_bats_on_top boolean;
  v_initial_slots jsonb := '[]'::jsonb;
  v_slots jsonb := '[]'::jsonb;
  v_effective_ids uuid[] := ARRAY[]::uuid[];
  v_event public.game_events%ROWTYPE;
  v_revert_sequence integer;
  v_voided_id uuid;
  v_next_position integer;
  v_last_completed_position integer;
  v_previous_max_position integer;
  v_slot_count integer;
  v_slot_index integer;
  v_active_batter_id uuid;
  v_current_batter_id uuid;
  v_home_leadoff_id uuid;
  v_away_leadoff_id uuid;
  v_runner_id uuid;
  v_batter_id uuid;
  v_out_position integer;
  v_in_position integer;
  v_from_base integer;
  v_to_base integer;
  v_hit_bases integer;
  v_runners uuid[] := ARRAY[NULL::uuid, NULL::uuid, NULL::uuid];
  v_last_pitch_sequence integer;
  v_last_pa_sequence integer;
  v_last_inning_change_sequence integer;
  v_is_between boolean;
BEGIN
  SELECT g.location_type, g.neutral_home_team
    INTO v_game
  FROM public.games g
  WHERE g.id = p_game_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Game not found' USING ERRCODE = 'P0002';
  END IF;

  v_is_home := v_game.location_type = 'home'
    OR (v_game.location_type = 'neutral' AND coalesce(v_game.neutral_home_team, 'us') <> 'opponent');
  v_side_bats_on_top := CASE WHEN p_is_opponent THEN v_is_home ELSE NOT v_is_home END;

  IF p_is_opponent THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'playerId', ogl.opponent_player_id::text,
        'battingOrder', ogl.batting_order
      ) ORDER BY ogl.batting_order), '[]'::jsonb)
      INTO v_initial_slots
    FROM public.opponent_game_lineups ogl
    WHERE ogl.game_id = p_game_id AND ogl.batting_order IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.game_events ge WHERE ge.game_id = p_game_id
        AND ge.event_type = 'substitution' AND ge.payload ->> 'substitutionType' = 'lineup_extension'
        AND NOT EXISTS (SELECT 1 FROM public.game_events cancelled WHERE cancelled.game_id = ge.game_id
          AND cancelled.event_type = 'event_voided' AND cancelled.payload ->> 'voidedEventId' = ge.id::text
          AND cancelled.payload ->> 'cancelledBeforeSync' = 'true')
        AND coalesce((ge.payload ->> 'isOpponentSubstitution')::boolean, false)
        AND ge.payload ->> 'inPlayerId' = ogl.opponent_player_id::text
        AND ge.payload ->> 'battingOrderPosition' = ogl.batting_order::text);
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'playerId', gl.player_id::text,
        'battingOrder', gl.batting_order
      ) ORDER BY gl.batting_order), '[]'::jsonb)
      INTO v_initial_slots
    FROM public.game_lineups gl
    WHERE gl.game_id = p_game_id AND gl.batting_order IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.game_events ge WHERE ge.game_id = p_game_id
        AND ge.event_type = 'substitution' AND ge.payload ->> 'substitutionType' = 'lineup_extension'
        AND NOT EXISTS (SELECT 1 FROM public.game_events cancelled WHERE cancelled.game_id = ge.game_id
          AND cancelled.event_type = 'event_voided' AND cancelled.payload ->> 'voidedEventId' = ge.id::text
          AND cancelled.payload ->> 'cancelledBeforeSync' = 'true')
        AND NOT coalesce((ge.payload ->> 'isOpponentSubstitution')::boolean, false)
        AND ge.payload ->> 'inPlayerId' = gl.player_id::text
        AND ge.payload ->> 'battingOrderPosition' = gl.batting_order::text);
  END IF;
  v_slots := v_initial_slots;
  v_next_position := nullif(v_slots -> 0 ->> 'battingOrder', '')::integer;
  v_current_batter_id := nullif(v_slots -> 0 ->> 'playerId', '')::uuid;

  -- Replay only effective events before the proposed write. Reset/revert/void
  -- markers remove their targets from this read model without mutating history.
  FOR v_event IN
    SELECT ge.*
    FROM public.game_events ge
    WHERE ge.game_id = p_game_id AND (ge.sequence_number < p_before_sequence
      OR (ge.event_type = 'event_voided' AND ge.payload ->> 'cancelledBeforeSync' = 'true'))
    ORDER BY ge.sequence_number
  LOOP
    IF v_event.event_type = 'game_reset' THEN
      v_effective_ids := ARRAY[]::uuid[];
    ELSIF v_event.event_type = 'pitch_reverted' THEN
      v_revert_sequence := coalesce((v_event.payload ->> 'revertToSequenceNumber')::integer, 0);
      SELECT coalesce(array_agg(ge.id ORDER BY ge.sequence_number), ARRAY[]::uuid[])
        INTO v_effective_ids
      FROM public.game_events ge
      WHERE ge.game_id = p_game_id
        AND ge.id = ANY(v_effective_ids)
        AND ge.sequence_number <= v_revert_sequence;
    ELSIF v_event.event_type = 'event_voided' THEN
      v_voided_id := nullif(v_event.payload ->> 'voidedEventId', '')::uuid;
      v_effective_ids := array_remove(v_effective_ids, v_voided_id);
    ELSE
      v_effective_ids := array_append(v_effective_ids, v_event.id);
    END IF;
  END LOOP;

  FOR v_event IN
    SELECT ge.*
    FROM public.game_events ge
    WHERE ge.game_id = p_game_id AND ge.id = ANY(v_effective_ids)
    ORDER BY ge.sequence_number
  LOOP
    CASE v_event.event_type
      WHEN 'game_start' THEN
        v_home_leadoff_id := nullif(v_event.payload ->> 'homeLeadoffBatterId', '')::uuid;
        v_away_leadoff_id := nullif(v_event.payload ->> 'awayLeadoffBatterId', '')::uuid;
        v_current_batter_id := CASE WHEN v_side_bats_on_top
          THEN v_away_leadoff_id ELSE v_home_leadoff_id END;
        SELECT (slot.value ->> 'battingOrder')::integer
          INTO v_next_position
        FROM jsonb_array_elements(v_slots) AS slot(value)
        WHERE slot.value ->> 'playerId' = v_current_batter_id::text
        LIMIT 1;
        v_next_position := coalesce(v_next_position, nullif(v_slots -> 0 ->> 'battingOrder', '')::integer);

      WHEN 'pitch_thrown' THEN
        IF v_event.is_top_of_inning = v_side_bats_on_top THEN
          v_current_batter_id := nullif(v_event.payload ->> CASE WHEN p_is_opponent THEN 'opponentBatterId' ELSE 'batterId' END, '')::uuid;
          IF v_current_batter_id IS NULL THEN
            SELECT (slot.value ->> 'playerId')::uuid INTO v_current_batter_id
            FROM jsonb_array_elements(v_slots) slot(value)
            WHERE (slot.value ->> 'battingOrder')::integer = v_next_position
            LIMIT 1;
          END IF;
        END IF;

      WHEN 'substitution' THEN
        IF coalesce((v_event.payload ->> 'isOpponentSubstitution')::boolean, false) = p_is_opponent THEN
          v_out_position := coalesce(
            nullif(v_event.payload ->> 'removedBattingOrderPosition', '')::integer,
            nullif(v_event.payload ->> 'battingOrderPosition', '')::integer
          );
          v_in_position := nullif(v_event.payload ->> 'battingOrderPosition', '')::integer;
          v_runner_id := nullif(v_event.payload ->> 'outPlayerId', '')::uuid;
          v_batter_id := nullif(v_event.payload ->> 'inPlayerId', '')::uuid;

          IF v_event.payload ->> 'substitutionType' = 'lineup_extension'
             AND v_in_position IS NOT NULL AND v_batter_id IS NOT NULL
             AND NOT EXISTS (
               SELECT 1 FROM jsonb_array_elements(v_slots) slot(value)
               WHERE (slot.value ->> 'battingOrder')::integer = v_in_position
             ) THEN
            SELECT max((slot.value ->> 'battingOrder')::integer)
              INTO v_previous_max_position
            FROM jsonb_array_elements(v_slots) slot(value);
            IF v_next_position IS NULL OR (
              v_previous_max_position IS NOT NULL
              AND v_next_position = nullif(v_slots -> 0 ->> 'battingOrder', '')::integer
              AND v_last_completed_position = v_previous_max_position
            ) THEN
              v_next_position := v_in_position;
            END IF;
            v_slots := v_slots || jsonb_build_array(jsonb_build_object(
              'playerId', v_batter_id::text, 'battingOrder', v_in_position
            ));
            SELECT coalesce(jsonb_agg(slot.value ORDER BY (slot.value ->> 'battingOrder')::integer), '[]'::jsonb)
              INTO v_slots
            FROM jsonb_array_elements(v_slots) slot(value);

          ELSIF v_event.payload ->> 'substitutionType' = 'lineup_contraction' THEN
            SELECT (slot.ordinality)::integer
              INTO v_slot_index
            FROM jsonb_array_elements(v_slots) WITH ORDINALITY AS slot(value, ordinality)
            WHERE (slot.value ->> 'battingOrder')::integer = v_out_position
              AND (v_runner_id IS NULL OR slot.value ->> 'playerId' = v_runner_id::text)
            LIMIT 1;
            IF v_slot_index IS NOT NULL THEN
              v_slots := (
                SELECT coalesce(jsonb_agg(slot.value ORDER BY slot.ordinality), '[]'::jsonb)
                FROM jsonb_array_elements(v_slots) WITH ORDINALITY AS slot(value, ordinality)
                WHERE slot.ordinality <> v_slot_index
              );
              IF v_next_position = v_out_position THEN
                SELECT (slot.value ->> 'battingOrder')::integer INTO v_next_position
                FROM jsonb_array_elements(v_slots) WITH ORDINALITY AS slot(value, ordinality)
                WHERE slot.ordinality >= v_slot_index
                ORDER BY slot.ordinality
                LIMIT 1;
                v_next_position := coalesce(v_next_position, nullif(v_slots -> 0 ->> 'battingOrder', '')::integer);
              END IF;
            END IF;

          ELSIF v_batter_id IS NOT NULL AND v_runner_id IS NOT NULL THEN
            -- A courtesy runner only runs: the catcher or pitcher he ran for
            -- keeps his batting slot, so only the runner on base changes.
            IF v_event.payload ->> 'substitutionType' IS DISTINCT FROM 'courtesy_runner' THEN
              SELECT (slot.value ->> 'battingOrder')::integer
                INTO v_in_position
              FROM jsonb_array_elements(v_slots) slot(value)
              WHERE slot.value ->> 'playerId' = v_runner_id::text
              LIMIT 1;
              v_in_position := coalesce(v_in_position, v_out_position);
              IF v_in_position IS NOT NULL THEN
                SELECT coalesce(jsonb_agg(
                  CASE WHEN (slot.value ->> 'battingOrder')::integer = v_in_position
                    THEN jsonb_set(slot.value, '{playerId}', to_jsonb(v_batter_id::text), true)
                    ELSE slot.value END
                  ORDER BY slot.ordinality), '[]'::jsonb)
                  INTO v_slots
                FROM jsonb_array_elements(v_slots) WITH ORDINALITY AS slot(value, ordinality);
              END IF;
              IF v_current_batter_id = v_runner_id THEN v_current_batter_id := v_batter_id; END IF;
            END IF;
            FOR v_slot_index IN 1..3 LOOP
              IF v_runners[v_slot_index] = v_runner_id THEN v_runners[v_slot_index] := v_batter_id; END IF;
            END LOOP;
          END IF;
        ELSE
          -- A pinch runner is a runner-state substitution independent of the
          -- batting side's ordered slots.
          v_runner_id := nullif(v_event.payload ->> 'outPlayerId', '')::uuid;
          v_batter_id := nullif(v_event.payload ->> 'inPlayerId', '')::uuid;
          IF v_runner_id IS NOT NULL AND v_batter_id IS NOT NULL THEN
            FOR v_slot_index IN 1..3 LOOP
              IF v_runners[v_slot_index] = v_runner_id THEN v_runners[v_slot_index] := v_batter_id; END IF;
            END LOOP;
          END IF;
        END IF;

      WHEN 'walk', 'hit_by_pitch', 'catcher_interference', 'field_error' THEN
        IF v_event.is_top_of_inning = v_side_bats_on_top THEN
          v_batter_id := coalesce(
            nullif(v_event.payload ->> CASE WHEN p_is_opponent THEN 'opponentBatterId' ELSE 'batterId' END, '')::uuid,
            v_current_batter_id
          );
          IF v_runners[1] IS NOT NULL AND v_runners[2] IS NOT NULL THEN
            v_runners[3] := v_runners[2];
            v_runners[2] := v_runners[1];
          ELSIF v_runners[1] IS NOT NULL THEN
            v_runners[2] := v_runners[1];
          END IF;
          v_runners[1] := v_batter_id;
        END IF;

      WHEN 'dropped_third_strike' THEN
        IF v_event.is_top_of_inning = v_side_bats_on_top
           AND coalesce(v_event.payload ->> 'outcome', '') <> 'thrown_out' THEN
          v_batter_id := coalesce(
            nullif(v_event.payload ->> CASE WHEN p_is_opponent THEN 'opponentBatterId' ELSE 'batterId' END, '')::uuid,
            v_current_batter_id
          );
          IF v_runners[1] IS NOT NULL AND v_runners[2] IS NOT NULL THEN
            v_runners[3] := v_runners[2];
            v_runners[2] := v_runners[1];
          ELSIF v_runners[1] IS NOT NULL THEN
            v_runners[2] := v_runners[1];
          END IF;
          v_runners[1] := v_batter_id;
        END IF;

      WHEN 'hit' THEN
        IF v_event.is_top_of_inning = v_side_bats_on_top THEN
          v_batter_id := coalesce(
            nullif(v_event.payload ->> CASE WHEN p_is_opponent THEN 'opponentBatterId' ELSE 'batterId' END, '')::uuid,
            v_current_batter_id
          );
          v_hit_bases := CASE v_event.payload ->> 'hitType'
            WHEN 'double' THEN 2 WHEN 'triple' THEN 3 WHEN 'home_run' THEN 4 ELSE 1 END;
          IF v_hit_bases = 4 THEN
            v_runners := ARRAY[NULL::uuid, NULL::uuid, NULL::uuid];
          ELSE
            IF v_hit_bases = 1 THEN
              v_runners[3] := v_runners[2]; v_runners[2] := v_runners[1]; v_runners[1] := v_batter_id;
            ELSIF v_hit_bases = 2 THEN
              v_runners[3] := v_runners[1]; v_runners[2] := v_batter_id; v_runners[1] := NULL;
            ELSE
              v_runners[3] := v_batter_id; v_runners[2] := NULL; v_runners[1] := NULL;
            END IF;
          END IF;
        END IF;

      WHEN 'sacrifice_bunt' THEN
        IF v_event.is_top_of_inning = v_side_bats_on_top THEN
          v_runners := ARRAY[NULL::uuid, v_runners[1], v_runners[2]];
        END IF;
      WHEN 'sacrifice_fly' THEN
        IF v_event.is_top_of_inning = v_side_bats_on_top THEN v_runners[3] := NULL; END IF;
      WHEN 'double_play' THEN
        IF v_event.is_top_of_inning = v_side_bats_on_top THEN
          v_to_base := nullif(v_event.payload ->> 'runnerOutBase', '')::integer;
          IF v_to_base BETWEEN 1 AND 3 THEN v_runners[v_to_base] := NULL; END IF;
        END IF;
      WHEN 'triple_play' THEN
        IF v_event.is_top_of_inning = v_side_bats_on_top THEN v_runners := ARRAY[NULL::uuid, NULL::uuid, NULL::uuid]; END IF;

      WHEN 'baserunner_advance', 'stolen_base' THEN
        v_runner_id := nullif(v_event.payload ->> 'runnerId', '')::uuid;
        v_from_base := nullif(v_event.payload ->> 'fromBase', '')::integer;
        v_to_base := nullif(v_event.payload ->> 'toBase', '')::integer;
        IF v_runner_id IS NOT NULL THEN
          FOR v_slot_index IN 1..3 LOOP
            IF v_runners[v_slot_index] = v_runner_id THEN v_runners[v_slot_index] := NULL; END IF;
          END LOOP;
        ELSIF v_from_base BETWEEN 1 AND 3 THEN
          v_runners[v_from_base] := NULL;
        END IF;
        IF v_to_base BETWEEN 1 AND 3 AND v_runner_id IS NOT NULL THEN v_runners[v_to_base] := v_runner_id; END IF;

      WHEN 'baserunner_out' THEN
        v_runner_id := nullif(v_event.payload ->> 'runnerId', '')::uuid;
        FOR v_slot_index IN 1..3 LOOP
          IF v_runners[v_slot_index] = v_runner_id THEN v_runners[v_slot_index] := NULL; END IF;
        END LOOP;
      WHEN 'caught_stealing' THEN
        v_from_base := nullif(v_event.payload ->> 'fromBase', '')::integer;
        IF v_from_base BETWEEN 1 AND 3 THEN v_runners[v_from_base] := NULL; END IF;
      WHEN 'pickoff_attempt' THEN
        IF v_event.payload ->> 'outcome' = 'out' THEN
          v_from_base := nullif(v_event.payload ->> 'base', '')::integer;
          IF v_from_base BETWEEN 1 AND 3 THEN v_runners[v_from_base] := NULL; END IF;
        END IF;
      WHEN 'rundown' THEN
        v_runner_id := nullif(v_event.payload ->> 'runnerId', '')::uuid;
        v_from_base := nullif(v_event.payload ->> 'startBase', '')::integer;
        IF v_from_base BETWEEN 1 AND 3 THEN v_runners[v_from_base] := NULL; END IF;
        IF v_event.payload ->> 'outcome' = 'safe' THEN
          v_to_base := nullif(v_event.payload ->> 'safeAtBase', '')::integer;
          IF v_to_base BETWEEN 1 AND 3 THEN v_runners[v_to_base] := v_runner_id; END IF;
        END IF;
      WHEN 'balk' THEN
        v_runners := ARRAY[NULL::uuid, v_runners[1], v_runners[2]];
      WHEN 'inning_change' THEN
        v_runners := ARRAY[NULL::uuid, NULL::uuid, NULL::uuid];
        v_current_batter_id := CASE WHEN v_event.is_top_of_inning
          THEN v_away_leadoff_id ELSE v_home_leadoff_id END;
      ELSE
        NULL;
    END CASE;

    IF v_event.event_type IN (
      'hit', 'out', 'walk', 'hit_by_pitch', 'strikeout', 'dropped_third_strike',
      'sacrifice_bunt', 'sacrifice_fly', 'field_error', 'catcher_interference',
      'double_play', 'triple_play'
    ) AND v_event.is_top_of_inning = v_side_bats_on_top THEN
      v_last_pa_sequence := v_event.sequence_number;
      SELECT count(*) INTO v_slot_count FROM jsonb_array_elements(v_slots);
      IF v_slot_count > 0 THEN
        SELECT (slot.ordinality)::integer INTO v_slot_index
        FROM jsonb_array_elements(v_slots) WITH ORDINALITY AS slot(value, ordinality)
        WHERE (slot.value ->> 'battingOrder')::integer = v_next_position
        LIMIT 1;
        v_slot_index := coalesce(v_slot_index, 1);
        v_last_completed_position := (v_slots -> (v_slot_index - 1) ->> 'battingOrder')::integer;
        v_slot_index := (v_slot_index % v_slot_count) + 1;
        v_next_position := (v_slots -> (v_slot_index - 1) ->> 'battingOrder')::integer;
        v_current_batter_id := (v_slots -> (v_slot_index - 1) ->> 'playerId')::uuid;
      END IF;
    END IF;
    IF v_event.event_type = 'pitch_thrown' THEN v_last_pitch_sequence := v_event.sequence_number; END IF;
    IF v_event.event_type = 'inning_change' THEN v_last_inning_change_sequence := v_event.sequence_number; END IF;
  END LOOP;

  SELECT count(*) INTO v_slot_count FROM jsonb_array_elements(v_slots);
  SELECT (slot.value ->> 'playerId')::uuid INTO v_active_batter_id
  FROM jsonb_array_elements(v_slots) AS slot(value)
  WHERE (slot.value ->> 'battingOrder')::integer = v_next_position
  LIMIT 1;
  v_is_between := v_last_pitch_sequence IS NULL
    OR v_last_inning_change_sequence > v_last_pitch_sequence
    OR v_last_pa_sequence > v_last_pitch_sequence;

  RETURN jsonb_build_object(
    'slots', v_slots,
    'activeCount', v_slot_count,
    'nextBattingOrderPosition', v_next_position,
    'nextBatterId', v_active_batter_id,
    'runnerIds', to_jsonb(array_remove(v_runners, NULL::uuid)),
    'betweenPlateAppearances', coalesce(v_is_between, true)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.tournament_lineup_state_before_event(uuid, boolean, integer) FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tournament_lineup_state_before_event(uuid, boolean, integer) IS
  'Replays effective append-only game events into the active tournament batting order, next batter, baserunners, and plate-appearance boundary. A courtesy runner changes only the runner on base, never a batting slot.';
