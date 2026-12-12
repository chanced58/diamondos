import {
  acceptRegistration,
  deleteRegistration,
  loadLeagueRegistrationAdmin,
  loadRegistrationContactForPlayer,
  rejectRegistration,
  setRegistrationPaid,
  withdrawRegistration,
} from '../registration-review';
import { awardFakeDb, type Row } from '../../league-admin/__tests__/award-fake-db';
import { IN_CHUNK_SIZE } from '../../chunked-in';
import { STALE_EDIT_MESSAGE } from '../../player-development/messages';

jest.mock('../../league-admin/authorize', () => ({ authorizeLeagueStaff: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { authorizeLeagueStaff } = jest.requireMock('../../league-admin/authorize') as { authorizeLeagueStaff: jest.Mock };

const ORG = '11111111-1111-4111-8111-111111111111';
const LEAGUE = '33333333-3333-4333-8333-333333333331';
const PERIOD = '22222222-2222-4222-8222-222222222222';
const OLD_PERIOD = '22222222-2222-4222-8222-222222222221';
const PL = '44444444-4444-4444-8444-444444444441';
const PL_OLD = '44444444-4444-4444-8444-444444444442';
const PL_OTHER = '44444444-4444-4444-8444-444444444449';
const PL_FOREIGN = '44444444-4444-4444-8444-444444444448';
const FOREIGN_PERIOD = '22222222-2222-4222-8222-222222222229';
const R4 = '55555555-5555-4555-8555-555555555554';
const S3 = '66666666-6666-4666-8666-666666666663';
const R1 = '55555555-5555-4555-8555-555555555551';
const R2 = '55555555-5555-4555-8555-555555555552';
const R3 = '55555555-5555-4555-8555-555555555553';
const S1 = '66666666-6666-4666-8666-666666666661';
const S2 = '66666666-6666-4666-8666-666666666662';
const PLAYER = '77777777-7777-4777-8777-777777777771';
const ACTOR = '88888888-8888-4888-8888-888888888881';
const STAMP = '2026-12-11T10:00:00.123456+00:00';

const admin = { ok: true, data: { league: { id: LEAGUE, name: 'Minors' }, role: 'league_admin', isLeagueAdmin: true } };
const manager = { ok: true, data: { league: { id: LEAGUE, name: 'Minors' }, role: 'league_manager', isLeagueAdmin: false } };

const reg = (id: string, over: Row = {}): Row => ({
  id,
  submission_id: S1,
  period_league_id: PL,
  first_name: 'Ann',
  last_name: 'Lee',
  date_of_birth: '2016-05-01',
  gender: 'female',
  answers: [],
  status: 'pending',
  waitlisted: false,
  paid: false,
  paid_marked_by: null,
  paid_marked_at: null,
  player_id: null,
  admin_note: null,
  created_at: '2027-01-01T00:00:00Z',
  updated_at: STAMP,
  ...over,
});

const tables = (): Record<string, Row[]> => ({
  leagues: [{ id: LEAGUE, name: 'Minors', organization_id: ORG, registration_age_min: 8, registration_age_max: 10 }],
  organizations: [{ id: ORG, auto_created: false }],
  organization_staff: [],
  registration_periods: [
    { id: PERIOD, organization_id: ORG, season_name: 'Spring', status: 'published', opens_at: '2027-02-01T00:00:00Z', age_as_of: '2027-04-30' },
    { id: OLD_PERIOD, organization_id: ORG, season_name: 'Fall', status: 'archived', opens_at: '2026-08-01T00:00:00Z', age_as_of: '2026-10-31' },
  ],
  registration_period_leagues: [
    { id: PL, league_id: LEAGUE, period_id: PERIOD, fee_cents: 5000, payment_instructions: 'Venmo', capacity: 10, updated_at: STAMP },
    { id: PL_OLD, league_id: LEAGUE, period_id: OLD_PERIOD, fee_cents: null, payment_instructions: null, capacity: null, updated_at: STAMP },
    { id: PL_OTHER, league_id: 'other-league', period_id: PERIOD, fee_cents: null, payment_instructions: null, capacity: null, updated_at: STAMP },
  ],
  registration_questions: [
    { id: 'qa', period_id: PERIOD, label: 'Shirt', help_text: null, kind: 'short_text', options: [], required: false, league_ids: null, sort_order: 1 },
    { id: 'qb', period_id: PERIOD, label: 'Other only', help_text: null, kind: 'short_text', options: [], required: false, league_ids: ['other-league'], sort_order: 2 },
  ],
  registration_submissions: [
    {
      id: S1, parent_first_name: 'Pat', parent_last_name: 'Lee', parent_email: 'p@x.co', parent_phone: '555',
      emergency_name: 'Sam', emergency_phone: '556', created_at: '2027-01-01T00:00:00Z',
    },
    {
      id: S2, parent_first_name: 'Kim', parent_last_name: 'Ng', parent_email: 'k@x.co', parent_phone: '777',
      emergency_name: 'Joe', emergency_phone: '778', created_at: '2027-01-02T00:00:00Z',
    },
  ],
  registrations: [
    reg(R1),
    reg(R2, { first_name: 'ANN ', last_name: 'Lée', created_at: '2027-01-03T00:00:00Z' }),
    reg(R3, { period_league_id: PL_OTHER, submission_id: S2 }),
  ],
});

beforeEach(() => {
  jest.clearAllMocks();
  authorizeLeagueStaff.mockResolvedValue(admin);
});

describe('loadLeagueRegistrationAdmin', () => {
  it('reads submissions in chunks of at most IN_CHUNK_SIZE ids', async () => {
    const t = tables();
    const total = IN_CHUNK_SIZE * 2 + 5;
    t.registrations = [];
    t.registration_submissions = [];
    for (let i = 0; i < total; i++) {
      t.registrations.push(reg(`reg-${i}`, { submission_id: `sub-${i}`, first_name: `N${i}` }));
      t.registration_submissions.push({
        id: `sub-${i}`, parent_first_name: 'P', parent_last_name: 'L', parent_email: 'e', parent_phone: '1',
        emergency_name: 'E', emergency_phone: '2', created_at: '2027-01-01T00:00:00Z',
      });
    }
    const { db } = awardFakeDb(t);
    const sizes: number[] = [];
    const realFrom = (db as unknown as { from: (n: string) => Record<string, unknown> }).from;
    (db as unknown as { from: unknown }).from = (table: string) => {
      const b = realFrom(table) as { in: (k: string, v: unknown[]) => unknown };
      const realIn = b.in;
      if (table === 'registration_submissions') {
        b.in = (k: string, v: unknown[]) => {
          sizes.push(v.length);
          return realIn(k, v);
        };
      }
      return b;
    };
    const result = await loadLeagueRegistrationAdmin(db, ACTOR, { leagueId: LEAGUE });
    expect(result.ok && result.data.rows).toHaveLength(total);
    expect(sizes).toEqual([IN_CHUNK_SIZE, IN_CHUNK_SIZE, 5]);
  });

  const candidateRow = {
    registration_id: R1, player_id: PLAYER, first_name: 'Ann', last_name: 'Lee', date_of_birth: '2016-05-01',
    same_birthdate: true, league_name: 'Minors', team_name: 'Cubs',
  };

  it('defaults to the published period and builds rows with candidates, age and duplicates', async () => {
    const { db, rpcCalls } = awardFakeDb(tables(), { rpc: () => ({ data: [candidateRow], error: null }) });
    const result = await loadLeagueRegistrationAdmin(db, ACTOR, { leagueId: LEAGUE });
    if (!result.ok) throw new Error(result.error);
    const data = result.data;
    expect(data.periodId).toBe(PERIOD);
    expect(data.periods.map((p) => p.id)).toEqual([PERIOD, OLD_PERIOD]);
    expect(data.isAdmin).toBe(true);
    expect(data.settings).toMatchObject({ leagueId: LEAGUE, feeCents: 5000, ageMin: 8, ageMax: 10, updatedAt: STAMP });
    expect(data.questions.map((q) => q.id)).toEqual(['qa']);
    // only this league's registrations
    expect(data.rows.map((r) => r.id)).toEqual([R1, R2]);
    expect(data.rows[0]).toMatchObject({ age: 10, updatedAt: STAMP, parent: { email: 'p@x.co' }, emergency: { name: 'Sam' } });
    expect(data.rows[0].candidates).toEqual([
      { playerId: PLAYER, name: 'Ann Lee', dateOfBirth: '2016-05-01', sameBirthdate: true, leagueName: 'Minors', teamName: 'Cubs' },
    ]);
    expect(data.rows.map((r) => r.possibleDuplicate)).toEqual([true, true]);
    expect(rpcCalls[0]).toEqual(['registration_match_candidates', { p_registration_ids: [R1, R2] }]);
  });

  it('reads every registration past the row cap and asks for candidates in chunks of IN_CHUNK_SIZE', async () => {
    const t = tables();
    const total = 1005;
    t.registrations = Array.from({ length: total }, (_, i) =>
      reg(`reg-${String(i).padStart(4, '0')}`, { first_name: `N${i}`, created_at: new Date(Date.UTC(2027, 0, 1, 0, 0, i)).toISOString() }),
    );
    const { db, rpcCalls } = awardFakeDb(t);
    const ranges: Array<[number, number]> = [];
    const realFrom = (db as unknown as { from: (n: string) => Record<string, unknown> }).from;
    (db as unknown as { from: unknown }).from = (table: string) => {
      const builder = realFrom(table) as { range: (from: number, to: number) => unknown };
      if (table === 'registrations') {
        const realRange = builder.range;
        builder.range = (from: number, to: number) => {
          ranges.push([from, to]);
          return realRange(from, to);
        };
      }
      return builder;
    };
    const result = await loadLeagueRegistrationAdmin(db, ACTOR, { leagueId: LEAGUE });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.rows).toHaveLength(total);
    expect(ranges).toEqual([[0, 999], [1000, 1999]]);
    const sizes = rpcCalls
      .filter(([name]) => name === 'registration_match_candidates')
      .map(([, args]) => (args.p_registration_ids as string[]).length);
    expect(sizes).toEqual([IN_CHUNK_SIZE, IN_CHUNK_SIZE, IN_CHUNK_SIZE, IN_CHUNK_SIZE, IN_CHUNK_SIZE, 5]);
  });

  it('names who marked a registration paid, and leaves the name out when the read fails', async () => {
    const MARKER = '99999999-9999-4999-8999-999999999991';
    const t = tables();
    t.registrations[0] = reg(R1, { paid: true, paid_marked_by: MARKER, paid_marked_at: '2027-02-02T00:00:00Z' });
    t.user_profiles = [{ id: MARKER, first_name: 'Dana', last_name: 'Admin' }];
    const named = await loadLeagueRegistrationAdmin(awardFakeDb(t).db, ACTOR, { leagueId: LEAGUE });
    expect(named.ok && named.data.rows.map((r) => r.paidMarkedByName)).toEqual(['Dana Admin', null]);

    const failing = awardFakeDb(t, { errors: { 'user_profiles:select': { message: 'boom' } } });
    const unnamed = await loadLeagueRegistrationAdmin(failing.db, ACTOR, { leagueId: LEAGUE });
    expect(unnamed.ok && unnamed.data.rows.map((r) => r.paidMarkedByName)).toEqual([null, null]);
    expect(jest.requireMock('@/lib/errors/report-error').reportError).toHaveBeenCalledWith(
      'registration.review',
      expect.anything(),
      expect.objectContaining({ details: expect.objectContaining({ step: 'paid-marker-names' }) }),
    );
  });

  it('does not flag a duplicate once the twin is rejected', async () => {
    const t = tables();
    t.registrations[1].status = 'rejected';
    const { db } = awardFakeDb(t);
    const result = await loadLeagueRegistrationAdmin(db, ACTOR, { leagueId: LEAGUE });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.rows.map((r) => r.possibleDuplicate)).toEqual([false, false]);
  });

  it('takes an explicit period and falls back to the newest when none is published', async () => {
    const { db } = awardFakeDb(tables());
    const explicit = await loadLeagueRegistrationAdmin(db, ACTOR, { leagueId: LEAGUE, periodId: OLD_PERIOD });
    expect(explicit.ok && explicit.data.periodId).toBe(OLD_PERIOD);

    const t = tables();
    t.registration_periods[0].status = 'draft';
    const fallback = await loadLeagueRegistrationAdmin(awardFakeDb(t).db, ACTOR, { leagueId: LEAGUE });
    expect(fallback.ok && fallback.data.periodId).toBe(PERIOD);
  });

  it('answers not_found for a period the league is not in', async () => {
    const { db } = awardFakeDb(tables());
    const result = await loadLeagueRegistrationAdmin(db, ACTOR, { leagueId: LEAGUE, periodId: '99999999-9999-4999-8999-999999999999' });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('lets a manager read with isAdmin false and returns an empty queue with no periods', async () => {
    authorizeLeagueStaff.mockResolvedValue(manager);
    const t = tables();
    t.registration_period_leagues = [];
    const result = await loadLeagueRegistrationAdmin(awardFakeDb(t).db, ACTOR, { leagueId: LEAGUE });
    expect(result).toMatchObject({ ok: true, data: { isAdmin: false, periodId: null, rows: [], settings: null } });
    expect(authorizeLeagueStaff.mock.calls[0][3]).toMatchObject({ requireAdmin: false, allowPlatformAdmin: true });
  });

  it('reports the organization seat and automatic organization', async () => {
    const t = tables();
    t.organization_staff = [{ id: 's', organization_id: ORG, user_id: ACTOR, is_active: true }];
    t.organizations[0].auto_created = true;
    const result = await loadLeagueRegistrationAdmin(awardFakeDb(t).db, ACTOR, { leagueId: LEAGUE });
    expect(result.ok && result.data.league).toMatchObject({ isOrganizationAdmin: true, automaticOrganization: true, organizationId: ORG });
  });

  it('refuses an actor without a seat', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: false, code: 'not_found', error: 'League not found.' });
    const result = await loadLeagueRegistrationAdmin(awardFakeDb(tables()).db, ACTOR, { leagueId: LEAGUE });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });
});

