import { EventType, type GameEvent } from '@baseball/shared';
import { currentOpponentPitcherId } from '../opponent-pitcher';

const slots = [
  { opponentPlayerRemoteId: 'opp-1', startingPosition: 'catcher' },
  { opponentPlayerRemoteId: 'opp-p', startingPosition: 'pitcher' },
];

function event(eventType: EventType, sequenceNumber: number, payload: Record<string, unknown>): GameEvent {
  return {
    id: `e${sequenceNumber}`,
    gameId: 'g1',
    sequenceNumber,
    eventType,
    inning: 3,
    isTopOfInning: true,
    payload,
    occurredAt: '2026-01-01T12:00:00.000Z',
    createdBy: 'u1',
    deviceId: 'd1',
  } as GameEvent;
}

function change(sequenceNumber: number, payload: Record<string, unknown>): GameEvent {
  return event(EventType.PITCHING_CHANGE, sequenceNumber, payload);
}

function start(payload: Record<string, unknown>): GameEvent {
  return event(EventType.GAME_START, 1, payload);
}

describe('currentOpponentPitcherId', () => {
  it('should use the opponent lineup\'s pitcher', () => {
    expect(currentOpponentPitcherId(slots, [], true)).toBe('opp-p');
  });

  it('should accept the P abbreviation the web lineup writes', () => {
    expect(
      currentOpponentPitcherId([{ opponentPlayerRemoteId: 'opp-9', startingPosition: 'P' }], [], true),
    ).toBe('opp-9');
  });

  it('should be null when no slot is the pitcher and no change was recorded', () => {
    expect(currentOpponentPitcherId([slots[0]], [], true)).toBeNull();
  });

  it('should switch after an opponent pitching change', () => {
    const events = [change(5, { newPitcherId: 'opp-relief', isOpponentChange: true })];
    expect(currentOpponentPitcherId(slots, events, true)).toBe('opp-relief');
  });

  it('should take the latest of several opponent changes regardless of array order', () => {
    const events = [
      change(9, { newPitcherId: 'opp-third', isOpponentChange: true }),
      change(5, { newPitcherId: 'opp-relief', isOpponentChange: true }),
    ];
    expect(currentOpponentPitcherId(slots, events, true)).toBe('opp-third');
  });

  it('should ignore our own pitching changes', () => {
    const events = [change(5, { newPitcherId: 'ours', isOpponentChange: false }), change(6, { newPitcherId: 'ours-2' })];
    expect(currentOpponentPitcherId(slots, events, true)).toBe('opp-p');
  });

  it('should name the pitcher from a change when the lineup has none', () => {
    const events = [change(5, { newPitcherId: 'opp-relief', isOpponentChange: true })];
    expect(currentOpponentPitcherId([slots[0]], events, true)).toBe('opp-relief');
  });

  it("should start from the starter GAME_START records on their side when we are home", () => {
    const events = [start({ homeLineupPitcherId: 'ours', awayLineupPitcherId: 'opp-starter' })];
    expect(currentOpponentPitcherId(slots, events, true)).toBe('opp-starter');
  });

  it("should read the home side's starter when we are away", () => {
    const events = [start({ awayLineupPitcherId: 'ours', homeLineupPitcherId: 'opp-starter' })];
    expect(currentOpponentPitcherId(slots, events, false)).toBe('opp-starter');
  });

  it("should fall back to the lineup's P when GAME_START records only our pitcher", () => {
    const events = [start({ homeLineupPitcherId: 'ours' })];
    expect(currentOpponentPitcherId(slots, events, true)).toBe('opp-p');
  });

  it('should let an opponent pitching change replace the recorded starter', () => {
    const events = [
      start({ homeLineupPitcherId: 'ours', awayLineupPitcherId: 'opp-starter' }),
      change(5, { newPitcherId: 'opp-relief', isOpponentChange: true }),
    ];
    expect(currentOpponentPitcherId(slots, events, true)).toBe('opp-relief');
  });
});
