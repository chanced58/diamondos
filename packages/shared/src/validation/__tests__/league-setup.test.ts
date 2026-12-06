import { LEAGUE_LEVELS, leagueSetupStep1Schema } from '../league';

const step1 = {
  name: 'MSBL 33+',
  leagueType: 'adult',
  seasonName: 'Summer',
  seasonYear: 2027,
  teamCount: 6,
  playersMayBeMinors: false,
};

describe('league setup competitive level', () => {
  it('should offer Adult Recreation as a competitive level', () => {
    expect(LEAGUE_LEVELS).toContainEqual({ value: 'adult_recreation', label: 'Adult Recreation' });
  });

  it('should accept every level it offers', () => {
    for (const level of LEAGUE_LEVELS) {
      expect(leagueSetupStep1Schema.safeParse({ ...step1, level: level.value }).success).toBe(true);
    }
  });

  it('should refuse a level it does not offer', () => {
    expect(leagueSetupStep1Schema.safeParse({ ...step1, level: 'beer_league' }).success).toBe(false);
  });
});

describe('league setup minors question', () => {
  it('should require an answer to whether players may be minors', () => {
    const withoutAnswer: Partial<typeof step1> = { ...step1 };
    delete withoutAnswer.playersMayBeMinors;
    expect(leagueSetupStep1Schema.safeParse({ ...withoutAnswer, level: 'youth' }).success).toBe(false);
  });

  it('should accept either answer', () => {
    expect(leagueSetupStep1Schema.safeParse({ ...step1, level: 'youth', playersMayBeMinors: true }).success).toBe(true);
  });
});
