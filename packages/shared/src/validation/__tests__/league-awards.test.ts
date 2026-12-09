import {
  addAwardSeasonInputSchema,
  awardTeamRefSchema,
  clearLeagueChampionInputSchema,
  COMMON_AWARD_NAMES,
  LEAGUE_CHAMPION_AWARD_NAME,
  MAX_LEAGUE_AWARDS,
  removeAwardWinnerInputSchema,
  saveAwardWinnerInputSchema,
  saveLeagueAwardInputSchema,
  setLeagueChampionInputSchema,
} from '../league-awards';

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const TEAM = '33333333-3333-4333-8333-333333333333';
const PLAYER = '44444444-4444-4444-8444-444444444444';

describe('league award schemas', () => {
  it('should export the built-in name, the limit and the common names', () => {
    expect(LEAGUE_CHAMPION_AWARD_NAME).toBe('League Champion');
    expect(MAX_LEAGUE_AWARDS).toBe(30);
    expect(COMMON_AWARD_NAMES).toContain('Cy Young');
  });

  it('should trim the award name and reject an empty one', () => {
    const ok = saveLeagueAwardInputSchema.parse({ leagueId: LEAGUE, name: '  MVP ', recipient: 'player' });
    expect(ok.name).toBe('MVP');
    expect(ok.description).toBe('');
    expect(saveLeagueAwardInputSchema.safeParse({ leagueId: LEAGUE, name: '   ', recipient: 'player' }).success).toBe(
      false,
    );
  });

  it('should reject an award named League Champion in any case', () => {
    const result = saveLeagueAwardInputSchema.safeParse({ leagueId: LEAGUE, name: 'league champion ', recipient: 'team' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toBe('League Champion is built in.');
  });

  it('should reject names over 60, descriptions and notes over 200, seasons over 60 characters', () => {
    expect(
      saveLeagueAwardInputSchema.safeParse({ leagueId: LEAGUE, name: 'a'.repeat(61), recipient: 'player' }).success,
    ).toBe(false);
    expect(
      saveLeagueAwardInputSchema.safeParse({
        leagueId: LEAGUE,
        name: 'MVP',
        description: 'a'.repeat(201),
        recipient: 'player',
      }).success,
    ).toBe(false);
    expect(
      setLeagueChampionInputSchema.safeParse({
        leagueId: LEAGUE,
        season: '2025 Summer',
        team: { kind: 'team', teamId: TEAM },
        note: 'a'.repeat(201),
      }).success,
    ).toBe(false);
    expect(addAwardSeasonInputSchema.safeParse({ leagueId: LEAGUE, season: 'a'.repeat(61) }).success).toBe(false);
    expect(addAwardSeasonInputSchema.parse({ leagueId: LEAGUE, season: ' 2015 Summer ' }).season).toBe('2015 Summer');
  });

  it('should require expectedUpdatedAt when editing an award or winner', () => {
    const award = saveLeagueAwardInputSchema.safeParse({ leagueId: LEAGUE, id: ID, name: 'MVP', recipient: 'player' });
    expect(award.success).toBe(false);
    if (!award.success) expect(award.error.issues[0]?.message).toBe('Reload the page and try again.');
    const winner = saveAwardWinnerInputSchema.safeParse({
      leagueId: LEAGUE,
      awardId: ID,
      id: ID,
      season: '2025 Summer',
      playerId: PLAYER,
      team: { kind: 'team', teamId: TEAM },
    });
    expect(winner.success).toBe(false);
    expect(removeAwardWinnerInputSchema.safeParse({ leagueId: LEAGUE, id: ID }).success).toBe(false);
    expect(clearLeagueChampionInputSchema.safeParse({ leagueId: LEAGUE, season: '2025 Summer' }).success).toBe(false);
    expect(
      saveAwardWinnerInputSchema.safeParse({
        leagueId: LEAGUE,
        awardId: ID,
        season: '2025 Summer',
        playerId: null,
        team: { kind: 'team', teamId: TEAM },
      }).success,
    ).toBe(true);
  });

  it('should accept a team ref of either kind and reject one with both ids', () => {
    expect(awardTeamRefSchema.safeParse({ kind: 'team', teamId: TEAM }).success).toBe(true);
    expect(awardTeamRefSchema.safeParse({ kind: 'opponent', opponentTeamId: TEAM }).success).toBe(true);
    expect(awardTeamRefSchema.safeParse({ kind: 'team', teamId: TEAM, opponentTeamId: TEAM }).success).toBe(false);
    expect(awardTeamRefSchema.safeParse({ kind: 'team' }).success).toBe(false);
  });
});
