import { createHash } from 'node:crypto';
import { loadOpenRegistrationBanner } from '../open-banner';
import { loadPublicRegistrationForm, QUESTIONS_CHANGED, submitRegistration, WAIVER_CHANGED } from '../public-registration';
import { awardFakeDb, type Row } from '../../league-admin/__tests__/award-fake-db';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({ loadOrganizationFeatures: jest.fn() }));
jest.mock('../registration-email', () => ({ sendRegistrationConfirmation: jest.fn() }));

const { reportError } = jest.requireMock('@/lib/errors/report-error') as { reportError: jest.Mock };
const { loadOrganizationFeatures } = jest.requireMock('@/lib/features/effective-features') as { loadOrganizationFeatures: jest.Mock };
const { sendRegistrationConfirmation } = jest.requireMock('../registration-email') as { sendRegistrationConfirmation: jest.Mock };

const ORG = '11111111-1111-4111-8111-111111111111';
const PERIOD = '22222222-2222-4222-8222-222222222222';
const L1 = '33333333-3333-4333-8333-333333333331';
const L2 = '33333333-3333-4333-8333-333333333332';
const L3 = '33333333-3333-4333-8333-333333333333';
const PL1 = '44444444-4444-4444-8444-444444444441';
const PL2 = '44444444-4444-4444-8444-444444444442';
const PL3 = '44444444-4444-4444-8444-444444444443';
const Q1 = '55555555-5555-4555-8555-555555555551';
const KEY = '66666666-6666-4666-8666-666666666666';
const DAY = 86_400_000;
const WAIVER = 'I agree — signé.';
const WAIVER_SHA256 = createHash('sha256').update(Buffer.from(WAIVER, 'utf8')).digest('hex');
const REVISION = 2;

const tables = (period: Partial<Row> = {}): Record<string, Row[]> => ({
  organizations: [{ id: ORG, name: 'Org', slug: 'org', auto_created: false }],
  registration_periods: [
    {
      id: PERIOD,
      organization_id: ORG,
      season_name: 'Spring 2027',
      status: 'published',
      opens_at: new Date(Date.now() - DAY).toISOString(),
      closes_at: new Date(Date.now() + DAY).toISOString(),
      time_zone: 'America/Chicago',
      age_as_of: '2027-04-30',
      intro_text: null,
      waiver_text: WAIVER,
      contact_email: 'org@x.co',
      contact_phone: null,
      questions_revision: REVISION,
      ...period,
    },
  ],
  registration_period_leagues: [
    { id: PL1, period_id: PERIOD, league_id: L1, is_offered: true, fee_cents: 8500, payment_instructions: 'Venmo', capacity: 1, sort_order: 0 },
    { id: PL2, period_id: PERIOD, league_id: L2, is_offered: true, fee_cents: null, payment_instructions: null, capacity: null, sort_order: 1 },
    { id: PL3, period_id: PERIOD, league_id: L3, is_offered: false, fee_cents: null, payment_instructions: null, capacity: null, sort_order: 2 },
  ],
  leagues: [
    { id: L1, name: 'Minors', organization_id: ORG, registration_age_min: 8, registration_age_max: 10 },
    { id: L2, name: 'Majors', organization_id: ORG, registration_age_min: 11, registration_age_max: null },
    { id: L3, name: 'Hidden', organization_id: ORG, registration_age_min: null, registration_age_max: null },
  ],
  registrations: [{ id: 'r1', period_league_id: PL1, status: 'pending' }],
  registration_questions: [
    { id: Q1, period_id: PERIOD, league_ids: null, label: 'Allergies?', help_text: null, kind: 'short_text', options: [], required: true, sort_order: 0 },
  ],
});

const player = (over: Record<string, unknown> = {}) => ({
  firstName: 'Sam',
  lastName: 'Lee',
  dateOfBirth: '2017-01-01', // 10 on 2027-04-30
  periodLeagueId: PL1,
  answers: {},
  ...over,
});
const submission = (players = [player()]) => ({
  periodId: PERIOD,
  idempotencyKey: KEY,
  parent: { firstName: 'Pat', lastName: 'Lee', email: 'pat@x.co', phone: '5551234567' },
  emergency: { name: 'Gran', phone: '5557654321' },
  players,
  waiverAccepted: true,
  waiverSha256: WAIVER_SHA256,
  questionsRevision: REVISION,
});

