/**
 * Every consumer that re-derives runs from the event log must agree on plays
 * whose runners have linked outcomes (BASERUNNER_OUT / BASERUNNER_ADVANCE with
 * relatedEventId → the play). deriveGameState is the reference; the line
 * score, batting / opponent batting / pitching stats and the MaxPreps copy
 * must match it. Spec: docs/superpowers/specs/2026-09-28-shared-runner-
 * advancement-and-sacrifice-outcomes-design.md.
 */
import { deriveGameState } from '../game-state';
import { computeLineScore } from '../line-score';
import { deriveBattingStats } from '../batting-stats';
import { computeOpponentBatting } from '../opponent-batting-stats';
import { derivePitchingStats } from '../pitching-stats';
import type { GameEvent } from '../../types/game-event';

// The MaxPreps export is a Deno edge function outside this package's rootDir
// (it keeps a hand-synced copy of the logic). A runtime require keeps tsc from
// pulling it into this program; jest's transform still compiles it.
// eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
const { aggregateStats } = require('../../../../../supabase/functions/maxpreps-export/stats') as {
  aggregateStats: (events: unknown[]) => Map<string, { r: number; rbi: number }>;
};

type Side = 'ours' | 'theirs';

/** One event carrying both the camelCase and snake_case field names. */
type Row = GameEvent & {
  game_id: string;
  sequence_number: number;
  event_type: string;
  is_top_of_inning: boolean;
};

/** Builds a top-of-1st event log. `side` decides whose batters bat: ours (batterId) or the opponent's. */
function builder(side: Side) {
  let seq = 0;
  const rows: Row[] = [];
  const batterKey = side === 'ours' ? 'batterId' : 'opponentBatterId';
  const pitcherKey = side === 'ours' ? 'opponentPitcherId' : 'pitcherId';

  /** Appends one event and returns its id. */
  function add(type: string, payload: Record<string, unknown>): string {
    const id = `e${seq}`;
    rows.push({
      id,
      gameId: 'g1',
      game_id: 'g1',
      sequenceNumber: seq,
      sequence_number: seq,
      eventType: type,
      event_type: type,
      inning: 1,
      isTopOfInning: true,
      is_top_of_inning: true,
      payload,
      occurredAt: new Date(2026, 0, 1, 12, 0, seq).toISOString(),
      createdBy: 't',
      deviceId: 't',
    } as unknown as Row);
    seq += 1;
    return id;
  }

  add('game_start', { awayLineupPitcherId: 'p1', homeLineupPitcherId: 'p1' });
  return {
    rows,
    /** A pitch in play, then the hit; returns the hit's event id. */
    hit(batter: string, hitType: string, extra: Record<string, unknown> = {}) {
      add('pitch_thrown', { [batterKey]: batter, [pitcherKey]: 'p1', outcome: 'in_play' });
      return add('hit', { [batterKey]: batter, [pitcherKey]: 'p1', hitType, ...extra });
    },
    /** A linked runner outcome on the play `parentId`. */
    linked(type: 'baserunner_out' | 'baserunner_advance', parentId: string, payload: Record<string, unknown>) {
      add(type, { ...payload, [pitcherKey]: 'p1', relatedEventId: parentId, reason: 'on_play' });
    },
    /** A pitch in play, then a sacrifice (the batter is out); returns its event id. */
    sac(batter: string, kind: 'sacrifice_fly' | 'sacrifice_bunt', extra: Record<string, unknown> = {}) {
      add('pitch_thrown', { [batterKey]: batter, [pitcherKey]: 'p1', outcome: 'in_play' });
      return add(kind, { [batterKey]: batter, [pitcherKey]: 'p1', ...extra });
    },
    /** A plain out by `batter`. */
    out(batter: string) {
      add('pitch_thrown', { [batterKey]: batter, [pitcherKey]: 'p1', outcome: 'in_play' });
      add('out', { [batterKey]: batter, [pitcherKey]: 'p1', outType: 'flyout' });
    },
    /** The SCORE that accompanies a linked advance home. */
    score(runnerId: string, parentId: string) {
      add('score', { scoringPlayerId: runnerId, rbis: 0, relatedEventId: parentId });
    },
    /** A pitch in play, then the batter reaching on a fielding error. */
    error(batter: string) {
      add('pitch_thrown', { [batterKey]: batter, [pitcherKey]: 'p1', outcome: 'in_play' });
      add('field_error', { [batterKey]: batter, [pitcherKey]: 'p1', errorBy: 6 });
    },
    /** Any event, as given. */
    event(type: string, payload: Record<string, unknown>) {
      add(type, payload);
    },
    /** A pitch in play, then a double play retiring the batter and the runner from `runnerOutBase`. */
    doublePlay(batter: string, runnerOutBase: 1 | 2 | 3, extra: Record<string, unknown> = {}) {
      add('pitch_thrown', { [batterKey]: batter, [pitcherKey]: 'p1', outcome: 'in_play' });
      return add('double_play', { [batterKey]: batter, [pitcherKey]: 'p1', runnerOutBase, ...extra });
    },
  };
}

