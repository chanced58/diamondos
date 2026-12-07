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
  it('should add doubles, triples and home runs into extra-base hits', () => {
    expect(readStatValue({ doubles: 3, triples: 1, homeRuns: 2 }, 'extraBaseHits')).toBe(6);
  });

  it('should divide strikeouts by walks for K/BB', () => {
    expect(readStatValue({ strikeoutsP: 20, walksAllowed: 8 }, 'strikeoutWalkRatio')).toBe(2.5);
  });

  it('should give no K/BB without walks, or when walks are not recorded', () => {
    expect(readStatValue({ strikeoutsP: 20, walksAllowed: 0 }, 'strikeoutWalkRatio')).toBeNull();
    expect(readStatValue({ strikeoutsP: 20 }, 'strikeoutWalkRatio')).toBeNull();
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
    expect(isOptionalStat('extraBaseHits')).toBe(false);
    expect(isOptionalStat('avg')).toBe(false);
  });

  it('should say whether a line holds every key a stat reads', () => {
    expect(lineRecordsStat({ strikeoutsP: 5, walksAllowed: 0 }, 'strikeoutWalkRatio')).toBe(true);
    expect(lineRecordsStat({ strikeoutsP: 5 }, 'strikeoutWalkRatio')).toBe(false);
    expect(lineRecordsStat({ wins: 2 }, 'wins')).toBe(true);
  });
});
