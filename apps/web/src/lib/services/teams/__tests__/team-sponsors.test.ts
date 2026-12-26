import {
  authorizeTeamSponsorWrite,
  deleteTeamSponsorAd,
  loadTeamSponsorsAdmin,
  moveTeamSponsorAd,
  saveTeamSponsorAd,
  setTeamSponsorDisplay,
  teamSponsorsAllowed,
  TEAM_SPONSORS_NO_LEAGUE,
  TEAM_SPONSORS_PLAN_REQUIRED,
} from '../team-sponsors';
import { promotionFakeDb, type Row } from '../../league-admin/__tests__/promotion-fake-db';
import { serviceError, serviceOk } from '../../result';
import { Feature } from '@baseball/shared';

jest.mock('../../league-admin/authorize', () => ({ authorizeLeagueStaff: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({ loadFeaturesWithTier: jest.fn(), loadLeagueFeatures: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { authorizeLeagueStaff } = jest.requireMock('../../league-admin/authorize') as { authorizeLeagueStaff: jest.Mock };
const { reportError } = jest.requireMock('@/lib/errors/report-error') as { reportError: jest.Mock };
const { loadFeaturesWithTier, loadLeagueFeatures } = jest.requireMock('@/lib/features/effective-features') as {
  loadFeaturesWithTier: jest.Mock;
  loadLeagueFeatures: jest.Mock;
};

const TEAM_A = '11111111-1111-4111-8111-111111111111';
const TEAM_B = '22222222-2222-4222-8222-222222222222';
const LEAGUE_X = '33333333-3333-4333-8333-333333333333';
const LEAGUE_Y = '44444444-4444-4444-8444-444444444444';
const OWNED = '55555555-5555-4555-8555-555555555555';
const FILE = '0b6c7c8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d.png';
const PHOTO = `teams/${TEAM_A}/ads/${FILE}`;
const VERSION = '2027-01-01T00:00:00.123456+00:00';
const id = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

const adInput = (overrides: Record<string, unknown> = {}) => ({
  ownerKind: 'team',
  ownerId: TEAM_A,
  sponsorName: 'Acme',
  imagePath: PHOTO,
  linkUrl: null,
  startsOn: null,
  endsOn: null,
  timeZone: 'America/Chicago',
  ...overrides,
});

const adRow = (n: number, teamId: string, overrides: Row = {}): Row => ({
  id: id(n), team_id: teamId, sponsor_name: `S${n}`, image_path: `teams/${teamId}/ads/${FILE}`, link_url: null,
  starts_at: null, ends_at: null, time_zone: 'UTC', sort_order: n, updated_at: VERSION, ...overrides,
});

interface Setup {
  role?: string | null;
  memberLeagues?: string[];
  adminOf?: string[];
  platformAdmin?: boolean;
  teamFeatures?: Feature[];
  teamTier?: string | null;
  leaguesWithManagement?: string[];
  extra?: Record<string, Row[]>;
  noTeam?: boolean;
  failTable?: string;
  rpcResult?: { data: unknown; error: null };
}

/** Saves insert through a function that answers the new id; moves answer true. */
const SAVED = { data: id(99), error: null };

function setup(s: Setup = {}) {
  const fake = promotionFakeDb({
    teams: s.noTeam ? [] : [{ id: TEAM_A }],
    team_members: s.role ? [{ team_id: TEAM_A, user_id: 'u1', role: s.role, is_active: true }] : [],
    league_members: (s.memberLeagues ?? []).map((league_id) => ({ team_id: TEAM_A, league_id, is_active: true })),
    opponent_teams: [{ id: OWNED, league_id: LEAGUE_X, linked_team_id: null, is_historical: false }],
    user_profiles: [{ id: 'u1', is_platform_admin: s.platformAdmin === true }],
    team_sponsor_ads: [],
    ...s.extra,
  }, { rpcResult: s.rpcResult, failTable: s.failTable });
  authorizeLeagueStaff.mockImplementation(async (_db: unknown, _actor: string, leagueId: string) =>
    (s.adminOf ?? []).includes(leagueId) ? serviceOk({}) : serviceError('not_found', 'League not found.'),
  );
  loadFeaturesWithTier.mockResolvedValue(
    new Map([[TEAM_A, { features: new Set(s.teamFeatures ?? []), tier: s.teamTier === undefined ? 'free' : s.teamTier }]]),
  );
  loadLeagueFeatures.mockImplementation(async (_db: unknown, leagueId: string) =>
    new Set((s.leaguesWithManagement ?? []).includes(leagueId) ? [Feature.LEAGUE_MANAGEMENT] : []),
  );
  return fake;
}

beforeEach(() => jest.clearAllMocks());

describe('saveTeamSponsorAd', () => {
  it('should let a head coach of a branded team in a league save a sponsor', async () => {
    const { db, rpcCalls } = setup({ rpcResult: SAVED, role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING] });
    rpcCalls.length = 0;
    const result = await saveTeamSponsorAd(db, 'u1', adInput());
    expect(result.ok).toBe(true);
    expect(rpcCalls.map(([name]) => name)).toEqual(['insert_team_sponsor_ad']);
  });

  it('should refuse with the plan message when neither the team nor its league has the feature', async () => {
    const { db } = setup({ rpcResult: SAVED, role: 'head_coach', memberLeagues: [LEAGUE_X] });
    expect(await saveTeamSponsorAd(db, 'u1', adInput())).toEqual({ ok: false, code: 'forbidden', error: TEAM_SPONSORS_PLAN_REQUIRED });
  });

  it('should refuse a team whose feature lookup failed even when the fallback lists branding', async () => {
    const { db } = setup({ rpcResult: SAVED, role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING], teamTier: null });
    expect(await saveTeamSponsorAd(db, 'u1', adInput())).toMatchObject({ ok: false, code: 'forbidden', error: TEAM_SPONSORS_PLAN_REQUIRED });
  });

  it('should answer conflict for a team in no league', async () => {
    const { db } = setup({ rpcResult: SAVED, role: 'head_coach', teamFeatures: [Feature.CUSTOM_BRANDING] });
    expect(await saveTeamSponsorAd(db, 'u1', adInput())).toEqual({ ok: false, code: 'conflict', error: TEAM_SPONSORS_NO_LEAGUE });
  });

  it('should let an assistant coach save', async () => {
    const { db } = setup({ rpcResult: SAVED, role: 'assistant_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING] });
    expect((await saveTeamSponsorAd(db, 'u1', adInput())).ok).toBe(true);
  });

  it.each(['parent', 'player', 'scorekeeper'])('should refuse a %s', async (role) => {
    const { db, rpcCalls } = setup({ rpcResult: SAVED, role, memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING] });
    const result = await saveTeamSponsorAd(db, 'u1', adInput());
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls).toEqual([]);
  });

  it("should let an admin of a league the team is in save when the league has league management", async () => {
    const { db } = setup({ rpcResult: SAVED, memberLeagues: [LEAGUE_X], adminOf: [LEAGUE_X], leaguesWithManagement: [LEAGUE_X] });
    expect((await saveTeamSponsorAd(db, 'u1', adInput())).ok).toBe(true);
  });

  it('should refuse an admin of a league the team is not in (Review Focus 3)', async () => {
    const { db, rpcCalls } = setup({ rpcResult: SAVED, memberLeagues: [LEAGUE_X], adminOf: [LEAGUE_Y], leaguesWithManagement: [LEAGUE_X, LEAGUE_Y] });
    const result = await saveTeamSponsorAd(db, 'u1', adInput());
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls).toEqual([]);
    expect(authorizeLeagueStaff).not.toHaveBeenCalledWith(expect.anything(), 'u1', LEAGUE_Y, expect.anything());
  });

  it('should refuse an inactive-membership league: only active league_members count', async () => {
    const { db } = setup({ rpcResult: SAVED, adminOf: [LEAGUE_X], leaguesWithManagement: [LEAGUE_X], extra: { league_members: [{ team_id: TEAM_A, league_id: LEAGUE_X, is_active: false }] } });
    expect(await saveTeamSponsorAd(db, 'u1', adInput())).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('should let a platform admin save', async () => {
    const { db } = setup({ rpcResult: SAVED, platformAdmin: true, memberLeagues: [LEAGUE_X], leaguesWithManagement: [LEAGUE_X] });
    expect((await saveTeamSponsorAd(db, 'u1', adInput())).ok).toBe(true);
  });

  it("should let its league's admin save for a league-owned team", async () => {
    const { db } = setup({ rpcResult: SAVED, adminOf: [LEAGUE_X], leaguesWithManagement: [LEAGUE_X] });
    const path = `opponent-teams/${OWNED}/ads/${FILE}`;
    const result = await saveTeamSponsorAd(db, 'u1', adInput({ ownerKind: 'opponent_team', ownerId: OWNED, imagePath: path }));
    expect(result.ok).toBe(true);
  });

  it('should refuse a head coach of some app team for a league-owned team', async () => {
    const { db } = setup({ rpcResult: SAVED, role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING], leaguesWithManagement: [LEAGUE_X] });
    const path = `opponent-teams/${OWNED}/ads/${FILE}`;
    const result = await saveTeamSponsorAd(db, 'u1', adInput({ ownerKind: 'opponent_team', ownerId: OWNED, imagePath: path }));
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('should refuse a league-owned team whose league lacks league management', async () => {
    const { db } = setup({ rpcResult: SAVED, adminOf: [LEAGUE_X] });
    const path = `opponent-teams/${OWNED}/ads/${FILE}`;
    expect(await saveTeamSponsorAd(db, 'u1', adInput({ ownerKind: 'opponent_team', ownerId: OWNED, imagePath: path }))).toEqual({
      ok: false, code: 'forbidden', error: TEAM_SPONSORS_PLAN_REQUIRED,
    });
  });

  it.each([
    ['a linked roster record', { linked_team_id: TEAM_A }],
    ['a historical team', { is_historical: true }],
    ['a team with no league', { league_id: null }],
  ])('should answer not_found for %s', async (_name, patch) => {
    const record = { id: OWNED, league_id: LEAGUE_X, linked_team_id: null, is_historical: false, ...patch };
    const fake = setup({ rpcResult: SAVED, adminOf: [LEAGUE_X], leaguesWithManagement: [LEAGUE_X], extra: { opponent_teams: [record] } });
    const path = `opponent-teams/${OWNED}/ads/${FILE}`;
    expect(await saveTeamSponsorAd(fake.db, 'u1', adInput({ ownerKind: 'opponent_team', ownerId: OWNED, imagePath: path }))).toMatchObject({
      ok: false, code: 'not_found',
    });
  });

  it("should refuse another team's photo path", async () => {
    const { db, rpcCalls, tables } = setup({ rpcResult: SAVED, role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING] });
    const result = await saveTeamSponsorAd(db, 'u1', adInput({ imagePath: `teams/${TEAM_B}/ads/${FILE}` }));
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpcCalls).toEqual([]);
    expect(tables.team_sponsor_ads).toEqual([]);
  });
});

describe("another team's ads (Review Focus 2)", () => {
  const foreign = { team_sponsor_ads: [adRow(1, TEAM_B)] };

  it('should answer not_found and delete nothing when a coach deletes team B ad', async () => {
    const fake = setup({ role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING], extra: foreign });
    const result = await deleteTeamSponsorAd(fake.db, 'u1', { ownerKind: 'team', ownerId: TEAM_A, id: id(1) });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(fake.tables.team_sponsor_ads).toHaveLength(1);
    expect(fake.removed).toEqual([]);
  });

  it('should answer not_found and issue no move when a coach moves team B ad', async () => {
    const fake = setup({ role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING], extra: foreign });
    const result = await moveTeamSponsorAd(fake.db, 'u1', { ownerKind: 'team', ownerId: TEAM_A, id: id(1), direction: 'up' });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(fake.rpcCalls).toEqual([]);
  });

  it('should answer not_found when a coach edits team B ad through save', async () => {
    const fake = setup({ role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING], extra: foreign });
    const result = await saveTeamSponsorAd(fake.db, 'u1', adInput({ id: id(1), expectedUpdatedAt: VERSION }));
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(fake.tables.team_sponsor_ads[0].sponsor_name).toBe('S1');
  });

  it("should delete and move the team's own ad", async () => {
    const fake = setup({ role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING], extra: { team_sponsor_ads: [adRow(1, TEAM_A)] } });
    expect((await moveTeamSponsorAd(fake.db, 'u1', { ownerKind: 'team', ownerId: TEAM_A, id: id(1), direction: 'down' })).ok).toBe(true);
    expect(fake.rpcCalls.map(([name]) => name)).toEqual(['move_team_sponsor_ad']);
    expect((await deleteTeamSponsorAd(fake.db, 'u1', { ownerKind: 'team', ownerId: TEAM_A, id: id(1) })).ok).toBe(true);
    expect(fake.tables.team_sponsor_ads).toEqual([]);
  });
});

