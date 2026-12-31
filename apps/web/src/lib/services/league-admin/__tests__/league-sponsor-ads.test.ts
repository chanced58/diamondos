import { DEFAULT_TIER_FEATURES, SubscriptionTier } from '@baseball/shared';
import { deleteLeagueSponsorAd, moveLeagueSponsorAd, saveLeagueSponsorAd } from '../league-sponsor-ads';
import { promotionFakeDb, type Row } from './promotion-fake-db';

jest.mock('../authorize', () => ({ authorizeLeagueStaff: jest.fn() }));
jest.mock('@/lib/features/effective-features', () => ({ loadLeagueFeatures: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { authorizeLeagueStaff } = jest.requireMock('../authorize') as { authorizeLeagueStaff: jest.Mock };
const { loadLeagueFeatures } = jest.requireMock('@/lib/features/effective-features') as { loadLeagueFeatures: jest.Mock };

const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';
const PHOTO = `${LEAGUE_ID}/ads/0b6c7c8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d.png`;
const VERSION = '2027-01-01T00:00:00.123456+00:00';
const id = (n: number) => `bbbbbbbb-bbbb-4bbb-8bbb-${String(n).padStart(12, '0')}`;

const input = (overrides: Record<string, unknown> = {}) => ({
  leagueId: LEAGUE_ID,
  sponsorName: "Joe's Pizza",
  imagePath: PHOTO,
  linkUrl: 'https://joes.test',
  startsOn: '2027-04-01',
  endsOn: '2027-06-30',
  timeZone: 'America/Los_Angeles',
  ...overrides,
});

const row = (n: number, overrides: Row = {}): Row => ({
  id: id(n), league_id: LEAGUE_ID, sponsor_name: `S${n}`, image_path: `${LEAGUE_ID}/ads/${n}.png`, link_url: null,
  starts_at: null, ends_at: null, time_zone: 'UTC', sort_order: n, updated_at: VERSION, ...overrides,
});

beforeEach(() => {
  authorizeLeagueStaff.mockReset().mockResolvedValue({ ok: true, data: { league: { id: LEAGUE_ID, name: 'L' }, role: 'league_admin', isLeagueAdmin: true } });
  loadLeagueFeatures.mockReset().mockResolvedValue(DEFAULT_TIER_FEATURES['all_star' as SubscriptionTier]);
});

describe('saveLeagueSponsorAd', () => {
  it('should create an ad running from the start of its first day through the end of its last', async () => {
    const fake = promotionFakeDb({ league_sponsor_ads: [] });
    const result = await saveLeagueSponsorAd(fake.db, 'actor', input());
    expect(result).toMatchObject({ ok: true });
    expect(fake.tables.league_sponsor_ads[0]).toMatchObject({
      league_id: LEAGUE_ID,
      sponsor_name: "Joe's Pizza",
      image_path: PHOTO,
      link_url: 'https://joes.test',
      starts_at: '2027-04-01T07:00:00.000Z',
      ends_at: '2027-07-01T07:00:00.000Z',
      time_zone: 'America/Los_Angeles',
      sort_order: 0,
      created_by: 'actor',
    });
  });

  it('should refuse a 31st ad', async () => {
    const fake = promotionFakeDb({ league_sponsor_ads: Array.from({ length: 30 }, (_, n) => row(n)) });
    expect(await saveLeagueSponsorAd(fake.db, 'actor', input())).toEqual({
      ok: false,
      code: 'conflict',
      error: 'A league can have at most 30 sponsor ads. Delete one first.',
    });
  });

  it('should refuse an ad without a photo', async () => {
    const fake = promotionFakeDb({ league_sponsor_ads: [] });
    expect(await saveLeagueSponsorAd(fake.db, 'actor', input({ imagePath: '' }))).toMatchObject({ ok: false, code: 'invalid' });
  });

  it("should refuse an announcement's photo", async () => {
    const fake = promotionFakeDb({ league_sponsor_ads: [] });
    const result = await saveLeagueSponsorAd(fake.db, 'actor', input({ imagePath: `${LEAGUE_ID}/announcements/x.png` }));
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('should update an ad and remove the replaced photo', async () => {
    const fake = promotionFakeDb({ league_sponsor_ads: [row(2)] });
    const result = await saveLeagueSponsorAd(fake.db, 'actor', input({ id: id(2), expectedUpdatedAt: VERSION, startsOn: null, endsOn: null }));
    expect(result).toEqual({ ok: true, data: { id: id(2) } });
    expect(fake.tables.league_sponsor_ads[0]).toMatchObject({ image_path: PHOTO, starts_at: null, ends_at: null, sort_order: 2 });
    expect(fake.removed).toEqual([[`${LEAGUE_ID}/ads/2.png`]]);
  });
});

describe('saveLeagueSponsorAd with a stale version', () => {
  it("should not point the ad back at a photo another admin replaced, nor delete the replacement", async () => {
    // Admin one replaced photo 2.png with PHOTO; admin two still has the form open on the old version.
    const fake = promotionFakeDb({ league_sponsor_ads: [row(2, { image_path: PHOTO, updated_at: '2027-01-02T00:00:00+00:00' })] });
    const result = await saveLeagueSponsorAd(
      fake.db,
      'actor',
      input({ id: id(2), expectedUpdatedAt: VERSION, imagePath: `${LEAGUE_ID}/ads/2.png`, sponsorName: 'Renamed' }),
    );
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    expect(fake.tables.league_sponsor_ads[0]).toMatchObject({ image_path: PHOTO, sponsor_name: 'S2' });
    expect(fake.removed).toEqual([]);
  });
});

describe('deleteLeagueSponsorAd', () => {
  it('should delete the ad and its photo', async () => {
    const fake = promotionFakeDb({ league_sponsor_ads: [row(1)] });
    expect(await deleteLeagueSponsorAd(fake.db, 'actor', { leagueId: LEAGUE_ID, id: id(1) })).toEqual({ ok: true, data: { id: id(1) } });
    expect(fake.tables.league_sponsor_ads).toEqual([]);
    expect(fake.removed).toEqual([[`${LEAGUE_ID}/ads/1.png`]]);
  });
});

describe('moveLeagueSponsorAd', () => {
  it('should move an ad through the locking database function', async () => {
    const fake = promotionFakeDb({ league_sponsor_ads: [row(0), row(1), row(2)] });
    await moveLeagueSponsorAd(fake.db, 'actor', { leagueId: LEAGUE_ID, id: id(0), direction: 'down' });
    expect(fake.rpcCalls).toEqual([
      ['move_league_promotion', { p_kind: 'sponsorAds', p_league_id: LEAGUE_ID, p_id: id(0), p_direction: 'down' }],
    ]);
  });
});
