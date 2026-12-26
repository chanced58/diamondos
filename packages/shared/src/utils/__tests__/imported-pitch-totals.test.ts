import { EventType, PitchOutcome } from '../../types/game-event';
import { mergePitchingStats } from '../league-game-result';
import { battersFacedTotal, derivePitchingStats, formatPitchesThrown, pitchDetailScope, pitchesThrown } from '../pitching-stats';
import { formatPitchesThrownTotal, pitchingTotals, seasonPitchingValue } from '../season-stat-columns';

const players = [{ id: 'ace', firstName: 'Ace', lastName: 'Adams' }];

function importedLine(gameId: string, pitches: number, battersFaced: number | null) {
  return {
    game_id: gameId, sequence_number: 1, event_type: EventType.IMPORTED_PLAYER_LINE, inning: 1, is_top_of_inning: true,
    payload: { playerId: 'ace', pitching: { pitches, battersFaced, outs: 18, h: 4, r: 2, er: 1, bb: 2, so: 7, hbp: 0, wp: 0 } },
  };
}

/** One batter, two pitches: a strike then a ball. */
const scored = [PitchOutcome.CALLED_STRIKE, PitchOutcome.BALL].map((outcome, i) => ({
  game_id: 'live', sequence_number: i + 1, event_type: EventType.PITCH_THROWN, inning: 1, is_top_of_inning: true,
  payload: { pitcherId: 'ace', opponentBatterId: 'opp', outcome },
}));

const derive = (events: unknown[]) => derivePitchingStats(events as never, players).get('ace')!;

describe('season pitch totals with imported games', () => {
  it('should add imported pitches and batters faced to the totals but not to strike percentage', () => {
    const stats = derive([...scored, importedLine('g1', 88, 24), importedLine('g2', 70, 20)]);
    expect(stats.totalPitches).toBe(2);
    expect(pitchesThrown(stats)).toBe(160);
    expect(battersFacedTotal(stats)).toBe(45);
    expect(stats.strikePercentage).toBe(0.5);
    expect(seasonPitchingValue(stats, 'totalPitches')).toBe(160);
    expect(seasonPitchingValue(stats, 'strikePercentage')).toBe(0.5);
  });

  it('should leave pitch rates unknown, not 0, when every game was imported', () => {
    const stats = derive([importedLine('g1', 88, 24)]);
    expect(pitchesThrown(stats)).toBe(88);
    expect(stats.strikePercentage).toBeNaN();
    expect(stats.firstPitchStrikePercentage).toBeNaN();
    expect(stats.threeBallCountPercentage).toBeNaN();
    expect(stats.threeZeroCountPercentage).toBeNaN();
  });

  it.each([null, 0])('should not know batters faced when an import left it out (%s)', (missing) => {
    expect(battersFacedTotal(derive([...scored, importedLine('g1', 88, missing)]))).toBeUndefined();
  });

  it('should change nothing for a pitcher with no imported game', () => {
    const stats = derive(scored);
    expect(stats).not.toHaveProperty('importedPitches');
    expect(stats).not.toHaveProperty('importedBattersFaced');
    expect([pitchesThrown(stats), battersFacedTotal(stats)]).toEqual([2, 1]);
  });

  it('should total a staff with imported pitches, keeping its strike percentage to scored pitches', () => {
    const totals = pitchingTotals([derive(scored), derive([importedLine('g1', 88, 24)])]);
    expect(totals.totalPitches).toBe(90);
    expect(totals.strikePercentage).toBe(0.5);
  });

  it('should keep imported counts when two lines are merged', () => {
    const imported = derive([importedLine('g1', 88, 24)]);
    expect(pitchesThrown(mergePitchingStats(derive(scored), imported))).toBe(90);
    expect(pitchesThrown(mergePitchingStats(imported, imported))).toBe(176);
    expect(battersFacedTotal(mergePitchingStats(imported, derive([importedLine('g2', 5, null)])))).toBeUndefined();
    expect(mergePitchingStats(derive(scored), derive(scored))).not.toHaveProperty('importedPitches');
  });

  it('should mark a total as a minimum when an import had no pitch count', () => {
    const partial = derive([...scored, importedLine('g1', 0, 24)]);
    const complete = derive([importedLine('g2', 88, 24)]);
    expect(formatPitchesThrown(partial)).toBe('2+');
    expect(formatPitchesThrown(complete)).toBe('88');
    expect(formatPitchesThrown(derive([importedLine('g1', 0, 24)]))).toBe('---');
    expect(formatPitchesThrown(mergePitchingStats(complete, partial))).toBe('90+');
    expect(formatPitchesThrownTotal([complete, partial])).toBe('90+');
    expect(formatPitchesThrownTotal([complete, complete])).toBe('176');
  });

  it('should say which pitches the strike and ball counts cover', () => {
    expect(pitchDetailScope(derive(scored))).toBe('all');
    expect(pitchDetailScope(derive([...scored, importedLine('g1', 88, 24)]))).toBe('scored');
    expect(pitchDetailScope(derive([importedLine('g1', 88, 24)]))).toBe('none');
  });
});
