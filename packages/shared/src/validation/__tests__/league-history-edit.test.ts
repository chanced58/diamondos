import {
  combineHistoryPlayerInputSchema,
  historyCombineCandidatesInputSchema,
  updateHistoricalLeaguePlayerSchema,
} from '..';

const L = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';

describe('updateHistoricalLeaguePlayerSchema', () => {
  it('should reject a blank first name', () => {
    expect(updateHistoricalLeaguePlayerSchema.safeParse({ leagueId: L, playerId: A, firstName: '   ' }).success).toBe(false);
  });

  it('should keep null date of birth and jersey 0', () => {
    const r = updateHistoricalLeaguePlayerSchema.parse({ leagueId: L, playerId: A, dateOfBirth: null, jerseyNumber: 0 });
    expect(r.dateOfBirth).toBeNull();
    expect(r.jerseyNumber).toBe(0);
  });

  it('should reject jersey 100', () => {
    expect(updateHistoricalLeaguePlayerSchema.safeParse({ leagueId: L, playerId: A, jerseyNumber: 100 }).success).toBe(false);
  });
});

describe('historyCombineCandidatesInputSchema', () => {
  it('should reject a one-letter query', () => {
    expect(historyCombineCandidatesInputSchema.safeParse({ leagueId: L, historyPlayerId: A, query: 'a' }).success).toBe(false);
  });
  it('should accept a two-letter query', () => {
    expect(historyCombineCandidatesInputSchema.safeParse({ leagueId: L, historyPlayerId: A, query: 'ab' }).success).toBe(true);
  });
});

describe('combineHistoryPlayerInputSchema', () => {
  it('should reject combining a player into themselves', () => {
    const r = combineHistoryPlayerInputSchema.safeParse({ leagueId: L, historyPlayerId: A, keptPlayerId: A, useHistoryName: false });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toBe('Pick a different player.');
  });
  it('should accept two different players', () => {
    expect(combineHistoryPlayerInputSchema.safeParse({ leagueId: L, historyPlayerId: A, keptPlayerId: B, useHistoryName: true }).success).toBe(true);
  });
});
