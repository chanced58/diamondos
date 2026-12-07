import { getStatValue, isOptionalStat, lineRecordsStat, readStatValue } from '../stat-value';

describe('getStatValue', () => {
  it('reads a top-level numeric field', () => {
    expect(getStatValue({ avg: 0.351 }, 'avg')).toBe(0.351);
  });
  it('reads a dot-pathed nested field', () => {
    expect(getStatValue({ a: { b: 5 } }, 'a.b')).toBe(5);
  });
  it('returns 0 for a missing field or null stats', () => {
    expect(getStatValue({ avg: 0.3 }, 'obp')).toBe(0);
    expect(getStatValue(null, 'avg')).toBe(0);
    expect(getStatValue('not-an-object', 'avg')).toBe(0);
  });
});

describe('readStatValue', () => {
  it('should read extra-base hits only from the recorded count, never from zero-filled parts', () => {
    expect(readStatValue({ extraBaseHits: 6, doubles: 3 }, 'extraBaseHits')).toBe(6);
    expect(readStatValue({ doubles: 0, triples: 0, homeRuns: 1 }, 'extraBaseHits')).toBeNull();
  });

  it('should divide strikeouts by walks for K/BB', () => {
    expect(readStatValue({ pitchingStrikeouts: 20, walksAllowed: 8 }, 'strikeoutWalkRatio')).toBe(2.5);
  });

  it('should give no K/BB without walks, or when walks or strikeouts are not recorded', () => {
    expect(readStatValue({ pitchingStrikeouts: 20, walksAllowed: 0 }, 'strikeoutWalkRatio')).toBeNull();
    expect(readStatValue({ pitchingStrikeouts: 20 }, 'strikeoutWalkRatio')).toBeNull();
    // An import without a K column still carries a zero-filled strikeoutsP.
    expect(readStatValue({ strikeoutsP: 0, walksAllowed: 3 }, 'strikeoutWalkRatio')).toBeNull();
  });

  it('should give null for a stat the line does not record', () => {
    expect(readStatValue({ avg: 0.3 }, 'wins')).toBeNull();
    expect(readStatValue({ wins: 0 }, 'wins')).toBe(0);
  });
});

describe('isOptionalStat / lineRecordsStat', () => {
  it('should treat stats resting on counts only some sources record as optional', () => {
    expect(isOptionalStat('wins')).toBe(true);
    expect(isOptionalStat('stolenBases')).toBe(true);
    expect(isOptionalStat('strikeoutWalkRatio')).toBe(true);
    expect(isOptionalStat('extraBaseHits')).toBe(true);
    expect(isOptionalStat('inningsPitchedOuts')).toBe(true);
    expect(isOptionalStat('homeRuns')).toBe(false);
    expect(isOptionalStat('avg')).toBe(false);
  });

  it('should say whether a line holds every key a stat reads', () => {
    expect(lineRecordsStat({ pitchingStrikeouts: 5, walksAllowed: 0 }, 'strikeoutWalkRatio')).toBe(true);
    expect(lineRecordsStat({ strikeoutsP: 5, walksAllowed: 2 }, 'strikeoutWalkRatio')).toBe(false);
    expect(lineRecordsStat({ wins: 2 }, 'wins')).toBe(true);
  });
});
