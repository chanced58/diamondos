BEGIN;
SELECT plan(34);

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES
  ('71000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'lineup-coach@example.test', 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()),
  ('71000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'lineup-scorekeeper@example.test', 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()),
  ('71000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'lineup-outsider@example.test', 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, created_by)
VALUES ('72000000-0000-4000-8000-000000000001', 'Lineup Test Team', '71000000-0000-4000-8000-000000000001');
INSERT INTO public.team_members (team_id, user_id, role)
VALUES
  ('72000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001', 'head_coach'),
  ('72000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000002', 'scorekeeper');
INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active)
VALUES ('73000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 'Regular', '2026-03-01', '2026-07-01', true);
INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active)
VALUES ('73000000-0000-4000-8000-000000000002', '72000000-0000-4000-8000-000000000001', 'Tournament', '2026-10-20', '2026-10-22', false);
INSERT INTO public.players (id, team_id, first_name, last_name, jersey_number)
VALUES
  ('74000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', 'Alex', 'One', 1),
  ('74000000-0000-4000-8000-000000000002', '72000000-0000-4000-8000-000000000001', 'Blake', 'Two', 2),
  ('74000000-0000-4000-8000-000000000003', '72000000-0000-4000-8000-000000000001', 'Casey', 'Three', 3),
  ('74000000-0000-4000-8000-000000000004', '72000000-0000-4000-8000-000000000001', 'Drew', 'Four', 4),
  ('74000000-0000-4000-8000-000000000011', '72000000-0000-4000-8000-000000000001', 'Evan', 'Five', 5),
  ('74000000-0000-4000-8000-000000000012', '72000000-0000-4000-8000-000000000001', 'Finley', 'Six', 6);
INSERT INTO public.players (id, team_id, first_name, last_name)
SELECT ('74000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
  '72000000-0000-4000-8000-000000000001', 'Batter', i::text
FROM generate_series(5, 10) i;
INSERT INTO public.tournaments (id, name, created_by, start_date, end_date, scoring_settings, request_id, request_payload)
VALUES
  ('75000000-0000-4000-8000-000000000001', 'Lineup Rules Cup', '71000000-0000-4000-8000-000000000001', '2026-10-20', '2026-10-22',
   '{"lineup":{"allowExpanded":true,"maxBatters":10,"allowMidGameExtension":true,"allowMidGameContraction":true}}',
   '76000000-0000-4000-8000-000000000001', '{}'),
  ('75000000-0000-4000-8000-000000000002', 'Fixed Lineup Cup', '71000000-0000-4000-8000-000000000001', '2026-10-20', '2026-10-22',
   '{"lineup":{"allowExpanded":false,"maxBatters":9,"allowMidGameExtension":false,"allowMidGameContraction":false}}',
   '76000000-0000-4000-8000-000000000002', '{}');
INSERT INTO public.tournament_teams (tournament_id, team_id, season_id)
VALUES
  ('75000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002'),
  ('75000000-0000-4000-8000-000000000002', '72000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002');
INSERT INTO public.games (id, team_id, season_id, tournament_id, opponent_name, scheduled_at, created_by)
VALUES
  ('77000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', '75000000-0000-4000-8000-000000000001', 'Tigers', '2026-10-20 16:00:00+00', '71000000-0000-4000-8000-000000000001'),
  ('77000000-0000-4000-8000-000000000002', '72000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000002', '75000000-0000-4000-8000-000000000002', 'Bears', '2026-10-21 16:00:00+00', '71000000-0000-4000-8000-000000000001');
INSERT INTO public.games (id, team_id, season_id, tournament_id, opponent_name, scheduled_at, created_by)
VALUES ('77000000-0000-4000-8000-000000000003', '72000000-0000-4000-8000-000000000001',
 '73000000-0000-4000-8000-000000000002', '75000000-0000-4000-8000-000000000001', 'Lions',
 '2026-10-22T12:00:00Z', '71000000-0000-4000-8000-000000000001');
INSERT INTO public.game_lineups (game_id, player_id, batting_order, starting_position, is_starter)
VALUES
  ('77000000-0000-4000-8000-000000000001', '74000000-0000-4000-8000-000000000001', 1, NULL, true),
  ('77000000-0000-4000-8000-000000000001', '74000000-0000-4000-8000-000000000002', 2, NULL, true),
  ('77000000-0000-4000-8000-000000000001', '74000000-0000-4000-8000-000000000003', 3, NULL, true),
  ('77000000-0000-4000-8000-000000000001', '74000000-0000-4000-8000-000000000004', 4, NULL, true),
  ('77000000-0000-4000-8000-000000000002', '74000000-0000-4000-8000-000000000001', 1, NULL, true),
  ('77000000-0000-4000-8000-000000000002', '74000000-0000-4000-8000-000000000002', 2, NULL, true);

INSERT INTO public.game_lineups (game_id, player_id, batting_order, is_starter)
SELECT '77000000-0000-4000-8000-000000000001',
  ('74000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, i, true
FROM generate_series(5, 10) i;
-- A pre-game batting slot can be a non-starter; a bench row can later extend.
UPDATE public.game_lineups SET is_starter = false
WHERE game_id = '77000000-0000-4000-8000-000000000001' AND batting_order = 3;
INSERT INTO public.game_lineups (game_id, player_id, batting_order, is_starter)
VALUES ('77000000-0000-4000-8000-000000000001', '74000000-0000-4000-8000-000000000011', NULL, false);
SELECT public.start_tournament_game(
  '77000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001',
  '{"homeLeadoffBatterId":"74000000-0000-4000-8000-000000000001"}', now()
);
SELECT public.start_tournament_game(
  '77000000-0000-4000-8000-000000000002', '71000000-0000-4000-8000-000000000001',
  '{"homeLeadoffBatterId":"74000000-0000-4000-8000-000000000001"}', now()
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000001', true);
INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
VALUES ('78000000-0000-4000-8000-000000000002', '77000000-0000-4000-8000-000000000001', 2, 'hit', 1, false,
  '{"batterId":"74000000-0000-4000-8000-000000000001","hitType":"single"}', now(), auth.uid(), 'test');

SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000002', true);
SELECT throws_ok(
  $$ INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
     VALUES ('78000000-0000-4000-8000-000000000003', '77000000-0000-4000-8000-000000000001', 3, 'substitution', 1, false,
       '{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000011","battingOrderPosition":11}', now(), auth.uid(), 'test') $$,
  '42501', NULL, 'scorekeepers cannot forge tournament lineup changes'
);

SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000003', true);
SELECT throws_ok(
  $$ INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
     VALUES ('78000000-0000-4000-8000-000000000010', '77000000-0000-4000-8000-000000000001', 3, 'substitution', 1, false,
       '{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000011","battingOrderPosition":11}', now(), auth.uid(), 'test') $$,
  '42501', NULL, 'a non-member cannot forge a tournament lineup event'
);

SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$ INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
     VALUES ('78000000-0000-4000-8000-000000000004', '77000000-0000-4000-8000-000000000001', 3, 'substitution', 1, false,
       '{"substitutionType":"lineup_contraction","outPlayerId":"74000000-0000-4000-8000-000000000001","removedBattingOrderPosition":1}', now(), auth.uid(), 'test') $$,
  '23514', 'A player on base cannot be removed from the lineup', 'a player currently on base cannot be contracted'
);

INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
VALUES ('78000000-0000-4000-8000-000000000005', '77000000-0000-4000-8000-000000000001', 3, 'substitution', 1, false,
  '{"substitutionType":"lineup_contraction","outPlayerId":"74000000-0000-4000-8000-000000000004","removedBattingOrderPosition":4}', now(), auth.uid(), 'test');
SELECT is((SELECT count(*) FROM public.game_lineups WHERE game_id = '77000000-0000-4000-8000-000000000001'), 11::bigint,
  'contraction records an event but keeps historical lineup rows');

INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
VALUES ('78000000-0000-4000-8000-000000000006', '77000000-0000-4000-8000-000000000001', 4, 'substitution', 1, false,
  '{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000011","battingOrderPosition":11}', now(), auth.uid(), 'test');
SELECT is((SELECT count(*) FROM public.game_lineups WHERE game_id = '77000000-0000-4000-8000-000000000001' AND player_id = '74000000-0000-4000-8000-000000000011' AND batting_order = 11), 1::bigint,
  'an accepted extension projects its new slot for later stat consumers');
SELECT throws_ok(
  $$ INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
     VALUES ('78000000-0000-4000-8000-000000000007', '77000000-0000-4000-8000-000000000001', 5, 'substitution', 1, false,
       '{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000012","battingOrderPosition":12}', now(), auth.uid(), 'test') $$,
  '23514', 'The tournament lineup has reached its 10 batter limit', 'a serialized final-slot addition cannot exceed the tournament cap'
);

SELECT throws_ok(
  $$ INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
     VALUES ('78000000-0000-4000-8000-000000000011', '77000000-0000-4000-8000-000000000001', 5, 'substitution', 1, false,
       '{"substitutionType":"lineup_contraction","outPlayerId":"74000000-0000-4000-8000-000000000003","removedBattingOrderPosition":2}', now(), auth.uid(), 'test') $$,
  '23514', NULL, 'a forged player and stable-slot pair is rejected'
);

SELECT throws_ok(
  $$ INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
     VALUES ('78000000-0000-4000-8000-000000000008', '77000000-0000-4000-8000-000000000002', 2, 'substitution', 1, false,
       '{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000011","battingOrderPosition":3}', now(), auth.uid(), 'test') $$,
  '23514', NULL, 'fixed tournament rules reject mid-game expansion'
);
SELECT throws_ok(
  $$ INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
     VALUES ('78000000-0000-4000-8000-000000000009', '77000000-0000-4000-8000-000000000002', 2, 'substitution', 1, false,
       '{"substitutionType":"lineup_contraction","outPlayerId":"74000000-0000-4000-8000-000000000002","removedBattingOrderPosition":2}', now(), auth.uid(), 'test') $$,
  '23514', NULL, 'fixed tournament rules reject mid-game contraction'
);

INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
VALUES
 ('77000000-0000-4000-8000-000000000001', 5, 'walk', 1, false, '{"batterId":"74000000-0000-4000-8000-000000000002"}', now(), auth.uid(), 'test'),
 ('77000000-0000-4000-8000-000000000001', 6, 'walk', 1, false, '{"batterId":"74000000-0000-4000-8000-000000000003"}', now(), auth.uid(), 'test');
SELECT throws_ok(
 $$ INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
 VALUES ('77000000-0000-4000-8000-000000000001', 7, 'substitution', 1, false,
 '{"substitutionType":"lineup_contraction","outPlayerId":"74000000-0000-4000-8000-000000000001","removedBattingOrderPosition":1}', now(), auth.uid(), 'test') $$,
 '23514', 'A player on base cannot be removed from the lineup', 'a forced runner on previously empty third base cannot be contracted'
);
SELECT is((SELECT count(*) FROM public.game_lineups WHERE game_id = '77000000-0000-4000-8000-000000000001' AND batting_order = 3 AND NOT is_starter),
 1::bigint, 'the non-starter pre-game slot remains part of the authoritative order');
SELECT throws_ok($$ SELECT public.sync_cancelled_tournament_lineup_change(jsonb_set('{"id":"78000000-0000-4000-8000-000000000007","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":7,"event_type":"substitution","inning":1,"is_top_of_inning":false,"payload":{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000012","battingOrderPosition":12},"occurred_at":"2026-10-20T12:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now())), jsonb_set('{"id":"78000000-0000-4000-8000-000000000013","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":8,"event_type":"event_voided","inning":1,"is_top_of_inning":false,"payload":{"voidedEventId":"78000000-0000-4000-8000-000000000002","voidedSequenceNumber":7,"cancelledBeforeSync":true},"occurred_at":"2026-10-20T12:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now()))) $$,
 '22023', NULL, 'a cancellation must target its original attempt');
SELECT lives_ok($$ SELECT public.sync_cancelled_tournament_lineup_change(jsonb_set('{"id":"78000000-0000-4000-8000-000000000007","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":7,"event_type":"substitution","inning":1,"is_top_of_inning":false,"payload":{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000012","battingOrderPosition":12},"occurred_at":"2026-10-20T12:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now())), jsonb_set('{"id":"78000000-0000-4000-8000-000000000013","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":8,"event_type":"event_voided","inning":1,"is_top_of_inning":false,"payload":{"voidedEventId":"78000000-0000-4000-8000-000000000007","voidedSequenceNumber":7,"cancelledBeforeSync":true},"occurred_at":"2026-10-20T12:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now()))) $$, 'a rejected extension and its cancellation are retained atomically');
SELECT lives_ok($$ SELECT public.sync_cancelled_tournament_lineup_change(jsonb_set('{"id":"78000000-0000-4000-8000-000000000007","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":7,"event_type":"substitution","inning":1,"is_top_of_inning":false,"payload":{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000012","battingOrderPosition":12},"occurred_at":"2026-10-20T12:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now())), jsonb_set('{"id":"78000000-0000-4000-8000-000000000013","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":8,"event_type":"event_voided","inning":1,"is_top_of_inning":false,"payload":{"voidedEventId":"78000000-0000-4000-8000-000000000007","voidedSequenceNumber":7,"cancelledBeforeSync":true},"occurred_at":"2026-10-20T12:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now()))) $$, 'a cancelled attempt retries idempotently');
SELECT is((SELECT count(*) FROM public.game_events WHERE id IN (
 '78000000-0000-4000-8000-000000000007', '78000000-0000-4000-8000-000000000013')), 2::bigint,
 'both the original attempted event and cancellation remain in the audit trail');
SELECT is((SELECT count(*) FROM public.game_lineups WHERE game_id = '77000000-0000-4000-8000-000000000001'
 AND player_id = '74000000-0000-4000-8000-000000000012'), 0::bigint, 'cancelled attempts do not project invalid slots');
RESET ROLE;
SELECT is((public.tournament_lineup_state_before_event('77000000-0000-4000-8000-000000000001', false, 9)->>'activeCount')::integer,
 10, 'replay excludes the cancelled attempt while retaining the non-starter slot');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000002', true);
SELECT throws_ok($$ SELECT public.sync_cancelled_tournament_lineup_change(jsonb_set('{"id":"78000000-0000-4000-8000-000000000007","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":7,"event_type":"substitution","inning":1,"is_top_of_inning":false,"payload":{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000012","battingOrderPosition":12},"occurred_at":"2026-10-20T12:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now())), jsonb_set('{"id":"78000000-0000-4000-8000-000000000013","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":8,"event_type":"event_voided","inning":1,"is_top_of_inning":false,"payload":{"voidedEventId":"78000000-0000-4000-8000-000000000007","voidedSequenceNumber":7,"cancelledBeforeSync":true},"occurred_at":"2026-10-20T12:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now()))) $$, '42501', NULL, 'cancellation cannot bypass coaching authorization');
SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
 $$ INSERT INTO public.game_lineups (game_id, player_id, batting_order)
 VALUES ('77000000-0000-4000-8000-000000000001', '74000000-0000-4000-8000-000000000012', 12) $$,
 '23514', NULL, 'direct row inserts cannot bypass in-game lineup event enforcement');
SELECT throws_ok(
 $$ UPDATE public.game_lineups SET batting_order = 12 WHERE game_id = '77000000-0000-4000-8000-000000000001' AND batting_order = 3 $$,
 '23514', NULL, 'direct updates cannot rewrite a historical tournament slot');
SELECT throws_ok(
 $$ DELETE FROM public.game_lineups WHERE game_id = '77000000-0000-4000-8000-000000000001' AND batting_order = 3 $$,
 '23514', NULL, 'direct deletes cannot remove historical tournament slots');
SELECT throws_ok(
 $$ INSERT INTO public.game_lineups (game_id, player_id, batting_order)
 VALUES ('77000000-0000-4000-8000-000000000003', '74000000-0000-4000-8000-000000000012', 11) $$,
 '23514', NULL, 'direct initial lineup inserts respect the frozen batter cap');
SELECT throws_ok(
 $$ UPDATE public.games SET status = 'in_progress' WHERE id = '77000000-0000-4000-8000-000000000003' $$,
 '23514', NULL, 'the generic game-start path cannot skip tournament rule freezing');
SELECT throws_ok($$ SELECT public.sync_cancelled_tournament_lineup_change(jsonb_set('{"id":"78000000-0000-4000-8000-000000000014","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":9,"event_type":"substitution","inning":1,"is_top_of_inning":false,"payload":{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000012","battingOrderPosition":13,"isOpponentSubstitution":"invalid"},"occurred_at":"2026-10-14T00:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now())), jsonb_set('{"id":"78000000-0000-4000-8000-000000000015","game_id":"77000000-0000-4000-8000-000000000001","sequence_number":10,"event_type":"event_voided","inning":1,"is_top_of_inning":false,"payload":{"voidedEventId":"78000000-0000-4000-8000-000000000014","voidedSequenceNumber":9,"cancelledBeforeSync":true},"occurred_at":"2026-10-14T00:00:00Z","created_by":"71000000-0000-4000-8000-000000000001","device_id":"test"}'::jsonb, '{occurred_at}', to_jsonb(now()))) $$,
 '22023', NULL, 'cancelled attempts cannot poison replay with a non-boolean side field');
SELECT lives_ok(
 $$ INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
 VALUES ('77000000-0000-4000-8000-000000000001', 9, 'substitution', 1, false,
 '{"substitutionType":"lineup_contraction","outPlayerId":"74000000-0000-4000-8000-000000000006","removedBattingOrderPosition":6}', now(), auth.uid(), 'test') $$,
 'make space after a cancelled offline addition');
SELECT lives_ok(
 $$ INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
 VALUES ('77000000-0000-4000-8000-000000000001', 10, 'substitution', 1, false,
 '{"substitutionType":"lineup_extension","inPlayerId":"74000000-0000-4000-8000-000000000012","battingOrderPosition":12}', now(), auth.uid(), 'test') $$,
 'a cancelled attempt does not consume the next stable batting slot');
INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
VALUES ('78000000-0000-4000-8000-000000000030', '77000000-0000-4000-8000-000000000001', 11, 'hit', 1, false,
 '{"batterId":"74000000-0000-4000-8000-000000000005","hitType":"single"}', now(), auth.uid(), 'test'),
 ('78000000-0000-4000-8000-000000000031', '77000000-0000-4000-8000-000000000001', 12, 'baserunner_advance', 1, false,
 '{"runnerId":"74000000-0000-4000-8000-000000000002","fromBase":2,"toBase":4,"relatedEventId":"78000000-0000-4000-8000-000000000030"}', now(), auth.uid(), 'test');
RESET ROLE;
SELECT ok(NOT ((public.tournament_lineup_state_before_event('77000000-0000-4000-8000-000000000001', false, 13)->'runnerIds')
 ? '74000000-0000-4000-8000-000000000002'), 'linked advance home clears the runner from the default hit destination');
SET LOCAL ROLE authenticated;
SELECT lives_ok(
 $$ INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
 VALUES ('77000000-0000-4000-8000-000000000001', 13, 'substitution', 1, false,
 '{"substitutionType":"lineup_contraction","outPlayerId":"74000000-0000-4000-8000-000000000002","removedBattingOrderPosition":2}', now(), auth.uid(), 'test') $$,
 'a runner who scored through a linked advance can subsequently leave the lineup');
-- A scorekeeper may drop a batter, including the batter due up.
RESET ROLE;
SELECT set_config('test.drop_due_batter_sql', format(
  $$ INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
  VALUES ('77000000-0000-4000-8000-000000000001', 14, 'substitution', 1, false, %L::jsonb, now(), auth.uid(), 'test') $$,
  jsonb_build_object(
    'substitutionType', 'lineup_contraction',
    'outPlayerId', state ->> 'nextBatterId',
    'removedBattingOrderPosition', (state ->> 'nextBattingOrderPosition')::integer
  )::text
), true)
FROM (SELECT public.tournament_lineup_state_before_event('77000000-0000-4000-8000-000000000001', false, 14) AS state) due;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000002', true);
SELECT lives_ok(current_setting('test.drop_due_batter_sql'), 'a scorekeeper can drop the batter due up');
-- A scorekeeper can cancel a drop they recorded that never took effect, so a
-- refused drop doesn't hold the game's later events; an added batter's
-- cancellation stays coach-only.
SELECT lives_ok(format(
  $$ SELECT public.sync_cancelled_tournament_lineup_change(%L::jsonb, %L::jsonb) $$,
  jsonb_build_object('id', '78000000-0000-4000-8000-000000000040', 'game_id', '77000000-0000-4000-8000-000000000001',
    'sequence_number', 15, 'event_type', 'substitution', 'inning', 1, 'is_top_of_inning', false,
    'payload', jsonb_build_object('substitutionType', 'lineup_contraction',
      'outPlayerId', '74000000-0000-4000-8000-000000000008', 'removedBattingOrderPosition', 8),
    'occurred_at', now(), 'created_by', '71000000-0000-4000-8000-000000000002', 'device_id', 'test')::text,
  jsonb_build_object('id', '78000000-0000-4000-8000-000000000041', 'game_id', '77000000-0000-4000-8000-000000000001',
    'sequence_number', 16, 'event_type', 'event_voided', 'inning', 1, 'is_top_of_inning', false,
    'payload', jsonb_build_object('voidedEventId', '78000000-0000-4000-8000-000000000040',
      'voidedSequenceNumber', 15, 'cancelledBeforeSync', true),
    'occurred_at', now(), 'created_by', '71000000-0000-4000-8000-000000000002', 'device_id', 'test')::text
), 'a scorekeeper can cancel a pending drop they recorded');
SELECT throws_ok(format(
  $$ SELECT public.sync_cancelled_tournament_lineup_change(%L::jsonb, %L::jsonb) $$,
  jsonb_build_object('id', '78000000-0000-4000-8000-000000000042', 'game_id', '77000000-0000-4000-8000-000000000001',
    'sequence_number', 17, 'event_type', 'substitution', 'inning', 1, 'is_top_of_inning', false,
    'payload', jsonb_build_object('substitutionType', 'lineup_extension',
      'inPlayerId', '74000000-0000-4000-8000-000000000012', 'battingOrderPosition', 13),
    'occurred_at', now(), 'created_by', '71000000-0000-4000-8000-000000000002', 'device_id', 'test')::text,
  jsonb_build_object('id', '78000000-0000-4000-8000-000000000043', 'game_id', '77000000-0000-4000-8000-000000000001',
    'sequence_number', 18, 'event_type', 'event_voided', 'inning', 1, 'is_top_of_inning', false,
    'payload', jsonb_build_object('voidedEventId', '78000000-0000-4000-8000-000000000042',
      'voidedSequenceNumber', 17, 'cancelledBeforeSync', true),
    'occurred_at', now(), 'created_by', '71000000-0000-4000-8000-000000000002', 'device_id', 'test')::text
), '42501', NULL, 'a scorekeeper cannot cancel an added batter');
-- A courtesy runner runs for a batter without taking his batting slot, so
-- the batter can still be dropped once his runner has scored.
RESET ROLE;
INSERT INTO public.players (id, team_id, first_name, last_name, jersey_number)
VALUES ('74000000-0000-4000-8000-000000000013', '72000000-0000-4000-8000-000000000001', 'Gale', 'Thirteen', 13);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000001', true);
INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
VALUES
 ('77000000-0000-4000-8000-000000000001', 17, 'walk', 1, false,
  '{"batterId":"74000000-0000-4000-8000-000000000010"}', now(), auth.uid(), 'test'),
 ('77000000-0000-4000-8000-000000000001', 18, 'substitution', 1, false,
  '{"substitutionType":"courtesy_runner","outPlayerId":"74000000-0000-4000-8000-000000000010","inPlayerId":"74000000-0000-4000-8000-000000000013","battingOrderPosition":10}', now(), auth.uid(), 'test'),
 ('77000000-0000-4000-8000-000000000001', 19, 'baserunner_advance', 1, false,
  '{"runnerId":"74000000-0000-4000-8000-000000000013","fromBase":1,"toBase":4}', now(), auth.uid(), 'test');
RESET ROLE;
SELECT ok((public.tournament_lineup_state_before_event('77000000-0000-4000-8000-000000000001', false, 20)->'slots')
  @> '[{"playerId":"74000000-0000-4000-8000-000000000010","battingOrder":10}]'::jsonb,
  'the batter a courtesy runner ran for keeps his batting slot');
SELECT ok(NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(public.tournament_lineup_state_before_event('77000000-0000-4000-8000-000000000001', false, 20)->'slots') slot(value)
  WHERE slot.value ->> 'playerId' = '74000000-0000-4000-8000-000000000013'
), 'a courtesy runner never enters the batting order');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000001', true);
SELECT lives_ok(
 $$ INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
 VALUES ('77000000-0000-4000-8000-000000000001', 20, 'substitution', 1, false,
 '{"substitutionType":"lineup_contraction","outPlayerId":"74000000-0000-4000-8000-000000000010","removedBattingOrderPosition":10}', now(), auth.uid(), 'test') $$,
 'the batter a courtesy runner ran for can be dropped from his own slot');
SELECT * FROM finish();
ROLLBACK;
