import {
  createNoteSchema,
  createPersonalGoalSchema,
  createSeasonGoalSchema,
  restorePersonalGoalSchema,
  restoreSeasonGoalSchema,
  updatePersonalGoalSchema,
} from '../player-development';
import { GOAL_UNDO_WINDOW_MS } from '../../constants/player-goals';

const ids = {
  teamId: '11111111-1111-4111-8111-111111111111',
  playerId: '22222222-2222-4222-8222-222222222222',
};
const goalId = '33333333-3333-4333-8333-333333333333';

describe('createNoteSchema', () => {
  const base = { ...ids, section: 'shared' as const };

  it('refuses a blank body', () => {
    const result = createNoteSchema.safeParse({ ...base, body: '   \n ' });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).toContain('Write a note first.');
  });

  it('accepts 4000 characters and refuses 4001', () => {
    expect(createNoteSchema.safeParse({ ...base, body: 'a'.repeat(4000) }).success).toBe(true);
    const result = createNoteSchema.safeParse({ ...base, body: 'a'.repeat(4001) });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).toContain('Notes are at most 4000 characters.');
  });

  it('keeps the body byte for byte', () => {
    const result = createNoteSchema.parse({ ...base, body: 'line one\nline two' });
    expect(result.body).toBe('line one\nline two');
  });

  it('refuses a note on both a season goal and a personal goal', () => {
    const result = createNoteSchema.safeParse({
      ...base,
      body: 'hi',
      seasonGoalId: goalId,
      personalGoalId: goalId,
    });
    expect(result.success).toBe(false);
  });
});

describe('createSeasonGoalSchema', () => {
  const base = { ...ids, seasonId: goalId, title: 'Hit more', category: 'hitting' as const };

  it('refuses a stat without a target', () => {
    expect(createSeasonGoalSchema.safeParse({ ...base, metric: 'obp' }).success).toBe(false);
    expect(createSeasonGoalSchema.safeParse({ ...base, targetValue: 0.4 }).success).toBe(false);
  });

  it('accepts a stat with a target, or neither', () => {
    expect(createSeasonGoalSchema.safeParse({ ...base, metric: 'obp', targetValue: 0.4 }).success).toBe(true);
    expect(createSeasonGoalSchema.safeParse(base).success).toBe(true);
  });
});

describe('personal goal target dates', () => {
  const base = { playerUserId: '44444444-4444-4444-8444-444444444444', title: 'Run faster' };
  const update = { ...base, goalId, expectedUpdatedAt: '2026-12-01T00:00:00Z' };

  it.each(['2026-02-30', '2027-02-29', '2027-13-45'])('should refuse the impossible date %s', (targetDate) => {
    expect(createPersonalGoalSchema.safeParse({ ...base, targetDate }).success).toBe(false);
    expect(updatePersonalGoalSchema.safeParse({ ...update, targetDate }).success).toBe(false);
  });

  it.each(['2028-02-29', '2026-12-31'])('should accept the real date %s', (targetDate) => {
    expect(createPersonalGoalSchema.safeParse({ ...base, targetDate }).success).toBe(true);
    expect(updatePersonalGoalSchema.safeParse({ ...update, targetDate }).success).toBe(true);
  });
});

describe('restoring a deleted goal', () => {
  it('should take a season goal by team, player and goal', () => {
    expect(restoreSeasonGoalSchema.safeParse({ ...ids, goalId }).success).toBe(true);
    expect(restoreSeasonGoalSchema.safeParse({ ...ids }).success).toBe(false);
    expect(restoreSeasonGoalSchema.safeParse({ ...ids, goalId: 'not-a-uuid' }).success).toBe(false);
  });

  it('should take a personal goal by login and goal', () => {
    expect(restorePersonalGoalSchema.safeParse({ playerUserId: ids.playerId, goalId }).success).toBe(true);
    expect(restorePersonalGoalSchema.safeParse({ goalId }).success).toBe(false);
  });

  it('should keep a deleted goal restorable for 10 minutes', () => {
    expect(GOAL_UNDO_WINDOW_MS).toBe(10 * 60 * 1000);
  });
});
