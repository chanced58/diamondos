import type { PlanChangeReviewData, HeldBackRecord } from '../preview-change';
import { fakeDb, type FakeResult } from '../../__tests__/fake-db';
import { REVIEW_CHANGED, applyLeaguePlan } from '../use-league-plan';

const mockReview = jest.fn();
jest.mock('../preview-change', () => ({ reviewPlanChange: (...args: unknown[]) => mockReview(...args) }));

const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const RECORD: HeldBackRecord = { id: '77777777-7777-4777-8777-777777777777', updatedAt: '2026-12-01T10:00:00.123456+00:00' };
const ACTOR = 'actor-1';
const CODE = 'reviewed-code';

function reviewed(over: Partial<PlanChangeReviewData> = {}, heldBack: HeldBackRecord | null = RECORD) {
  const review = { readOnly: false, kind: 'use_league_plan', unavailable: null, confirmation: CODE, ...over };
  return { ok: true, data: { review, heldBack } };
}

function db(write?: FakeResult) {
  return fakeDb({ 'rpc.use_league_plan': write ?? { data: null } });
}

const writes = (fake: ReturnType<typeof fakeDb>) => fake.calls.filter((c) => c.table === 'rpc.use_league_plan');

beforeEach(() => {
  jest.clearAllMocks();
  mockReview.mockResolvedValue(reviewed());
});

describe('applyLeaguePlan', () => {
  it('should work the review out again and close the record it read, held to the time it read', async () => {
    const fake = db();
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID, confirmation: CODE })).toEqual({ ok: true, data: null });
    expect(mockReview).toHaveBeenCalledWith(fake.db, ACTOR, {
      type: 'team',
      id: TEAM_ID,
      plan: 'free',
      period: 'monthly',
      players: false,
    });
    expect(writes(fake).map((c) => c.payload)).toEqual([
      { p_team_id: TEAM_ID, p_subscription_id: RECORD.id, p_expected_updated_at: RECORD.updatedAt },
    ]);
  });

  it('should refuse with no write when what it does changed since the coach reviewed it', async () => {
    const fake = db();
    mockReview.mockResolvedValue(reviewed({ confirmation: 'another-code' }));
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID, confirmation: CODE })).toEqual({
      ok: false,
      code: 'conflict',
      error: REVIEW_CHANGED,
    });
    expect(writes(fake)).toEqual([]);
  });

  it('should refuse when the record changed between the review and the write', async () => {
    const fake = db({ error: { code: 'P0001', hint: 'plan_changed', message: 'The plan changed since it was reviewed.' } });
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID, confirmation: CODE })).toEqual({
      ok: false,
      code: 'conflict',
      error: REVIEW_CHANGED,
    });
  });

  it.each<[string, ReturnType<typeof reviewed> | { ok: false; code: string; error: string }]>([
    ['is no longer held back', { ok: false, code: 'conflict', error: 'This is already the current plan.' }],
    ['would be asked another change', reviewed({ kind: 'downgrade', confirmation: null })],
    ['can no longer make it', reviewed({ unavailable: "Your team's Starter plan is managed by InningLink.", confirmation: null })],
    ['has no Free record to close', reviewed({}, null)],
  ])('should refuse with no write when the team %s', async (_name, result) => {
    const fake = db();
    mockReview.mockResolvedValue(result);
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID, confirmation: CODE })).toMatchObject({
      ok: false,
      code: 'conflict',
      error: expect.stringContaining('Reload the page'),
    });
    expect(writes(fake)).toEqual([]);
  });

  it('should refuse a platform admin who only reads the page', async () => {
    const fake = db();
    mockReview.mockResolvedValue(reviewed({ readOnly: true }));
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID, confirmation: CODE })).toMatchObject({ ok: false, code: 'forbidden' });
    expect(writes(fake)).toEqual([]);
  });

  it.each(['not_found', 'failed'])('should pass on a review that answers %s', async (code) => {
    const fake = db();
    mockReview.mockResolvedValue({ ok: false, code, error: 'x' });
    expect(await applyLeaguePlan(fake.db, ACTOR, { teamId: TEAM_ID, confirmation: CODE })).toEqual({ ok: false, code, error: 'x' });
    expect(writes(fake)).toEqual([]);
  });

  it('should answer failed when the write fails, and conflict when it lost to another', async () => {
    const broken = db({ error: { message: 'x' } });
    expect(await applyLeaguePlan(broken.db, ACTOR, { teamId: TEAM_ID, confirmation: CODE })).toMatchObject({ ok: false, code: 'failed' });
    const raced = db({ error: { code: '40P01' } });
    expect(await applyLeaguePlan(raced.db, ACTOR, { teamId: TEAM_ID, confirmation: CODE })).toMatchObject({ ok: false, code: 'conflict' });
  });

  it.each([
    ['no team', { teamId: 'x', confirmation: CODE }],
    ['no confirmation', { teamId: TEAM_ID }],
    ['an empty confirmation', { teamId: TEAM_ID, confirmation: '' }],
  ])('should refuse an input with %s before reading anything', async (_name, input) => {
    const fake = db();
    expect(await applyLeaguePlan(fake.db, ACTOR, input)).toMatchObject({ ok: false, code: 'invalid' });
    expect(mockReview).not.toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
  });
});
