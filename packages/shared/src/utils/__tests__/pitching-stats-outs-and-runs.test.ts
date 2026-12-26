import { deriveBattingStats } from '../batting-stats';
import { deriveGameState } from '../game-state';
import { translateBookForSide } from '../league-game-book';
import { derivePitchingStats } from '../pitching-stats';
import type { GameEvent } from '../../types/game-event';

/**
 * Every out and run the scoring engine counts must reach the pitcher's line
 * (and every run the runner's): outs on the bases, runners who walked or were
 * hit, and opponents whose batters aren't tracked.
 */

type Payload = Record<string, unknown>;

/** A half-inning log. Our pitcher `p` throws to the opponent, unless `ours` bats. */
function log() {
  const rows: GameEvent[] = [];
  const add = (type: string, payload: Payload = {}): string => {
    const sequence = rows.length + 1;
    const id = `e${sequence}`;
    rows.push({
      id, gameId: 'g', game_id: 'g', sequenceNumber: sequence, sequence_number: sequence,
      eventType: type, event_type: type, inning: 1, isTopOfInning: true, is_top_of_inning: true, payload,
    } as unknown as GameEvent);
    return id;
  };
  add('game_start', { homeLineupPitcherId: 'p', awayLineupPitcherId: 'other' });
  return { rows, add };
}

const pitcherLine = (rows: GameEvent[]) => derivePitchingStats(rows, []).get('p');

describe('pitching innings: outs that end no plate appearance', () => {
  it.each([
    ['caught stealing', 'caught_stealing', { runnerId: 'o1', fromBase: 1, toBase: 2 }, 1],
    ['a pickoff', 'pickoff_attempt', { runnerId: 'o1', base: 1, outcome: 'out' }, 1],
    ['a rundown', 'rundown', { runnerId: 'o1', startBase: 1, outcome: 'out' }, 1],
    ['a runner thrown out', 'baserunner_out', { runnerId: 'o1', fromBase: 1 }, 1],
    ['a triple play', 'triple_play', { opponentBatterId: 'o3' }, 3],
  ])('should credit the pitcher for %s', (_name, type, payload, outs) => {
    const { rows, add } = log();
    add(type, payload);
    expect(pitcherLine(rows)?.inningsPitchedOuts).toBe(outs);
  });

  it('should not credit a throw over or a rundown the runner survives', () => {
    const { rows, add } = log();
    add('hit', { opponentBatterId: 'o1', hitType: 'single' });
    add('pickoff_attempt', { runnerId: 'o1', base: 1, outcome: 'safe' });
    add('rundown', { runnerId: 'o1', startBase: 1, outcome: 'safe', safeAtBase: 2 });
    expect(pitcherLine(rows)?.inningsPitchedOuts).toBe(0);
  });
});

describe('pitching runs: how the runner reached', () => {
  const homeRun = { opponentBatterId: 'o2', hitType: 'home_run' };

  it.each([
    ['walked', 'walk', {}, 2],
    ['was hit', 'hit_by_pitch', {}, 2],
    ['reached on a wild third strike', 'dropped_third_strike', { outcome: 'reached_wild_pitch' }, 2],
    ['reached on catcher\'s interference', 'catcher_interference', {}, 1],
    ['reached on an error', 'field_error', { errorBy: 6 }, 1],
  ])('should charge the run of an opponent who %s', (_name, type, extra, earned) => {
    const { rows, add } = log();
    add(type, { opponentBatterId: 'o1', ...extra });
    add('hit', homeRun);
    expect(pitcherLine(rows)).toMatchObject({ runsAllowed: 2, earnedRunsAllowed: earned });
  });

  it('should charge a balk run once and move the other runners up', () => {
    const { rows, add } = log();
    add('hit', { opponentBatterId: 'o1', hitType: 'triple' });
    add('walk', { opponentBatterId: 'o2' });
    add('balk');
    add('score', { scoringPlayerId: 'o1', rbis: 0 });
    add('hit', { opponentBatterId: 'o3', hitType: 'double' });
    expect(pitcherLine(rows)?.runsAllowed).toBe(2);
  });

  it('should keep a run unearned when a pinch runner scores for a batter who reached on an error', () => {
    const { rows, add } = log();
    add('field_error', { opponentBatterId: 'o1', errorBy: 6 });
    add('substitution', { substitutionType: 'pinch_runner', isOpponentSubstitution: true, inPlayerId: 'o9', outPlayerId: 'o1' });
    add('stolen_base', { runnerId: 'o9', fromBase: 1, toBase: 2, isOpponentRunner: true });
    add('hit', { opponentBatterId: 'o2', hitType: 'single' });
    add('hit', { opponentBatterId: 'o3', hitType: 'triple' });
    expect(pitcherLine(rows)).toMatchObject({ runsAllowed: 2, earnedRunsAllowed: 1 });
  });
});