const okRpc = (duplicate = false) => () => ({
  data: {
    submissionId: 's1',
    duplicate,
    registrations: [
      { id: 'reg1', periodLeagueId: PL1, waitlisted: true },
      { id: 'reg2', periodLeagueId: PL2, waitlisted: false },
    ],
  },
  error: null,
});

beforeEach(() => {
  jest.clearAllMocks();
  loadOrganizationFeatures.mockResolvedValue(new Set());
  sendRegistrationConfirmation.mockResolvedValue(undefined);
});

describe('loadPublicRegistrationForm', () => {
  it('is closed with period null when nothing is published', async () => {
    const t = tables();
    t.registration_periods = [];
    const result = await loadPublicRegistrationForm(awardFakeDb(t).db, ORG);
    expect(result).toMatchObject({ ok: true, data: { state: 'closed', period: null, leagues: [] } });
  });

  it('is upcoming when the published period opens later', async () => {
    const t = tables({ opens_at: new Date(Date.now() + DAY).toISOString(), closes_at: new Date(Date.now() + 5 * DAY).toISOString() });
    const result = await loadPublicRegistrationForm(awardFakeDb(t).db, ORG);
    expect(result).toMatchObject({ ok: true, data: { state: 'upcoming', period: { id: PERIOD } } });
  });

  it('is closed once the period has ended', async () => {
    const t = tables({ closes_at: new Date(Date.now() - 1000).toISOString() });
    const result = await loadPublicRegistrationForm(awardFakeDb(t).db, ORG);
    expect(result).toMatchObject({ ok: true, data: { state: 'closed', period: null } });
  });

  it('lists only offered leagues of the organization and flags a full one as waitlist only', async () => {
    const t = tables();
    t.leagues[1].organization_id = 'other';
    const result = await loadPublicRegistrationForm(awardFakeDb(t).db, ORG);
    if (!result.ok) throw new Error('expected ok');
    expect(result.data.state).toBe('open');
    expect(result.data.leagues.map((l) => l.name)).toEqual(['Minors']);
    expect(result.data.leagues[0]).toMatchObject({ periodLeagueId: PL1, waitlistOnly: true, feeCents: 8500 });
  });

  it('returns the questions revision and the waiver\'s SHA-256 with the open period', async () => {
    const result = await loadPublicRegistrationForm(awardFakeDb(tables()).db, ORG);
    expect(result).toMatchObject({ ok: true, data: { period: { questionsRevision: REVISION, waiverSha256: WAIVER_SHA256 } } });
  });

  it('returns no questions without the custom form feature, and the questions with it', async () => {
    const without = await loadPublicRegistrationForm(awardFakeDb(tables()).db, ORG);
    if (!without.ok) throw new Error('expected ok');
    expect(without.data.questions).toEqual([]);

    loadOrganizationFeatures.mockResolvedValue(new Set(['custom_registration_form']));
    const withFeature = await loadPublicRegistrationForm(awardFakeDb(tables()).db, ORG);
    if (!withFeature.ok) throw new Error('expected ok');
    expect(withFeature.data.questions.map((q) => q.id)).toEqual([Q1]);
  });
});