type Scenario = {
  name: string;
  build: (b: ReturnType<typeof builder>) => void;
  runs: number;
  runsBy: Record<string, number>;
  rbiBy: Record<string, number>;
  /** Set when the MaxPreps copy can't model the scenario, with why. */
  skipMaxPreps?: string;
};

const SCENARIOS: Scenario[] = [
  {
    name: 'control: no linked outcomes (double, double)',
    build: (b) => {
      b.hit('a1', 'double');
      b.hit('a2', 'double');
    },
    runs: 1,
    runsBy: { a1: 1, a2: 0 },
    rbiBy: { a1: 0, a2: 1 },
  },
  {
    name: 'A: runner from 2nd held at 3rd on a double, then a single scores him',
    build: (b) => {
      b.hit('a1', 'double');
      const hit = b.hit('a2', 'double');
      b.linked('baserunner_advance', hit, { runnerId: 'a1', fromBase: 2, toBase: 3 });
      b.hit('a3', 'single');
    },
    runs: 1,
    runsBy: { a1: 1, a2: 0, a3: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 1 },
  },
  {
    name: 'B: runner from 2nd advanced home on a single; the next single scores nobody',
    build: (b) => {
      b.hit('a1', 'double');
      const hit = b.hit('a2', 'single', { rbis: 1 });
      b.linked('baserunner_advance', hit, { runnerId: 'a1', fromBase: 2, toBase: 4 });
      b.score('a1', hit);
      b.hit('a3', 'single');
    },
    runs: 1,
    runsBy: { a1: 1, a2: 0, a3: 0 },
    rbiBy: { a1: 0, a2: 1, a3: 0 },
  },
  {
    name: 'C: runner from 1st thrown out on a triple',
    build: (b) => {
      b.hit('a1', 'single');
      const hit = b.hit('a2', 'triple');
      b.linked('baserunner_out', hit, { runnerId: 'a1', fromBase: 1 });
    },
    runs: 0,
    runsBy: { a1: 0, a2: 0 },
    rbiBy: { a1: 0, a2: 0 },
  },
  {
    name: 'D: two runners share an id; the one from 1st is thrown out, the one from 2nd scores later',
    build: (b) => {
      b.hit('a1', 'single');
      b.hit('a1', 'single'); // no batting order: the same batter credited twice
      const hit = b.hit('a2', 'single');
      b.linked('baserunner_out', hit, { runnerId: 'a1', fromBase: 1 });
      b.hit('a3', 'single');
    },
    runs: 1,
    runsBy: { a1: 1, a2: 0, a3: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 1 },
  },
  {
    name: 'E: 6-4-3 with runners on 1st and 2nd moves the runner from 2nd to 3rd; a single scores him',
    build: (b) => {
      b.hit('a1', 'single');
      b.hit('a2', 'single');
      b.doublePlay('a3', 1, { forcedRunnersAdvance: true });
      b.hit('a4', 'single');
    },
    runs: 1,
    runsBy: { a1: 1, a2: 0, a3: 0, a4: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 0, a4: 1 },
  },
  {
    name: 'F: an older double play (no forcedRunnersAdvance) leaves the runner on 2nd',
    build: (b) => {
      b.hit('a1', 'single');
      b.hit('a2', 'single');
      b.doublePlay('a3', 1);
      b.hit('a4', 'single');
    },
    runs: 0,
    runsBy: { a1: 0, a2: 0, a3: 0, a4: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 0, a4: 0 },
  },
  {
    name: 'G: bases-loaded 6-4-3 with no outs, runner from 3rd scored (no RBI); the runner from 2nd takes 3rd',
    build: (b) => {
      b.hit('a1', 'single');
      b.hit('a2', 'single');
      b.hit('a3', 'single');
      b.doublePlay('a4', 1, { forcedRunnersAdvance: true, runnerFromThirdScored: true });
      b.hit('a1', 'single');
    },
    runs: 2,
    runsBy: { a1: 1, a2: 1, a3: 0, a4: 0 },
    rbiBy: { a1: 1, a2: 0, a3: 0, a4: 0 },
  },
  {
    name: 'H: bases-loaded double play where the runner from 3rd held keeps 2nd and 3rd occupied',
    build: (b) => {
      b.hit('a1', 'single');
      b.hit('a2', 'single');
      b.hit('a3', 'single');
      b.doublePlay('a4', 1, { forcedRunnersAdvance: true, runnerFromThirdScored: false });
      b.hit('a1', 'double');
    },
    runs: 2,
    runsBy: { a1: 1, a2: 1, a3: 0, a4: 0 },
    rbiBy: { a1: 2, a2: 0, a3: 0, a4: 0 },
  },
  {
    name: 'I: runners on 1st and 3rd, 6-4-3, the unforced runner from 3rd scored (no RBI)',
    build: (b) => {
      b.hit('a1', 'double');
      b.hit('a2', 'single');
      b.doublePlay('a3', 1, { forcedRunnersAdvance: true, runnerFromThirdScored: true });
    },
    runs: 1,
    runsBy: { a1: 1, a2: 0, a3: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 0 },
  },
  {
    name: 'J: sac bunt — runner from 1st holds, runner from 2nd moves up; a single then scores him',
    build: (b) => {
      b.hit('a1', 'single');
      b.hit('a2', 'single'); // a1 → 2nd, a2 on 1st
      const bunt = b.sac('a3', 'sacrifice_bunt');
      b.linked('baserunner_advance', bunt, { runnerId: 'a2', fromBase: 1, toBase: 1 });
      b.hit('a4', 'single'); // a1 scores from 3rd; a2 → 2nd
      b.hit('a5', 'double'); // a2 scores once (a stray copy of him would score twice)
    },
    runs: 2,
    runsBy: { a1: 1, a2: 1, a3: 0, a4: 0, a5: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 0, a4: 1, a5: 1 },
  },
  {
    name: 'K: sac bunt — runner from 3rd holds (no squeeze) while the runner from 1st moves up',
    build: (b) => {
      b.hit('a1', 'double');
      b.hit('a2', 'single'); // a1 → 3rd, a2 on 1st
      const bunt = b.sac('a3', 'sacrifice_bunt');
      b.linked('baserunner_advance', bunt, { runnerId: 'a1', fromBase: 3, toBase: 3 });
      b.hit('a4', 'single'); // a1 scores now
    },
    runs: 1,
    runsBy: { a1: 1, a2: 0, a3: 0, a4: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 0, a4: 1 },
  },
  {
    name: 'L: sac fly — runner from 3rd scores and the runner from 2nd tags to 3rd; a single scores him',
    build: (b) => {
      b.hit('a1', 'double');
      const hit = b.hit('a2', 'double');
      b.linked('baserunner_advance', hit, { runnerId: 'a1', fromBase: 2, toBase: 3 }); // a1 3rd, a2 2nd
      const fly = b.sac('a3', 'sacrifice_fly', { rbis: 1 });
      b.linked('baserunner_advance', fly, { runnerId: 'a2', fromBase: 2, toBase: 3 });
      b.hit('a4', 'single'); // a2 scores from 3rd
    },
    runs: 2,
    runsBy: { a1: 1, a2: 1, a3: 0, a4: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 1, a4: 1 },
  },
  {
    name: 'H: sac fly — the runner from 1st is thrown out for the 3rd out before the runner from 2nd\'s SCORE',
    build: (b) => {
      b.out('x1'); // 1 out
      b.hit('a1', 'single');
      b.hit('a2', 'single'); // a1 2nd, a2 1st
      const fly = b.sac('a3', 'sacrifice_fly'); // 2 outs
      b.linked('baserunner_out', fly, { runnerId: 'a2', fromBase: 1 }); // 3rd out
      b.linked('baserunner_advance', fly, { runnerId: 'a1', fromBase: 2, toBase: 4 });
      b.score('a1', fly); // after the 3rd out: no run, as deriveGameState rules
    },
    runs: 0,
    runsBy: { a1: 0, a2: 0 },
    rbiBy: { a1: 0, a2: 0 },
    skipMaxPreps: 'the MaxPreps copy tracks no outs, so it cannot tell a run after the 3rd out',
  },
  {
    name: 'M: sac fly time play — the run from 2nd beat the tag, so it is recorded before the 3rd out',
    build: (b) => {
      b.out('x1'); // 1 out
      b.hit('a1', 'single');
      b.hit('a2', 'single'); // a1 2nd, a2 1st
      const fly = b.sac('a3', 'sacrifice_fly', { rbis: 1 }); // 2 outs
      b.linked('baserunner_advance', fly, { runnerId: 'a1', fromBase: 2, toBase: 4 });
      b.score('a1', fly); // before the out: the run counts
      b.linked('baserunner_out', fly, { runnerId: 'a2', fromBase: 1, toBase: 3 }); // 3rd out
    },
    runs: 1,
    runsBy: { a1: 1, a2: 0, a3: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 1 },
  },
  {
    name: 'N: bases-loaded sac fly time play — the run from 3rd beat the tag, the one from 2nd crossed after it',
    build: (b) => {
      b.out('x1'); // 1 out
      b.hit('a1', 'single');
      b.hit('a2', 'single');
      b.hit('a3', 'single'); // a1 3rd, a2 2nd, a3 1st
      const fly = b.sac('a4', 'sacrifice_fly', { rbis: 1 }); // 2 outs; a1 scores
      b.linked('baserunner_out', fly, { runnerId: 'a3', fromBase: 1, toBase: 2 }); // 3rd out
      b.linked('baserunner_advance', fly, { runnerId: 'a2', fromBase: 2, toBase: 4, afterThirdOut: true }); // no SCORE
    },
    runs: 1,
    runsBy: { a1: 1, a2: 0, a3: 0, a4: 0 },
    rbiBy: { a1: 0, a2: 0, a3: 0, a4: 1 },
  },
];