describe('pitching with untracked opponent batters', () => {
  it('should count pitches, batters faced, walks and strikeouts', () => {
    const { rows, add } = log();
    for (let i = 0; i < 4; i += 1) add('pitch_thrown', { pitcherId: 'p', outcome: 'ball' });
    add('walk', { pitcherId: 'p' });
    for (let i = 0; i < 3; i += 1) add('pitch_thrown', { pitcherId: 'p', outcome: 'swinging_strike' });
    add('strikeout', { pitcherId: 'p' });
    add('pitch_thrown', { pitcherId: 'p', outcome: 'in_play' });
    add('hit', { pitcherId: 'p', hitType: 'home_run' });

    const stats = derivePitchingStats(rows, []);
    expect(stats.get('p')).toMatchObject({
      totalPitches: 8, totalPAs: 3, walksAllowed: 1, strikeouts: 1, hitsAllowed: 1, runsAllowed: 2, inningsPitchedOuts: 1,
    });
    expect([...stats.keys()]).toEqual(['p']);
  });
});

describe('pitching changes and corrections', () => {
  const outsBy = (rows: GameEvent[]) =>
    Object.fromEntries([...derivePitchingStats(rows, [])].map(([id, s]) => [id, s.inningsPitchedOuts]));

  it('should credit a corrected out to the pitcher on the mound when it happened', () => {
    const { rows, add } = log();
    add('hit', { opponentBatterId: 'o1', hitType: 'single' });
    add('pitching_change', { outgoingPitcherId: 'p', newPitcherId: 'reliever' });
    add('strikeout', { opponentBatterId: 'o2' });
    add('inning_change');
    add('strikeout', { batterId: 'a' });
    add('caught_stealing', { runnerId: 'o1', fromBase: 1, toBase: 2, insertAfterSequence: 2 });
    expect(outsBy(rows)).toEqual({ p: 1, reliever: 1, other: 1 });
  });

  it("should not give our next pitcher an out made while we bat", () => {
    const { rows, add } = log();
    add('inning_change'); // our half: `other` pitches to us
    add('hit', { batterId: 'a', hitType: 'single' });
    add('pitching_change', { outgoingPitcherId: 'p', newPitcherId: 'reliever' });
    add('caught_stealing', { runnerId: 'a', fromBase: 1, toBase: 2 });
    add('inning_change');
    add('strikeout', { opponentBatterId: 'o1' });
    expect(outsBy(rows)).toEqual({ other: 1, reliever: 1 });
  });

  it('should follow the recorded side when a change names no outgoing pitcher, as in Game History', () => {
    const { rows, add } = log(); // top: we field, so we are home
    add('strikeout', { opponentBatterId: 'o1' });
    add('inning_change');
    add('pitching_change', { newPitcherId: 'reliever' }); // ours, while we bat
    add('caught_stealing', { runnerId: 'a', fromBase: 1, toBase: 2 });
    add('inning_change');
    add('strikeout', { opponentBatterId: 'o2' });
    expect(outsBy(rows)).toEqual({ p: 1, other: 1, reliever: 1 });

    // The other team reading the same book credits the same pitchers.
    const ids = (names: string[]) => new Map(names.map((id) => [id, id]));
    const theirs = translateBookForSide(rows as unknown as Payload[], {
      toOurPlayer: ids(['other', 'o1', 'o2']), toOpponent: ids(['p', 'reliever', 'a']), isOtherTeam: true,
    });
    expect(outsBy(theirs as unknown as GameEvent[])).toEqual({ p: 1, other: 1, reliever: 1 });
  });

  it("should put the opponent's next pitcher on their side when it is recorded while they bat", () => {
    const { rows, add } = log(); // top: we field, so we are home
    add('strikeout', { opponentBatterId: 'o1' });
    add('pitching_change', { newPitcherId: 'their-reliever', isOpponentChange: true });
    add('caught_stealing', { runnerId: 'o2', fromBase: 1, toBase: 2 });
    add('inning_change');
    add('strikeout', { batterId: 'a' });
    expect(outsBy(rows)).toEqual({ p: 2, 'their-reliever': 1 });
  });

  it('should count a batter faced once, for the pitcher who finished with him', () => {
    const { rows, add } = log();
    for (let i = 0; i < 3; i += 1) add('pitch_thrown', { pitcherId: 'p', opponentBatterId: 'o1', outcome: 'ball' });
    add('pitching_change', { outgoingPitcherId: 'p', newPitcherId: 'reliever' });
    add('pitch_thrown', { pitcherId: 'reliever', opponentBatterId: 'o1', outcome: 'ball' });
    add('walk', { pitcherId: 'reliever', opponentBatterId: 'o1' });
    const stats = derivePitchingStats(rows, []);
    expect([stats.get('p')?.battersFaced ?? 0, stats.get('reliever')?.battersFaced]).toEqual([0, 1]);
  });
});

