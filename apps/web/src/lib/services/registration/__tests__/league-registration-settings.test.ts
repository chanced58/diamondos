import { saveLeagueRegistrationSettings } from '../league-registration-settings';
import { registrationRpcFailure } from '../errors';
import { awardFakeDb, type Row } from '../../league-admin/__tests__/award-fake-db';
import { STALE_EDIT_MESSAGE } from '../../player-development/messages';

jest.mock('../../league-admin/authorize', () => ({ authorizeLeagueStaff: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { authorizeLeagueStaff } = jest.requireMock('../../league-admin/authorize') as { authorizeLeagueStaff: jest.Mock };
const { reportError } = jest.requireMock('@/lib/errors/report-error') as { reportError: jest.Mock };

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const PERIOD = '22222222-2222-4222-8222-222222222222';
const ORG = 'org-1';
const input = { leagueId: LEAGUE, periodId: PERIOD, ageMin: 8, ageMax: 10, feeCents: 5000, paymentInstructions: 'Venmo', capacity: 20 };

const tables = (): Record<string, Row[]> => ({
  leagues: [{ id: LEAGUE, organization_id: ORG }],
  registration_periods: [{ id: PERIOD, organization_id: ORG }],
  registration_period_leagues: [{ id: 'pl', period_id: PERIOD, league_id: LEAGUE, updated_at: 'x' }],
});

beforeEach(() => {
  jest.clearAllMocks();
  authorizeLeagueStaff.mockResolvedValue({ ok: true, data: { league: { id: LEAGUE, name: 'L' }, role: 'league_admin', isLeagueAdmin: true } });
});

describe('saveLeagueRegistrationSettings', () => {
  it('refuses a league manager', async () => {
    authorizeLeagueStaff.mockResolvedValue({ ok: false, code: 'forbidden', error: 'Only league admins can do that.' });
    const fake = awardFakeDb(tables());
    const result = await saveLeagueRegistrationSettings(fake.db, 'u', input);
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(authorizeLeagueStaff).toHaveBeenCalledWith(fake.db, 'u', LEAGUE, { requireAdmin: true, allowPlatformAdmin: true });
  });

  it('writes ages to the league and fee, instructions and capacity to the period league', async () => {
    const fake = awardFakeDb(tables());
    const result = await saveLeagueRegistrationSettings(fake.db, 'u', input);
    expect(result.ok).toBe(true);
    expect(fake.tables.leagues[0]).toMatchObject({ registration_age_min: 8, registration_age_max: 10 });
    expect(fake.tables.registration_period_leagues[0]).toMatchObject({ fee_cents: 5000, payment_instructions: 'Venmo', capacity: 20 });
  });

  it('answers not_found for a league not in the period', async () => {
    const t = tables();
    t.registration_period_leagues = [];
    const fake = awardFakeDb(t);
    expect(await saveLeagueRegistrationSettings(fake.db, 'u', input)).toMatchObject({ ok: false, code: 'not_found' });
    expect(fake.tables.leagues[0].registration_age_min).toBeUndefined();
  });

  it('answers not_found when the league moved to another organization', async () => {
    const t = tables();
    t.leagues = [{ id: LEAGUE, organization_id: 'moved' }];
    const fake = awardFakeDb(t);
    expect(await saveLeagueRegistrationSettings(fake.db, 'u', input)).toMatchObject({ ok: false, code: 'not_found' });
  });
});

describe('registrationRpcFailure', () => {
  const fail = (hint: string, extra: Record<string, unknown> = {}) =>
    registrationRpcFailure('area', { code: 'P0001', message: 'db message', details: '', hint, name: 'e', ...extra } as never, {});

  it.each([
    ['registration_closed', 'conflict', 'Registration is closed.'],
    ['registration_rate_limited', 'conflict', 'Too many registrations from this connection. Try again in an hour.'],
    ['registration_changed', 'conflict', STALE_EDIT_MESSAGE],
    ['registration_not_pending', 'conflict', 'This registration was already decided.'],
    ['player_in_other_organization', 'conflict', 'This player belongs to a league outside this organization.'],
    ['player_in_progress_game', 'conflict', 'This player is in a game in progress. Try again after it ends.'],
    ['player_on_team_outside_organization', 'conflict', 'This player is on a team outside this organization.'],
    ['player_combined_away', 'conflict', 'This player was combined into another player. Choose the player they were combined into.'],
    ['registration_league_not_offered', 'conflict', "That league isn't taking registrations."],
    ['player_not_in_organization', 'invalid', 'Choose one of the suggested players.'],
    ['registration_match_guest', 'invalid', 'Choose one of the suggested players.'],
    ['registration_age_change_not_allowed', 'forbidden', "Only league admins change a league's registration ages."],
  ])('maps %s', (hint, code, error) => {
    expect(fail(hint)).toEqual({ ok: false, code, error });
  });

  it('uses the readable database message for invalid input and a generic one otherwise', () => {
    expect(fail('invalid_registration_input')).toEqual({ ok: false, code: 'invalid', error: 'db message' });
    expect(fail('registration_question_limit', { code: 'XX000' })).toEqual({
      ok: false,
      code: 'invalid',
      error: 'Check the form and try again.',
    });
  });

  it('reports and fails anything else', () => {
    const result = fail('something_else');
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(reportError).toHaveBeenCalledWith('area', expect.anything(), expect.anything());
  });
});
