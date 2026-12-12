import {
  loadOrganizationRegistrationAdmin,
  saveRegistrationPeriod,
  saveRegistrationQuestions,
  setRegistrationPeriodStatus,
} from '../registration-periods';
import { awardFakeDb, type Row } from '../../league-admin/__tests__/award-fake-db';
import { STALE_EDIT_MESSAGE } from '../../player-development/messages';

jest.mock('../../organizations/authorize', () => ({ authorizeOrganizationAdmin: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({ loadOrganizationFeatures: jest.fn() }));

const { authorizeOrganizationAdmin } = jest.requireMock('../../organizations/authorize') as {
  authorizeOrganizationAdmin: jest.Mock;
};
const { loadOrganizationFeatures } = jest.requireMock('@/lib/features/effective-features') as {
  loadOrganizationFeatures: jest.Mock;
};

const ORG = '11111111-1111-4111-8111-111111111111';
const PERIOD = '22222222-2222-4222-8222-222222222222';
const L1 = '33333333-3333-4333-8333-333333333331';
const L2 = '33333333-3333-4333-8333-333333333332';
const OTHER = '33333333-3333-4333-8333-333333333339';
const STAMP = '2026-12-11T10:00:00.123456+00:00';

const OK = { ok: true, data: { organization: { id: ORG, name: 'Org', slug: 'org' } } };
const NOT_FOUND = { ok: false, code: 'not_found', error: 'Organization not found.' };

const base = {
  organizationId: ORG,
  seasonName: 'Spring 2027',
  opensAt: '2027-02-01T00:00:00Z',
  closesAt: '2027-03-01T00:00:00Z',
  timeZone: 'America/Chicago',
  ageAsOf: '2027-04-30',
  introText: null,
  waiverText: 'Waiver',
  contactEmail: 'a@b.co',
  leagues: [{ leagueId: L1, isOffered: true }],
};

const tables = (): Record<string, Row[]> => ({
  leagues: [
    { id: L1, name: 'Minors', organization_id: ORG, registration_age_min: 8, registration_age_max: 10 },
    { id: L2, name: 'Majors', organization_id: ORG, registration_age_min: null, registration_age_max: null },
    { id: OTHER, name: 'Elsewhere', organization_id: 'x', registration_age_min: null, registration_age_max: null },
  ],
  registration_periods: [
    { id: PERIOD, organization_id: ORG, season_name: 'S', status: 'draft', updated_at: STAMP, opens_at: '2027-02-01T00:00:00+00:00' },
  ],
  registration_period_leagues: [],
  registration_questions: [],
});

beforeEach(() => {
  jest.clearAllMocks();
  authorizeOrganizationAdmin.mockResolvedValue(OK);
  loadOrganizationFeatures.mockResolvedValue(new Set(['custom_registration_form']));
});

describe('authorization', () => {
  it('answers not_found for a non-admin', async () => {
    authorizeOrganizationAdmin.mockResolvedValue(NOT_FOUND);
    const { db } = awardFakeDb(tables());
    const result = await loadOrganizationRegistrationAdmin(db, 'u', { organizationId: ORG });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('passes an organization admin and a platform admin (allowPlatformAdmin is requested)', async () => {
    const { db } = awardFakeDb({ ...tables(), organizations: [{ id: ORG, name: 'Org', slug: 'org', auto_created: false }] });
    const result = await loadOrganizationRegistrationAdmin(db, 'u', { organizationId: ORG });
    expect(result.ok).toBe(true);
    expect(authorizeOrganizationAdmin).toHaveBeenCalledWith(db, 'u', ORG, { allowPlatformAdmin: true });
  });

  it("lists the organization's leagues with their age ranges", async () => {
    const { db } = awardFakeDb({ ...tables(), organizations: [{ id: ORG, name: 'Org', slug: 'org', auto_created: false }] });
    const result = await loadOrganizationRegistrationAdmin(db, 'u', { organizationId: ORG });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.leagues).toHaveLength(2);
    expect(result.data.leagues).toEqual(
      expect.arrayContaining([
        { id: L1, name: 'Minors', ageMin: 8, ageMax: 10 },
        { id: L2, name: 'Majors', ageMin: null, ageMax: null },
      ]),
    );
  });
});

describe('saveRegistrationPeriod', () => {
  const rpcOk = () => ({ data: { periodId: PERIOD, updatedAt: STAMP }, error: null });

  it('creates through one rpc with the leagues in order', async () => {
    const fake = awardFakeDb(tables(), { rpc: rpcOk });
    const result = await saveRegistrationPeriod(fake.db, 'u', { ...base, leagues: [{ leagueId: L1, isOffered: true }, { leagueId: L2, isOffered: false }] });
    expect(result).toEqual({ ok: true, data: { periodId: PERIOD, updatedAt: STAMP } });
    expect(fake.rpcCalls).toHaveLength(1);
    const [name, args] = fake.rpcCalls[0];
    expect(name).toBe('save_registration_period');
    expect(args).toMatchObject({ p_period_id: null, p_organization_id: ORG, p_expected_updated_at: null, p_actor: 'u' });
    expect(args.p_leagues).toEqual([{ leagueId: L1, isOffered: true }, { leagueId: L2, isOffered: false }]);
    expect(fake.tables.registration_periods).toHaveLength(1);
  });

  it('passes the exact stamp through on an edit', async () => {
    const fake = awardFakeDb(tables(), { rpc: rpcOk });
    await saveRegistrationPeriod(fake.db, 'u', { ...base, periodId: PERIOD, expectedUpdatedAt: STAMP });
    expect(fake.rpcCalls[0][1]).toMatchObject({ p_period_id: PERIOD, p_expected_updated_at: STAMP });
  });

  it('answers the stale message when the function refuses the stamp', async () => {
    const fake = awardFakeDb(tables(), {
      rpc: () => ({ data: null, error: { code: 'P0001', message: 'x', hint: 'registration_changed' } }),
    });
    const result = await saveRegistrationPeriod(fake.db, 'u', { ...base, periodId: PERIOD, expectedUpdatedAt: 'old' });
    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
  });

  it('refuses a league of another organization and duplicate leagues before the rpc', async () => {
    const fake = awardFakeDb(tables(), { rpc: rpcOk });
    expect(await saveRegistrationPeriod(fake.db, 'u', { ...base, leagues: [{ leagueId: OTHER, isOffered: true }] })).toMatchObject({
      ok: false,
      code: 'invalid',
    });
    expect(
      await saveRegistrationPeriod(fake.db, 'u', { ...base, leagues: [{ leagueId: L1, isOffered: true }, { leagueId: L1, isOffered: false }] }),
    ).toMatchObject({ ok: false, code: 'invalid' });
    expect(fake.rpcCalls).toHaveLength(0);
  });
});

describe('setRegistrationPeriodStatus', () => {
  it('publishes with the stamp', async () => {
    const fake = awardFakeDb(tables());
    const result = await setRegistrationPeriodStatus(fake.db, 'u', { periodId: PERIOD, status: 'published', expectedUpdatedAt: STAMP });
    expect(result).toEqual({ ok: true, data: { status: 'published' } });
    expect(fake.tables.registration_periods[0].status).toBe('published');
  });

  it('answers a second published period (23505) with the close-it-first conflict', async () => {
    const fake = awardFakeDb(tables(), {
      errors: {
        'registration_periods:update': {
          code: '23505',
          message: 'duplicate key value violates unique constraint "registration_periods_one_published"',
        },
      },
    });
    const result = await setRegistrationPeriodStatus(fake.db, 'u', { periodId: PERIOD, status: 'published', expectedUpdatedAt: STAMP });
    expect(result).toEqual({ ok: false, code: 'conflict', error: 'Another registration period is open. Close it first.' });
  });
});

describe('saveRegistrationQuestions', () => {
  const q = (label: string, extra: Row = {}) => ({ label, helpText: null, kind: 'short_text', options: [], required: false, leagueIds: [], ...extra });

  it('refuses without the feature, calling no rpc', async () => {
    loadOrganizationFeatures.mockResolvedValue(new Set());
    const fake = awardFakeDb(tables());
    const result = await saveRegistrationQuestions(fake.db, 'u', { periodId: PERIOD, questions: [q('A')] });
    expect(result).toEqual({
      ok: false,
      code: 'forbidden',
      error: "This organization's plan doesn't include a custom registration form.",
    });
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('replaces the questions in order, treating empty leagueIds as null', async () => {
    const fake = awardFakeDb(tables());
    const result = await saveRegistrationQuestions(fake.db, 'u', {
      periodId: PERIOD,
      questions: [q('First'), q('Second', { leagueIds: [L1] })],
    });
    expect(result).toEqual({ ok: true, data: { count: 2 } });
    const [name, args] = fake.rpcCalls[0];
    expect(name).toBe('replace_registration_questions');
    const questions = args.p_questions as { label: string; leagueIds: string[] | null }[];
    expect(questions.map((x) => x.label)).toEqual(['First', 'Second']);
    expect(questions.map((x) => x.leagueIds)).toEqual([null, [L1]]);
  });

  it('refuses a question naming a league of another organization', async () => {
    const fake = awardFakeDb(tables());
    const result = await saveRegistrationQuestions(fake.db, 'u', { periodId: PERIOD, questions: [q('A', { leagueIds: [OTHER] })] });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(fake.rpcCalls).toHaveLength(0);
  });
});
