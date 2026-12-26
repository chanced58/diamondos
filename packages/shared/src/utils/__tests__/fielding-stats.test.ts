import {
  deriveFieldingStats,
  POSITION_PLACEHOLDER_PREFIX,
  type FieldingLineupContext,
} from '../fielding-stats';
import { EventType } from '../../types/game-event';

type Evt = {
  game_id: string;
  sequence_number: number;
  event_type: string;
  payload: Record<string, unknown>;
  is_top_of_inning: boolean;
};

const GAME = 'g1';
let seq = 0;
const e = (event_type: string, payload: Record<string, unknown>, isTop = true): Evt => ({
  game_id: GAME,
  sequence_number: seq++,
  event_type,
  payload,
  is_top_of_inning: isTop,
});
const resetSeq = () => { seq = 0; };

const players = [
  { id: 'p-p', firstName: 'Paul', lastName: 'Pitcher' },       // position 1
  { id: 'p-c', firstName: 'Carl', lastName: 'Catcher' },       // position 2
  { id: 'p-1b', firstName: 'Frank', lastName: 'First' },       // position 3
  { id: 'p-2b', firstName: 'Sam', lastName: 'Second' },        // position 4
  { id: 'p-3b', firstName: 'Thad', lastName: 'Third' },        // position 5
  { id: 'p-ss', firstName: 'Steve', lastName: 'Short' },       // position 6
  { id: 'p-lf', firstName: 'Luke', lastName: 'Left' },         // position 7
  { id: 'p-cf', firstName: 'Chris', lastName: 'Center' },      // position 8
  { id: 'p-rf', firstName: 'Rob', lastName: 'Right' },         // position 9
  { id: 'p-sub', firstName: 'Subby', lastName: 'McSub' },
];

// We're the home team, so defense is the TOP of each inning.
const ourAlignment: FieldingLineupContext = {
  isHome: true,
  startingPositions: new Map<number, string>([
    [1, 'p-p'], [2, 'p-c'], [3, 'p-1b'], [4, 'p-2b'], [5, 'p-3b'],
    [6, 'p-ss'], [7, 'p-lf'], [8, 'p-cf'], [9, 'p-rf'],
  ]),
};

const ctxMap = () => new Map([[GAME, ourAlignment]]);