describe('acceptRegistration', () => {
  it('sends a player that is not among the loaded candidates (the database decides)', async () => {
    const OTHER_PLAYER = '77777777-7777-4777-8777-777777777779';
    const { db, rpcCalls } = awardFakeDb(tables(), {
      rpc: (name) => ({ data: name === 'accept_registration' ? OTHER_PLAYER : [], error: null }),
    });
    const loaded = await loadLeagueRegistrationAdmin(db, ACTOR, { leagueId: LEAGUE });
    expect(loaded.ok && loaded.data.rows.every((r) => r.candidates.every((c) => c.playerId !== OTHER_PLAYER))).toBe(true);
    const result = await acceptRegistration(db, ACTOR, { registrationId: R1, expectedUpdatedAt: STAMP, playerId: OTHER_PLAYER });
    expect(result).toEqual({ ok: true, data: { playerId: OTHER_PLAYER } });
    expect(rpcCalls.find(([n]) => n === 'accept_registration')?.[1].p_player_id).toBe(OTHER_PLAYER);
  });

  it('authorizes against the registration\'s own league, and refuses another league without writing', async () => {
    authorizeLeagueStaff.mockImplementation(async (_db: unknown, _a: string, leagueId: string) =>
      leagueId === LEAGUE ? admin : { ok: false, code: 'not_found', error: 'League not found.' },
    );
    const t = tables();
    const { db, rpcCalls } = awardFakeDb(t, { rpc: () => ({ data: PLAYER, error: null }) });
    await acceptRegistration(db, ACTOR, { registrationId: R1, expectedUpdatedAt: STAMP });
    expect(authorizeLeagueStaff.mock.calls[0][2]).toBe(LEAGUE);
    rpcCalls.length = 0;
    authorizeLeagueStaff.mockClear();

    const calls = [
      () => acceptRegistration(db, ACTOR, { registrationId: R3, expectedUpdatedAt: STAMP }),
      () => rejectRegistration(db, ACTOR, { registrationId: R3, expectedUpdatedAt: STAMP }),
      () => withdrawRegistration(db, ACTOR, { registrationId: R3, expectedUpdatedAt: STAMP }),
      () => setRegistrationPaid(db, ACTOR, { registrationId: R3, paid: true, expectedUpdatedAt: STAMP }),
      () => deleteRegistration(db, ACTOR, { registrationId: R3 }),
    ];
    for (const call of calls) expect(await call()).toMatchObject({ ok: false, code: 'not_found' });
    expect(authorizeLeagueStaff.mock.calls.map((c) => c[2])).toEqual(Array(5).fill('other-league'));
    expect(rpcCalls).toHaveLength(0);
    expect(t.registrations[2]).toMatchObject({ status: 'pending', paid: false });
    expect(t.registrations).toHaveLength(3);

    // the same writes on R1 authorize against LEAGUE and succeed
    authorizeLeagueStaff.mockClear();
    expect(await setRegistrationPaid(db, ACTOR, { registrationId: R1, paid: true, expectedUpdatedAt: STAMP })).toMatchObject({ ok: true });
    expect(authorizeLeagueStaff.mock.calls[0][2]).toBe(LEAGUE);
  });

  it('passes the player and the exact timestamp text to accept_registration', async () => {
    const { db, rpcCalls } = awardFakeDb(tables(), { rpc: () => ({ data: PLAYER, error: null }) });
    const result = await acceptRegistration(db, ACTOR, { registrationId: R1, expectedUpdatedAt: STAMP, playerId: PLAYER });
    expect(result).toEqual({ ok: true, data: { playerId: PLAYER } });
    expect(rpcCalls[0]).toEqual([
      'accept_registration',
      { p_registration_id: R1, p_player_id: PLAYER, p_actor: ACTOR, p_expected_updated_at: STAMP },
    ]);
    expect(authorizeLeagueStaff.mock.calls[0][3]).toMatchObject({ requireAdmin: true, allowPlatformAdmin: true });
  });

  it('sends null for a new player', async () => {
    const { db, rpcCalls } = awardFakeDb(tables(), { rpc: () => ({ data: PLAYER, error: null }) });
    await acceptRegistration(db, ACTOR, { registrationId: R1, expectedUpdatedAt: STAMP });
    expect(rpcCalls[0][1].p_player_id).toBeNull();
  });

  it.each([
    ['registration_changed', STALE_EDIT_MESSAGE],
    ['registration_not_pending', 'This registration was already decided.'],
    ['player_on_team_outside_organization', 'This player is on a team outside this organization.'],
    ['player_combined_away', 'This player was combined into another player. Choose the player they were combined into.'],
  ])('maps %s', async (hint, message) => {
    const { db } = awardFakeDb(tables(), { rpc: () => ({ data: null, error: { code: 'P0001', message: 'x', hint } }) });
    const result = await acceptRegistration(db, ACTOR, { registrationId: R1, expectedUpdatedAt: STAMP, playerId: PLAYER });
    expect(result).toMatchObject({ ok: false, code: 'conflict', error: message });
  });

  it('answers not_found for a registration of another league and never calls the database', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: false, code: 'not_found', error: 'League not found.' });
    const { db, rpcCalls } = awardFakeDb(tables());
    const result = await acceptRegistration(db, ACTOR, { registrationId: R3, expectedUpdatedAt: STAMP });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(rpcCalls).toHaveLength(0);
  });

  it('answers not_found for an unknown registration', async () => {
    const result = await acceptRegistration(awardFakeDb(tables()).db, ACTOR, {
      registrationId: '99999999-9999-4999-8999-999999999999',
      expectedUpdatedAt: STAMP,
    });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('refuses a manager', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: false, code: 'forbidden', error: 'Only league admins can do that.' });
    const { db, rpcCalls } = awardFakeDb(tables());
    const result = await acceptRegistration(db, ACTOR, { registrationId: R1, expectedUpdatedAt: STAMP });
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls).toHaveLength(0);
  });
});