describe('submitRegistration', () => {
  it('refuses a child whose age fits no chosen league', async () => {
    const { db, rpcCalls } = awardFakeDb(tables(), { rpc: okRpc() });
    const result = await submitRegistration(db, submission([player({ dateOfBirth: '2010-01-01' })]), { ipHash: null });
    expect(result).toEqual({ ok: false, code: 'invalid', error: "Sam isn't in the age range for Minors." });
    expect(rpcCalls).toHaveLength(0);
  });

  it('refuses a birthdate more than 100 years back', async () => {
    const { db } = awardFakeDb(tables(), { rpc: okRpc() });
    const result = await submitRegistration(db, submission([player({ dateOfBirth: '1900-01-01' })]), { ipHash: null });
    expect(result).toEqual({ ok: false, code: 'invalid', error: "Check Sam's birthdate." });
  });

  it('refuses a league that is not offered', async () => {
    const { db } = awardFakeDb(tables(), { rpc: okRpc() });
    const result = await submitRegistration(db, submission([player({ periodLeagueId: PL3 })]), { ipHash: null });
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('refuses a missing required answer when the organization has the feature', async () => {
    loadOrganizationFeatures.mockResolvedValue(new Set(['custom_registration_form']));
    const { db, rpcCalls } = awardFakeDb(tables(), { rpc: okRpc() });
    const result = await submitRegistration(db, submission(), { ipHash: null });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpcCalls).toHaveLength(0);
  });

  it('drops answers before the database without the feature', async () => {
    const { db, rpcCalls } = awardFakeDb(tables(), { rpc: okRpc() });
    await submitRegistration(db, submission([player({ answers: { [Q1]: 'peanuts' } })]), { ipHash: 'h' });
    const args = rpcCalls[0][1] as { p_players: { answers: unknown[] }[]; p_ip_hash: string; p_contact: Record<string, string> };
    expect(args.p_players[0].answers).toEqual([]);
    expect(args.p_ip_hash).toBe('h');
    expect(args.p_contact.waiverSha256).toBe(WAIVER_SHA256);
  });

  it('sends checked answers with the feature', async () => {
    loadOrganizationFeatures.mockResolvedValue(new Set(['custom_registration_form']));
    const { db, rpcCalls } = awardFakeDb(tables(), { rpc: okRpc() });
    await submitRegistration(db, submission([player({ answers: { [Q1]: 'peanuts' } })]), { ipHash: null });
    const args = rpcCalls[0][1] as { p_players: { answers: unknown[] }[] };
    expect(args.p_players[0].answers).toEqual([{ questionId: Q1, label: 'Allergies?', value: 'peanuts' }]);
  });

  it('answers conflict "Registration is closed." with no email when the database says closed', async () => {
    const { db } = awardFakeDb(tables(), {
      rpc: () => ({ data: null, error: { code: 'P0001', message: 'closed', hint: 'registration_closed' } }),
    });
    const result = await submitRegistration(db, submission(), { ipHash: null });
    expect(result).toEqual({ ok: false, code: 'conflict', error: 'Registration is closed.' });
    expect(sendRegistrationConfirmation).not.toHaveBeenCalled();
  });

  it('does not leak a database message on an unknown failure', async () => {
    const { db } = awardFakeDb(tables(), { rpc: () => ({ data: null, error: { code: 'XX000', message: 'secret internals' } }) });
    const result = await submitRegistration(db, submission(), { ipHash: null });
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('emails once with every player and returns the registrations', async () => {
    const { db } = awardFakeDb(tables(), { rpc: okRpc() });
    const players = [player(), player({ firstName: 'Kim', dateOfBirth: '2015-01-01', periodLeagueId: PL2 })];
    const result = await submitRegistration(db, submission(players), { ipHash: null });
    expect(result).toMatchObject({
      ok: true,
      data: {
        submissionId: 's1',
        registrations: [
          { id: 'reg1', periodLeagueId: PL1, playerName: 'Sam Lee', leagueName: 'Minors', feeCents: 8500, paymentInstructions: 'Venmo', waitlisted: true },
          { id: 'reg2', periodLeagueId: PL2, playerName: 'Kim Lee', leagueName: 'Majors', feeCents: null, paymentInstructions: null, waitlisted: false },
        ],
      },
    });
    expect(sendRegistrationConfirmation).toHaveBeenCalledTimes(1);
    const sent = sendRegistrationConfirmation.mock.calls[0][0];
    expect(sent).toMatchObject({ to: 'pat@x.co', replyTo: 'org@x.co', organizationName: 'Org', seasonName: 'Spring 2027' });
    expect(sent.players).toHaveLength(2);
  });

  it('answers a stored retry from what was stored, with no email', async () => {
    const t = tables();
    t.registration_submissions = [{ id: 's1', period_id: PERIOD, idempotency_key: KEY }];
    t.registrations = [{ id: 'reg1', submission_id: 's1', period_league_id: PL1, first_name: 'Sam', last_name: 'Lee', waitlisted: false, status: 'pending' }];
    const { db } = awardFakeDb(t, {
      rpc: () => ({ data: { submissionId: 's1', duplicate: true, registrations: [] }, error: null }),
    });
    const retry = submission([player({ firstName: 'Kim', dateOfBirth: '2015-01-01', periodLeagueId: PL2 })]);
    const result = await submitRegistration(db, retry, { ipHash: null });
    expect(result).toEqual({
      ok: true,
      data: {
        submissionId: 's1',
        duplicate: true,
        registrations: [
          { id: 'reg1', periodLeagueId: PL1, leagueName: 'Minors', playerName: 'Sam Lee', feeCents: 8500, paymentInstructions: 'Venmo', waitlisted: false },
        ],
      },
    });
    expect(sendRegistrationConfirmation).not.toHaveBeenCalled();
  });

  it('answers a concurrent duplicate of the same key from the stored rows, not this payload, with no email', async () => {
    const t = tables();
    t.registrations = [{ id: 'reg1', submission_id: 's1', period_league_id: PL1, first_name: 'Sam', last_name: 'Lee', waitlisted: false, status: 'pending' }];
    const { db } = awardFakeDb(t, {
      rpc: () => ({ data: { submissionId: 's1', duplicate: true, registrations: [{ id: 'reg1', periodLeagueId: PL1, waitlisted: false }] }, error: null }),
    });
    const other = submission([player({ firstName: 'Kim', dateOfBirth: '2015-01-01', periodLeagueId: PL2 })]);
    const result = await submitRegistration(db, other, { ipHash: null });
    expect(result).toEqual({
      ok: true,
      data: {
        submissionId: 's1',
        duplicate: true,
        registrations: [
          { id: 'reg1', periodLeagueId: PL1, leagueName: 'Minors', playerName: 'Sam Lee', feeCents: 8500, paymentInstructions: 'Venmo', waitlisted: false },
        ],
      },
    });
    expect(sendRegistrationConfirmation).not.toHaveBeenCalled();
  });

  it('sends the family\'s waiver hash and questions revision, and refuses either when it changed', async () => {
    const same = awardFakeDb(tables(), { rpc: okRpc() });
    expect(await submitRegistration(same.db, submission(), { ipHash: null })).toMatchObject({ ok: true });
    const contact = (same.rpcCalls[0][1] as { p_contact: Record<string, unknown> }).p_contact;
    expect(contact).toMatchObject({ waiverSha256: WAIVER_SHA256, questionsRevision: REVISION });

    const edited = awardFakeDb(tables({ waiver_text: 'A new waiver.' }), { rpc: okRpc() });
    expect(await submitRegistration(edited.db, submission(), { ipHash: null })).toEqual({
      ok: false,
      code: 'conflict',
      error: WAIVER_CHANGED,
    });
    expect(edited.rpcCalls).toHaveLength(0);

    const replaced = awardFakeDb(tables({ questions_revision: REVISION + 1 }), { rpc: okRpc() });
    expect(await submitRegistration(replaced.db, submission(), { ipHash: null })).toEqual({
      ok: false,
      code: 'conflict',
      error: QUESTIONS_CHANGED,
    });
    expect(replaced.rpcCalls).toHaveLength(0);
  });

  it.each([
    ['registration_waiver_changed', WAIVER_CHANGED],
    ['registration_questions_changed', QUESTIONS_CHANGED],
  ])('answers the database\'s %s as a conflict, unreported', async (hint, message) => {
    const { db } = awardFakeDb(tables(), { rpc: () => ({ data: null, error: { code: 'P0001', message: 'changed', hint } }) });
    expect(await submitRegistration(db, submission(), { ipHash: null })).toEqual({ ok: false, code: 'conflict', error: message });
    expect(reportError).not.toHaveBeenCalled();
    expect(sendRegistrationConfirmation).not.toHaveBeenCalled();
  });

  it('refuses a submission without the waiver hash or the questions revision', async () => {
    const without = (key: string) => Object.fromEntries(Object.entries(submission()).filter(([k]) => k !== key));
    for (const body of [without('waiverSha256'), without('questionsRevision')]) {
      const { db, rpcCalls } = awardFakeDb(tables(), { rpc: okRpc() });
      expect(await submitRegistration(db, body, { ipHash: null })).toMatchObject({ ok: false, code: 'invalid' });
      expect(rpcCalls).toHaveLength(0);
    }
  });

  it('answers a stored retry even after the period was archived', async () => {
    const t = tables({ status: 'archived' });
    t.registration_submissions = [{ id: 's1', period_id: PERIOD, idempotency_key: KEY }];
    const { db } = awardFakeDb(t, {
      rpc: () => ({ data: { submissionId: 's1', duplicate: true, registrations: [] }, error: null }),
    });
    const result = await submitRegistration(db, submission(), { ipHash: null });
    expect(result).toMatchObject({ ok: true, data: { duplicate: true } });
  });

  it('refuses with "Registration is closed." before any age check once the window has passed', async () => {
    const t = tables({ closes_at: new Date(Date.now() - 1000).toISOString() });
    const { db, rpcCalls } = awardFakeDb(t, { rpc: okRpc() });
    const result = await submitRegistration(db, submission([player({ dateOfBirth: '2010-01-01' })]), { ipHash: null });
    expect(result).toEqual({ ok: false, code: 'conflict', error: 'Registration is closed.' });
    expect(rpcCalls).toHaveLength(0);
  });

  it('refuses before the period opens', async () => {
    const t = tables({ opens_at: new Date(Date.now() + DAY).toISOString() });
    const { db } = awardFakeDb(t, { rpc: okRpc() });
    const result = await submitRegistration(db, submission(), { ipHash: null });
    expect(result).toEqual({ ok: false, code: 'conflict', error: 'Registration is closed.' });
  });

  it('reports a failed email as registration.email and still succeeds', async () => {
    sendRegistrationConfirmation.mockRejectedValue(new Error('smtp down'));
    const { db } = awardFakeDb(tables(), { rpc: okRpc() });
    const result = await submitRegistration(db, submission(), { ipHash: null });
    expect(result.ok).toBe(true);
    expect(reportError).toHaveBeenCalledWith('registration.email', expect.any(Error), expect.anything());
  });
});

describe('loadOpenRegistrationBanner', () => {
  it('returns the season while a published period is open', async () => {
    const db = awardFakeDb(tables()).db as never;
    await expect(loadOpenRegistrationBanner(db, ORG)).resolves.toEqual({ seasonName: 'Spring 2027' });
  });

  it('returns null for a closed or upcoming period, or none', async () => {
    const closed = awardFakeDb(tables({ closes_at: new Date(Date.now() - 1000).toISOString() })).db as never;
    await expect(loadOpenRegistrationBanner(closed, ORG)).resolves.toBeNull();
    const upcoming = awardFakeDb(tables({ opens_at: new Date(Date.now() + DAY).toISOString() })).db as never;
    await expect(loadOpenRegistrationBanner(upcoming, ORG)).resolves.toBeNull();
    await expect(loadOpenRegistrationBanner(awardFakeDb(tables()).db as never, 'other')).resolves.toBeNull();
  });

  it('reports a failed read and returns null', async () => {
    const failing = {
      from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'boom' } }) }) }) }) }),
    } as never;
    await expect(loadOpenRegistrationBanner(failing, ORG)).resolves.toBeNull();
    expect(reportError).toHaveBeenCalled();
  });

  it('returns null when the read throws', async () => {
    const throwing = {
      from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => { throw new TypeError('fetch failed'); } }) }) }) }),
    } as never;
    await expect(loadOpenRegistrationBanner(throwing, ORG)).resolves.toBeNull();
    expect(reportError).toHaveBeenCalledWith('registration.public', expect.any(TypeError), expect.anything());
  });
});