const PLAYERS = ['a1', 'a2', 'a3', 'a4', 'a5', 'p1'].map((id) => ({ id, firstName: id, lastName: 'X' }));
const OPP_NAMES = new Map(['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => [id, id]));

describe.each(SCENARIOS)('runner outcomes stay consistent — $name', ({ build, runs, runsBy, rbiBy, skipMaxPreps }) => {
  const ours = builder('ours');
  build(ours);
  const theirs = builder('theirs');
  build(theirs);

  it('deriveGameState (reference)', () => {
    expect(deriveGameState('g1', ours.rows, 'home').awayScore).toBe(runs);
  });

  it('computeLineScore', () => {
    const line = computeLineScore(ours.rows as unknown as Record<string, unknown>[]);
    expect(line.awayRuns).toBe(runs);
  });

  it('deriveBattingStats', () => {
    const stats = deriveBattingStats(ours.rows, PLAYERS);
    for (const [id, r] of Object.entries(runsBy)) expect([id, stats.get(id)?.runs ?? 0]).toEqual([id, r]);
    for (const [id, rbi] of Object.entries(rbiBy)) expect([id, stats.get(id)?.rbi ?? 0]).toEqual([id, rbi]);
  });

  it('computeOpponentBatting', () => {
    const rows = computeOpponentBatting(theirs.rows as unknown as Record<string, unknown>[], OPP_NAMES);
    const byId = new Map(rows.map((row) => [row.playerId, row]));
    for (const [id, r] of Object.entries(runsBy)) expect([id, byId.get(id)?.r ?? 0]).toEqual([id, r]);
    for (const [id, rbi] of Object.entries(rbiBy)) expect([id, byId.get(id)?.rbi ?? 0]).toEqual([id, rbi]);
  });

  it('derivePitchingStats', () => {
    const stats = derivePitchingStats(theirs.rows, PLAYERS);
    expect(stats.get('p1')?.runsAllowed ?? 0).toBe(runs);
  });

  (skipMaxPreps ? it.skip : it)('MaxPreps export copy', () => {
    const stats = aggregateStats(ours.rows as never);
    for (const [id, r] of Object.entries(runsBy)) expect([id, stats.get(id)?.r ?? 0]).toEqual([id, r]);
    for (const [id, rbi] of Object.entries(rbiBy)) expect([id, stats.get(id)?.rbi ?? 0]).toEqual([id, rbi]);
  });
});

describe('computeOpponentBatting — a held runner missing from the name map', () => {
  it('should keep him on base so the next batter is credited when he scores', () => {
    const b = builder('theirs');
    b.hit('ghost', 'double'); // a runner the opponent roster doesn't name
    const hit = b.hit('a2', 'double');
    b.linked('baserunner_advance', hit, { runnerId: 'ghost', fromBase: 2, toBase: 3 });
    b.hit('a3', 'single');
    const rows = computeOpponentBatting(b.rows as unknown as Record<string, unknown>[], OPP_NAMES);
    expect(rows.find((row) => row.playerId === 'a3')?.rbi).toBe(1);
  });
});

describe('derivePitchingStats — a run scored on a double play', () => {
  it('should stay unearned when the runner from 3rd reached on an error', () => {
    const b = builder('theirs');
    b.error('a1');
    b.hit('a2', 'single');
    b.hit('a3', 'single'); // a1 (on error) on 3rd, a2 on 2nd, a3 on 1st
    b.doublePlay('a4', 1, { forcedRunnersAdvance: true, runnerFromThirdScored: true });
    const pitcher = derivePitchingStats(b.rows, PLAYERS).get('p1');
    expect(pitcher?.runsAllowed).toBe(1);
    expect(pitcher?.earnedRunsAllowed).toBe(0);
  });
});

describe('derivePitchingStats — a run scored on a sacrifice\'s linked advance home', () => {
  it('should stay unearned when the runner reached on an error (OBR 9.16)', () => {
    const b = builder('theirs');
    b.error('a1');
    b.hit('a2', 'single'); // a1 (on error) to 2nd, a2 on 1st
    const fly = b.sac('a3', 'sacrifice_fly', { rbis: 1 });
    b.linked('baserunner_advance', fly, { runnerId: 'a1', fromBase: 2, toBase: 4 });
    b.score('a1', fly);
    const pitcher = derivePitchingStats(b.rows, PLAYERS).get('p1');
    expect(pitcher?.runsAllowed).toBe(1);
    expect(pitcher?.earnedRunsAllowed).toBe(0);
  });

  it('should still be earned when the runner reached on a hit', () => {
    const b = builder('theirs');
    b.hit('a1', 'double');
    const fly = b.sac('a3', 'sacrifice_fly', { rbis: 1 });
    b.linked('baserunner_advance', fly, { runnerId: 'a1', fromBase: 2, toBase: 4 });
    b.score('a1', fly);
    const pitcher = derivePitchingStats(b.rows, PLAYERS).get('p1');
    expect(pitcher?.runsAllowed).toBe(1);
    expect(pitcher?.earnedRunsAllowed).toBe(1);
  });
});

describe('derivePitchingStats — an older advance home with no runner id', () => {
  it('should keep the runner it found on the base unearned when he reached on an error', () => {
    const b = builder('theirs');
    b.error('a1');
    b.hit('a2', 'double'); // a1 (on error) to 3rd
    b.event('baserunner_advance', { fromBase: 3, toBase: 4, pitcherId: 'p1', reason: 'wild_pitch' });
    b.event('score', { scoringPlayerId: 'a1', rbis: 0 });
    const pitcher = derivePitchingStats(b.rows, PLAYERS).get('p1');
    expect(pitcher?.runsAllowed).toBe(1);
    expect(pitcher?.earnedRunsAllowed).toBe(0);
  });
});

describe('derivePitchingStats — stolen home', () => {
  it('should stay unearned when the runner reached on an error', () => {
    const b = builder('theirs');
    b.error('a1');
    b.hit('a2', 'double'); // a1 (on error) to 3rd
    b.event('stolen_base', { runnerId: 'a1', fromBase: 3, toBase: 4, pitcherId: 'p1' });
    b.event('score', { scoringPlayerId: 'a1', rbis: 0 });
    const pitcher = derivePitchingStats(b.rows, PLAYERS).get('p1');
    expect(pitcher?.runsAllowed).toBe(1);
    expect(pitcher?.earnedRunsAllowed).toBe(0);
  });
});