describe('setTeamSponsorDisplay', () => {
  it('should save the display choice for a writer', async () => {
    const fake = setup({ role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING], extra: { teams: [{ id: TEAM_A, sponsor_ads_display: 'hidden' }] } });
    expect(await setTeamSponsorDisplay(fake.db, 'u1', { ownerKind: 'team', ownerId: TEAM_A, display: 'slideshow' })).toEqual({ ok: true, data: { display: 'slideshow' } });
    expect(fake.tables.teams[0].sponsor_ads_display).toBe('slideshow');
  });

  it('should refuse a non-writer', async () => {
    const fake = setup({ role: 'player', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING] });
    expect(await setTeamSponsorDisplay(fake.db, 'u1', { ownerKind: 'team', ownerId: TEAM_A, display: 'constant' })).toMatchObject({ ok: false, code: 'forbidden' });
  });
});

describe('loadTeamSponsorsAdmin', () => {
  it('should list the sponsors read-only for a coach whose plan lacks them', async () => {
    const fake = setup({ role: 'head_coach', memberLeagues: [LEAGUE_X], extra: { teams: [{ id: TEAM_A, sponsor_ads_display: 'constant' }], team_sponsor_ads: [adRow(1, TEAM_A)] } });
    const result = await loadTeamSponsorsAdmin(fake.db, 'u1', { ownerKind: 'team', ownerId: TEAM_A });
    expect(result.ok && result.data).toMatchObject({ allowed: false, noLeague: false, sponsorAdsDisplay: 'constant' });
    expect(result.ok && result.data.sponsorAds).toHaveLength(1);
  });

  it('should report noLeague for a team in no league', async () => {
    const fake = setup({ role: 'head_coach', teamFeatures: [Feature.CUSTOM_BRANDING], extra: { teams: [{ id: TEAM_A, sponsor_ads_display: 'hidden' }] } });
    const result = await loadTeamSponsorsAdmin(fake.db, 'u1', { ownerKind: 'team', ownerId: TEAM_A });
    expect(result.ok && result.data).toMatchObject({ allowed: false, noLeague: true });
  });

  it('should refuse a parent', async () => {
    const fake = setup({ role: 'parent', memberLeagues: [LEAGUE_X] });
    expect(await loadTeamSponsorsAdmin(fake.db, 'u1', { ownerKind: 'team', ownerId: TEAM_A })).toMatchObject({ ok: false, code: 'forbidden' });
  });
});

