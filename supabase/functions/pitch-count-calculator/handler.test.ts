// Run with: deno test supabase/functions/pitch-count-calculator/handler.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  alertsFor,
  handlePitchCountCall,
  pushOutcome,
  type GameEventRecord,
  type PitchCountClient,
  type PitchCountDeps,
  type PitcherCount,
  type PushRequest,
} from './handler.ts';

const NOW = Date.parse('2027-04-10T20:00:00Z');
const JUST_NOW = '2027-04-10T19:59:00Z';
const GAME = 'game-1';
const SAM = 'pitcher-sam';
const LEE = 'pitcher-lee';

const pitch = (overrides: Partial<GameEventRecord> = {}): GameEventRecord => ({
  id: 'event-1',
  game_id: GAME,
  event_type: 'pitch_thrown',
  payload: { pitcherId: SAM, outcome: 'ball' },
  occurred_at: '2027-04-10T19:59:00Z',
  ...overrides,
});

const count = (overrides: Partial<PitcherCount> = {}): PitcherCount => ({
  player_id: SAM,
  pitch_count: 40,
  pitches_on_day: 40,
  pitches_7d: 40,
  required_rest_days: 1,
  max_pitches_per_day: 110,
  max_pitches_per_week: null,
  ...overrides,
});

interface Setup {
  counts?: PitcherCount[];
  recountError?: { message: string };
  features?: string[];
  coaches?: string[];
  pushError?: unknown;
  /** What push-notifications answers, 200 unless `pushError`. */
  pushAnswer?: unknown;
  /** The send throws instead of answering an error. */
  pushThrows?: boolean;
}

/** A client that keeps the alerts-sent table, so repeat calls see earlier claims. */
function setup(options: Setup = {}) {
  const pushes: PushRequest[] = [];
  const reported: string[] = [];
  const rpcs: string[] = [];
  const claims = new Set<string>();
  const state = { counts: options.counts ?? [count()], pushError: options.pushError ?? null, pushAnswer: options.pushAnswer ?? { sent: 2 } };

  const db = {
    rpc(fn: string) {
      rpcs.push(fn);
      if (fn === 'recount_pitch_counts') {
        return Promise.resolve({ data: state.counts, error: options.recountError ?? null });
      }
      const features = options.features ?? ['pitch_count_compliance', 'push_notifications'];
      return Promise.resolve({ data: features.map((feature) => ({ feature, enabled: true })), error: null });
    },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let op = 'select';
      let row: Record<string, unknown> = {};
      const key = (r: Record<string, unknown>) => `${r.player_id}|${r.game_id}|${r.alert_kind}`;
      const run = () => {
        if (table === 'pitch_count_alerts_sent') {
          if (op === 'delete') claims.delete(key(filters));
          else if (claims.has(key(row))) return { data: null, error: { code: '23505', message: 'duplicate key' } };
          else claims.add(key(row));
          return { data: null, error: null };
        }
        if (table === 'games') return { data: { team_id: 'team-1' }, error: null };
        if (table === 'team_members') {
          return { data: (options.coaches ?? ['coach-1', 'coach-2']).map((user_id) => ({ user_id })), error: null };
        }
        return {
          data: [
            { id: SAM, first_name: 'Sam', last_name: 'Ortiz' },
            { id: LEE, first_name: 'Lee', last_name: 'Park' },
          ],
          error: null,
        };
      };
      const query = {
        select: () => query,
        insert: (value: Record<string, unknown>) => { op = 'insert'; row = value; return query; },
        delete: () => { op = 'delete'; return query; },
        eq: (column: string, value: unknown) => { filters[column] = value; return query; },
        in: () => query,
        maybeSingle: () => Promise.resolve(run()),
        then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
          Promise.resolve(run()).then(resolve, reject),
      };
      return query;
    },
  } as unknown as PitchCountClient;

  const deps: PitchCountDeps = {
    db,
    sendPush: (request) => {
      pushes.push(request);
      return options.pushThrows
        ? Promise.reject(new Error('network'))
        : Promise.resolve(pushOutcome({ data: state.pushAnswer, error: state.pushError }));
    },
    reportError: (_error, details) => {
      reported.push(String(details.step));
      return Promise.resolve();
    },
    nowMs: NOW,
  };
  return { deps, pushes, reported, rpcs, claims, state };
}

Deno.test('a pitch below 75% of the limit is counted and alerts nobody', async () => {
  const { deps, pushes, rpcs } = setup({ counts: [count({ pitches_on_day: 81 })] });
  const result = await handlePitchCountCall({ record: pitch() }, deps);
  assertEquals(result, { status: 200, body: { pitchers: 1 } });
  assertEquals(rpcs, ['recount_pitch_counts']);
  assertEquals(pushes, []);
});