describe('deriveFieldingStats — simple out', () => {
  beforeEach(resetSeq);

  it('credits the last position in fieldingSequence with a putout and the rest with assists', () => {
    const events: Evt[] = [
      e(EventType.OUT, { outType: 'groundout', fieldingSequence: [6, 4, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-ss')!.assists).toBe(1);
    expect(stats.get('p-2b')!.assists).toBe(1);
    expect(stats.get('p-1b')!.putouts).toBe(1);
    expect(stats.get('p-1b')!.assists).toBe(0);
  });

  it('credits an unassisted putout (single-position fieldingSequence) correctly', () => {
    const events: Evt[] = [
      e(EventType.OUT, { outType: 'flyout', fieldingSequence: [8] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-cf')!.putouts).toBe(1);
    expect(stats.get('p-cf')!.assists).toBe(0);
  });
});

describe('deriveFieldingStats — FIELD_ERROR', () => {
  beforeEach(resetSeq);

  it('charges the errorBy position with an error', () => {
    const events: Evt[] = [
      e(EventType.FIELD_ERROR, { errorBy: 6 }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-ss')!.errors).toBe(1);
  });
});

describe('deriveFieldingStats — runner advance on an error', () => {
  beforeEach(resetSeq);

  it('charges errorBy on a runner advance on an error', () => {
    const events: Evt[] = [
      e(EventType.BASERUNNER_ADVANCE, { runnerId: 'r1', fromBase: 1, toBase: 2, reason: 'error', errorBy: 6 }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-ss')!.errors).toBe(1);
  });

  it('charges no error on a wild-pitch advance', () => {
    const events: Evt[] = [
      e(EventType.BASERUNNER_ADVANCE, { runnerId: 'r1', fromBase: 1, toBase: 2, reason: 'wild_pitch' }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-ss')?.errors ?? 0).toBe(0);
  });
});

describe('deriveFieldingStats — DROPPED_THIRD_STRIKE', () => {
  beforeEach(resetSeq);

  it('credits fielders on a thrown_out D3K using the fieldingSequence', () => {
    const events: Evt[] = [
      e(EventType.DROPPED_THIRD_STRIKE, {
        outcome: 'thrown_out',
        fieldingSequence: [2, 3],
      }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-c')!.assists).toBe(1);
    expect(stats.get('p-1b')!.putouts).toBe(1);
  });

  it('charges an error on reached_on_error D3K', () => {
    const events: Evt[] = [
      e(EventType.DROPPED_THIRD_STRIKE, {
        outcome: 'reached_on_error',
        errorBy: 2,
      }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-c')!.errors).toBe(1);
  });
});

describe('deriveFieldingStats — DOUBLE_PLAY / TRIPLE_PLAY', () => {
  beforeEach(resetSeq);

  it('credits two putouts on a 6-4-3 double play', () => {
    const events: Evt[] = [
      e(EventType.DOUBLE_PLAY, { fieldingSequence: [6, 4, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    // 6 = assist (throws to 4), 4 = PO + A (gets force at 2nd, throws to 1st), 3 = PO
    expect(stats.get('p-ss')!.assists).toBe(1);
    expect(stats.get('p-2b')!.putouts).toBe(1);
    expect(stats.get('p-2b')!.assists).toBe(1);
    expect(stats.get('p-1b')!.putouts).toBe(1);
  });

  // The first baseman takes the throw, tags a runner and steps on the bag.
  it('credits no assist to a fielder making two putouts in a row', () => {
    const events: Evt[] = [e(EventType.DOUBLE_PLAY, { fieldingSequence: [6, 3, 3] }, true)];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-ss')).toMatchObject({ putouts: 0, assists: 1 });
    expect(stats.get('p-1b')).toMatchObject({ putouts: 2, assists: 0 });
  });

  it('credits an unassisted double play with two putouts and no assist', () => {
    const events: Evt[] = [e(EventType.DOUBLE_PLAY, { fieldingSequence: [3, 3] }, true)];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-1b')).toMatchObject({ putouts: 2, assists: 0 });
  });

  it('still credits the assist when the ball comes back to the fielder who threw it (3-6-3)', () => {
    const events: Evt[] = [e(EventType.DOUBLE_PLAY, { fieldingSequence: [3, 6, 3] }, true)];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-1b')).toMatchObject({ putouts: 1, assists: 1 });
    expect(stats.get('p-ss')).toMatchObject({ putouts: 1, assists: 1 });
  });

  it('credits three putouts on a 5-4-3 triple play', () => {
    const events: Evt[] = [
      e(EventType.TRIPLE_PLAY, { fieldingSequence: [5, 4, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    // 5 = PO + A (stepped on 3rd, throws to 4), 4 = PO + A, 3 = PO
    expect(stats.get('p-3b')!.putouts).toBe(1);
    expect(stats.get('p-3b')!.assists).toBe(1);
    expect(stats.get('p-2b')!.putouts).toBe(1);
    expect(stats.get('p-2b')!.assists).toBe(1);
    expect(stats.get('p-1b')!.putouts).toBe(1);
  });
});

describe('deriveFieldingStats — CAUGHT_STEALING', () => {
  beforeEach(resetSeq);

  it('credits the catcher and fielder receiving the throw', () => {
    const events: Evt[] = [
      e('caught_stealing', {
        runnerId: 'runner1',
        fromBase: 1,
        toBase: 2,
        fieldingSequence: [2, 4],
      }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-c')!.assists).toBe(1);
    expect(stats.get('p-2b')!.putouts).toBe(1);
  });
});

describe('deriveFieldingStats — defensive half-inning filter', () => {
  beforeEach(resetSeq);

  it('ignores events during our batting half-inning (we are home, so bottom is our bat)', () => {
    const events: Evt[] = [
      // Bottom of inning — we're batting, NOT fielding
      e(EventType.OUT, { outType: 'groundout', fieldingSequence: [6, 3] }, false),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    // Starters are seeded with gamesAppeared=1 regardless of half-inning,
    // but no PO/A/E should be credited for events during our bat.
    const totalChances = Array.from(stats.values()).reduce(
      (sum, s) => sum + s.putouts + s.assists + s.errors,
      0,
    );
    expect(totalChances).toBe(0);
  });

  it('credits events during our fielding half-inning when we are the visitor (top = bat)', () => {
    const visitorAlignment: FieldingLineupContext = {
      isHome: false,
      startingPositions: new Map<number, string>([[6, 'p-ss'], [3, 'p-1b']]),
    };
    const events: Evt[] = [
      e(EventType.OUT, { outType: 'groundout', fieldingSequence: [6, 3] }, false),
      e(EventType.OUT, { outType: 'groundout', fieldingSequence: [6, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, new Map([[GAME, visitorAlignment]]));
    expect(stats.get('p-1b')!.putouts).toBe(1);
    expect(stats.get('p-ss')!.assists).toBe(1);
  });
});

describe('deriveFieldingStats — starter gamesAppeared', () => {
  beforeEach(resetSeq);

  it('marks every starter as appeared even when they record no PO/A/E', () => {
    // No fielding events at all — starters should still all have gamesAppeared=1.
    const stats = deriveFieldingStats([], players, ctxMap());
    for (const pid of ['p-p', 'p-c', 'p-1b', 'p-2b', 'p-3b', 'p-ss', 'p-lf', 'p-cf', 'p-rf']) {
      expect(stats.get(pid)?.gamesAppeared).toBe(1);
    }
    // The substitute never entered the game.
    expect(stats.get('p-sub')).toBeUndefined();
  });
});

describe('deriveFieldingStats — position tracking across substitutions', () => {
  beforeEach(resetSeq);

  it('uses the new fielder for their position after a defensive substitution', () => {
    const events: Evt[] = [
      e('substitution', {
        inPlayerId: 'p-sub',
        outPlayerId: 'p-ss',
        substitutionType: 'defensive',
        newPosition: 'SS',
      }, true),
      e(EventType.OUT, { outType: 'groundout', fieldingSequence: [6, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-sub')!.assists).toBe(1);
    expect(stats.get('p-ss')?.assists ?? 0).toBe(0);
  });

  it('ignores opponent substitutions so our position map is not overwritten', () => {
    const events: Evt[] = [
      e('substitution', {
        inPlayerId: 'opp-sub',
        outPlayerId: 'p-ss',
        substitutionType: 'defensive',
        newPosition: 'SS',
        isOpponentSubstitution: true,
      }, true),
      e(EventType.OUT, { outType: 'groundout', fieldingSequence: [6, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    // Our SS keeps the assist because opponent sub never touched our map.
    expect(stats.get('p-ss')!.assists).toBe(1);
    // Opponent player was never introduced — no stats row should exist.
    expect(stats.get('opp-sub')).toBeUndefined();
  });

  it('accepts long-form position names like "Shortstop" via normalization', () => {
    const events: Evt[] = [
      e('substitution', {
        inPlayerId: 'p-sub',
        outPlayerId: 'p-ss',
        substitutionType: 'defensive',
        newPosition: 'Shortstop',
      }, true),
      e(EventType.OUT, { outType: 'groundout', fieldingSequence: [6, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-sub')!.assists).toBe(1);
  });

  it('rotates the pitcher position on PITCHING_CHANGE', () => {
    const events: Evt[] = [
      e('pitching_change', { newPitcherId: 'p-sub', outgoingPitcherId: 'p-p' }, true),
      e(EventType.OUT, { outType: 'comeback', fieldingSequence: [1, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-sub')!.assists).toBe(1);
    expect(stats.get('p-p')?.assists ?? 0).toBe(0);
  });
});

describe('deriveFieldingStats — STRIKEOUT and sacrifice handling', () => {
  beforeEach(resetSeq);

  it('credits the catcher with a putout on a strikeout', () => {
    const events: Evt[] = [
      e(EventType.STRIKEOUT, { batterId: 'opp-b1' }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-c')!.putouts).toBe(1);
  });

  it('credits sacrifice bunt fielders like a regular out', () => {
    const events: Evt[] = [
      e(EventType.SACRIFICE_BUNT, { fieldingSequence: [1, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-p')!.assists).toBe(1);
    expect(stats.get('p-1b')!.putouts).toBe(1);
  });
});

describe('deriveFieldingStats — defensive placeholders', () => {
  beforeEach(resetSeq);

  // When a coach hasn't assigned a player at a defensive position (only the
  // pitcher is required), errors and fielding plays charged to that position
  // should still surface in the stats table as a synthetic "Position X" row,
  // not vanish silently as they did before.
  const pitcherOnlyAlignment: FieldingLineupContext = {
    isHome: true,
    startingPositions: new Map<number, string>([[1, 'p-p']]),
  };
  const placeholderCtx = () => new Map([[GAME, pitcherOnlyAlignment]]);

  it('charges an error to a synthetic position row when no player is assigned', () => {
    const events: Evt[] = [
      e(EventType.FIELD_ERROR, { errorBy: 5 }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, placeholderCtx());
    const row = stats.get(`${POSITION_PLACEHOLDER_PREFIX}5`);
    expect(row).toBeDefined();
    expect(row!.errors).toBe(1);
    expect(row!.playerName).toBe('Position 3B');
  });

  it('seeds gamesAppeared for every non-pitcher position without a player', () => {
    // No events at all — placeholders should still appear with zero chances.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats([] as any, players, placeholderCtx());
    for (let pos = 2; pos <= 9; pos++) {
      const row = stats.get(`${POSITION_PLACEHOLDER_PREFIX}${pos}`);
      expect(row).toBeDefined();
      expect(row!.gamesAppeared).toBe(1);
    }
    // Pitcher (real player) also seeded; no __POS__1 placeholder.
    expect(stats.get('p-p')!.gamesAppeared).toBe(1);
    expect(stats.get(`${POSITION_PLACEHOLDER_PREFIX}1`)).toBeUndefined();
  });

  it('does NOT mint a placeholder for out-of-range position numbers', () => {
    // A malformed event with errorBy: 10 (or any value outside 1-9) shouldn't
    // create a bogus __POS__10 row. Guards against scorer typos and stale
    // payloads from older client versions.
    const events: Evt[] = [
      e(EventType.FIELD_ERROR, { errorBy: 10 }, true),
      e(EventType.FIELD_ERROR, { errorBy: 0 }, true),
      e(EventType.FIELD_ERROR, { errorBy: -1 }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, placeholderCtx());
    expect(stats.get(`${POSITION_PLACEHOLDER_PREFIX}10`)).toBeUndefined();
    expect(stats.get(`${POSITION_PLACEHOLDER_PREFIX}0`)).toBeUndefined();
    expect(stats.get(`${POSITION_PLACEHOLDER_PREFIX}-1`)).toBeUndefined();
  });

  it('does NOT mint a placeholder for the pitcher position when no player is set', () => {
    // Strip the pitcher too — malformed alignment. The error at position 1
    // must be ignored, not charged to a synthetic "Position P" row, because
    // pitcher stats must always reference a real player_id (pitch counts).
    const noPitcher: FieldingLineupContext = {
      isHome: true,
      startingPositions: new Map<number, string>(),
    };
    const events: Evt[] = [
      e(EventType.FIELD_ERROR, { errorBy: 1 }, true),
    ];
    const stats = deriveFieldingStats(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      events as any,
      players,
      new Map([[GAME, noPitcher]]),
    );
    expect(stats.get(`${POSITION_PLACEHOLDER_PREFIX}1`)).toBeUndefined();
  });

  it('credits a fielding sequence touching an empty position to a placeholder row', () => {
    // 6-4-3 DP where only the pitcher exists; SS, 2B, 1B all unassigned.
    const events: Evt[] = [
      e(EventType.DOUBLE_PLAY, { fieldingSequence: [6, 4, 3] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, placeholderCtx());
    expect(stats.get(`${POSITION_PLACEHOLDER_PREFIX}6`)!.assists).toBe(1);
    expect(stats.get(`${POSITION_PLACEHOLDER_PREFIX}4`)!.putouts).toBe(1);
    expect(stats.get(`${POSITION_PLACEHOLDER_PREFIX}3`)!.putouts).toBe(1);
  });
});

describe('deriveFieldingStats — derived fieldingPct', () => {
  beforeEach(resetSeq);

  it('computes fieldingPct = (PO + A) / (PO + A + E)', () => {
    const events: Evt[] = [
      // p-ss: 2 assists + 1 error
      e(EventType.OUT, { outType: 'groundout', fieldingSequence: [6, 3] }, true),
      e(EventType.OUT, { outType: 'groundout', fieldingSequence: [6, 3] }, true),
      e(EventType.FIELD_ERROR, { errorBy: 6 }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    const ss = stats.get('p-ss')!;
    expect(ss.putouts).toBe(0);
    expect(ss.assists).toBe(2);
    expect(ss.errors).toBe(1);
    expect(ss.fieldingPct).toBeCloseTo(2 / 3, 5);
  });
});

describe('deriveFieldingStats — first fielder recorded on a hit', () => {
  beforeEach(resetSeq);

  it('should credit no putout or assist for the fielder who picked up a hit', () => {
    const events: Evt[] = [
      e(EventType.HIT, { hitType: 'single', sprayX: 0.5, sprayY: 0.9, fieldingSequence: [8] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-cf')?.putouts ?? 0).toBe(0);
    expect(stats.get('p-cf')?.assists ?? 0).toBe(0);
  });

  it('should give the same totals for a hit with and without its first fielder', () => {
    const statsFor = (extra: Record<string, unknown>) => {
      resetSeq();
      const events: Evt[] = [e(EventType.HIT, { hitType: 'single', ...extra }, true)];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return deriveFieldingStats(events as any, players, ctxMap());
    };
    const withFielder = statsFor({ fieldingSequence: [6] });
    expect(withFielder).toEqual(statsFor({}));
    expect(withFielder.get('p-ss')).toMatchObject({ putouts: 0, assists: 0, errors: 0 });
  });
});

describe('deriveFieldingStats — BASERUNNER_OUT (runner thrown out on a play)', () => {
  beforeEach(resetSeq);

  it('should credit the relay: putout to the last fielder, assists to the rest', () => {
    const events: Evt[] = [
      e(EventType.BASERUNNER_OUT, { runnerId: 'runner1', fromBase: 1, fieldingSequence: [8, 6, 2] }, true),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-c')?.putouts).toBe(1);
    expect(stats.get('p-cf')?.assists).toBe(1);
    expect(stats.get('p-ss')?.assists).toBe(1);
  });

  it('should credit no one when the scorer skipped the sequence', () => {
    const events: Evt[] = [e(EventType.BASERUNNER_OUT, { runnerId: 'runner1', fromBase: 1 }, true)];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    const total = [...stats.values()].reduce((n, s) => n + s.putouts + s.assists, 0);
    expect(total).toBe(0);
  });

  it('should not credit our fielders for a runner out while we are batting', () => {
    const events: Evt[] = [
      e(EventType.BASERUNNER_OUT, { runnerId: 'p-lf', fromBase: 1, fieldingSequence: [8, 6, 2] }, false),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = deriveFieldingStats(events as any, players, ctxMap());
    expect(stats.get('p-c')?.putouts ?? 0).toBe(0);
  });
});