describe.each([
  ['rejectRegistration', rejectRegistration, 'rejected'],
  ['withdrawRegistration', withdrawRegistration, 'withdrawn'],
] as const)('%s', (_name, fn, status) => {
  it('records the decision on a pending registration', async () => {
    const t = tables();
    const { db } = awardFakeDb(t);
    const result = await fn(db, ACTOR, { registrationId: R1, expectedUpdatedAt: STAMP, note: 'Full' });
    expect(result).toEqual({ ok: true, data: true });
    expect(t.registrations[0]).toMatchObject({ status, decided_by: ACTOR, admin_note: 'Full' });
  });

  it('refuses an accepted registration', async () => {
    const t = tables();
    t.registrations[0].status = 'accepted';
    const result = await fn(awardFakeDb(t).db, ACTOR, { registrationId: R1, expectedUpdatedAt: STAMP });
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    expect(t.registrations[0].status).toBe('accepted');
  });

  it('answers the stale-edit conflict when the timestamp changed', async () => {
    const t = tables();
    const result = await fn(awardFakeDb(t).db, ACTOR, { registrationId: R1, expectedUpdatedAt: 'older' });
    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
    expect(t.registrations[0].status).toBe('pending');
  });

  it('answers not_found for another league', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: false, code: 'not_found', error: 'League not found.' });
    const result = await fn(awardFakeDb(tables()).db, ACTOR, { registrationId: R3, expectedUpdatedAt: STAMP });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });
});

