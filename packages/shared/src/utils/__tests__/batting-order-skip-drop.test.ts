import {
  EventType,
  SubstitutionType,
  type GameEvent,
} from '../../types/game-event';
import {
  deriveActiveBattingOrder,
  lastBattingTurn,
  resolveBattingTurn,
  validateBatterSkip,
  type ActiveBattingSlot,
} from '../active-batting-order';
import { resolveDueBatter } from '../due-batter';
import { deriveGameState } from '../game-state';
import { derivePitchingStats } from '../pitching-stats';
import { deriveFieldingStats } from '../fielding-stats';
import { formatEventDescription } from '../format-event';

const nine: ActiveBattingSlot[] = Array.from({ length: 9 }, (_, i) => ({
  playerId: `p${i + 1}`,
  battingOrder: i + 1,
}));

// We are the away team: we bat in the top half.
const OPTS = { batsOnTop: true };

let seq = 0;
function ev(eventType: EventType, payload: Record<string, unknown> = {}, isTopOfInning = true): GameEvent {
  seq += 1;
  return {
    id: `e${seq}`,
    gameId: 'g1',
    sequenceNumber: seq,
    eventType,
    inning: 1,
    isTopOfInning,
    payload,
    occurredAt: '2026-12-02T12:00:00.000Z',
    createdBy: 'scorer',
    deviceId: 'web',
  };
}
const pa = (batterId?: string) => ev(EventType.OUT, { outType: 'groundout', ...(batterId ? { batterId } : {}) });
const drop = (playerId: string, position: number, isOpponentSubstitution = false) =>
  ev(EventType.SUBSTITUTION, {
    substitutionType: SubstitutionType.LINEUP_CONTRACTION,
    outPlayerId: playerId,
    battingOrderPosition: position,
    removedBattingOrderPosition: position,
    isOpponentSubstitution,
  });
const skip = (playerId: string, position: number) =>
  ev(EventType.BATTER_SKIPPED, { skippedPlayerId: playerId, battingOrderPosition: position });
const autoOut = (vacancyIndex: number) =>
  ev(EventType.AUTOMATIC_OUT, { vacancyIndex, fieldingSequence: [2], opponentPitcherId: 'their-p' });
const passVacancy = (vacancyIndex: number) => ev(EventType.BATTER_SKIPPED, { vacancyIndex });

beforeEach(() => {
  seq = 0;
});

describe('skipping a batter', () => {
  it('should move to the next batter and leave the skipped batter in the order', () => {
    const state = deriveActiveBattingOrder(nine, [pa(), skip('p2', 2)], OPTS);
    expect(state.nextBatterId).toBe('p3');
    expect(state.slots.map((s) => s.playerId)).toContain('p2');
  });

  it('should bring the skipped batter up again in his normal turn next time through', () => {
    const events = [skip('p1', 1), ...Array.from({ length: 8 }, () => pa())];
    expect(deriveActiveBattingOrder(nine, events, OPTS).nextBatterId).toBe('p1');
  });

  it('should only be allowed between plate appearances with fewer than three outs', () => {
    expect(validateBatterSkip({ betweenPlateAppearances: true, outs: 1, hasDueTurn: true })).toBeNull();
    expect(validateBatterSkip({ betweenPlateAppearances: false, outs: 1, hasDueTurn: true })).toMatch(/plate appearance/);
    expect(validateBatterSkip({ betweenPlateAppearances: true, outs: 3, hasDueTurn: true })).toMatch(/over/);
  });

  it('should not count as a plate appearance or an out', () => {
    const state = deriveGameState('g1', [ev(EventType.GAME_START), skip('p1', 1)], 'home');
    expect(state.outs).toBe(0);
    expect(state.completedTopHalfPAs).toBe(0);
  });
});