describe('hit batters', () => {
  it('should count one recorded without a pitch, as Game History does', () => {
    const { rows, add } = log();
    add('hit_by_pitch', { pitcherId: 'p', opponentBatterId: 'o1' });
    add('out', { pitcherId: 'p', opponentBatterId: 'o2' });
    expect(pitcherLine(rows)).toMatchObject({ hitBatters: 1, battersFaced: 2, totalPAs: 1, gamesAppeared: 1 });
  });

  it('should count a pitch and its result once, and the next batter hit without a pitch too', () => {
    const { rows, add } = log();
    add('pitch_thrown', { pitcherId: 'p', opponentBatterId: 'o1', outcome: 'hit_by_pitch' });
    add('hit_by_pitch', { pitcherId: 'p', opponentBatterId: 'o1' });
    add('hit_by_pitch', { pitcherId: 'p', opponentBatterId: 'o2' });
    expect(pitcherLine(rows)).toMatchObject({ hitBatters: 2, battersFaced: 2, totalPitches: 1, totalPAs: 2 });
  });

  it('should not let a hit-by-pitch pitch with no result hide a later hit batter', () => {
    const { rows, add } = log();
    add('pitch_thrown', { pitcherId: 'p', opponentBatterId: 'o1', outcome: 'hit_by_pitch' });
    add('strikeout', { pitcherId: 'p', opponentBatterId: 'o2' });
    add('hit_by_pitch', { pitcherId: 'p', opponentBatterId: 'o3' });
    expect(pitcherLine(rows)?.hitBatters).toBe(2);
  });

  it('should count one whose earlier pitches were recorded, and not his plate appearance twice', () => {
    const { rows, add } = log();
    add('pitch_thrown', { pitcherId: 'p', opponentBatterId: 'o1', outcome: 'ball' });
    add('hit_by_pitch', { pitcherId: 'p', opponentBatterId: 'o1' });
    expect(pitcherLine(rows)).toMatchObject({ hitBatters: 1, battersFaced: 1, totalPAs: 1 });
  });
});

describe('batters faced', () => {
  it('should be zero, not unknown, for a pitcher who only picked a runner off', () => {
    const { rows, add } = log();
    add('pickoff_attempt', { runnerId: 'o1', base: 1, outcome: 'out' });
    expect(pitcherLine(rows)?.battersFaced).toBe(0);
  });

  it('should be unknown for an imported line, which has no plays', () => {
    const { rows, add } = log();
    add('imported_player_line', { playerId: 'p', pitching: { outs: 3, h: 0, r: 0, er: 0, bb: 0, so: 1, hbp: 0, wp: 0 } });
    expect(pitcherLine(rows)?.battersFaced).toBeUndefined();
  });
});

describe('batting runs after a balk or a pickoff', () => {
  it('should keep a runner on base when a balk scores another with the same id', () => {
    const { rows, add } = log();
    for (const batterId of ['a', 'b', 'a']) add('hit', { batterId, hitType: 'single' });
    add('balk');
    add('score', { scoringPlayerId: 'a', rbis: 0 });
    add('hit', { batterId: 'c', hitType: 'home_run' });
    const players = ['a', 'b', 'c'].map((id) => ({ id, firstName: '', lastName: '' }));
    const runs = [...deriveBattingStats(rows, players).values()].reduce((sum, s) => sum + s.runs, 0);
    expect(runs).toBe(4);
  });

  it('should not score a runner who was picked off or run down', () => {
    const { rows, add } = log();
    add('hit', { batterId: 'a', hitType: 'single' });
    add('pickoff_attempt', { runnerId: 'a', base: 1, outcome: 'out' });
    add('hit', { batterId: 'b', hitType: 'double' });
    add('rundown', { runnerId: 'b', startBase: 2, outcome: 'out' });
    add('hit', { batterId: 'c', hitType: 'home_run' });
    const stats = deriveBattingStats(rows, []);
    expect([stats.get('a')?.runs, stats.get('b')?.runs, stats.get('c')?.runs]).toEqual([0, 0, 1]);
    expect(stats.get('c')?.rbi).toBe(1);
  });
});