describe('teamSponsorsAllowed and authorizeTeamSponsorWrite', () => {
  it('should report the failed read with its cause and answer not allowed', async () => {
    const { db } = setup({ memberLeagues: [LEAGUE_X], leaguesWithManagement: [LEAGUE_X], failTable: 'league_members' });
    expect(await teamSponsorsAllowed(db, { kind: 'team', id: TEAM_A })).toEqual({ allowed: false, noLeague: false });
    expect(reportError).toHaveBeenCalledTimes(1);
    const [area, error, context] = reportError.mock.calls[0];
    expect(area).toBe('team.sponsors');
    expect(error).toMatchObject({ message: 'league_members failed' });
    expect(context.details).toMatchObject({ ownerKind: 'team', ownerId: TEAM_A, step: 'read team leagues' });
  });

  it('should report nothing for a missing team', async () => {
    const { db } = setup({ noTeam: true });
    expect(await teamSponsorsAllowed(db, { kind: 'team', id: TEAM_A })).toEqual({ allowed: false, noLeague: false });
    expect(reportError).not.toHaveBeenCalled();
  });

  it('should answer not_found for a team that does not exist, platform admins included', async () => {
    const { db } = setup({ noTeam: true, platformAdmin: true });
    expect(await saveTeamSponsorAd(db, 'u1', adInput())).toEqual({ ok: false, code: 'not_found', error: 'Team not found.' });
  });

  it('should allow an app team through a league with league management', async () => {
    const { db } = setup({ memberLeagues: [LEAGUE_X], leaguesWithManagement: [LEAGUE_X] });
    expect(await teamSponsorsAllowed(db, { kind: 'team', id: TEAM_A })).toEqual({ allowed: true, noLeague: false });
  });

  it('should report an app team in no league as not allowed with noLeague', async () => {
    const { db } = setup({ teamFeatures: [Feature.CUSTOM_BRANDING] });
    expect(await teamSponsorsAllowed(db, { kind: 'team', id: TEAM_A })).toEqual({ allowed: false, noLeague: true });
  });

  it('should never report noLeague for a league-owned team', async () => {
    const { db } = setup({ leaguesWithManagement: [LEAGUE_X] });
    expect(await teamSponsorsAllowed(db, { kind: 'opponent_team', id: OWNED })).toEqual({ allowed: true, noLeague: false });
  });

  it('should return the owner when the write is authorized', async () => {
    const { db } = setup({ role: 'head_coach', memberLeagues: [LEAGUE_X], teamFeatures: [Feature.CUSTOM_BRANDING] });
    expect(await authorizeTeamSponsorWrite(db, 'u1', { kind: 'team', id: TEAM_A })).toEqual({ ok: true, data: { owner: { kind: 'team', id: TEAM_A } } });
  });
});