describe('dropping a batter', () => {
  it('should close the order up with no empty spot while nine or more remain', () => {
    const ten = [...nine, { playerId: 'p10', battingOrder: 10 }];
    const state = deriveActiveBattingOrder(ten, [drop('p4', 4)], OPTS);
    expect(state.slots).toHaveLength(9);
    expect(state.vacancyCount).toBe(0);
  });

  it('should leave one empty spot after the last active batter when the order drops below nine', () => {
    const events = [drop('p4', 4), ...Array.from({ length: 8 }, () => pa())];
    const state = deriveActiveBattingOrder(nine, events, OPTS);
    expect(state.vacancyCount).toBe(1);
    expect(state.dueVacancyIndex).toBe(0);
    expect(state.nextBatterId).toBeNull();
  });

  it('should leave one empty spot per drop below nine', () => {
    const events = [drop('p4', 4), drop('p5', 5), ...Array.from({ length: 7 }, () => pa())];
    const first = deriveActiveBattingOrder(nine, events, OPTS);
    expect(first.vacancyCount).toBe(2);
    expect(first.dueVacancyIndex).toBe(0);
    const second = deriveActiveBattingOrder(nine, [...events, autoOut(0)], OPTS);
    expect(second.dueVacancyIndex).toBe(1);
    const back = deriveActiveBattingOrder(nine, [...events, autoOut(0), passVacancy(1)], OPTS);
    expect(back.dueVacancyIndex).toBeNull();
    expect(back.nextBatterId).toBe('p1');
  });

  it('should make the empty spot due at once when the due last batter is dropped', () => {
    const events = [...Array.from({ length: 8 }, () => pa()), drop('p9', 9)];
    const state = deriveActiveBattingOrder(nine, events, OPTS);
    expect(state.dueVacancyIndex).toBe(0);
  });

  it('should make the next batter due when a due batter in the middle is dropped', () => {
    const state = deriveActiveBattingOrder(nine, [pa(), drop('p2', 2)], OPTS);
    expect(state.nextBatterId).toBe('p3');
  });

  it('should not create empty spots for an order that started short and was never dropped', () => {
    const eight = nine.slice(0, 8);
    const state = deriveActiveBattingOrder(eight, Array.from({ length: 8 }, () => pa()), OPTS);
    expect(state.vacancyCount).toBe(0);
    expect(state.nextBatterId).toBe('p1');
  });

  it('should not create an empty spot when an order that started short loses a batter', () => {
    const eight = nine.slice(0, 8);
    expect(deriveActiveBattingOrder(eight, [drop('p4', 4)], OPTS).vacancyCount).toBe(0);
  });

  it('should let a batter added later fill the empty spot', () => {
    const events = [
      drop('p4', 4),
      ...Array.from({ length: 8 }, () => pa()),
      ev(EventType.SUBSTITUTION, { substitutionType: SubstitutionType.LINEUP_EXTENSION, inPlayerId: 'late', battingOrderPosition: 10 }),
    ];
    const state = deriveActiveBattingOrder(nine, events, OPTS);
    expect(state.vacancyCount).toBe(0);
    expect(state.nextBatterId).toBe('late');
  });

  it('should keep the opponent order apart from ours', () => {
    const state = deriveActiveBattingOrder(nine, [drop('p4', 4, true)], OPTS);
    expect(state.slots).toHaveLength(9);
    const theirs = deriveActiveBattingOrder(nine, [drop('p4', 4, true)], { batsOnTop: false, forOpponent: true });
    expect(theirs.vacancyCount).toBe(1);
  });
});