/** Park-Miller, so a failing half-inning can be replayed from its seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

type Side = 'ours' | 'tracked' | 'untracked';

/** One random half-inning of legal plays, driven by the engine's own base state. */
function randomHalfInning(seed: number, side: Side) {
  const next = random(seed);
  const { rows, add } = log();
  const state = () => deriveGameState('g', rows, 'home');
  const pitcher = side === 'ours' ? { opponentPitcherId: 'p' } : { pitcherId: 'p' };

  for (let play = 1; play <= 40; play += 1) {
    const { outs, runnersOnBase: on } = state();
    if (outs >= 3) break;
    const runners = ([[on.first, 1], [on.second, 2], [on.third, 3]] as const).filter(([id]) => id !== null);
    const lead = runners[runners.length - 1];
    const roll = next();

    if (lead && next() < 0.25) {
      const [runnerId, base] = lead;
      const advance = (type: string, extra: Payload) => {
        add(type, { runnerId, fromBase: base, toBase: base + 1, ...extra });
        if (base === 3) add('score', { scoringPlayerId: runnerId, rbis: 0 });
      };
      if (roll < 0.15) add('caught_stealing', { runnerId, fromBase: base, toBase: base + 1 });
      else if (roll < 0.3) add('pickoff_attempt', { runnerId, base, outcome: 'out' });
      else if (roll < 0.4) add('rundown', { runnerId, startBase: base, outcome: 'out' });
      else if (roll < 0.5) add('baserunner_out', { runnerId, fromBase: base, ...pitcher });
      else if (roll < 0.65) {
        add('balk');
        if (on.third) add('score', { scoringPlayerId: on.third, rbis: 0 });
      } else if (roll < 0.75 && side === 'ours') {
        add('substitution', { substitutionType: 'pinch_runner', inPlayerId: `r${play}`, outPlayerId: runnerId });
      } else if (roll < 0.9) advance('stolen_base', { isOpponentRunner: side !== 'ours' });
      else advance('baserunner_advance', { reason: 'wild_pitch' });
      continue;
    }

    const batter = side === 'ours' ? { batterId: `b${play}` } : side === 'tracked' ? { opponentBatterId: `b${play}` } : {};
    const by = { ...batter, ...pitcher };
    const pitches = (count: number, outcome: string) => {
      for (let i = 0; i < count; i += 1) add('pitch_thrown', { ...by, outcome });
    };
    if (roll < 0.15) { pitches(4, 'ball'); add('walk', by); }
    else if (roll < 0.22) { pitches(1, 'hit_by_pitch'); add('hit_by_pitch', by); }
    else if (roll < 0.26) add('catcher_interference', by);
    else if (roll < 0.45) {
      pitches(1, 'in_play');
      add('hit', { ...by, hitType: ['single', 'double', 'triple', 'home_run'][Math.floor(next() * 4)] });
    } else if (roll < 0.52) { pitches(1, 'in_play'); add('field_error', { ...by, errorBy: 6 }); }
    else if (roll < 0.62) { pitches(3, 'swinging_strike'); add('strikeout', by); }
    else if (roll < 0.68) {
      pitches(3, 'swinging_strike');
      add('dropped_third_strike', { ...by, outcome: next() < 0.5 ? 'thrown_out' : 'reached_wild_pitch' });
    } else if (roll < 0.76 && runners[0] && outs < 2) {
      pitches(1, 'in_play');
      add('double_play', { ...by, runnerOutBase: runners[0][1], forcedRunnersAdvance: true });
    } else if (roll < 0.82 && on.third && outs < 2) { pitches(1, 'in_play'); add('sacrifice_fly', by); }
    else { pitches(1, 'in_play'); add('out', { ...by, outType: 'groundout' }); }
  }
  return { rows, final: state() };
}

describe.each<Side>(['ours', 'tracked', 'untracked'])('stats agree with the scoring engine (%s batting)', (side) => {
  it('should count the same outs, runs and pitches over 300 random half-innings', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const { rows, final } = randomHalfInning(seed * 7919, side);
      const line = pitcherLine(rows);
      const thrown = rows.filter((row) => row.eventType === 'pitch_thrown').length;
      expect({ seed, outs: line?.inningsPitchedOuts, runs: line?.runsAllowed, pitches: line?.totalPitches })
        .toEqual({ seed, outs: final.outs, runs: final.awayScore, pitches: thrown });

      if (side === 'ours') {
        const players = rows.flatMap(({ payload }) => {
          const { batterId, inPlayerId } = payload as unknown as { batterId?: string; inPlayerId?: string };
          return [batterId, inPlayerId].filter((id): id is string => !!id).map((id) => ({ id, firstName: '', lastName: '' }));
        });
        const runs = [...deriveBattingStats(rows, players).values()].reduce((sum, s) => sum + s.runs, 0);
        expect({ seed, runs }).toEqual({ seed, runs: final.awayScore });
      }
    }
  });
});