describe('setRegistrationPaid', () => {
  it('marks and unmarks paid with who and when', async () => {
    const t = tables();
    const { db } = awardFakeDb(t);
    expect(await setRegistrationPaid(db, ACTOR, { registrationId: R1, paid: true, expectedUpdatedAt: STAMP })).toEqual({ ok: true, data: true });
    expect(t.registrations[0]).toMatchObject({ paid: true, paid_marked_by: ACTOR });
    expect(t.registrations[0].paid_marked_at).toEqual(expect.any(String));
    const fresh = t.registrations[0].updated_at as string;
    await setRegistrationPaid(db, ACTOR, { registrationId: R1, paid: false, expectedUpdatedAt: fresh });
    expect(t.registrations[0]).toMatchObject({ paid: false, paid_marked_by: null, paid_marked_at: null });
  });

  it('works on an accepted registration but refuses a rejected one', async () => {
    const t = tables();
    t.registrations[0].status = 'accepted';
    t.registrations[1].status = 'rejected';
    const { db } = awardFakeDb(t);
    expect(await setRegistrationPaid(db, ACTOR, { registrationId: R1, paid: true, expectedUpdatedAt: STAMP })).toMatchObject({ ok: true });
    expect(await setRegistrationPaid(db, ACTOR, { registrationId: R2, paid: true, expectedUpdatedAt: STAMP })).toMatchObject({
      ok: false,
      code: 'conflict',
    });
  });

  it('answers the stale-edit conflict', async () => {
    const result = await setRegistrationPaid(awardFakeDb(tables()).db, ACTOR, { registrationId: R1, paid: true, expectedUpdatedAt: 'old' });
    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
  });
});

