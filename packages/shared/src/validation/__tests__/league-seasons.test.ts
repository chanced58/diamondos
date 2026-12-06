import { startLeagueSeasonInputSchema } from '../league-seasons';

const LEAGUE = '11111111-1111-4111-8111-111111111111';

describe('startLeagueSeasonInputSchema', () => {
  it('should accept a league, a term including Winter, and a year', () => {
    expect(startLeagueSeasonInputSchema.safeParse({ leagueId: LEAGUE, term: 'Winter', year: 2026 }).success).toBe(true);
  });

  it('should refuse another term or a year before 2000', () => {
    expect(startLeagueSeasonInputSchema.safeParse({ leagueId: LEAGUE, term: 'Autumn', year: 2026 }).success).toBe(false);
    expect(startLeagueSeasonInputSchema.safeParse({ leagueId: LEAGUE, term: 'Fall', year: 1999 }).success).toBe(false);
  });
});