describe('resolveBattingTurn', () => {
  // The mobile scorer's resolution: replayed order once empty spots exist,
  // else rotation from the last batter (or a skipped batter's) slot.
  const turnFor = (events: GameEvent[], lastBatterOrder: number | null, completedPAs = 0) =>
    resolveBattingTurn({
      order: deriveActiveBattingOrder(nine, events, OPTS),
      completedTeamPAs: completedPAs,
      lastBatterOrder,
      lastTurn: lastBattingTurn(events, OPTS),
    });

  it('should put the empty spot up after the last active batter', () => {
    const events = [drop('p4', 4), ...Array.from({ length: 8 }, () => pa())];
    expect(turnFor(events, 9, 8)).toEqual({ kind: 'vacancy', index: 0 });
  });

  it('should go back to the top after the last empty spot instead of asking', () => {
    const events = [drop('p4', 4), ...Array.from({ length: 8 }, () => pa()), passVacancy(0)];
    expect(turnFor(events, 9, 8)).toMatchObject({ kind: 'due', playerId: 'p1' });
  });

  it('should agree with the replayed order when the due batter is dropped after the last batter', () => {
    // p9 has just batted, so p1 leads off; dropping him hands the turn to p2.
    const events = [...Array.from({ length: 9 }, () => pa()), drop('p1', 1)];
    const order = deriveActiveBattingOrder(nine, events, OPTS);
    expect(order.nextBatterId).toBe('p2');
    expect(order.vacancyCount).toBe(1);
    expect(turnFor(events, 9, 9)).toMatchObject({ kind: 'due', playerId: 'p2' });
  });

  it('should make a batter added after a passed empty spot due', () => {
    const events = [
      drop('p4', 4),
      drop('p5', 5),
      ...Array.from({ length: 7 }, () => pa()),
      passVacancy(0),
      ev(EventType.SUBSTITUTION, { substitutionType: SubstitutionType.LINEUP_EXTENSION, inPlayerId: 'late', battingOrderPosition: 10 }),
    ];
    expect(turnFor(events, 9, 7)).toMatchObject({ kind: 'due', playerId: 'late' });
  });

  it('should rotate from a skipped batter the scorer anchors on', () => {
    expect(turnFor([skip('p1', 1)], null)).toMatchObject({ kind: 'due', playerId: 'p2' });
  });

  it('should keep asking who is up when a short order turns over with no drops', () => {
    expect(resolveDueBatter(nine.slice(0, 8), 8, 8)).toMatchObject({ kind: 'ask' });
  });
});

describe('the replayed order', () => {
  it('should rotate from whoever actually batted when he holds a slot', () => {
    const state = deriveActiveBattingOrder(nine, [pa('p5')], OPTS);
    expect(state.nextBatterId).toBe('p6');
  });
});

describe('lastBattingTurn', () => {
  it('should report the latest skip, empty spot or plate appearance of the batting side', () => {
    expect(lastBattingTurn([pa(), skip('p2', 2)], OPTS)).toMatchObject({ kind: 'skip', battingOrder: 2 });
    expect(lastBattingTurn([autoOut(0)], OPTS)).toMatchObject({ kind: 'vacancy', index: 0 });
    expect(lastBattingTurn([passVacancy(1), pa()], OPTS)).toMatchObject({ kind: 'plate_appearance' });
    expect(lastBattingTurn([ev(EventType.OUT, {}, false)], OPTS)).toBeNull();
  });
});

describe('automatic out', () => {
  // The opponent bats in the bottom half; we field.
  const homeAuto = () =>
    ev(EventType.AUTOMATIC_OUT, { vacancyIndex: 0, fieldingSequence: [2], pitcherId: 'our-p' }, false);

  it('should add an out without a plate appearance', () => {
    const state = deriveGameState('g1', [ev(EventType.GAME_START), ev(EventType.INNING_CHANGE), homeAuto()], 'home');
    expect(state.outs).toBe(1);
    expect(state.completedBottomHalfPAs).toBe(0);
  });

  it('should count toward the pitcher innings pitched', () => {
    const stats = derivePitchingStats([ev(EventType.GAME_START), homeAuto()], [{ id: 'our-p', firstName: 'A', lastName: 'B' }]);
    expect(stats.get('our-p')?.inningsPitchedOuts).toBe(1);
    expect(stats.get('our-p')?.totalPAs ?? 0).toBe(0);
  });

  it('should credit the catcher with a putout', () => {
    const stats = deriveFieldingStats(
      [homeAuto()],
      [{ id: 'catcher', firstName: 'C', lastName: 'D' }],
      new Map([['g1', { isHome: false, startingPositions: new Map([[2, 'catcher']]) }]]),
    );
    expect(stats.get('catcher')?.putouts).toBe(1);
  });

  it('should describe itself in the play feed', () => {
    expect(formatEventDescription(homeAuto(), () => '—')).toMatch(/Automatic out/);
    expect(formatEventDescription(passVacancy(0), () => '—')).toMatch(/Empty lineup spot passed/);
    expect(formatEventDescription(skip('p2', 2), () => 'Sam')).toBe('Sam skipped');
  });
});