describe('deleteRegistration', () => {
  it('refuses pending and accepted registrations', async () => {
    const t = tables();
    t.registrations[1].status = 'accepted';
    const { db } = awardFakeDb(t);
    for (const id of [R1, R2]) {
      expect(await deleteRegistration(db, ACTOR, { registrationId: id })).toEqual({
        ok: false,
        code: 'conflict',
        error: 'Only rejected or withdrawn registrations can be deleted.',
      });
    }
    expect(t.registrations).toHaveLength(3);
  });

  it('keeps the submission while another registration uses it', async () => {
    const t = tables();
    t.registrations[0].status = 'rejected';
    const { db } = awardFakeDb(t);
    expect(await deleteRegistration(db, ACTOR, { registrationId: R1 })).toEqual({ ok: true, data: true });
    expect(t.registrations.map((r) => r.id)).toEqual([R2, R3]);
    expect(t.registration_submissions.map((s) => s.id)).toContain(S1);
  });

  it('deletes the submission with its last registration', async () => {
    const t = tables();
    t.registrations[0].status = 'withdrawn';
    t.registrations[1].status = 'withdrawn';
    const { db } = awardFakeDb(t);
    await deleteRegistration(db, ACTOR, { registrationId: R1 });
    await deleteRegistration(db, ACTOR, { registrationId: R2 });
    expect(t.registration_submissions.map((s) => s.id)).toEqual([S2]);
  });

  it('answers not_found for another league', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: false, code: 'not_found', error: 'League not found.' });
    const result = await deleteRegistration(awardFakeDb(tables()).db, ACTOR, { registrationId: R3 });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });
});