Deno.test("the pitch that reaches 75% alerts the team's coaches once, by the pitcher's name", async () => {
  const { deps, pushes, state } = setup({ counts: [count({ pitch_count: 82, pitches_on_day: 82 })] });
  await handlePitchCountCall({ record: pitch(), pitchers: { [SAM]: JUST_NOW } }, deps);
  state.counts = [count({ pitch_count: 83, pitches_on_day: 83 })];
  await handlePitchCountCall({ record: pitch(), pitchers: { [SAM]: JUST_NOW } }, deps);

  assertEquals(pushes.length, 1);
  assertEquals(pushes[0].userIds, ['coach-1', 'coach-2']);
  assertEquals(pushes[0].title, '🟡 Pitch Count Alert');
  assertEquals(pushes[0].body, 'Sam Ortiz has thrown 82 pitches today (limit: 110)');
  assertEquals(pushes[0].data, {
    kind: 'game', gameId: GAME, pitcherId: SAM, pitchCount: 82, type: 'pitch_count_alert',
  });
});

Deno.test('90% sends its own alert after the 75% one', async () => {
  const { deps, pushes, state } = setup({ counts: [count({ pitches_on_day: 82 })] });
  await handlePitchCountCall({ record: pitch() }, deps);
  state.counts = [count({ pitches_on_day: 99 })];
  await handlePitchCountCall({ record: pitch() }, deps);
  assertEquals(pushes.map((p) => p.title), ['🟡 Pitch Count Alert', '🔴 Pitch Count Alert']);
});

Deno.test('a doubleheader is judged on the day, not the game', () => {
  const alerts = alertsFor(count({ pitch_count: 20, pitches_on_day: 100 }));
  assertEquals(alerts.map((a) => a.kind), ['daily_danger']);
});

Deno.test('a weekly limit alerts on the 7-day total', () => {
  const alerts = alertsFor(count({ pitches_on_day: 30, pitches_7d: 120, max_pitches_per_week: 125 }));
  assertEquals(alerts.map((a) => [a.kind, a.message]), [
    ['weekly_danger', 'is at 120 pitches over the last 7 days (weekly limit: 125)'],
  ]);
});

Deno.test('no rule means no alert, however many pitches', () => {
  assertEquals(alertsFor(count({ pitches_on_day: 180, max_pitches_per_day: null })), []);
});

Deno.test('only pitchers whose pitches arrived are alerted, every one of them', async () => {
  const counts = [count({ pitches_on_day: 100 }), count({ player_id: LEE, pitches_on_day: 100 })];
  const one = setup({ counts });
  await handlePitchCountCall({ record: pitch(), pitchers: { [LEE]: JUST_NOW } }, one.deps);
  assertEquals(one.pushes.map((p) => p.data.pitcherId), [LEE]);

  const both = setup({ counts });
  await handlePitchCountCall({ record: pitch(), pitchers: { [SAM]: JUST_NOW, [LEE]: JUST_NOW } }, both.deps);
  assertEquals(both.pushes.map((p) => p.data.pitcherId), [SAM, LEE]);
});

Deno.test('undo, void and reset recount and never alert', async () => {
  for (const event_type of ['pitch_reverted', 'event_voided', 'game_reset']) {
    const { deps, pushes, rpcs } = setup({ counts: [count({ pitches_on_day: 105 })] });
    const result = await handlePitchCountCall({ record: pitch({ event_type, payload: {} }), pitchers: { [SAM]: JUST_NOW } }, deps);
    assertEquals(result.status, 200);
    assertEquals(rpcs, ['recount_pitch_counts']);
    assertEquals(pushes, []);
  }
});

Deno.test('a pitch synced hours later is counted without an alert', async () => {
  const { deps, pushes, rpcs } = setup({ counts: [count({ pitches_on_day: 105 })] });
  const result = await handlePitchCountCall({ record: pitch({ occurred_at: '2027-04-10T12:00:00Z' }) }, deps);
  assertEquals(result.body.alertsSkipped, 'stale_event');
  assertEquals(rpcs, ['recount_pitch_counts']);
  assertEquals(pushes, []);
});

Deno.test('a plan without either feature is counted without an alert', async () => {
  for (const features of [['push_notifications'], ['pitch_count_compliance'], []]) {
    const { deps, pushes, claims } = setup({ counts: [count({ pitches_on_day: 105 })], features });
    const result = await handlePitchCountCall({ record: pitch() }, deps);
    assertEquals(result.body.alertsSkipped, 'plan');
    assertEquals(pushes, []);
    assertEquals(claims.size, 0);
  }
});

