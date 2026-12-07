import {
  createPlayerMergeInputSchema,
  mergeCandidatesInputSchema,
  playerMergesInputSchema,
  undoPlayerMergeInputSchema,
} from '../league-player-merge';

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';

describe('createPlayerMergeInputSchema', () => {
  it('should accept all seasons', () => {
    expect(createPlayerMergeInputSchema.safeParse({ leagueId: LEAGUE, sourcePlayerId: A, targetPlayerId: B, seasons: 'all' }).success).toBe(true);
  });

  it('should accept selected seasons, trimmed and without repeats', () => {
    const parsed = createPlayerMergeInputSchema.parse({
      leagueId: LEAGUE,
      sourcePlayerId: A,
      targetPlayerId: B,
      seasons: [' Spring 2024 ', 'Spring 2024', 'Spring 2025'],
    });
    expect(parsed.seasons).toEqual(['Spring 2024', 'Spring 2025']);
  });

  it('should refuse an empty season list', () => {
    expect(createPlayerMergeInputSchema.safeParse({ leagueId: LEAGUE, sourcePlayerId: A, targetPlayerId: B, seasons: [] }).success).toBe(false);
  });

  it('should refuse combining a player into itself', () => {
    expect(createPlayerMergeInputSchema.safeParse({ leagueId: LEAGUE, sourcePlayerId: A, targetPlayerId: A, seasons: 'all' }).success).toBe(false);
  });
});

describe('mergeCandidatesInputSchema', () => {
  it('should refuse a one-letter search', () => {
    expect(mergeCandidatesInputSchema.safeParse({ leagueId: LEAGUE, targetPlayerId: B, query: ' b ' }).success).toBe(false);
  });

  it('should accept a two-letter search', () => {
    expect(mergeCandidatesInputSchema.safeParse({ leagueId: LEAGUE, targetPlayerId: B, query: 'bo' }).success).toBe(true);
  });
});

describe('playerMergesInputSchema and undoPlayerMergeInputSchema', () => {
  it('should take ids', () => {
    expect(playerMergesInputSchema.safeParse({ leagueId: LEAGUE, targetPlayerId: B }).success).toBe(true);
    expect(undoPlayerMergeInputSchema.safeParse({ leagueId: LEAGUE, mergeId: A }).success).toBe(true);
    expect(undoPlayerMergeInputSchema.safeParse({ leagueId: LEAGUE, mergeId: 'x' }).success).toBe(false);
  });
});