describe('loadRegistrationContactForPlayer', () => {
  it('returns the parent of the newest accepted registration in this league', async () => {
    const t = tables();
    t.registrations[0] = reg(R1, { status: 'accepted', player_id: PLAYER });
    // Another league's, newer and from another family: ignored.
    t.registrations[2] = reg(R3, {
      period_league_id: PL_OTHER, submission_id: S2, status: 'accepted', player_id: PLAYER, created_at: '2027-03-01T00:00:00Z',
    });
    const result = await loadRegistrationContactForPlayer(awardFakeDb(t).db, ACTOR, { leagueId: LEAGUE, playerId: PLAYER });
    expect(result).toEqual({ ok: true, data: { parentName: 'Pat Lee', parentEmail: 'p@x.co', parentPhone: '555' } });
  });

  it('ignores registrations from a period of the organization the league left', async () => {
    const t = tables();
    t.registration_periods.push({
      id: FOREIGN_PERIOD, organization_id: 'old-org', season_name: 'Old', status: 'archived',
      opens_at: '2027-02-15T00:00:00Z', age_as_of: '2027-04-30',
    });
    t.registration_period_leagues.push({
      id: PL_FOREIGN, league_id: LEAGUE, period_id: FOREIGN_PERIOD, fee_cents: null, payment_instructions: null, capacity: null, updated_at: STAMP,
    });
    t.registration_submissions.push({
      id: S3, parent_first_name: 'Old', parent_last_name: 'Org', parent_email: 'o@x.co', parent_phone: '999',
      emergency_name: 'E', emergency_phone: '1', created_at: '2027-03-01T00:00:00Z',
    });
    t.registrations[0] = reg(R1, { status: 'accepted', player_id: PLAYER });
    t.registrations.push(reg(R4, {
      period_league_id: PL_FOREIGN, submission_id: S3, status: 'accepted', player_id: PLAYER, created_at: '2027-03-01T00:00:00Z',
    }));
    const result = await loadRegistrationContactForPlayer(awardFakeDb(t).db, ACTOR, { leagueId: LEAGUE, playerId: PLAYER });
    expect(result).toEqual({ ok: true, data: { parentName: 'Pat Lee', parentEmail: 'p@x.co', parentPhone: '555' } });
  });

  it('returns null when the player has no accepted registration here', async () => {
    const result = await loadRegistrationContactForPlayer(awardFakeDb(tables()).db, ACTOR, { leagueId: LEAGUE, playerId: PLAYER });
    expect(result).toEqual({ ok: true, data: null });
  });

  it('is refused without a seat', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: false, code: 'not_found', error: 'League not found.' });
    const result = await loadRegistrationContactForPlayer(awardFakeDb(tables()).db, ACTOR, { leagueId: LEAGUE, playerId: PLAYER });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });
});