Deno.test('a team with no coaches keeps the alert unsent, for one who joins', async () => {
  const { deps, claims } = setup({ counts: [count({ pitches_on_day: 105 })], coaches: [] });
  const result = await handlePitchCountCall({ record: pitch() }, deps);
  assertEquals(result.body.alertsSkipped, 'no_coaches');
  assertEquals(claims.size, 0);
});

Deno.test('a failed push is reported and tried again on the next pitch', async () => {
  const { deps, pushes, reported, state } = setup({
    counts: [count({ pitches_on_day: 100 })],
    pushError: new Error('push down'),
  });
  await handlePitchCountCall({ record: pitch() }, deps);
  assertEquals(reported, ['push_invoke']);
  state.pushError = null;
  const retry = await handlePitchCountCall({ record: pitch() }, deps);
  assertEquals(retry.body.alertsSent, 1);
  assertEquals(pushes.length, 2);
});

Deno.test('a push that throws gives the alert back too', async () => {
  const { deps, reported, claims } = setup({ counts: [count({ pitches_on_day: 100 })], pushThrows: true });
  const result = await handlePitchCountCall({ record: pitch() }, deps);
  assertEquals(result.body.alertsSent, 0);
  assertEquals(reported, ['push_invoke']);
  assertEquals(claims.size, 0);
});

Deno.test('an alert Expo refused, or with no phone to go to, is tried again on the next pitch', async () => {
  for (const pushAnswer of [{ sent: 0 }, { sent: 0, reason: 'No tokens registered' }]) {
    const { deps, pushes, reported, claims, state } = setup({ counts: [count({ pitches_on_day: 100 })], pushAnswer });
    const refused = await handlePitchCountCall({ record: pitch() }, deps);
    assertEquals(refused.body.alertsSent, 0);
    assertEquals(claims.size, 0);
    assertEquals(reported, []);
    state.pushAnswer = { sent: 1 };
    const retry = await handlePitchCountCall({ record: pitch() }, deps);
    assertEquals(retry.body.alertsSent, 1);
    await handlePitchCountCall({ record: pitch() }, deps);
    assertEquals(pushes.length, 2);
  }
});

Deno.test('in one synced batch, only the pitcher with a recent pitch is alerted about', async () => {
  const counts = [count({ pitches_on_day: 100 }), count({ player_id: LEE, pitches_on_day: 100 })];
  const { deps, pushes } = setup({ counts });
  await handlePitchCountCall(
    { record: pitch({ payload: { pitcherId: LEE } }), pitchers: { [SAM]: '2027-04-10T12:00:00Z', [LEE]: JUST_NOW } },
    deps,
  );
  assertEquals(pushes.map((p) => p.data.pitcherId), [LEE]);
});

Deno.test("a league game's other team is alerted about its own game and pitcher", async () => {
  // The trigger names their row and their player; the play still carries the scorer's id for him.
  const theirGame = 'their-game';
  const { deps, pushes, claims } = setup({ counts: [count({ pitches_on_day: 100 })] });
  await handlePitchCountCall(
    {
      record: pitch({ game_id: theirGame, payload: { opponentPitcherId: 'roster-entry-1' } }),
      pitchers: { [SAM]: JUST_NOW },
    },
    deps,
  );
  assertEquals(pushes.map((p) => [p.body, p.data.gameId, p.data.pitcherId]), [
    ['Sam Ortiz has thrown 100 pitches today (limit: 110)', theirGame, SAM],
  ]);
  assertEquals([...claims], [`${SAM}|${theirGame}|daily_danger`]);
});

Deno.test('a failed recount answers 500 and is reported', async () => {
  const { deps, reported, pushes } = setup({ recountError: { message: 'boom' } });
  const result = await handlePitchCountCall({ record: pitch() }, deps);
  assertEquals(result.status, 500);
  assertEquals(reported, ['recount']);
  assertEquals(pushes, []);
});

Deno.test('an imported game answers no pitchers and alerts nobody', async () => {
  const { deps, pushes } = setup({ counts: [] });
  const result = await handlePitchCountCall({ record: pitch() }, deps);
  assertEquals(result, { status: 200, body: { pitchers: 0 } });
  assertEquals(pushes, []);
});

Deno.test('other events are skipped and a bad body is refused', async () => {
  const { deps, rpcs } = setup();
  assertEquals((await handlePitchCountCall({ record: pitch({ event_type: 'hit' }) }, deps)).body, { skipped: true });
  assertEquals((await handlePitchCountCall(null, deps)).status, 400);
  assertEquals(rpcs, []);
});
